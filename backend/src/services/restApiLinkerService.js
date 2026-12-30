import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveMountedRoutes } from './routeAnalysisService.js';
import { discoverPythonSourceRoots, resolvePythonImportTarget } from './pythonParserService.js';

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const PYTHON_EXTENSIONS = new Set(['.py', '.pyi']);
const JS_TS_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
const MAX_OPENAPI_BYTES = 1024 * 1024;
const MAX_FRONTEND_API_CALLS = 2000;

function joinPath(...parts) {
  const joined = parts.filter((part) => typeof part === 'string' && part.length > 0)
    .map((part, index) => index === 0 ? part.replace(/\/+$/, '') : part.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean).join('/');
  return `/${joined}`.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
}

export function normalizeRestPath(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let pathname = value.trim().split(/[?#]/, 1)[0];
  try {
    if (/^https?:\/\//i.test(pathname)) pathname = new URL(pathname).pathname;
  } catch { return null; }
  pathname = `/${pathname.replace(/^\/+/, '')}`.replace(/\/{2,}/g, '/');
  pathname = pathname.replace(/\{[^/{}]+\}|<[^/<>]+>|:[A-Za-z_][A-Za-z0-9_]*/g, '{}');
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : '/';
}

function literalArg(arg) {
  if (typeof arg?.literalValue === 'string') return arg.literalValue;
  const text = String(arg?.text || '').trim();
  const quoted = /^(['"])([\s\S]*)\1$/.exec(text);
  if (quoted) return quoted[2];
  if (text.startsWith('`') && text.endsWith('`') && !text.slice(1, -1).includes('${')) return text.slice(1, -1);
  return null;
}

function staticConstants(content) {
  const values = new Map();
  const re = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(['"])([^'"\r\n]*)\2/g;
  let match;
  while ((match = re.exec(content)) !== null) values.set(match[1], match[3]);
  return values;
}

function splitTopLevel(text, separator = ',') {
  const parts = [];
  let start = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  let round = 0;
  let square = 0;
  let curly = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    const next = text[index + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (ch === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '(') round += 1;
    else if (ch === ')') round = Math.max(0, round - 1);
    else if (ch === '[') square += 1;
    else if (ch === ']') square = Math.max(0, square - 1);
    else if (ch === '{') curly += 1;
    else if (ch === '}') curly = Math.max(0, curly - 1);
    else if (ch === separator && round === 0 && square === 0 && curly === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

function objectProperties(text) {
  const source = String(text || '').trim();
  if (!source.startsWith('{') || !source.endsWith('}')) return null;
  const properties = new Map();
  for (const entry of splitTopLevel(source.slice(1, -1))) {
    if (entry.startsWith('...')) continue;
    const pair = splitTopLevel(entry, ':');
    if (pair.length < 2) continue;
    const rawKey = pair.shift().trim();
    const keyMatch = /^(?:([A-Za-z_$][\w$]*)|(['"])(.*?)\2)$/.exec(rawKey);
    if (!keyMatch) continue;
    properties.set(keyMatch[1] || keyMatch[3], pair.join(':').trim());
  }
  return properties;
}

function staticPropertyValue(raw, constants) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  const quoted = /^(['"])([\s\S]*)\1$/.exec(value);
  if (quoted) return quoted[2];
  if (value.startsWith('`') && value.endsWith('`') && !value.slice(1, -1).includes('${')) return value.slice(1, -1);
  if (/^[A-Za-z_$][\w$]*$/.test(value)) return constants.get(value) ?? null;
  return null;
}

function requestConfigFromObject(text, constants) {
  const properties = objectProperties(text);
  if (!properties) return null;
  const entries = splitTopLevel(String(text).trim().slice(1, -1));
  const methodEntry = entries.find((entry) => /^method\s*(?::|$)/i.test(entry.trim()));
  const methodExpression = methodEntry?.includes(':')
    ? methodEntry.slice(methodEntry.indexOf(':') + 1).trim()
    : methodEntry ? methodEntry.trim() : null;
  const hasSpread = entries.some((entry) => entry.trim().startsWith('...'));
  const methodValue = staticPropertyValue(properties.get('method'), constants);
  let methodResolutionStatus = 'default';
  let method = 'GET';
  if (methodEntry || hasSpread) {
    if (!methodEntry && hasSpread) {
      methodResolutionStatus = 'dynamic';
      method = null;
    } else if (methodValue && HTTP_METHODS.has(methodValue.toUpperCase())) {
      methodResolutionStatus = 'resolved';
      method = methodValue.toUpperCase();
    } else if (methodValue) {
      methodResolutionStatus = 'unsupported';
      method = null;
    } else {
      methodResolutionStatus = 'dynamic';
      method = null;
    }
  }
  if (hasSpread && methodEntry && methodResolutionStatus === 'resolved') {
    methodResolutionStatus = 'dynamic';
    method = null;
  }
  const url = staticPropertyValue(properties.get('url'), constants);
  return {
    method,
    methodResolutionStatus,
    methodExpression,
    url,
    urlExpression: properties.get('url') || null,
  };
}

function findObjectLiteralEnd(text, openIndex) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let index = openIndex; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}' && --depth === 0) return index + 1;
  }
  return -1;
}

function staticRequestConfigs(content, constants) {
  const configs = new Map();
  const declarationRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\{/g;
  let match;
  while ((match = declarationRe.exec(content)) !== null) {
    const openIndex = content.indexOf('{', match.index);
    const endIndex = findObjectLiteralEnd(content, openIndex);
    if (endIndex < 0) continue;
    const config = requestConfigFromObject(content.slice(openIndex, endIndex), constants);
    if (config && (config.url || config.methodResolutionStatus !== 'default')) {
      configs.set(match[1], config);
    }
    declarationRe.lastIndex = endIndex;
  }
  const aliasRe = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)[ \t]*;?\s*$/gm;
  let alias;
  while ((alias = aliasRe.exec(content)) !== null) {
    if (configs.has(alias[2])) configs.set(alias[1], configs.get(alias[2]));
  }
  return configs;
}

function readRequestConfig(text, constants, configs = new Map()) {
  const value = String(text || '').trim();
  if (/^[A-Za-z_$][\w$]*$/.test(value) && configs.has(value)) return configs.get(value);
  if (/^[A-Za-z_$][\w$]*$/.test(value)) {
    return { method: null, methodResolutionStatus: 'dynamic', methodExpression: value, url: null, urlExpression: null };
  }
  return requestConfigFromObject(value, constants) || {
    method: 'GET', methodResolutionStatus: 'default', methodExpression: null,
    url: null, urlExpression: null,
  };
}

function resolveTemplate(text, constants) {
  if (typeof text !== 'string') return { value: null, dynamic: true };
  if (/^[A-Za-z_$][\w$]*$/.test(text.trim()) && constants.has(text.trim())) {
    return { value: constants.get(text.trim()), dynamic: false };
  }
  if (!text.startsWith('`')) return { value: text, dynamic: false };
  if (!text.endsWith('`')) return { value: null, dynamic: true };
  const template = text.slice(1, -1);
  let dynamic = false;
  const resolved = template.replace(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g, (_all, name) => {
    if (!constants.has(name)) { dynamic = true; return ''; }
    return constants.get(name);
  });
  if (/\$\{/.test(resolved)) dynamic = true;
  return { value: dynamic ? null : resolved, dynamic };
}

function composeFrontendUrl(raw, baseUrl, constants) {
  const template = resolveTemplate(raw, constants);
  if (template.dynamic || !template.value) return { endpoint: null, dynamic: true };
  const value = template.value;
  if (/^https?:\/\//i.test(value)) {
    try { return { endpoint: normalizeRestPath(new URL(value).pathname), dynamic: false, originUnverified: true }; }
    catch { return { endpoint: null, dynamic: true }; }
  }
  if (value.startsWith('/')) {
    if (!baseUrl) return { endpoint: normalizeRestPath(value), dynamic: false };
    const basePath = normalizeRestPath(baseUrl) || '/';
    return { endpoint: normalizeRestPath(joinPath(basePath, value)), dynamic: false, originUnverified: /^https?:\/\//i.test(baseUrl) };
  }
  if (baseUrl) {
    const basePath = normalizeRestPath(baseUrl) || baseUrl;
    return { endpoint: normalizeRestPath(joinPath(basePath, value)), dynamic: false, originUnverified: /^https?:\/\//i.test(baseUrl) };
  }
  return { endpoint: null, dynamic: true };
}

function resolveFrontendImportTarget(pf, localName, discoveredFileSet) {
  for (const imp of pf.imports || []) {
    const binding = (imp.namedImportBindings || []).find((item) => item.localName === localName);
    if (!binding || !String(imp.source || '').startsWith('.')) continue;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(pf.relativePath), imp.source));
    const candidates = [base];
    for (const ext of JS_TS_EXTENSIONS) candidates.push(`${base}${ext}`);
    for (const name of ['index.js', 'index.jsx', 'index.ts', 'index.tsx']) candidates.push(path.posix.join(base, name));
    const targetPath = candidates.find((candidate) => discoveredFileSet.has(candidate));
    if (targetPath) return { targetPath, importedName: binding.importedName };
  }
  return null;
}

function frontendSymbolIdentity(pf, name, discoveredFileSet) {
  const imported = resolveFrontendImportTarget(pf, name, discoveredFileSet);
  return imported
    ? `module:${imported.targetPath}:${imported.importedName}`
    : `local:${pf.relativePath}:${name}`;
}

function collectClientBaseConfigs(parsedFiles, sourceContents, discoveredFileSet) {
  const configs = [];
  for (const pf of parsedFiles || []) {
    if (!JS_TS_EXTENSIONS.has(pf.extension)) continue;
    const content = sourceContents.get(pf.relativePath) || '';
    const constants = staticConstants(content);
    const requestConfigs = staticRequestConfigs(content, constants);
    for (const call of pf.calls || []) {
      if (String(call.methodName || '').toLowerCase() !== 'setconfig' || !call.objectName) continue;
      const properties = objectProperties(call.rawArgs?.[0]?.text);
      const rawBase = properties?.get('baseURL');
      if (!rawBase) continue;
      const value = staticPropertyValue(rawBase, constants);
      configs.push({
        clientName: String(call.objectName).split('.').at(-1),
        clientIdentity: frontendSymbolIdentity(pf, String(call.objectName).split('.').at(-1), discoveredFileSet),
        value,
        expression: rawBase,
        dynamic: value === null,
        sourcePath: pf.relativePath,
        sourceLine: call.line,
        provenance: 'static_client_setConfig',
      });
    }
    const createRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*axios\.create\s*\(/g;
    let created;
    while ((created = createRe.exec(content)) !== null) {
      const openIndex = content.indexOf('{', created.index);
      const endIndex = openIndex >= 0 ? findObjectLiteralEnd(content, openIndex) : -1;
      if (endIndex < 0) continue;
      const properties = objectProperties(content.slice(openIndex, endIndex));
      const rawBase = properties?.get('baseURL');
      if (rawBase) {
        const value = staticPropertyValue(rawBase, constants);
        configs.push({
          clientName: created[1], value, expression: rawBase, dynamic: value === null,
          clientIdentity: frontendSymbolIdentity(pf, created[1], discoveredFileSet),
          sourcePath: pf.relativePath,
          sourceLine: lineAt(content, created.index),
          provenance: 'static_axios_create_baseURL',
        });
      }
      createRe.lastIndex = endIndex;
    }
  }
  return configs;
}

function baseConfigForClient(clientName, pf, configs, discoveredFileSet) {
  const names = String(clientName || '').match(/[A-Za-z_$][\w$]*/g) || [];
  const identities = new Set(names.map((name) => frontendSymbolIdentity(pf, name, discoveredFileSet)));
  const matches = configs.filter((config) => identities.has(config.clientIdentity));
  if (!matches.length) return null;
  const distinct = new Map(matches.map((config) => [`${config.value ?? '<dynamic>'}:${config.expression}`, config]));
  if (distinct.size !== 1) return { value: null, expression: '<ambiguous client configuration>', dynamic: true, evidence: matches };
  const config = [...distinct.values()][0];
  return { ...config, evidence: matches };
}

/** Extracts static browser-side REST calls from the existing ts-morph call records. */
function extractApiCallCandidates(parsedFiles, sourceContents = new Map()) {
  const calls = [];
  const discoveredFileSet = new Set((parsedFiles || []).map((pf) => pf.relativePath));
  const clientBaseConfigs = collectClientBaseConfigs(parsedFiles, sourceContents, discoveredFileSet);
  for (const pf of parsedFiles || []) {
    if (calls.length >= MAX_FRONTEND_API_CALLS) break;
    if (!JS_TS_EXTENSIONS.has(pf.extension)) continue;
    const content = sourceContents.get(pf.relativePath) || '';
    const constants = staticConstants(content);
    const requestConfigs = staticRequestConfigs(content, constants);

    for (const call of pf.calls || []) {
      if (calls.length >= MAX_FRONTEND_API_CALLS) break;
      const args = call.rawArgs || [];
      let method = null;
      let methodResolutionStatus = 'resolved';
      let methodExpression = null;
      let rawUrl = null;
      let client = null;
      let baseUrl = null;
      let baseUrlConfig = null;
      let urlExpression = null;
      const objectName = call.objectName || '';
      const methodName = String(call.methodName || '').toLowerCase();
      if (!objectName && methodName === 'fetch' && args.length) {
        client = 'fetch';
        rawUrl = literalArg(args[0]) ?? args[0]?.text;
        const config = readRequestConfig(args[1]?.text || '', constants, requestConfigs);
        method = config.method;
        methodResolutionStatus = config.methodResolutionStatus || 'default';
        methodExpression = config.methodExpression || null;
      } else if (!objectName && methodName === 'axios' && args.length) {
        client = 'axios';
        const config = readRequestConfig(args[0]?.text || '', constants, requestConfigs);
        method = config.method;
        methodResolutionStatus = config.methodResolutionStatus || 'dynamic';
        methodExpression = config.methodExpression || null;
        rawUrl = config.url;
        urlExpression = config.urlExpression;
      } else if (objectName && HTTP_METHODS.has(methodName.toUpperCase()) &&
          isApiClientObjectName(objectName) && args.length) {
        client = objectName;
        method = methodName.toUpperCase();
        methodResolutionStatus = 'resolved';
        const literal = literalArg(args[0]);
        if (literal !== null) {
          rawUrl = literal;
        } else {
          const config = readRequestConfig(args[0]?.text || '', constants, requestConfigs);
          rawUrl = config.url;
          urlExpression = config.urlExpression;
        }
        baseUrlConfig = baseConfigForClient(objectName, pf, clientBaseConfigs, discoveredFileSet);
        baseUrl = baseUrlConfig?.value ?? null;
      } else if (objectName && methodName === 'request' &&
          isApiClientObjectName(objectName) && args.length) {
        client = objectName;
        const config = readRequestConfig(args[0]?.text || '', constants, requestConfigs);
        method = config.method;
        methodResolutionStatus = config.methodResolutionStatus || 'dynamic';
        methodExpression = config.methodExpression || null;
        rawUrl = config.url;
        urlExpression = config.urlExpression;
        baseUrlConfig = baseConfigForClient(objectName, pf, clientBaseConfigs, discoveredFileSet);
        baseUrl = baseUrlConfig?.value ?? null;
      }
      if (!rawUrl && !urlExpression) continue;
      if (method && !HTTP_METHODS.has(method)) {
        method = null;
        methodResolutionStatus = 'unsupported';
      }
      if (!method && !['dynamic', 'unsupported'].includes(methodResolutionStatus)) continue;

      if (rawUrl === null && urlExpression) rawUrl = urlExpression;
      const baseHasStaticValue = baseUrlConfig && !baseUrlConfig.dynamic;
      const resolved = composeFrontendUrl(rawUrl, baseHasStaticValue ? baseUrl : null, constants);
      if (baseUrlConfig?.dynamic && typeof rawUrl === 'string' && rawUrl.startsWith('/') && resolved.endpoint) {
        resolved.originUnverified = true;
        resolved.baseUrlDynamic = true;
      }
      calls.push({
        id: `api-call:${pf.relativePath}:${call.line}:${method || 'dynamic'}`,
        method,
        methodResolutionStatus,
        methodExpression,
        endpoint: resolved.endpoint,
        rawUrl: typeof rawUrl === 'string' ? rawUrl.slice(0, 500) : null,
        sourcePath: pf.relativePath,
        sourceLine: call.line,
        sourceEndLine: call.endLine || call.line,
        caller: call.caller || null,
        client,
        baseUrl,
        baseUrlExpression: baseUrlConfig?.expression || null,
        baseUrlEvidence: baseUrlConfig?.evidence || [],
        urlExpression,
        resolutionStatus: resolved.dynamic || ['dynamic', 'unsupported'].includes(methodResolutionStatus)
          ? 'dynamic'
          : resolved.originUnverified ? 'partial' : 'resolved',
        originUnverified: Boolean(resolved.originUnverified),
        provenance: urlExpression ? `static_${client}_request_config` : `static_${client}_call`,
        requestConfig: method === 'GET' ? null : method ? { method } : { method: methodExpression || '<dynamic>' },
      });
    }
  }
  return calls;
}

const FRONTEND_FRAMEWORK = /(?:react|next(?:\.js)?|vue|angular|svelte|solid|preact|astro)/i;
const BACKEND_FRAMEWORK = /(?:express|fastify|koa|nestjs|hapi|django|fastapi|flask|starlette)/i;

function isApiClientObjectName(name) {
  const tokens = String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return tokens.includes('axios') || tokens.includes('http') || tokens.includes('client') ||
    tokens.includes('request') || (tokens[0] === 'api' && tokens.length <= 2);
}

function isTestSourcePath(relativePath) {
  const normalized = String(relativePath || '').replace(/\\/g, '/');
  return /(^|\/)(__tests__|tests?|fixtures?)(\/|$)/i.test(normalized) || /\.(?:test|spec)\.[^.]+$/i.test(normalized);
}

function packageExecutionContext(relativePath, profile) {
  const applications = [...(profile?.applications || []), ...(profile?.packages || [])]
    .map((item) => ({
      root: String(item.path || path.posix.dirname(item.manifestPath || '')).replace(/\\/g, '/').replace(/^\.\/$/, ''),
      frameworks: item.frameworks || [],
    }))
    .filter((item) => item.root !== '.' || item.frameworks.length > 0)
    .filter((item) => item.root === '' || relativePath === item.root || relativePath.startsWith(`${item.root}/`))
    .sort((a, b) => b.root.length - a.root.length);
  const nearest = applications[0];
  if (!nearest) return null;
  const client = nearest.frameworks.some((name) => FRONTEND_FRAMEWORK.test(name));
  const server = nearest.frameworks.some((name) => BACKEND_FRAMEWORK.test(name));
  if (client === server) return null;
  return client ? 'frontend' : 'backend';
}

function sourceExecutionContext(parsedFile, sourceContent, relativePath, profile) {
  const packageContext = packageExecutionContext(relativePath, profile);
  const imports = (parsedFile.imports || []).map((item) => String(item.source || '').toLowerCase());
  const clientImport = imports.some((specifier) => /^(react|react-dom|next|vue|@angular\/|svelte|solid-js|preact|astro)(\/|$)/.test(specifier));
  const serverImport = imports.some((specifier) => /^(express|fastify|koa|@nestjs\/|hapi|django|fastapi|flask|starlette)(\/|$)/.test(specifier));
  const hasRouterDeclaration = (parsedFile.routerVariables || []).length > 0;
  const hasRouteRegistration = (parsedFile.calls || []).some((call) =>
    call.objectName && /(?:app|router|route|server)$/i.test(call.objectName) &&
    /^(?:get|post|put|patch|delete|options|head|all)$/i.test(call.methodName || '')
  );
  const source = String(sourceContent || '');
  const browserGlobal = /\b(?:window|document|navigator|localStorage|sessionStorage)\b/.test(source);
  const serverGlobal = /\b(?:process\.env|import\s+[^;]*\s+from\s+['"]node:|require\s*\(\s*['"]node:)/.test(source);

  // Source-level framework evidence outranks package/path hints. Package evidence
  // is attached to the nearest manifest-derived application, not inferred from a
  // directory name by itself.
  const sourceClient = clientImport || browserGlobal;
  const sourceServer = serverImport || hasRouterDeclaration || hasRouteRegistration || serverGlobal;
  if (sourceClient !== sourceServer) return sourceClient ? 'frontend' : 'backend';
  if (sourceClient && sourceServer) return packageContext;
  if (packageContext) return packageContext;

  // Legacy repositories may not have manifests. A browser/client call in a
  // conventional web source location is accepted only together with the call
  // evidence itself; test directories were excluded before reaching this step.
  const hasRecognizedHttpCall = (parsedFile.calls || []).some((call) => {
    const method = String(call.methodName || '').toLowerCase();
    return method === 'fetch' || method === 'axios' ||
      (HTTP_METHODS.has(method.toUpperCase()) && isApiClientObjectName(call.objectName));
  });
  const webLocation = /(^|\/)(?:frontend|web|client|ui|apps\/web)(\/|$)/i.test(relativePath);
  return hasRecognizedHttpCall && webLocation ? 'frontend' : null;
}

function partitionApiCalls(parsedFiles, sourceContents, profile = null) {
  const parsedByPath = new Map((parsedFiles || []).map((item) => [item.relativePath, item]));
  const frontendCalls = [];
  const backendCalls = [];
  const excludedCalls = [];
  const unclassifiedCalls = [];
  for (const call of extractApiCallCandidates(parsedFiles, sourceContents)) {
    const parsedFile = parsedByPath.get(call.sourcePath);
    if (isTestSourcePath(call.sourcePath)) {
      excludedCalls.push({ ...call, classification: 'excluded', reason: 'test_file' });
      continue;
    }
    const context = sourceExecutionContext(
      parsedFile,
      sourceContents.get(call.sourcePath),
      call.sourcePath,
      profile
    );
    if (context === 'frontend') frontendCalls.push({ ...call, executionContext: 'frontend' });
    else if (context === 'backend') backendCalls.push({ ...call, executionContext: 'backend' });
    else unclassifiedCalls.push({ ...call, classification: 'unclassified', reason: 'execution_context_not_established' });
  }
  return { calls: frontendCalls, backendCalls, excludedCalls, unclassifiedCalls };
}

/** Extracts only calls with static evidence of a frontend execution context. */
export function extractFrontendApiCalls(parsedFiles, sourceContents = new Map(), profile = null) {
  return partitionApiCalls(parsedFiles, sourceContents, profile).calls;
}

function lineAt(content, offset) { return content.slice(0, offset).split('\n').length; }

function findPythonCallEnd(text, openIndex) {
  let depth = 0;
  let quote = null;
  let triple = false;
  let escaped = false;
  for (let index = openIndex; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      const width = triple ? 3 : 1;
      if (text.slice(index, index + width) === quote.repeat(width)) {
        index += width - 1;
        quote = null;
        triple = false;
      }
      continue;
    }
    if (ch === '#') {
      while (index < text.length && text[index] !== '\n') index += 1;
      continue;
    }
    if ((ch === 'r' || ch === 'R' || ch === 'u' || ch === 'U' || ch === 'b' || ch === 'B') &&
        (text[index + 1] === '\'' || text[index + 1] === '"')) continue;
    if (ch === '\'' || ch === '"') {
      triple = text.slice(index, index + 3) === ch.repeat(3);
      quote = ch;
      if (triple) index += 2;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')' && --depth === 0) return index;
  }
  return -1;
}

function splitPythonArguments(text) {
  const parts = [];
  let start = 0;
  let round = 0;
  let square = 0;
  let curly = 0;
  let quote = null;
  let triple = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      const width = triple ? 3 : 1;
      if (text.slice(index, index + width) === quote.repeat(width)) {
        index += width - 1;
        quote = null;
        triple = false;
      }
      continue;
    }
    if (ch === '#') {
      while (index < text.length && text[index] !== '\n') index += 1;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      triple = text.slice(index, index + 3) === ch.repeat(3);
      quote = ch;
      if (triple) index += 2;
      continue;
    }
    if (ch === '(') round += 1;
    else if (ch === ')') round = Math.max(0, round - 1);
    else if (ch === '[') square += 1;
    else if (ch === ']') square = Math.max(0, square - 1);
    else if (ch === '{') curly += 1;
    else if (ch === '}') curly = Math.max(0, curly - 1);
    else if (ch === ',' && round === 0 && square === 0 && curly === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

function pythonLiteralString(expression) {
  const value = String(expression || '').trim();
  const match = /^(?:[rRuU])?(['"])([\s\S]*)\1$/.exec(value);
  return match ? match[2] : null;
}

function pythonKeywordValue(argsText, keyword) {
  for (const arg of splitPythonArguments(argsText)) {
    const match = new RegExp(`^${keyword}\\s*=\\s*([\\s\\S]+)$`).exec(arg);
    if (match) return match[1].trim();
  }
  return null;
}

function pythonStaticContext(content) {
  const values = new Map();
  const classes = new Map();
  const instances = new Map();
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const value = /^\s*([A-Za-z_]\w*)\s*(?::[^=\r\n]+)?=\s*(['"])(.*?)\2\s*(?:#.*)?$/.exec(line);
    if (value) values.set(value[1], value[3]);
    const instance = /^\s*([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\s*\(/.exec(line);
    if (instance) instances.set(instance[1], instance[2]);
  }
  for (let index = 0; index < lines.length; index += 1) {
    const header = /^(\s*)class\s+([A-Za-z_]\w*)\b[^:]*:\s*(?:#.*)?$/.exec(lines[index]);
    if (!header) continue;
    const baseIndent = header[1].length;
    const attrs = new Map();
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const line = lines[cursor];
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const indent = line.match(/^\s*/)[0].length;
      if (indent <= baseIndent) break;
      const attr = /^\s+([A-Za-z_]\w*)\s*(?::[^=\r\n]+)?=\s*(['"])(.*?)\2\s*(?:#.*)?$/.exec(line);
      if (attr) attrs.set(attr[1], attr[3]);
    }
    classes.set(header[2], attrs);
  }
  return { values, classes, instances };
}

function pythonStringExpression(expression, context, importedBindings, contextsByPath, filePath) {
  const literal = pythonLiteralString(expression);
  if (literal !== null) return { value: literal, dynamic: false };
  const value = String(expression || '').trim();
  if (/^[A-Za-z_]\w*$/.test(value) && context.values.has(value)) {
    return { value: context.values.get(value), dynamic: false };
  }
  const access = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(value);
  if (access) {
    const binding = importedBindings.get(`${filePath}:${access[1]}`);
    const targetContext = binding && contextsByPath.get(binding.targetPath);
    if (targetContext) {
      if (binding.importedName === access[2] && targetContext.values.has(access[2])) {
        return { value: targetContext.values.get(access[2]), dynamic: false };
      }
      const className = targetContext.instances.get(binding.importedName);
      const classValues = className && targetContext.classes.get(className);
      if (classValues?.has(access[2])) return { value: classValues.get(access[2]), dynamic: false };
    }
    const localClassName = context.instances.get(access[1]);
    const localClassValues = localClassName && context.classes.get(localClassName);
    if (localClassValues?.has(access[2])) return { value: localClassValues.get(access[2]), dynamic: false };
  }
  return { value: null, dynamic: true };
}

function pythonEnclosingConditions(content, offset) {
  const lines = content.slice(0, offset).split(/\r?\n/);
  const stack = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = line.match(/^\s*/)[0].length;
    while (stack.length && indent <= stack.at(-1).indent) stack.pop();
    const block = /^(if|elif|else|for|while|with|try|except|finally)\b([\s\S]*):\s*(?:#.*)?$/.exec(trimmed);
    if (block) {
      if (block[1] === 'elif' || block[1] === 'else') {
        while (stack.length && stack.at(-1).kind === 'if' && stack.at(-1).indent === indent) stack.pop();
      }
      stack.push({ kind: block[1] === 'if' || block[1] === 'elif' ? 'if' : block[1], indent, expression: block[2].trim() });
    }
  }
  return stack.filter((entry) => entry.kind === 'if').map((entry) => entry.expression);
}

function normalizeDjangoPattern(value) {
  return String(value || '').replace(/^\/+/, '')
    .replace(/^\^/, '')
    .replace(/\\\/?\$$/, '')
    .replace(/\$$/, '')
    .replace(/\(\?P<([A-Za-z_]\w*)>[^)]+\)/g, ':$1')
    .replace(/\\d\+|\\w\+|\[\^?\w[^\]]*\]\+/g, '{}');
}

function extractFastApiRoutes(parsedFiles, contents, discoveredFileSet, sourceRoots) {
  const local = new Map();
  const importBindings = new Map();
  const routerPrefix = new Map();
  const mountEdges = [];
  const contextsByPath = new Map();
  for (const pf of parsedFiles) contextsByPath.set(pf.relativePath, pythonStaticContext(contents.get(pf.relativePath) || ''));
  for (const pf of parsedFiles) {
    if (!PYTHON_EXTENSIONS.has(pf.extension)) continue;
    const content = contents.get(pf.relativePath) || '';
    if (!/\b(?:FastAPI|APIRouter)\s*\(/.test(content)) continue;
    const staticContext = contextsByPath.get(pf.relativePath);
    const routes = [];
    const fastApiObjects = new Set();
    let m;
    const importRe = /^\s*from\s+([\w.]+)\s+import\s+([^#\r\n]+)/gm;
    while ((m = importRe.exec(content)) !== null) {
      const target = resolvePythonImportTarget(pf.relativePath, m[1], discoveredFileSet, sourceRoots);
      if (target.resolutionStatus !== 'resolved') continue;
      for (const item of m[2].split(',')) {
        const binding = /^\s*([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?\s*$/.exec(item);
        if (!binding) continue;
        const localName = binding[2] || binding[1];
        const packageDir = path.posix.dirname(target.targetPath);
        const submoduleCandidates = [
          `${packageDir}/${binding[1]}.py`,
          `${packageDir}/${binding[1]}/__init__.py`,
        ];
        const submodulePath = submoduleCandidates.find((candidate) => discoveredFileSet.has(candidate));
        importBindings.set(`${pf.relativePath}:${localName}`, {
          targetPath: submodulePath || target.targetPath,
          importedName: binding[1],
        });
      }
    }
    const appRe = /\b([A-Za-z_]\w*)\s*=\s*FastAPI\s*\(/g;
    while ((m = appRe.exec(content)) !== null) fastApiObjects.add(m[1]);
    const routerRe = /\b([A-Za-z_]\w*)\s*=\s*APIRouter\s*\(/g;
    while ((m = routerRe.exec(content)) !== null) {
      const openIndex = content.indexOf('(', m.index);
      const closeIndex = findPythonCallEnd(content, openIndex);
      if (closeIndex < 0) continue;
      fastApiObjects.add(m[1]);
      const argsText = content.slice(openIndex + 1, closeIndex);
      const prefixExpression = pythonKeywordValue(argsText, 'prefix');
      const resolvedPrefix = prefixExpression
        ? pythonStringExpression(prefixExpression, staticContext, importBindings, contextsByPath, pf.relativePath)
        : { value: '', dynamic: false };
      routerPrefix.set(`${pf.relativePath}:${m[1]}`, {
        value: resolvedPrefix.value || '',
        dynamic: resolvedPrefix.dynamic,
        expression: prefixExpression,
        line: lineAt(content, m.index),
      });
      routerRe.lastIndex = closeIndex + 1;
    }
    const decoratorRe = /^[ \t]*@([A-Za-z_]\w*)\.(get|post|put|patch|delete|head|options)\s*\(/gm;
    while ((m = decoratorRe.exec(content)) !== null) {
      if (!fastApiObjects.has(m[1])) continue;
      const openIndex = content.indexOf('(', m.index);
      const closeIndex = findPythonCallEnd(content, openIndex);
      if (closeIndex < 0) continue;
      const argsText = content.slice(openIndex + 1, closeIndex);
      const firstArg = splitPythonArguments(argsText)[0];
      const routePath = pythonLiteralString(firstArg);
      if (routePath === null) continue;
      const afterDecorator = content.slice(closeIndex + 1);
      const handlerMatch = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(afterDecorator);
      if (!handlerMatch) continue;
      const handlerName = handlerMatch[1];
      const handler = pf.functions.find((fn) => fn.name === handlerName);
      const handlerKeywordOffset = afterDecorator.indexOf('def ', handlerMatch.index);
      const handlerLine = lineAt(content, closeIndex + 1 + Math.max(0, handlerKeywordOffset));
      const decoratorLine = lineAt(content, m.index);
      const decoratorEndLine = lineAt(content, closeIndex);
      routes.push({
        method: m[2].toUpperCase(), path: routePath, localPath: routePath, handlerName,
        objectName: m[1], framework: 'fastapi', relativePath: pf.relativePath,
        line: decoratorLine, lineEnd: decoratorEndLine, decoratorEndLine,
        handlerLine, handlerEndLine: handler?.endLine || handlerLine,
        resolutionStatus: 'resolved', mountChain: [],
        environmentConditions: pythonEnclosingConditions(content, m.index),
      });
      decoratorRe.lastIndex = closeIndex + 1;
    }
    local.set(pf.relativePath, routes);

    const includeRe = /\b([A-Za-z_]\w*)\.include_router\s*\(/g;
    while ((m = includeRe.exec(content)) !== null) {
      const openIndex = content.indexOf('(', m.index);
      const closeIndex = findPythonCallEnd(content, openIndex);
      if (closeIndex < 0) continue;
      const argsText = content.slice(openIndex + 1, closeIndex);
      const firstArg = splitPythonArguments(argsText)[0] || '';
      const routerName = /^([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?$/.exec(firstArg);
      const binding = routerName && importBindings.get(`${pf.relativePath}:${routerName[1]}`);
      const prefixExpression = pythonKeywordValue(argsText, 'prefix');
      const resolvedPrefix = prefixExpression
        ? pythonStringExpression(prefixExpression, staticContext, importBindings, contextsByPath, pf.relativePath)
        : { value: '', dynamic: false };
      if (binding) {
        mountEdges.push({
          parent: pf.relativePath,
          child: binding.targetPath,
          prefix: resolvedPrefix.value || '',
          dynamic: resolvedPrefix.dynamic,
          prefixExpression,
          line: lineAt(content, m.index),
          environmentConditions: pythonEnclosingConditions(content, m.index),
        });
      }
      includeRe.lastIndex = closeIndex + 1;
    }
  }

  const incoming = new Set(mountEdges.map((edge) => edge.child));
  const mountsByParent = new Map();
  for (const edge of mountEdges) {
    if (!mountsByParent.has(edge.parent)) mountsByParent.set(edge.parent, []);
    mountsByParent.get(edge.parent).push(edge);
  }
  const output = [];
  const walk = (filePath, outerPrefix, chain, visiting, depth) => {
    if (depth > 10 || visiting.has(filePath)) return;
    const nextVisiting = new Set(visiting).add(filePath);
    const edges = mountsByParent.get(filePath) || [];
    for (const route of local.get(filePath) || []) {
      const localPrefix = routerPrefix.get(`${filePath}:${route.objectName}`) || { value: '', dynamic: false };
      const fullPath = joinPath(outerPrefix, localPrefix.value, route.path);
      const uncertainPrefix = Boolean(localPrefix.dynamic) || chain.some((entry) => entry.dynamic);
      const localPrefixSource = localPrefix.expression ? [{
        type: 'router_prefix', sourcePath: filePath, line: localPrefix.line,
        expression: localPrefix.expression, value: localPrefix.dynamic ? null : localPrefix.value,
        resolved: !localPrefix.dynamic,
      }] : [];
      const environmentConditions = [...(route.environmentConditions || []), ...chain.flatMap((entry) => entry.environmentConditions || [])];
      output.push({
        ...route,
        path: fullPath,
        fullPath,
        prefix: joinPath(outerPrefix, localPrefix.value) === '/' ? '' : joinPath(outerPrefix, localPrefix.value),
        resolutionStatus: uncertainPrefix ? 'partial' : 'resolved',
        mountChain: chain,
        prefixSources: [...chain.map((entry) => ({
          type: 'include_router_prefix', sourcePath: entry.parentPath, line: entry.line,
          expression: entry.prefixExpression, value: entry.dynamic ? null : entry.prefix,
          resolved: !entry.dynamic,
        })), ...localPrefixSource],
        environmentConditions,
        provenance: 'fastapi_router_prefix_composition',
      });
    }
    for (const edge of edges) walk(edge.child, joinPath(outerPrefix, edge.prefix), [...chain, {
      parentPath: edge.parent,
      line: edge.line,
      prefix: edge.dynamic ? '<dynamic>' : edge.prefix,
      prefixExpression: edge.prefixExpression,
      dynamic: edge.dynamic,
      environmentConditions: edge.environmentConditions || [],
    }], nextVisiting, depth + 1);
  };
  for (const filePath of local.keys()) {
    if (!incoming.has(filePath)) walk(filePath, '', [], new Set(), 0);
  }
  return output;
}

function extractDjangoRoutes(parsedFiles, discoveredFileSet, sourceRoots) {
  const allPythonFiles = new Map(parsedFiles.filter((pf) => PYTHON_EXTENSIONS.has(pf.extension)).map((pf) => [pf.relativePath, pf]));
  const byFile = new Map(parsedFiles.filter((pf) => PYTHON_EXTENSIONS.has(pf.extension) &&
    (pf.imports || []).some((imp) => imp.source === 'django.urls')).map((pf) => [pf.relativePath, pf]));
  const output = [];
  const includedFiles = new Set();
  for (const [filePath, pf] of byFile) {
    for (const route of pf.djangoUrls || []) {
      if (!route.includeTarget) continue;
      const target = resolvePythonImportTarget(filePath, route.includeTarget, discoveredFileSet, sourceRoots);
      if (target.resolutionStatus === 'resolved' && target.targetPath) includedFiles.add(target.targetPath);
    }
  }
  const walk = (filePath, prefix, chain, visiting, depth) => {
    if (depth > 10 || visiting.has(filePath)) return;
    const pf = byFile.get(filePath);
    if (!pf) return;
    const nextVisiting = new Set(visiting).add(filePath);
    for (const route of pf.djangoUrls || []) {
      if (route.includeTarget) {
        const target = resolvePythonImportTarget(filePath, route.includeTarget, discoveredFileSet, sourceRoots);
        if (target.resolutionStatus === 'resolved' && target.targetPath) {
          walk(target.targetPath, joinPath(prefix, route.path), [...chain, { parentPath: filePath, line: route.line, prefix: route.path }], nextVisiting, depth + 1);
        }
        continue;
      }
      const fullPath = joinPath(prefix, normalizeDjangoPattern(route.path));
      let handlerTargetPath = filePath;
      let handlerLine = null;
      const handlerLast = String(route.handlerName || '').split('.').at(-1);
      for (const imp of pf.imports || []) {
        const target = resolvePythonImportTarget(filePath, imp.source, discoveredFileSet, sourceRoots);
        const bindsHandler = (imp.namedImports || []).includes(handlerLast) ||
          String(route.handlerName || '').split('.')[0] === imp.defaultImport;
        if (!bindsHandler) continue;
        const targetPaths = [];
        if (target.resolutionStatus === 'resolved' && target.targetPath) targetPaths.push(target.targetPath);
        const parent = path.posix.dirname(filePath);
        const dots = (imp.source.match(/^\.+/) || [''])[0].length;
        const modulePart = imp.source.replace(/^\.+/, '').replace(/\./g, '/');
        let base = dots > 0 ? parent : '.';
        for (let up = 1; up < dots; up += 1) base = path.posix.dirname(base);
        const modulePath = path.posix.normalize(path.posix.join(base === '.' ? '' : base, modulePart));
        targetPaths.push(modulePath.endsWith('.py') ? modulePath : `${modulePath}.py`, `${modulePath}/__init__.py`);
        for (const targetPath of targetPaths) {
          if (!discoveredFileSet.has(targetPath)) continue;
          const targetFile = allPythonFiles.get(targetPath);
          const view = targetFile?.functions.find((fn) => fn.name === handlerLast);
          const viewClass = targetFile?.classes.find((cls) => cls.name === handlerLast);
          if (view || viewClass) {
            handlerTargetPath = targetPath;
            handlerLine = view?.startLine || viewClass?.startLine || null;
            break;
          }
        }
        if (handlerLine) break;
      }
      output.push({ method: 'ANY', path: fullPath, fullPath, localPath: route.path, prefix, handlerName: route.handlerName,
        objectName: 'django.urls.path', relativePath: filePath, line: route.line, lineEnd: route.line,
        handlerTargetPath, handlerLine,
        framework: 'django', resolutionStatus: 'resolved', mountChain: chain,
        provenance: 'django_urlpattern_include_composition' });
    }
  };
  const roots = Array.from(byFile.keys()).filter((filePath) => !includedFiles.has(filePath));
  for (const filePath of roots.length ? roots : byFile.keys()) walk(filePath, '', [], new Set(), 0);
  const unique = new Map();
  for (const route of output) unique.set(`${route.relativePath}:${route.line}:${route.path}`, route);
  return Array.from(unique.values());
}

function openApiOperations(content, relativePath) {
  let document;
  try { document = JSON.parse(content); } catch {
    const lines = String(content || '').split(/\r?\n/);
    const operations = [];
    let currentPath = null;
    let currentOperation = null;
    for (const line of lines) {
      const pathMatch = /^\s{2}(['"]?)(\/[^:'"\s][^:'"]*|\/)(?:\1)\s*:\s*$/.exec(line);
      if (pathMatch) {
        currentPath = pathMatch[2];
        currentOperation = null;
        continue;
      }
      const methodMatch = /^\s{4}(get|post|put|patch|delete)\s*:\s*$/i.exec(line);
      if (methodMatch && currentPath) {
        currentOperation = { method: methodMatch[1].toUpperCase(), path: currentPath, operationId: null, relativePath };
        operations.push(currentOperation);
        continue;
      }
      const operationId = /^\s{6}operationId\s*:\s*['"]?([^\s'"#]+)['"]?/.exec(line);
      if (operationId && currentOperation) currentOperation.operationId = operationId[1];
    }
    return operations;
  }
  const operations = [];
  for (const [routePath, pathItem] of Object.entries(document.paths || {})) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method.toLowerCase()];
      if (operation && typeof operation === 'object') operations.push({ method, path: routePath, operationId: operation.operationId || null, relativePath });
    }
  }
  return operations;
}

export const REST_BACKEND_ROUTE_ADAPTERS = [
  {
    id: 'express',
    extract: ({ parsedFiles, discoveredFileSet, resolutionContext, sourceContents }) =>
      resolveMountedRoutes(parsedFiles.filter((pf) => JS_TS_EXTENSIONS.has(pf.extension)), discoveredFileSet, resolutionContext)
        .filter((route) => /(?:from\s+['"]express['"]|require\s*\(\s*['"]express['"]\s*\)|express\.Router\s*\()/i.test(sourceContents.get(route.relativePath) || ''))
        .map((route) => ({ ...route, framework: 'express', provenance: 'express_mounted_route_composition' })),
  },
  {
    id: 'fastapi',
    extract: ({ parsedFiles, sourceContents, discoveredFileSet }) => {
      const pythonFiles = parsedFiles.filter((pf) => PYTHON_EXTENSIONS.has(pf.extension));
      const roots = discoverPythonSourceRoots(discoveredFileSet);
      return extractFastApiRoutes(pythonFiles, sourceContents, discoveredFileSet, roots);
    },
  },
  {
    id: 'django',
    extract: ({ parsedFiles, discoveredFileSet }) => {
      const pythonFiles = parsedFiles.filter((pf) => PYTHON_EXTENSIONS.has(pf.extension));
      const roots = discoverPythonSourceRoots(discoveredFileSet);
      return extractDjangoRoutes(pythonFiles, discoveredFileSet, roots);
    },
  },
];

/** Build conservative REST links from static client calls and extracted backend routes. */
export async function buildRestApiLinks({ parsedFiles = [], rootDir, discoveredFileSet = new Set(), resolutionContext = null, sourceContents = new Map(), profile = null, routeAdapters = REST_BACKEND_ROUTE_ADAPTERS } = {}) {
  const callPartition = partitionApiCalls(parsedFiles, sourceContents, profile);
  const { calls } = callPartition;
  const adapterContext = { parsedFiles, sourceContents, discoveredFileSet, resolutionContext };
  const routes = routeAdapters.flatMap((adapter) => adapter.extract(adapterContext));

  const openApi = [];
  if (rootDir) {
    for (const file of discoveredFileSet) {
      if (!/(?:openapi|swagger).*\.(?:json|ya?ml)$/i.test(path.posix.basename(file))) continue;
      try {
        const fullPath = path.resolve(rootDir, file);
        const stat = await fs.stat(fullPath);
        if (!stat.isFile() || stat.size > MAX_OPENAPI_BYTES) continue;
        openApi.push(...openApiOperations(await fs.readFile(fullPath, 'utf8'), file));
      } catch { /* unreadable optional specification is ignored */ }
    }
  }
  const routeIndex = new Map();
  const routePathIndex = new Map();
  const anyMethodIndex = new Map();
  for (const route of routes) {
    const normalizedPath = normalizeRestPath(route.fullPath || route.path) || '<dynamic>';
    const key = `${route.method}:${normalizedPath}`;
    if (!routeIndex.has(key)) routeIndex.set(key, []);
    routeIndex.get(key).push(route);
    if (!routePathIndex.has(normalizedPath)) routePathIndex.set(normalizedPath, []);
    routePathIndex.get(normalizedPath).push(route);
    if (route.method === 'ANY') {
      if (!anyMethodIndex.has(normalizedPath)) anyMethodIndex.set(normalizedPath, []);
      anyMethodIndex.get(normalizedPath).push(route);
    }
  }
  const openApiIndex = new Map();
  for (const operation of openApi) {
    const key = `${operation.method}:${normalizeRestPath(operation.path)}`;
    if (!openApiIndex.has(key)) openApiIndex.set(key, []);
    openApiIndex.get(key).push(operation);
  }
  const links = [];
  const unresolved = [];
  for (const call of calls) {
    if (call.resolutionStatus === 'dynamic' || !call.endpoint) {
      const reason = ['dynamic', 'unsupported'].includes(call.methodResolutionStatus)
        ? 'Frontend HTTP method is dynamic or unsupported.'
        : 'Frontend endpoint is dynamic or incomplete.';
      unresolved.push({ ...call, resolutionStatus: 'unresolved', reason });
      continue;
    }
    const endpointKey = normalizeRestPath(call.endpoint);
    let candidates = routeIndex.get(`${call.method}:${endpointKey}`) || [];
    const anyMethod = anyMethodIndex.get(endpointKey) || [];
    candidates = [...candidates, ...anyMethod];
    if (candidates.length === 1) {
      const route = candidates[0];
      const specOps = openApiIndex.get(`${call.method}:${endpointKey}`) || [];
      const exactMethod = route.method === call.method;
      const exactStaticPath = route.resolutionStatus === 'resolved';
      const conditionFree = !(route.environmentConditions || []).length;
      const confirmed = exactMethod && exactStaticPath && call.resolutionStatus === 'resolved' && conditionFree;
      const frontendEvidence = {
        path: call.sourcePath,
        line: call.sourceLine,
        endLine: call.sourceEndLine,
        caller: call.caller,
        client: call.client,
        method: call.method,
        endpoint: call.endpoint,
        rawUrl: call.rawUrl,
        urlExpression: call.urlExpression || null,
        baseUrl: call.baseUrl,
        baseUrlExpression: call.baseUrlExpression || null,
        baseUrlEvidence: call.baseUrlEvidence || [],
        provenance: call.provenance,
      };
      const backendEvidence = {
        filePath: route.relativePath,
        line: route.line,
        decoratorEndLine: route.decoratorEndLine || route.lineEnd || route.line,
        method: route.method,
        localPath: route.localPath || route.path,
        routePath: route.fullPath || route.path,
        handler: route.handlerName || null,
        handlerPath: route.handlerTargetPath || route.relativePath,
        handlerLine: route.handlerLine || route.line,
        prefixSources: route.prefixSources || [],
        environmentConditions: route.environmentConditions || [],
        provenance: route.provenance,
      };
      const missingLinks = [];
      if (call.originUnverified) missingLinks.push('Static URL origin could not be verified against this repository backend; configured base URL may also be environment-dependent.');
      if (!conditionFree) missingLinks.push('Backend route is only mounted when a source-level environment condition is true.');
      if (route.method === 'ANY') missingLinks.push('Backend route extraction does not provide an HTTP method for this route.');
      links.push({
        id: `rest-link:${call.id}:${route.relativePath}:${route.line}`,
        type: 'REST_CALLS', resolutionStatus: confirmed ? 'confirmed' : 'inferred',
        provenance: route.provenance, method: call.method, endpoint: call.endpoint,
        sourcePath: call.sourcePath, sourceLine: call.sourceLine, sourceEndLine: call.sourceEndLine,
        sourceCallId: call.id,
        sourceCaller: call.caller, client: call.client, targetPath: route.relativePath,
        targetLine: route.line, targetEndLine: route.lineEnd || route.line,
        targetRouteId: `route:${route.relativePath}:${route.method}:${route.fullPath || route.path || 'dynamic'}:${route.line}`,
        targetHandler: route.handlerName || null, framework: route.framework,
        targetHandlerPath: route.handlerTargetPath || route.relativePath,
        targetHandlerLine: route.handlerLine || route.line,
        routePath: route.fullPath || route.path, routeMethod: route.method,
        mountChain: route.mountChain || [], openApiOperationIds: specOps.map((operation) => operation.operationId).filter(Boolean),
        operationIdMatched: specOps.some((operation) => operation.operationId && operation.operationId === call.caller),
        evidence: `${call.method} ${call.endpoint} matches ${route.framework} ${route.method} ${route.fullPath || route.path}${specOps.some((operation) => operation.operationId && operation.operationId === call.caller) ? `; OpenAPI operationId ${call.caller} also matches` : ''}`,
        confidence: confirmed ? 'high' : 'medium',
        methodCompatibility: exactMethod ? 'compatible' : route.method === 'ANY' ? 'unspecified_by_route' : 'incompatible',
        pathCompatibility: 'exact_normalized_template',
        frontendEvidence,
        backendEvidence,
        environmentConditions: route.environmentConditions || [],
        provenanceChain: [call.provenance, ...(route.prefixSources || []).map((item) => item.type), route.provenance],
        missingLinks,
      });
    } else {
      const methodPathCandidates = routePathIndex.get(endpointKey) || [];
      unresolved.push({ ...call, resolutionStatus: 'unresolved', candidates: methodPathCandidates.map((route) => ({ method: route.method, path: route.fullPath || route.path, framework: route.framework, targetPath: route.relativePath, targetLine: route.line })), reason: candidates.length > 1 ? 'Multiple backend route candidates match this method and endpoint.' : methodPathCandidates.length ? 'Endpoint matches a backend route, but the HTTP method is incompatible.' : 'No statically matching backend route was found.' });
    }
  }
  return {
    links,
    unresolved,
    routes,
    calls,
    backendCalls: callPartition.backendCalls,
    excludedCalls: callPartition.excludedCalls,
    unclassifiedCalls: callPartition.unclassifiedCalls,
    capabilities: {
      frontendCalls: calls.length,
      backendCalls: callPartition.backendCalls.length,
      excludedCalls: callPartition.excludedCalls.length,
      unclassifiedCalls: callPartition.unclassifiedCalls.length,
      frontendCallsTruncated: calls.length >= MAX_FRONTEND_API_CALLS,
      backendRoutes: routes.length,
      openApiOperations: openApi.length,
      linkedCount: links.length,
    },
  };
}
