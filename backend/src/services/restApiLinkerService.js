import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveMountedRoutes } from './routeAnalysisService.js';
import { discoverPythonSourceRoots, resolvePythonImportTarget } from './pythonParserService.js';

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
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

function readRequestConfig(text) {
  const method = /\bmethod\s*:\s*(['"])(GET|POST|PUT|PATCH|DELETE)\1/i.exec(text);
  const url = /\burl\s*:\s*(['"])([^'"\r\n]*)\1/.exec(text);
  return { method: method?.[2]?.toUpperCase() || null, url: url?.[2] || null };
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

/** Extracts static browser-side REST calls from the existing ts-morph call records. */
export function extractFrontendApiCalls(parsedFiles, sourceContents = new Map()) {
  const calls = [];
  for (const pf of parsedFiles || []) {
    if (calls.length >= MAX_FRONTEND_API_CALLS) break;
    if (!JS_TS_EXTENSIONS.has(pf.extension)) continue;
    const content = sourceContents.get(pf.relativePath) || '';
    const constants = staticConstants(content);
    const axiosBases = new Map();
    const createRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*axios\.create\s*\(\s*\{([\s\S]{0,1200}?)\}\s*\)/g;
    let created;
    while ((created = createRe.exec(content)) !== null) {
      const base = /\bbaseURL\s*:\s*(?:(['"])([^'"\r\n]*)\1|([A-Za-z_$][\w$]*))/.exec(created[2]);
      const value = base?.[2] ?? (base?.[3] ? constants.get(base[3]) : null);
      if (typeof value === 'string') axiosBases.set(created[1], value);
    }

    for (const call of pf.calls || []) {
      if (calls.length >= MAX_FRONTEND_API_CALLS) break;
      const args = call.rawArgs || [];
      let method = null;
      let rawUrl = null;
      let client = null;
      let baseUrl = null;
      const objectName = call.objectName || '';
      const methodName = String(call.methodName || '').toLowerCase();
      if (!objectName && methodName === 'fetch' && args.length) {
        client = 'fetch';
        rawUrl = literalArg(args[0]) ?? args[0]?.text;
        method = readRequestConfig(args[1]?.text || '').method || 'GET';
      } else if (!objectName && methodName === 'axios' && args.length) {
        client = 'axios';
        const config = readRequestConfig(args[0]?.text || '');
        method = config.method;
        rawUrl = config.url;
      } else if (objectName && HTTP_METHODS.has(methodName.toUpperCase()) &&
          /(axios|api|client|http|request|service)/i.test(objectName) && args.length) {
        client = objectName;
        method = methodName.toUpperCase();
        rawUrl = literalArg(args[0]) ?? args[0]?.text;
        baseUrl = axiosBases.get(objectName) || null;
      } else if (objectName && methodName === 'request' &&
          /(axios|api|client|http|request|service)/i.test(objectName) && args.length) {
        client = objectName;
        const config = readRequestConfig(args[0]?.text || '');
        method = config.method;
        rawUrl = config.url;
        baseUrl = axiosBases.get(objectName) || null;
      }
      if (!method || !HTTP_METHODS.has(method)) continue;

      const resolved = composeFrontendUrl(rawUrl, baseUrl, constants);
      calls.push({
        id: `api-call:${pf.relativePath}:${call.line}:${method}`,
        method,
        endpoint: resolved.endpoint,
        rawUrl: typeof rawUrl === 'string' ? rawUrl.slice(0, 500) : null,
        sourcePath: pf.relativePath,
        sourceLine: call.line,
        sourceEndLine: call.endLine || call.line,
        caller: call.caller || null,
        client,
        baseUrl,
        resolutionStatus: resolved.dynamic ? 'dynamic' : resolved.originUnverified ? 'partial' : 'resolved',
        originUnverified: Boolean(resolved.originUnverified),
        provenance: `static_${client}_call`,
        requestConfig: method === 'GET' ? null : { method },
      });
    }
  }
  return calls;
}

function lineAt(content, offset) { return content.slice(0, offset).split('\n').length; }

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
  for (const pf of parsedFiles) {
    if (!PYTHON_EXTENSIONS.has(pf.extension)) continue;
    const content = contents.get(pf.relativePath) || '';
    if (!/\b(?:FastAPI|APIRouter)\s*\(/.test(content)) continue;
    const routes = [];
    const fastApiObjects = new Set();
    let m;
    const appRe = /\b([A-Za-z_]\w*)\s*=\s*FastAPI\s*\(/g;
    while ((m = appRe.exec(content)) !== null) fastApiObjects.add(m[1]);
    const prefixRe = /\b([A-Za-z_]\w*)\s*=\s*APIRouter\s*\(([^)]*)\)/g;
    while ((m = prefixRe.exec(content)) !== null) {
      fastApiObjects.add(m[1]);
      const prefix = /\bprefix\s*=\s*(['"])([^'"]*)\1/.exec(m[2]);
      const declaresPrefix = /\bprefix\s*=/.test(m[2]);
      routerPrefix.set(`${pf.relativePath}:${m[1]}`, {
        value: prefix?.[2] || '',
        dynamic: declaresPrefix && !prefix,
      });
    }
    const importRe = /^\s*from\s+([\w.]+)\s+import\s+([^#\r\n]+)/gm;
    while ((m = importRe.exec(content)) !== null) {
      const target = resolvePythonImportTarget(pf.relativePath, m[1], discoveredFileSet, sourceRoots);
      if (target.resolutionStatus !== 'resolved') continue;
      for (const item of m[2].split(',')) {
        const binding = /^\s*([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?\s*$/.exec(item);
        if (binding) importBindings.set(`${pf.relativePath}:${binding[2] || binding[1]}`, target.targetPath);
      }
    }
    const decoratorRe = /@([A-Za-z_]\w*)\.(get|post|put|patch|delete)\s*\(\s*(['"])([^'"]+)\3([^)]*)\)\s*\r?\n\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/g;
    while ((m = decoratorRe.exec(content)) !== null) {
      if (!fastApiObjects.has(m[1])) continue;
      const handler = pf.functions.find((fn) => fn.name === m[6]);
      routes.push({
        method: m[2].toUpperCase(), path: m[4], localPath: m[4], handlerName: m[6],
        objectName: m[1], framework: 'fastapi', relativePath: pf.relativePath,
        line: lineAt(content, m.index), lineEnd: handler?.endLine || lineAt(content, m.index) + 1,
        resolutionStatus: 'resolved', mountChain: [],
      });
    }
    local.set(pf.relativePath, routes);

    const includeRe = /\b([A-Za-z_]\w*)\.include_router\s*\(\s*([A-Za-z_]\w*)([^)]*)\)/g;
    while ((m = includeRe.exec(content)) !== null) {
      const childPath = importBindings.get(`${pf.relativePath}:${m[2]}`);
      const prefix = /\bprefix\s*=\s*(['"])([^'"]*)\1/.exec(m[3]);
      const declaresPrefix = /\bprefix\s*=/.test(m[3]);
      if (childPath) mountEdges.push({ parent: pf.relativePath, child: childPath, prefix: prefix?.[2] || '', dynamic: declaresPrefix && !prefix, line: lineAt(content, m.index) });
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
      output.push({ ...route, path: fullPath, fullPath, prefix: joinPath(outerPrefix, localPrefix.value) === '/' ? '' : joinPath(outerPrefix, localPrefix.value), resolutionStatus: uncertainPrefix ? 'partial' : 'resolved', mountChain: chain, provenance: 'fastapi_router_prefix_composition' });
    }
    for (const edge of edges) walk(edge.child, joinPath(outerPrefix, edge.prefix), [...chain, { parentPath: edge.parent, line: edge.line, prefix: edge.dynamic ? '<dynamic>' : edge.prefix, dynamic: edge.dynamic }], nextVisiting, depth + 1);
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
export async function buildRestApiLinks({ parsedFiles = [], rootDir, discoveredFileSet = new Set(), resolutionContext = null, sourceContents = new Map(), routeAdapters = REST_BACKEND_ROUTE_ADAPTERS } = {}) {
  const calls = extractFrontendApiCalls(parsedFiles, sourceContents);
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
      unresolved.push({ ...call, resolutionStatus: 'unresolved', reason: 'Frontend endpoint is dynamic or incomplete.' });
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
      const confirmed = exactMethod && exactStaticPath && call.resolutionStatus === 'resolved';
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
        missingLinks: call.originUnverified ? ['Static URL origin could not be verified against this repository backend.'] : [],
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
    capabilities: {
      frontendCalls: calls.length,
      frontendCallsTruncated: calls.length >= MAX_FRONTEND_API_CALLS,
      backendRoutes: routes.length,
      openApiOperations: openApi.length,
      linkedCount: links.length,
    },
  };
}
