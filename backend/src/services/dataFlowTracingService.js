import crypto from 'node:crypto';
import path from 'node:path';
import { resolveImportTarget } from './dependencyResolverService.js';
import { discoverPythonSourceRoots, resolvePythonImportTarget } from './pythonParserService.js';
import { resolveMountedRoutes } from './routeAnalysisService.js';

const MAX_TRAVERSAL_DEPTH = 10;
const MAX_PATHS = 5;
const MAX_ENTRYPOINTS = 6;
const HARD_MAX_TRAVERSAL_DEPTH = 50;
const HARD_MAX_PATHS = 50;
const HARD_MAX_ENTRYPOINTS = 50;

const STOP_WORDS = new Set([
  'trace',
  'the',
  'flow',
  'from',
  'to',
  'of',
  'in',
  'for',
  'and',
  'or',
  'how',
  'does',
  'work',
  'operation',
  'path',
  'data',
  'show',
  'me',
  'frontend',
  'backend',
  'database',
]);

const AXIOS_METHODS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options']);
const AXIOS_CLIENT_NAMES = new Set(['axios', 'api', 'apiclient', 'httpclient', 'client']);

const DB_MODEL_METHODS = new Set([
  'find',
  'findone',
  'findbyid',
  'findbyidandupdate',
  'findbyidanddelete',
  'findoneandupdate',
  'findoneanddelete',
  'create',
  'insertmany',
  'updateone',
  'updatemany',
  'deleteone',
  'deletemany',
  'save',
  'aggregate',
  'countdocuments',
  'findunique',
  'findmany',
  'findfirst',
  'query',
  'execute',
]);
const DATABASE_PACKAGES = new Set([
  '@mikro-orm/core',
  '@prisma/client',
  'better-sqlite3',
  'drizzle-orm',
  'knex',
  'mongodb',
  'mongoose',
  'mysql',
  'mysql2',
  'pg',
  'pg-promise',
  'sequelize',
  'sqlite3',
  'typeorm',
]);

function normalizeResultLimit(value, fallback, hardMax) {
  return Number.isInteger(value) && value > 0 ? Math.min(value, hardMax) : fallback;
}

function getAnalysisCompleteness(session) {
  return session?.analysis?.completeness || session?.completeness || {
    complete: false,
    status: 'unknown',
    reasons: ['analysis_completeness_unavailable'],
  };
}

function isDatabasePackage(binding) {
  const packageName = String(binding?.packageName || '').toLowerCase();
  return binding?.resolutionStatus === 'external' && (
    DATABASE_PACKAGES.has(packageName) ||
    packageName.startsWith('@prisma/client/') ||
    packageName.startsWith('@mikro-orm/') ||
    packageName.startsWith('drizzle-orm/')
  );
}

function tokenizeQuery(query) {
  return String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9_/.-]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

const EXPLICIT_TARGET_WORDS = new Set([
  ...STOP_WORDS,
  'a',
  'an',
  'can',
  'exact',
  'file',
  'function',
  'javascript',
  'language',
  'method',
  'package',
  'path',
  'please',
  'python',
  'repository',
  'source',
  'symbol',
  'target',
  'typescript',
  'unsupported',
  'where',
]);
const EXPLICIT_FILE_EXTENSIONS = new Set([
  'c',
  'cc',
  'cpp',
  'cs',
  'go',
  'h',
  'hpp',
  'java',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'md',
  'php',
  'py',
  'pyi',
  'rb',
  'rs',
  'sh',
  'sql',
  'ts',
  'tsx',
]);

function normalizeRelativePath(value) {
  const normalized = String(value || '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return null;
  if (normalized.split('/').some((segment) => segment === '..' || segment === '')) return null;
  return normalized;
}

function isExplicitSymbolToken(value) {
  const symbol = String(value || '').replace(/\s*\(\)$/, '');
  return (
    /[.$]/.test(symbol) ||
    symbol.includes('_') ||
    /[a-z][A-Z]/.test(symbol) ||
    /^[A-Z][a-z0-9]+[A-Z]/.test(symbol)
  );
}

function extractExplicitQueryTarget(query) {
  const rawQuery = String(query || '');
  let pathMatches = [...rawQuery.matchAll(/(?:[A-Za-z0-9_.@+~$-]+[\\/])+[A-Za-z0-9_.@+~$-]+\.[A-Za-z0-9]+/g)]
    .map((match) => ({ value: match[0], index: match.index }));

  if (pathMatches.length === 0) {
    pathMatches = [...rawQuery.matchAll(/\b[A-Za-z0-9_.@+~$-]+\.([A-Za-z0-9]+)\b/g)]
      .filter((match) => EXPLICIT_FILE_EXTENSIONS.has(match[1].toLowerCase()))
      .map((match) => ({ value: match[0], index: match.index }));
  }

  if (pathMatches.length > 1) {
    return { kind: 'ambiguous', requestedPaths: pathMatches.map((item) => item.value) };
  }

  const pathMatch = pathMatches[0] || null;
  let remaining = rawQuery;
  if (pathMatch) {
    remaining = `${rawQuery.slice(0, pathMatch.index)} ${rawQuery.slice(pathMatch.index + pathMatch.value.length)}`;
  }

  const candidates = [];
  const quotedPattern = /[`'"]([^`'"]+)[`'"]/g;
  for (const match of remaining.matchAll(quotedPattern)) {
    const value = match[1].trim().replace(/\s*\(\)$/, '');
    if (/^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/.test(value)) {
      candidates.push({ value, explicit: true });
    }
  }

  const identifierPattern = /[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*(?:\s*\(\))?/g;
  for (const match of remaining.matchAll(identifierPattern)) {
    const value = match[0].trim();
    const normalized = value.replace(/\s*\(\)$/, '');
    if (EXPLICIT_TARGET_WORDS.has(normalized.toLowerCase())) continue;
    if (isExplicitSymbolToken(value) || /\(\)$/.test(value)) {
      candidates.push({ value: normalized, explicit: true });
    } else if (pathMatch) {
      candidates.push({ value: normalized, explicit: false });
    }
  }

  const uniqueCandidates = [...new Map(candidates.map((item) => [item.value, item])).values()];
  const explicitSymbols = uniqueCandidates.filter((item) => item.explicit);
  const selectedCandidates = explicitSymbols.length > 0 ? explicitSymbols : uniqueCandidates;
  if (selectedCandidates.length > 1) {
    return {
      kind: 'ambiguous',
      requestedPath: pathMatch?.value || null,
      requestedSymbols: selectedCandidates.map((item) => item.value),
    };
  }

  const requestedSymbol = selectedCandidates[0]?.value || null;
  if (pathMatch) {
    return {
      kind: 'path',
      requestedPath: pathMatch.value,
      normalizedPath: normalizeRelativePath(pathMatch.value),
      requestedSymbol,
    };
  }
  return requestedSymbol && selectedCandidates[0]?.explicit
    ? { kind: 'symbol', requestedSymbol }
    : null;
}

function getDiscoveredFileEntry(session, requestedPath) {
  const entries = new Map();
  for (const file of session.discovery?.sourceInventory || []) {
    const relativePath = normalizeRelativePath(file.relativePath);
    if (relativePath) entries.set(relativePath, { ...file, relativePath, inSupportedManifest: false });
  }
  for (const file of session.discovery?.files || []) {
    const relativePath = normalizeRelativePath(file.relativePath);
    if (relativePath) {
      entries.set(relativePath, {
        ...entries.get(relativePath),
        ...file,
        relativePath,
        inSupportedManifest: true,
      });
    }
  }

  const normalizedPath = normalizeRelativePath(requestedPath);
  if (!normalizedPath) return { entry: null, ambiguous: false };
  if (entries.has(normalizedPath)) return { entry: entries.get(normalizedPath), ambiguous: false };

  const caseMatches = [...entries.values()].filter(
    (entry) => entry.relativePath.toLowerCase() === normalizedPath.toLowerCase()
  );
  if (caseMatches.length === 1) return { entry: caseMatches[0], ambiguous: false };
  if (caseMatches.length > 1) return { entry: null, ambiguous: true };

  if (!normalizedPath.includes('/')) {
    const basenameMatches = [...entries.values()].filter(
      (entry) => entry.relativePath.split('/').at(-1).toLowerCase() === normalizedPath.toLowerCase()
    );
    if (basenameMatches.length === 1) return { entry: basenameMatches[0], ambiguous: false };
    if (basenameMatches.length > 1) return { entry: null, ambiguous: true };
  }
  return { entry: null, ambiguous: false };
}

function emptyTrace(session, query, targetResolution, limitation, configuredLimits = {}) {
  const analysisCompleteness = getAnalysisCompleteness(session);
  const limits = {
    maxPaths: normalizeResultLimit(configuredLimits.maxPaths, MAX_PATHS, HARD_MAX_PATHS),
    maxCandidates: normalizeResultLimit(configuredLimits.maxCandidates, MAX_ENTRYPOINTS, HARD_MAX_ENTRYPOINTS),
    maxDepth: normalizeResultLimit(configuredLimits.maxDepth, MAX_TRAVERSAL_DEPTH, HARD_MAX_TRAVERSAL_DEPTH),
  };
  return {
    traceId: crypto.randomUUID(),
    repositoryId: session?.id || null,
    query,
    createdAt: new Date().toISOString(),
    disclaimer:
      'Static analysis trace based on AST and dependency resolution. Not guaranteed runtime execution.',
    paths: [],
    limitations: limitation ? [limitation] : [],
    analysisCompleteness,
    truncation: {
      truncated: false,
      complete: true,
      reasons: [],
      limits,
      returnedPaths: 0,
      completedPaths: 0,
      omittedPathBranches: 0,
      omittedCandidates: 0,
    },
    ...(targetResolution ? { targetResolution } : {}),
  };
}

function normalizeUrlPath(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('/')) {
    return trimmed.split('?')[0];
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.pathname;
  } catch {
    return null;
  }
}

function extractFetchMethod(secondArgText) {
  const text = String(secondArgText || '').trim();
  if (!text) return { method: 'GET', resolutionStatus: 'default', expression: null };

  const methodProperty = /\bmethod\s*:\s*([^,}\n]+)/i.exec(text);
  if (methodProperty) {
    const expression = methodProperty[1].trim();
    const literal = /^(['"`])(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\1$/i.exec(expression);
    if (literal) {
      return { method: literal[2].toUpperCase(), resolutionStatus: 'resolved', expression };
    }
    return { method: null, resolutionStatus: 'dynamic', expression };
  }

  if (/^\{[\s\S]*\bmethod\b[\s,}]/i.test(text) || text.includes('...')) {
    return { method: null, resolutionStatus: 'dynamic', expression: text };
  }
  if (text.startsWith('{') && text.endsWith('}')) {
    return { method: 'GET', resolutionStatus: 'default', expression: null };
  }
  return { method: null, resolutionStatus: 'dynamic', expression: text };
}

function detectApiCall(call, relativePath) {
  const args = call.rawArgs || [];

  // fetch(url, options)
  if (!call.objectName && call.methodName === 'fetch' && args.length > 0) {
    const urlLiteral = args[0].literalValue;
    const methodInfo = extractFetchMethod(args[1]?.text);
    const urlPath = normalizeUrlPath(urlLiteral);

    return {
      client: 'fetch',
      method: methodInfo.method,
      methodResolutionStatus: methodInfo.resolutionStatus,
      methodExpression: methodInfo.expression,
      rawUrl: urlLiteral,
      urlPath,
      resolved: Boolean(urlPath) && Boolean(methodInfo.method),
      resolutionStatus: methodInfo.resolutionStatus === 'dynamic' ? 'dynamic' : undefined,
      caller: call.caller,
      relativePath,
      line: call.line,
      endLine: call.endLine || call.line,
    };
  }

  // axios.post(url, ...) / apiClient.get(url, ...)
  if (call.objectName && call.methodName) {
    const objLower = call.objectName.toLowerCase();
    const methodLower = call.methodName.toLowerCase();

    if (AXIOS_CLIENT_NAMES.has(objLower) && AXIOS_METHODS.has(methodLower) && args.length > 0) {
      const urlLiteral = args[0].literalValue;
      const urlPath = normalizeUrlPath(urlLiteral);

      return {
        client: call.objectName,
        method: methodLower.toUpperCase(),
        methodResolutionStatus: 'resolved',
        rawUrl: urlLiteral,
        urlPath,
        resolved: Boolean(urlPath),
        caller: call.caller,
        relativePath,
        line: call.line,
        endLine: call.endLine || call.line,
      };
    }
  }

  return null;
}

function detectDatabaseCall(call, relativePath, context) {
  if (!call.objectName || !call.methodName) return null;
  const methodLower = call.methodName.toLowerCase();
  if (!DB_MODEL_METHODS.has(methodLower)) return null;
  const receiverEvidence = findDatabaseReceiverEvidence(relativePath, call.objectName, context, call.callerScope);
  if (receiverEvidence) {
    return {
      status: receiverEvidence.certainty,
      callee: call.callee,
      relativePath,
      line: call.line,
      evidence: receiverEvidence.evidence,
      reason: null,
    };
  }

  const hasSqlText = (call.rawArgs || []).some((argument) =>
    typeof argument.literalValue === 'string' &&
    /^\s*(?:SELECT|INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|TRUNCATE|WITH)\b/i.test(argument.literalValue)
  );
  if (hasSqlText && (methodLower === 'query' || methodLower === 'execute')) {
    return {
      status: 'inferred',
      callee: call.callee,
      relativePath,
      line: call.line,
      evidence: `SQL statement literal passed to ${call.callee}() at ${relativePath}:${call.line}; database receiver binding is not verified`,
      reason: null,
    };
  }

  return {
    status: 'unresolved',
    callee: call.callee,
    relativePath,
    line: call.line,
    evidence: `The method name ${call.methodName}() does not establish database semantics and no database receiver binding was verified at ${relativePath}:${call.line}`,
    reason: 'database_receiver_not_verified',
  };
}

function inferLayerType(relativePath, fnName) {
  const lower = relativePath.toLowerCase();
  if (lower.includes('controller')) return 'controller';
  if (lower.includes('service')) return 'service';
  if (lower.includes('route')) return 'api_route';
  if (lower.includes('api') || lower.includes('client')) return 'api_call';
  if (/\.(jsx|tsx)$/.test(lower)) return 'component';
  if (/handle|submit|click/i.test(fnName)) return 'event_handler';
  return 'function_call';
}

function buildImportLookup(parsedFile, discoveredFileSet, resolutionContext = null, pythonOptions = null) {
  const localBindings = new Map(); // localSymbolName -> { targetPath, importedName, line, source }
  const isPythonFile = parsedFile.extension === '.py' || parsedFile.extension === '.pyi';

  for (const imp of parsedFile.imports) {
    if (isPythonFile) {
      const namedBindings = imp.namedImportBindings?.length
        ? imp.namedImportBindings
        : (imp.namedImports || []).map((name) => ({ importedName: name, localName: name }));
      if (namedBindings.length > 0) {
        for (const named of namedBindings) {
          const resolved = resolvePythonImportTarget(
            parsedFile.relativePath,
            imp.source,
            discoveredFileSet,
            pythonOptions?.pythonSourceRoots || [],
            { namedImportBindings: [named] }
          );
          const targetPath = resolved.resolutionStatus === 'resolved'
            ? (resolved.targetPaths?.[0] || resolved.targetPath || null)
            : null;
          // If the resolved Python target is a submodule file (e.g. `from app import crud` -> `app/crud.py`)
          // or package `__init__.py` matching the imported name, expose it as a namespace binding so
          // member calls like `crud.authenticate()` resolve to exported functions in that module.
          const isSubmodule = Boolean(
            targetPath &&
            (path.posix.basename(targetPath, path.posix.extname(targetPath)) === named.importedName ||
              (path.posix.basename(targetPath) === '__init__.py' &&
                path.posix.basename(path.posix.dirname(targetPath)) === named.importedName))
          );
          localBindings.set(named.localName, {
            importedName: isSubmodule ? '*' : named.importedName,
            targetPath,
            resolutionStatus: resolved.resolutionStatus,
            packageName: resolved.resolutionStatus === 'external' ? resolved.packageName : null,
            resolutionReason: resolved.resolutionStatus === 'resolved'
              ? null
              : `Import "${imp.source}" could not be resolved (${resolved.resolutionStatus}).`,
            line: imp.line,
            source: imp.source,
          });
        }
        continue;
      }

      const resolved = resolvePythonImportTarget(
        parsedFile.relativePath,
        imp.source,
        discoveredFileSet,
        pythonOptions?.pythonSourceRoots || []
      );
      const bindingMetadata = {
        targetPath: resolved.resolutionStatus === 'resolved'
          ? (resolved.targetPaths?.[0] || resolved.targetPath || null)
          : null,
        resolutionStatus: resolved.resolutionStatus,
        packageName: resolved.resolutionStatus === 'external' ? resolved.packageName : null,
        resolutionReason: resolved.resolutionStatus === 'resolved'
          ? null
          : `Import "${imp.source}" could not be resolved (${resolved.resolutionStatus}).`,
        line: imp.line,
        source: imp.source,
      };
      if (imp.namespaceImport) {
        localBindings.set(imp.namespaceImport, {
          importedName: '*',
          ...bindingMetadata,
        });
      } else if (imp.defaultImport) {
        localBindings.set(imp.defaultImport, {
          importedName: '*',
          ...bindingMetadata,
        });
      }
      continue;
    }

    const resolved = resolveImportTarget(
      parsedFile.relativePath,
      imp.source,
      discoveredFileSet,
      resolutionContext
    );
    const bindingMetadata = {
      targetPath: resolved.resolutionStatus === 'resolved' ? resolved.targetPath : null,
      resolutionStatus: resolved.resolutionStatus,
      packageName: resolved.resolutionStatus === 'external' ? resolved.packageName : null,
      resolutionReason: resolved.resolutionStatus === 'resolved'
        ? null
        : `Import "${imp.source}" could not be resolved (${resolved.resolutionStatus}).`,
      line: imp.line,
      source: imp.source,
    };

    if (imp.defaultImport) {
      localBindings.set(imp.defaultImport, {
        importedName: 'default',
        ...bindingMetadata,
      });
    }
    if (imp.namespaceImport) {
      localBindings.set(imp.namespaceImport, {
        importedName: '*',
        ...bindingMetadata,
      });
    }
    const namedBindings = imp.namedImportBindings?.length
      ? imp.namedImportBindings
      : (imp.namedImports || []).map((name) => ({ importedName: name, localName: name }));
    for (const named of namedBindings) {
      localBindings.set(named.localName, {
        importedName: named.importedName,
        ...bindingMetadata,
      });
    }
  }

  return localBindings;
}

function localNamesForExport(parsedFile, exportedName) {
  if (exportedName === 'default') {
    if (parsedFile.defaultExportLocalName) return [parsedFile.defaultExportLocalName];
    const defaultFunction = (parsedFile.functions || []).filter((item) => item.isDefaultExport);
    if (defaultFunction.length === 1) return [defaultFunction[0].name];
    return [];
  }

  const localNames = [];
  for (const item of parsedFile.exports || []) {
    if (item.kind !== 'named') continue;
    if (item.name === exportedName) localNames.push(item.name);
    for (const binding of item.namedExportBindings || []) {
      if (binding.exportedName === exportedName) localNames.push(binding.localName);
    }
  }
  return [...new Set(localNames)];
}

function sameCallScope(left, right) {
  if (!left || !right) return false;
  if (left.kind !== right.kind) return false;
  if (left.kind === 'module') return true;
  return left.name === right.name && left.startLine === right.startLine &&
    (left.ownerName || null) === (right.ownerName || null) &&
    (left.ownerStartLine || null) === (right.ownerStartLine || null);
}

function isVisibleBindingScope(bindingScope, callerScope) {
  if (!bindingScope || !callerScope) return true;
  return bindingScope.kind === 'module' || sameCallScope(bindingScope, callerScope);
}

function findDatabaseReceiverEvidence(filePath, receiver, context, callerScope = null, visiting = new Set()) {
  const receiverParts = String(receiver || '').split('.').filter(Boolean);
  const receiverName = receiverParts[0];
  if (!receiverName) return null;
  const visitKey = `${filePath}:${receiverName}`;
  if (visiting.has(visitKey)) return null;
  const nextVisiting = new Set(visiting);
  nextVisiting.add(visitKey);

  const parsedFile = context.parsedByPath.get(filePath);
  const imports = context.importLookupByFile.get(filePath);
  if (!parsedFile || !imports) return null;

  const declaredInCallerScope = (parsedFile.declaredBindings || []).some(
    (item) => item.variableName === receiverName && sameCallScope(item.scope, callerScope)
  );
  const localBindings = [
    ...(parsedFile.constructedBindings || []),
    ...(parsedFile.assignedCallBindings || []),
  ].filter((item) => item.variableName === receiverName && isVisibleBindingScope(item.scope, callerScope));
  const scopeSpecificBindings = localBindings.filter((item) => sameCallScope(item.scope, callerScope));
  const visibleBindings = scopeSpecificBindings.length > 0 ? scopeSpecificBindings :
    localBindings.filter((item) => item.scope?.kind === 'module' || !item.scope);
  if (visibleBindings.length > 1) return null;
  const binding = visibleBindings[0];
  const constructor = binding && (parsedFile.constructedBindings || []).includes(binding) ? binding : null;
  if (constructor) {
    const constructorParts = constructor.constructorName.split('.');
    const localConstructorName = constructorParts[0];
    const constructorName = constructorParts.at(-1);
    const constructorBinding = imports.get(localConstructorName) || imports.get(constructorName);
    const importedConstructorName = constructorBinding?.importedName &&
      !['default', '*'].includes(constructorBinding.importedName)
      ? constructorBinding.importedName
      : constructorName;
    const allowedConstructors = new Set([
      'Client',
      'DataSource',
      'Database',
      'EntityManager',
      'MongoClient',
      'Pool',
      'PrismaClient',
      'Sequelize',
    ]);
    if (allowedConstructors.has(importedConstructorName) && isDatabasePackage(constructorBinding)) {
      return {
        certainty: 'confirmed',
        evidence: `${receiverName} is constructed from ${importedConstructorName} imported from ${constructorBinding.packageName} at ${filePath}:${constructor.line}`,
      };
    }
  }

  const assignedCall = binding && (parsedFile.assignedCallBindings || []).includes(binding) ? binding : null;
  if (assignedCall) {
    const directImportName = assignedCall.objectName || assignedCall.callee;
    const libraryBinding = imports.get(directImportName);
    const method = String(assignedCall.methodName || '').toLowerCase();
    const packageName = String(libraryBinding?.packageName || '').toLowerCase();
    const isModelFactory = isDatabasePackage(libraryBinding) && (
      (packageName === 'mongoose' && method === 'model') ||
      (packageName === 'sequelize' && method === 'define') ||
      (method === 'model' && packageName.includes('typeorm'))
    );
    const isDatabaseClientFactory = isDatabasePackage(libraryBinding) && (
      ['createclient', 'createconnection', 'createpool', 'knex'].includes(method) ||
      (!assignedCall.objectName && ['knex', 'createpool', 'createconnection'].includes(method))
    );
    if (isModelFactory || isDatabaseClientFactory) {
      return {
        certainty: 'confirmed',
        evidence: `${receiverName} is created by ${assignedCall.callee} from ${libraryBinding.packageName} at ${filePath}:${assignedCall.line}`,
      };
    }
  }

  if (declaredInCallerScope && !binding) return null;

  const importedBinding = imports.get(receiverName);
  if (importedBinding?.resolutionStatus !== 'resolved' || !importedBinding.targetPath) return null;
  const targetFile = context.parsedByPath.get(importedBinding.targetPath);
  if (!targetFile) return null;

  let exportedName = importedBinding.importedName;
  if (exportedName === '*') exportedName = receiverParts[1] || '';
  else if (importedBinding.importedName === 'default' && receiverParts.length > 1) {
    const defaultObjectBinding = (targetFile.defaultExportBindings || []).find(
      (item) => item.exportedName === receiverParts[1]
    );
    if (defaultObjectBinding) return findDatabaseReceiverEvidence(
      importedBinding.targetPath,
      defaultObjectBinding.localName,
      context,
      { kind: 'module', name: '<module>', startLine: 1 },
      nextVisiting
    );
  }

  const localNames = localNamesForExport(targetFile, exportedName);
  if (localNames.length !== 1) return null;
  return findDatabaseReceiverEvidence(
    importedBinding.targetPath,
    localNames[0],
    context,
    { kind: 'module', name: '<module>', startLine: 1 },
    nextVisiting
  );
}

function extractMountedPrefixes(parsedFiles, discoveredFileSet) {
  const prefixByRouteFile = new Map(); // targetPath -> prefix (e.g. '/api/auth')

  for (const pf of parsedFiles) {
    const imports = buildImportLookup(pf, discoveredFileSet);
    for (const call of pf.calls) {
      if (call.methodName === 'use' && call.rawArgs?.length >= 2) {
        const prefix = call.rawArgs[0].literalValue;
        const routerVar = call.rawArgs[1].text?.trim();
        if (typeof prefix === 'string' && prefix.startsWith('/') && routerVar && imports.get(routerVar)?.targetPath) {
          const binding = imports.get(routerVar);
          prefixByRouteFile.set(binding.targetPath, prefix.replace(/\/$/, ''));
        }
      }
    }
  }

  return prefixByRouteFile;
}

/**
 * Generates evidence-backed multi-hop data-flow traces from parsed ASTs.
 * Purely static analysis; never executes code or invents connections.
 */
export function traceRepositoryDataFlow(session, query, options = {}) {
  const maxPaths = normalizeResultLimit(options.maxPaths, MAX_PATHS, HARD_MAX_PATHS);
  const maxCandidates = normalizeResultLimit(options.maxCandidates, MAX_ENTRYPOINTS, HARD_MAX_ENTRYPOINTS);
  const maxDepth = normalizeResultLimit(options.maxDepth, MAX_TRAVERSAL_DEPTH, HARD_MAX_TRAVERSAL_DEPTH);
  const limits = { maxPaths, maxCandidates, maxDepth };
  const explicitTarget = extractExplicitQueryTarget(query);
  let exactFileTarget = null;

  if (explicitTarget?.kind === 'ambiguous') {
    const requestedPath = explicitTarget.requestedPath || explicitTarget.requestedPaths?.[0] || null;
    const requestedSymbol = explicitTarget.requestedSymbols?.join(', ') || null;
    const message = requestedPath
      ? 'The query identifies more than one possible symbol for ' + requestedPath + '; no trace was selected.'
      : 'The query identifies more than one explicit file or symbol; no trace was selected.';
    return emptyTrace(
      session,
      query,
      { status: 'unresolved', requestedPath, requestedSymbol, message },
      message,
      limits
    );
  }

  if (explicitTarget?.kind === 'path') {
    const { entry, ambiguous } = getDiscoveredFileEntry(session, explicitTarget.requestedPath);
    if (!entry) {
      const message = ambiguous
        ? 'Requested file path "' + explicitTarget.requestedPath + '" matches more than one discovered file.'
        : 'Requested file "' + explicitTarget.requestedPath + '" was not found in this repository\'s discovered file inventory.';
      return emptyTrace(
        session,
        query,
        {
          status: 'unresolved',
          requestedPath: explicitTarget.requestedPath,
          requestedSymbol: explicitTarget.requestedSymbol,
          message,
        },
        message,
        limits
      );
    }

    if (!entry.inSupportedManifest) {
      const status = entry.excludedReason ? 'unresolved' : 'unsupported';
      const reason = entry.excludedReason
        ? 'Requested file is excluded from analysis (' + entry.excludedReason + ').'
        : 'AST analysis does not support the ' + (entry.language || 'unknown') + ' language.';
      const message = reason + ' Requested file: ' + entry.relativePath + '.';
      return emptyTrace(
        session,
        query,
        {
          status,
          requestedPath: entry.relativePath,
          requestedSymbol: explicitTarget.requestedSymbol,
          language: entry.language || null,
          message,
        },
        message,
        limits
      );
    }

    const parsedFile = (session.parsedFiles || []).find(
      (file) => normalizeRelativePath(file.relativePath) === entry.relativePath
    );
    if (!parsedFile) {
      const message = 'Requested file ' + entry.relativePath + ' is in the supported inventory but has no successful AST parse result.';
      return emptyTrace(
        session,
        query,
        {
          status: 'unresolved',
          requestedPath: entry.relativePath,
          requestedSymbol: explicitTarget.requestedSymbol,
          language: entry.language || null,
          message,
        },
        message,
        limits
      );
    }

    exactFileTarget = {
      filePath: entry.relativePath,
      language: entry.language || null,
      requestedSymbol: explicitTarget.requestedSymbol,
    };
  }

  const parsedFiles = session.parsedFiles || [];
  const discoveredFileSet = new Set((session.discovery?.files || []).map((f) => f.relativePath));

  if (parsedFiles.length === 0) {
    const message = 'No analyzed JavaScript/TypeScript or Python files are available in this session.';
    return emptyTrace(
      session,
      query,
      explicitTarget?.kind === 'symbol'
        ? { status: 'unresolved', requestedSymbol: explicitTarget.requestedSymbol, message }
        : null,
      message,
      limits
    );
  }

  const fileMap = new Map(parsedFiles.map((pf) => [pf.relativePath, pf]));
  const nodeById = new Map((session.graph?.nodes || []).map((n) => [n.id, n]));
  const resolvedGraphCallsByLocation = new Map();
  for (const edge of session.graph?.edges || []) {
    if (edge.type !== 'CALLS' || edge.resolutionStatus !== 'resolved') continue;
    if (!edge.sourcePath || !edge.line || !edge.target) continue;
    const targetNode = nodeById.get(edge.target);
    if (!targetNode || targetNode.type !== 'function' || !targetNode.relativePath) continue;
    const key = `${edge.sourcePath}:${edge.line}`;
    if (!resolvedGraphCallsByLocation.has(key)) resolvedGraphCallsByLocation.set(key, []);
    resolvedGraphCallsByLocation.get(key).push({ edge, targetNode });
  }
  const importLookupByFile = new Map();
  const resolutionContext = session.resolutionContext || null;
  const pythonSourceRoots = discoverPythonSourceRoots(discoveredFileSet);
  const pythonOptions = { pythonSourceRoots };
  for (const pf of parsedFiles) {
    importLookupByFile.set(
      pf.relativePath,
      buildImportLookup(pf, discoveredFileSet, resolutionContext, pythonOptions)
    );
  }
  const databaseContext = { parsedByPath: fileMap, importLookupByFile };

  const allRoutes = Array.isArray(session.restApiLinks?.routes)
    ? session.restApiLinks.routes
    : resolveMountedRoutes(parsedFiles, discoveredFileSet, resolutionContext);
  const allApiCalls = [];
  const restCallsByLocation = new Map();
  const restLinksByLocation = new Map();
  for (const link of session.restApiLinks?.links || []) {
    restLinksByLocation.set(`${link.sourcePath}:${link.sourceLine}`, link);
  }
  for (const candidate of session.restApiLinks?.calls || []) {
    const key = `${candidate.sourcePath}:${candidate.sourceLine}`;
    if (!restCallsByLocation.has(key)) restCallsByLocation.set(key, {
      client: candidate.client,
      method: candidate.method,
      rawUrl: candidate.rawUrl,
      urlPath: candidate.endpoint,
      resolved: candidate.resolutionStatus !== 'dynamic',
      resolutionStatus: candidate.resolutionStatus,
      methodResolutionStatus: candidate.methodResolutionStatus || 'resolved',
      methodExpression: candidate.methodExpression || null,
      caller: candidate.caller,
      relativePath: candidate.sourcePath,
      line: candidate.sourceLine,
      endLine: candidate.sourceEndLine || candidate.sourceLine,
    });
  }
  const limitations = [];

  for (const pf of parsedFiles) {
    for (const call of pf.calls) {
      const apiCall = restCallsByLocation.get(`${pf.relativePath}:${call.line}`) || detectApiCall(call, pf.relativePath);
      if (apiCall) {
        allApiCalls.push(apiCall);
        const key = `${pf.relativePath}:${call.line}`;
        if (!restCallsByLocation.has(key)) restCallsByLocation.set(key, apiCall);
        if (!apiCall.resolved) {
          limitations.push(
            apiCall.methodResolutionStatus === 'dynamic'
              ? `Dynamic HTTP method at ${pf.relativePath}:${apiCall.line} (${apiCall.client}) cannot be statically resolved.`
              : apiCall.methodResolutionStatus === 'unsupported'
                ? `Unsupported HTTP method at ${pf.relativePath}:${apiCall.line} (${apiCall.client}) cannot be linked safely.`
              : `Dynamic API URL at ${pf.relativePath}:${apiCall.line} (${apiCall.client}) cannot be statically resolved.`
          );
        }
      }
    }
  }

  // Build symbol lookup per file
  const fnLookupByFile = new Map();
  for (const pf of parsedFiles) {
    const map = new Map();
    for (const fn of pf.functions) {
      if (!map.has(fn.name)) map.set(fn.name, []);
      map.get(fn.name).push(fn);
    }
    fnLookupByFile.set(pf.relativePath, map);
  }

  function uniqueDefinition(matches) {
    if (matches.length <= 1) return matches[0] || null;
    const implementations = matches.filter((fn) => fn.hasBody);
    return implementations.length === 1 ? implementations[0] : null;
  }

  function uniqueFunction(filePath, name) {
    const matches = fnLookupByFile.get(filePath)?.get(name) || [];
    return uniqueDefinition(matches);
  }

  function resolveReexportedSymbol(targetPath, exportedName, visiting = new Set()) {
    const visitKey = `${targetPath}\u0000${exportedName}`;
    if (visiting.has(visitKey)) return { filePath: null, localName: null, reason: 'Cyclic re-export.' };
    const nextVisiting = new Set(visiting);
    nextVisiting.add(visitKey);

    const targetFile = fileMap.get(targetPath);
    if (!targetFile) return { filePath: null, localName: null, reason: 'Imported module was not analyzed.' };

    const directNames = [];
    for (const item of targetFile.exports || []) {
      if (item.kind === 'named' && !item.isTypeOnly) {
        if (item.name === exportedName) directNames.push(item.name);
        for (const named of item.namedExportBindings || []) {
          if (named.exportedName === exportedName && !named.isTypeOnly) directNames.push(named.localName);
        }
        if ((item.namedExports || []).includes(exportedName)) directNames.push(exportedName);
      }
    }
    const uniqueDirect = [...new Set(directNames)];
    if (uniqueDirect.length === 1) {
      return { filePath: targetPath, localName: uniqueDirect[0], reason: null };
    }
    if (uniqueDirect.length > 1) {
      return { filePath: null, localName: null, reason: `Export "${exportedName}" is ambiguous in ${targetPath}.` };
    }

    const targetImports = importLookupByFile.get(targetPath);
    for (const item of targetFile.exports || []) {
      if (item.kind !== 'reexport' || item.isTypeOnly || !item.moduleSpecifier) continue;
      const matchingBinding = (item.namedExportBindings || []).find(
        (b) => b.exportedName === exportedName && !b.isTypeOnly
      );
      if (!matchingBinding && !(item.isStarReexport && exportedName !== 'default')) continue;
      const reexportRes = resolveImportTarget(
        targetPath,
        item.moduleSpecifier,
        discoveredFileSet,
        resolutionContext
      );
      if (reexportRes.resolutionStatus !== 'resolved' || !reexportRes.targetPath) continue;
      const nextName = matchingBinding ? matchingBinding.localName : exportedName;
      const nested = resolveReexportedSymbol(reexportRes.targetPath, nextName, nextVisiting);
      if (nested.filePath && nested.localName) return nested;
    }

    return { filePath: null, localName: null, reason: `Export "${exportedName}" was not found in ${targetPath}.` };
  }

  function findImportedClassMethod(binding, methodName) {
    if (!binding.targetPath || binding.resolutionStatus !== 'resolved') {
      return { fn: null, filePath: null, className: null, reason: binding.resolutionReason || 'Imported module could not be resolved.' };
    }
    const exportedName = binding.importedName === '*' ? null : binding.importedName;
    if (!exportedName || exportedName === 'default') {
      return { fn: null, filePath: null, className: null, reason: 'Unsupported class method binding.' };
    }
    const resolvedSym = resolveReexportedSymbol(binding.targetPath, exportedName);
    if (!resolvedSym.filePath || !resolvedSym.localName) {
      return { fn: null, filePath: null, className: null, reason: resolvedSym.reason };
    }
    const targetFile = fileMap.get(resolvedSym.filePath);
    const cls = (targetFile?.classes || []).find((c) => c.name === resolvedSym.localName);
    if (!cls) {
      return { fn: null, filePath: null, className: null, reason: `Symbol "${resolvedSym.localName}" is not a class with method "${methodName}".` };
    }
    const method = (cls.methods || []).find((m) => m.name === methodName);
    if (!method) {
      return { fn: null, filePath: null, className: null, reason: `Method "${methodName}" was not found on class "${cls.name}" in ${resolvedSym.filePath}.` };
    }
    return {
      fn: {
        name: `${cls.name}.${method.name}`,
        startLine: method.startLine,
        endLine: method.endLine,
        className: cls.name,
        methodName: method.name,
      },
      filePath: resolvedSym.filePath,
      className: cls.name,
      reason: null,
    };
  }

  const JS_FN_PROTOTYPE_METHODS = new Set(['bind', 'call', 'apply']);

  function findImportedFunction(binding, requestedName) {
    if (!binding.targetPath || binding.resolutionStatus !== 'resolved') {
      return { fn: null, reason: binding.resolutionReason || 'Imported module could not be resolved.' };
    }
    const targetFile = fileMap.get(binding.targetPath);
    if (!targetFile) return { fn: null, reason: 'Imported module was not analyzed.' };
    const exportedName = binding.importedName === '*' ? requestedName : binding.importedName;
    if (exportedName === 'default') {
      const defaultFunction = uniqueDefinition((targetFile.functions || []).filter((fn) => fn.isDefaultExport));
      if (defaultFunction) return { fn: defaultFunction, reason: null };
      const defaultBinding = (targetFile.exports || [])
        .flatMap((item) => item.kind === 'named' ? (item.namedExportBindings || []) : [])
        .find((item) => item.exportedName === 'default');
      if (defaultBinding) {
        const fn = uniqueFunction(binding.targetPath, defaultBinding.localName);
        if (fn) return { fn, reason: null };
      }
      const defaultExport = (targetFile.exports || []).find((item) => item.kind === 'default');
      const expressionName = defaultExport?.name?.match(/[A-Za-z_$][\w$]*\s*$/)?.[0]?.trim();
      const candidate = expressionName ? uniqueFunction(binding.targetPath, expressionName) : null;
      return candidate
        ? { fn: candidate, reason: null }
        : { fn: null, reason: 'Default export definition was not resolved.' };
    }

    const exportBindings = [];
    for (const item of targetFile.exports || []) {
      if (item.kind === 'named' && item.name === exportedName) {
        exportBindings.push(item.name);
      }
      if (item.kind === 'named') {
        for (const named of item.namedExportBindings || []) {
          if (named.exportedName === exportedName) exportBindings.push(named.localName);
        }
      }
      // Older parser results may only contain the unaliased namedExports field.
      if (item.kind === 'named' && (item.namedExports || []).includes(exportedName)) {
        exportBindings.push(exportedName);
      }
    }
    if (exportBindings.length === 0) {
      return { fn: null, reason: `Export "${exportedName}" was not found in ${binding.targetPath}.` };
    }
    const localNames = [...new Set(exportBindings)];
    if (localNames.length !== 1) {
      return { fn: null, reason: `Export "${exportedName}" is ambiguous in ${binding.targetPath}.` };
    }
    const fn = uniqueFunction(binding.targetPath, localNames[0]);
    return fn
      ? { fn, reason: null }
      : { fn: null, reason: `Export "${exportedName}" has no unique function definition in ${binding.targetPath}.` };
  }

  function unresolvedCallStep(callerFile, call, reason) {
    return {
      filePath: callerFile,
      symbolName: call.callee || call.methodName || '<unresolved call>',
      startLine: call.line,
      endLine: call.endLine || call.line,
      relationType: 'UNRESOLVED',
      confidence: 'low',
      evidence: `Unresolved call ${call.callee || call.methodName || '<unknown>'} at ${callerFile}:${call.line}: ${reason}`,
    };
  }

  // Helper to resolve a call target across files
  function resolveCallTarget(callerFile, call) {
    const callerPf = fileMap.get(callerFile);
    if (!callerPf) return null;

    if (callerPf.extension === '.py' || callerPf.extension === '.pyi') {
      const graphMatches = resolvedGraphCallsByLocation.get(`${callerFile}:${call.line}`) || [];
      const exactMatch = graphMatches.find(
        ({ targetNode }) =>
          targetNode.label === call.methodName || targetNode.label === call.callee
      );
      if (exactMatch) {
        return {
          filePath: exactMatch.targetNode.relativePath,
          symbolName: exactMatch.targetNode.label,
          startLine: exactMatch.targetNode.startLine,
          endLine: exactMatch.targetNode.endLine,
          relationType: 'DIRECT',
          confidence: 'high',
          evidence:
            exactMatch.edge.evidence ||
            `Resolved call ${call.callee || call.methodName}() at ${callerFile}:${call.line} -> ${exactMatch.targetNode.relativePath}:${exactMatch.targetNode.startLine}`,
        };
      }
    }

    const imports = importLookupByFile.get(callerFile);

    if (call.dynamicDispatch) {
      return unresolvedCallStep(callerFile, call, 'Computed member name is dynamic and cannot be resolved statically.');
    }

    // Case 1: Direct call fn(...)
    if (!call.objectName) {
      const localMatches = fnLookupByFile.get(callerFile)?.get(call.methodName) || [];
      const localFn = uniqueFunction(callerFile, call.methodName);
      if (localFn) {
        return {
          filePath: callerFile,
          symbolName: localFn.name,
          startLine: localFn.startLine,
          endLine: localFn.endLine,
          relationType: 'DIRECT',
          confidence: 'high',
          evidence: `Direct local call ${call.methodName}() at ${callerFile}:${call.line}`,
        };
      }
      if (localMatches.length > 1) {
        return unresolvedCallStep(callerFile, call, `Local symbol "${call.methodName}" has multiple definitions.`);
      }

      const binding = imports?.get(call.methodName);
      if (binding) {
        if (binding.resolutionStatus === 'external') return null;
        const result = findImportedFunction(binding, call.methodName);
        if (result.fn) {
          return {
            filePath: binding.targetPath,
            symbolName: result.fn.name,
            startLine: result.fn.startLine,
            endLine: result.fn.endLine,
            relationType: 'DIRECT',
            confidence: 'high',
            evidence: `Imported call ${call.methodName}() resolved to export "${binding.importedName}" in ${binding.targetPath}:${result.fn.startLine} via "${binding.source}" at ${callerFile}:${call.line}`,
          };
        }
        return unresolvedCallStep(callerFile, call, result.reason);
      }
      return null;
    }

    // Case 2: Member call obj.method(...)
    const binding = imports?.get(call.objectName);
    if (binding) {
      if (binding.resolutionStatus === 'external') return null;

      // Named import: handle either Function.prototype.{bind,call,apply} or a class/static method call
      // (e.g. ItemsService.createItem() re-exported through a barrel index.ts).
      if (binding.importedName && binding.importedName !== '*' && binding.importedName !== 'default') {
        if (JS_FN_PROTOTYPE_METHODS.has(call.methodName)) {
          const fnResult = findImportedFunction(binding, binding.importedName);
          if (fnResult.fn) {
            return {
              filePath: binding.targetPath,
              symbolName: fnResult.fn.name,
              startLine: fnResult.fn.startLine,
              endLine: fnResult.fn.endLine,
              relationType: 'DIRECT',
              confidence: 'high',
              evidence: `${call.callee}() references imported function "${binding.importedName}" via .${call.methodName}() in ${binding.targetPath}:${fnResult.fn.startLine}`,
            };
          }
        }

        const classMethod = findImportedClassMethod(binding, call.methodName);
        if (classMethod.fn) {
          return {
            filePath: classMethod.filePath,
            symbolName: classMethod.fn.name,
            startLine: classMethod.fn.startLine,
            endLine: classMethod.fn.endLine,
            relationType: 'DIRECT',
            confidence: 'high',
            evidence: `Member call ${call.callee}() resolved to ${classMethod.fn.name} in ${classMethod.filePath}:${classMethod.fn.startLine}`,
          };
        }

        return unresolvedCallStep(callerFile, call, classMethod.reason || `Member "${call.methodName}" could not be resolved on imported symbol "${binding.importedName}".`);
      }

      const result = findImportedFunction(binding, call.methodName);
      if (result.fn) {
        return {
          filePath: binding.targetPath,
          symbolName: result.fn.name,
          startLine: result.fn.startLine,
          endLine: result.fn.endLine,
          relationType: 'DIRECT',
          confidence: 'high',
          evidence: `Member call ${call.callee}() resolved to export "${call.methodName}" in ${binding.targetPath}:${result.fn.startLine}`,
        };
      }
      return unresolvedCallStep(callerFile, call, result.reason);
    }

    return null;
  }

  // Score candidate entrypoints matching the user's query
  const tokens = tokenizeQuery(query);
  const candidates = [];

  for (const pf of parsedFiles) {
    if (exactFileTarget && pf.relativePath !== exactFileTarget.filePath) continue;
    const componentKeys = new Set();
    for (const comp of pf.components) {
      componentKeys.add(`${comp.name}:${comp.startLine}`);
      const hay = `${pf.relativePath} ${comp.name}`.toLowerCase();
      const score = tokens.reduce((acc, t) => (hay.includes(t) ? acc + 3 : acc), 0);
      if (score > 0 || tokens.length === 0) {
        candidates.push({
          score: score + 2, // Slight preference for UI/API entrypoints
          filePath: pf.relativePath,
          symbolName: comp.name,
          startLine: comp.startLine,
          endLine: comp.endLine,
          operationType: 'component',
          evidence: `React component ${comp.name} in ${pf.relativePath}:${comp.startLine}`,
        });
      }
    }

    for (const fn of pf.functions) {
      // Avoid duplicate candidate rows for React components already indexed above
      if (componentKeys.has(`${fn.name}:${fn.startLine}`)) continue;
      const hay = `${pf.relativePath} ${fn.name}`.toLowerCase();
      const score = tokens.reduce((acc, t) => (hay.includes(t) ? acc + 2 : acc), 0);
      if (score > 0) {
        candidates.push({
          score,
          filePath: pf.relativePath,
          symbolName: fn.name,
          startLine: fn.startLine,
          endLine: fn.endLine,
          operationType: inferLayerType(pf.relativePath, fn.name),
          evidence: `Function ${fn.name} in ${pf.relativePath}:${fn.startLine}`,
        });
      }
    }
  }

  for (const route of allRoutes) {
    if (exactFileTarget && route.relativePath !== exactFileTarget.filePath) continue;
    const hay = `${route.relativePath} ${route.method} ${route.fullPath || ''} ${route.handlerName || ''}`.toLowerCase();
    const score = tokens.reduce((acc, t) => (hay.includes(t) ? acc + 3 : acc), 0);
    if (score > 0) {
      candidates.push({
        score,
        filePath: route.relativePath,
        symbolName: `${route.method} ${route.fullPath || '<dynamic>'}`,
        startLine: route.line,
        endLine: route.line,
        operationType: 'api_route',
        routeRef: route,
        evidence: `Express route ${route.method} ${route.fullPath || '<dynamic>'} at ${route.relativePath}:${route.line}`,
      });
    }
  }

  // A path-only query explicitly targets this file. Keep its scoped candidates
  // as valid one-step traces even when they have no outgoing calls.
  if (exactFileTarget) {
    for (const candidate of candidates) candidate.exactTarget = true;
  }

  candidates.sort((a, b) => b.score - a.score);
  const requestedSymbol =
    exactFileTarget?.requestedSymbol ||
    (explicitTarget?.kind === 'symbol' ? explicitTarget.requestedSymbol : null);
  let topCandidates = candidates.slice(0, maxCandidates);
  let candidateLimitHit = candidates.length > maxCandidates;
  let targetResolution = null;

  if (requestedSymbol) {
    const exactCandidates = [];
    const exactCandidateKeys = new Map();
    const requestedParts = requestedSymbol.split('.');

    for (const pf of parsedFiles) {
      if (exactFileTarget && pf.relativePath !== exactFileTarget.filePath) continue;
      const addExactCandidate = (candidate) => {
        const key = [candidate.filePath, candidate.symbolName, candidate.startLine].join(':');
        const existing = exactCandidateKeys.get(key);
        if (existing) {
          if (candidate.operationType === 'component') existing.operationType = 'component';
          return;
        }
        exactCandidateKeys.set(key, candidate);
        exactCandidates.push(candidate);
      };

      if (requestedParts.length === 1) {
        for (const fn of pf.functions || []) {
          if (fn.name !== requestedParts[0]) continue;
          addExactCandidate({
            score: Number.MAX_SAFE_INTEGER,
            filePath: pf.relativePath,
            symbolName: fn.name,
            startLine: fn.startLine,
            endLine: fn.endLine,
            operationType: inferLayerType(pf.relativePath, fn.name),
            exactTarget: true,
            evidence: 'Exact symbol ' + requestedSymbol + ' resolved in ' + pf.relativePath + ':' + fn.startLine,
          });
        }
        for (const component of pf.components || []) {
          if (component.name !== requestedParts[0]) continue;
          addExactCandidate({
            score: Number.MAX_SAFE_INTEGER,
            filePath: pf.relativePath,
            symbolName: component.name,
            startLine: component.startLine,
            endLine: component.endLine,
            operationType: 'component',
            exactTarget: true,
            evidence: 'Exact symbol ' + requestedSymbol + ' resolved in ' + pf.relativePath + ':' + component.startLine,
          });
        }
        for (const cls of pf.classes || []) {
          if (cls.name === requestedParts[0]) {
            addExactCandidate({
              score: Number.MAX_SAFE_INTEGER,
              filePath: pf.relativePath,
              symbolName: cls.name,
              startLine: cls.startLine,
              endLine: cls.endLine,
              operationType: inferLayerType(pf.relativePath, cls.name),
              exactTarget: true,
              evidence: 'Exact symbol ' + requestedSymbol + ' resolved in ' + pf.relativePath + ':' + cls.startLine,
            });
          }
          for (const method of cls.methods || []) {
            if (method.name !== requestedParts[0]) continue;
            addExactCandidate({
              score: Number.MAX_SAFE_INTEGER,
              filePath: pf.relativePath,
              symbolName: cls.name + '.' + method.name,
              startLine: method.startLine,
              endLine: method.endLine,
              operationType: inferLayerType(pf.relativePath, method.name),
              exactTarget: true,
              evidence: 'Exact method ' + method.name + ' on ' + cls.name + ' resolved in ' + pf.relativePath + ':' + method.startLine,
            });
          }
        }
      } else if (requestedParts.length === 2) {
        const [className, methodName] = requestedParts;
        for (const cls of pf.classes || []) {
          if (cls.name !== className) continue;
          for (const method of cls.methods || []) {
            if (method.name !== methodName) continue;
            addExactCandidate({
              score: Number.MAX_SAFE_INTEGER,
              filePath: pf.relativePath,
              symbolName: cls.name + '.' + method.name,
              startLine: method.startLine,
              endLine: method.endLine,
              operationType: inferLayerType(pf.relativePath, method.name),
              exactTarget: true,
              evidence: 'Exact method ' + requestedSymbol + ' resolved in ' + pf.relativePath + ':' + method.startLine,
            });
          }
        }
      }
    }

    if (exactCandidates.length === 0) {
      const requestedPath = exactFileTarget?.filePath || null;
      const message = requestedPath
        ? 'Exact symbol ' + requestedSymbol + ' was not found in ' + requestedPath + '.'
        : 'No unique analyzed definition was found for exact symbol ' + requestedSymbol + '.';
      return emptyTrace(
        session,
        query,
        {
          status: 'unresolved',
          requestedPath,
          requestedSymbol,
          ...(exactFileTarget?.language ? { language: exactFileTarget.language } : {}),
          message,
        },
        message,
        limits
      );
    }

    if (exactCandidates.length > 1) {
      const matchingFiles = [...new Set(exactCandidates.map((candidate) => candidate.filePath))];
      const message = 'Exact symbol ' + requestedSymbol + ' is ambiguous across analyzed definitions.';
      return emptyTrace(
        session,
        query,
        {
          status: 'unresolved',
          requestedPath: exactFileTarget?.filePath || null,
          requestedSymbol,
          matchingFiles,
          message,
        },
        message,
        limits
      );
    }

    const exactCandidate = exactCandidates[0];
    topCandidates = [exactCandidate];
    candidateLimitHit = false;
    const inventoryEntry = getDiscoveredFileEntry(session, exactCandidate.filePath).entry;
    targetResolution = {
      status: 'resolved',
      requestedPath: exactFileTarget?.filePath || exactCandidate.filePath,
      requestedSymbol,
      language: exactFileTarget?.language || inventoryEntry?.language || null,
      message: 'Exact symbol ' + requestedSymbol + ' resolved in ' + exactCandidate.filePath + ':' + exactCandidate.startLine + '.',
    };
  } else if (exactFileTarget) {
    if (topCandidates.length === 0) {
      const message = 'Requested file ' + exactFileTarget.filePath + ' was found, but no traceable symbol candidates were discovered in that file.';
      return emptyTrace(
        session,
        query,
        {
          status: 'unresolved',
          requestedPath: exactFileTarget.filePath,
          language: exactFileTarget.language,
          message,
        },
        message,
        limits
      );
    }
    targetResolution = {
      status: 'file_resolved',
      requestedPath: exactFileTarget.filePath,
      language: exactFileTarget.language,
      message: 'Trace candidates are restricted to requested file ' + exactFileTarget.filePath + '.',
    };
  }

  const completedPaths = [];
  const recordedPathKeys = new Set();
  const truncatedPathKeys = new Set();
  let pathLimitHit = false;
  let depthLimitHit = false;
  let omittedPathBranches = 0;
  const omittedCandidates = candidateLimitHit ? Math.max(0, candidates.length - topCandidates.length) : 0;

  function pathKey(steps) {
    return JSON.stringify(steps.map((step) => [
      step.filePath,
      step.symbolName,
      step.startLine,
      step.endLine,
      step.relationType,
      step.confidence,
      step.evidence,
    ]));
  }

  function recordPath(steps, { truncated = false } = {}) {
    const key = pathKey(steps);
    if (recordedPathKeys.has(key)) return false;
    if (completedPaths.length >= maxPaths) {
      pathLimitHit = true;
      omittedPathBranches += 1;
      return false;
    }
    recordedPathKeys.add(key);
    if (truncated) truncatedPathKeys.add(key);
    completedPaths.push(steps);
    return true;
  }

  function expandPath(currentSteps, visitedKeys, depth) {
    if (completedPaths.length >= maxPaths) {
      pathLimitHit = true;
      omittedPathBranches += 1;
      return;
    }

    const current = currentSteps[currentSteps.length - 1];
    if (depth >= maxDepth) {
      depthLimitHit = true;
      recordPath(currentSteps, { truncated: true });
      return;
    }

    let expanded = false;
    const pf = fileMap.get(current.filePath);

    // 1. If current step is a component, follow its JSX event handlers
    if (current.operationType === 'component' && pf) {
      for (const eh of pf.eventHandlers || []) {
        if (eh.component === current.symbolName) {
          const targetFn = uniqueFunction(pf.relativePath, eh.handlerName);
          if (targetFn) {
            const key = `${pf.relativePath}:${targetFn.name}:${targetFn.startLine}`;
            if (!visitedKeys.has(key)) {
              expanded = true;
              const nextVisited = new Set(visitedKeys);
              nextVisited.add(key);
              expandPath(
                [
                  ...currentSteps,
                  {
                    filePath: pf.relativePath,
                    symbolName: targetFn.name,
                    startLine: targetFn.startLine,
                    endLine: targetFn.endLine,
                    operationType: 'event_handler',
                    relationType: 'DIRECT',
                    confidence: 'high',
                    evidence: `JSX ${eh.event}={${eh.handlerName}} on <${eh.element}> at ${pf.relativePath}:${eh.line}`,
                  },
                ],
                nextVisited,
                depth + 1
              );
            }
          }
        }
      }
    }

    // 2. If current step is an Express route, follow its handler
    if (current.operationType === 'api_route' && current.routeRef && pf) {
      const handlerName = current.routeRef.handlerName;
      if (handlerName && handlerName !== '<inline>') {
        const fakeCall = handlerName.includes('.')
          ? {
              objectName: handlerName.split('.')[0],
              methodName: handlerName.split('.')[1],
              callee: handlerName,
              line: current.startLine,
            }
          : {
              objectName: null,
              methodName: handlerName,
              callee: handlerName,
              line: current.startLine,
            };

        const resolvedHandler = resolveCallTarget(pf.relativePath, fakeCall);
        if (resolvedHandler) {
          const key = `${resolvedHandler.filePath}:${resolvedHandler.symbolName}:${resolvedHandler.startLine}`;
          if (!visitedKeys.has(key)) {
            expanded = true;
            const nextVisited = new Set(visitedKeys);
            nextVisited.add(key);
            expandPath(
              [
                ...currentSteps,
                {
                  ...resolvedHandler,
                  operationType: inferLayerType(
                    resolvedHandler.filePath,
                    resolvedHandler.symbolName
                  ),
                },
              ],
              nextVisited,
              depth + 1
            );
          }
        }
      }
    }

    // 3. Follow function calls, API client calls, and DB operations inside current symbol.
    // Route handler functions inside files containing "route" in their path have
    // operationType === 'api_route' but no routeRef — still trace calls inside their body.
    if (
      pf &&
      !(current.operationType === 'api_route' && current.routeRef) &&
      current.operationType !== 'database_operation'
    ) {
      const callsInScope = pf.calls.filter((c) => {
        if (c.caller === current.symbolName) return true;
        // Include nested callback calls (e.g., React Query mutationFn arrow calling ItemsService.createItem)
        // when their enclosing callerScope matches the current component/function.
        if (
          c.caller === '<anonymous>' &&
          c.callerScope &&
          c.callerScope.name === current.symbolName &&
          c.callerScope.startLine === current.startLine
        ) {
          return true;
        }
        return false;
      });

      for (const call of callsInScope) {
        // 3a. API client call (fetch / axios)
        const apiCall = restCallsByLocation.get(`${pf.relativePath}:${call.line}`) || detectApiCall(call, pf.relativePath);
        if (apiCall) {
          const apiKey = `api:${pf.relativePath}:${apiCall.line}`;
          if (!visitedKeys.has(apiKey)) {
            expanded = true;
            const nextVisited = new Set(visitedKeys);
            nextVisited.add(apiKey);

            const apiStep = {
              filePath: pf.relativePath,
              symbolName: `${apiCall.method || '<dynamic method>'} ${apiCall.urlPath || '<dynamic>'}`,
              startLine: apiCall.line,
              endLine: apiCall.endLine || call.endLine || apiCall.line,
              operationType: 'api_call',
              relationType: !apiCall.resolved ? 'UNRESOLVED' : apiCall.resolutionStatus === 'partial' ? 'INFERRED' : 'DIRECT',
              confidence: !apiCall.resolved ? 'low' : apiCall.resolutionStatus === 'partial' ? 'medium' : 'high',
              evidence: apiCall.resolved
                ? `${apiCall.client} ${apiCall.method} "${apiCall.urlPath}" at ${pf.relativePath}:${apiCall.line}`
                : apiCall.methodResolutionStatus === 'dynamic'
                  ? `${apiCall.client} call has unresolved dynamic HTTP method${apiCall.methodExpression ? ` (${apiCall.methodExpression})` : ''} at ${pf.relativePath}:${apiCall.line}`
                  : apiCall.methodResolutionStatus === 'unsupported'
                    ? `${apiCall.client} call uses unsupported HTTP method${apiCall.methodExpression ? ` (${apiCall.methodExpression})` : ''} at ${pf.relativePath}:${apiCall.line}`
                  : `${apiCall.client} call with dynamic URL at ${pf.relativePath}:${apiCall.line}`,
            };

            if (apiCall.resolved) {
              const restLink = restLinksByLocation.get(`${pf.relativePath}:${apiCall.line}`);
              const candidateRoutes = allRoutes.filter(
                (r) =>
                  r.method === apiCall.method &&
                  (r.fullPath === apiCall.urlPath || r.path === apiCall.urlPath)
              );
              const matchingRoute = restLink
                ? allRoutes.find((route) => route.relativePath === restLink.targetPath && route.line === restLink.targetLine)
                : candidateRoutes.length === 1 ? candidateRoutes[0] : null;

              if (matchingRoute) {
                const isExact = restLink?.resolutionStatus === 'confirmed' ||
                  (!restLink && matchingRoute.fullPath === apiCall.urlPath);
                const routeKey = `route:${matchingRoute.relativePath}:${matchingRoute.line}`;
                if (!nextVisited.has(routeKey)) {
                  nextVisited.add(routeKey);
                  expandPath(
                    [
                      ...currentSteps,
                      apiStep,
                      {
                        filePath: matchingRoute.relativePath,
                        symbolName: `${matchingRoute.method} ${matchingRoute.fullPath || matchingRoute.path}`,
                        startLine: matchingRoute.line,
                        endLine: matchingRoute.line,
                        operationType: 'api_route',
                        routeRef: matchingRoute,
                        relationType: isExact ? 'DIRECT' : 'INFERRED',
                        confidence: isExact ? 'high' : 'medium',
                        evidence: isExact
                          ? `Matched ${matchingRoute.framework || 'Express'} route ${matchingRoute.method} ${matchingRoute.fullPath || matchingRoute.path} at ${matchingRoute.relativePath}:${matchingRoute.line}`
                          : `Inferred ${matchingRoute.framework || 'Express'} route match ${matchingRoute.method} ${matchingRoute.fullPath || matchingRoute.path} at ${matchingRoute.relativePath}:${matchingRoute.line}`,
                      },
                    ],
                    nextVisited,
                    depth + 2
                  );
                  continue;
                }
              }
            }

            // Unmatched or dynamic API call terminates this branch honestly
            recordPath([...currentSteps, apiStep]);
            continue;
          }
        }

        // 3b. Database operation
        const dbCall = detectDatabaseCall(call, pf.relativePath, databaseContext);
        if (dbCall?.status === 'confirmed' || dbCall?.status === 'inferred') {
          const dbKey = `db:${pf.relativePath}:${dbCall.callee}:${dbCall.line}`;
          if (!visitedKeys.has(dbKey)) {
            expanded = true;
            const nextSteps = [
              ...currentSteps,
              {
                filePath: pf.relativePath,
                symbolName: dbCall.callee,
                startLine: dbCall.line,
                endLine: dbCall.line,
                operationType: 'database_operation',
                relationType: dbCall.status === 'confirmed' ? 'DIRECT' : 'INFERRED',
                confidence: dbCall.status === 'confirmed' ? 'high' : 'medium',
                evidence: dbCall.evidence,
              },
            ];
            recordPath(nextSteps);
            continue;
          }
        }

        // 3c. Cross-file or local function call
        const resolvedCall = resolveCallTarget(pf.relativePath, call);
        if (resolvedCall) {
          if (resolvedCall.relationType === 'UNRESOLVED') {
            expanded = true;
            recordPath([...currentSteps, resolvedCall]);
            continue;
          }
          const key = `${resolvedCall.filePath}:${resolvedCall.symbolName}:${resolvedCall.startLine}`;
          if (!visitedKeys.has(key)) {
            expanded = true;
            const nextVisited = new Set(visitedKeys);
            nextVisited.add(key);
            expandPath(
              [
                ...currentSteps,
                {
                  ...resolvedCall,
                  operationType: inferLayerType(
                    resolvedCall.filePath,
                    resolvedCall.symbolName
                  ),
                },
              ],
              nextVisited,
              depth + 1
            );
          }
        }

        if (dbCall?.status === 'unresolved' && !resolvedCall) {
          expanded = true;
          limitations.push(`Database semantics unresolved for ${call.callee} at ${pf.relativePath}:${call.line}; no database receiver binding was verified.`);
          recordPath([
            ...currentSteps,
            unresolvedCallStep(pf.relativePath, call, dbCall.evidence),
          ]);
        }
      }
    }

    if (!expanded && (currentSteps.length > 1 || current.exactTarget)) {
      recordPath(currentSteps);
    }
  }

  for (let candidateIndex = 0; candidateIndex < topCandidates.length; candidateIndex += 1) {
    const cand = topCandidates[candidateIndex];
    if (completedPaths.length >= maxPaths) {
      pathLimitHit = true;
      omittedPathBranches += topCandidates.length - candidateIndex;
      break;
    }
    const startKey = `${cand.filePath}:${cand.symbolName}:${cand.startLine}`;
    expandPath(
      [
        {
          filePath: cand.filePath,
          symbolName: cand.symbolName,
          startLine: cand.startLine,
          endLine: cand.endLine,
          operationType: cand.operationType,
          routeRef: cand.routeRef,
          exactTarget: cand.exactTarget || false,
          relationType: 'DIRECT',
          confidence: 'high',
          evidence: cand.evidence,
        },
      ],
      new Set([startKey]),
      1
    );
  }

  // Deduplicate and assign stable step IDs (prefer longest end-to-end paths first)
  completedPaths.sort((a, b) => b.length - a.length);
  const traceId = crypto.randomUUID();
  const formattedPaths = completedPaths.map((steps, pathIdx) => ({
    pathId: `path-${pathIdx + 1}`,
    stepCount: steps.length,
    complete: !truncatedPathKeys.has(pathKey(steps)),
    truncated: truncatedPathKeys.has(pathKey(steps)),
    steps: steps.map((s, stepIdx) => ({
      id: `step:${traceId}:${pathIdx}:${stepIdx}:${s.filePath}:${s.symbolName}:${s.startLine}`,
      filePath: s.filePath,
      symbolName: s.symbolName,
      startLine: s.startLine,
      endLine: s.endLine,
      operationType: s.operationType,
      relationType: s.relationType,
      confidence: s.confidence,
      evidence: s.evidence,
    })),
  }));

  const truncationReasons = [];
  if (pathLimitHit) truncationReasons.push('max_paths');
  if (candidateLimitHit) truncationReasons.push('max_candidates');
  if (depthLimitHit) truncationReasons.push('max_depth');

  return {
    traceId,
    repositoryId: session.id || null,
    query,
    createdAt: new Date().toISOString(),
    disclaimer:
      'Static analysis trace based on AST and dependency resolution. Not guaranteed runtime execution.',
    paths: formattedPaths,
    limitations: Array.from(new Set(limitations)),
    analysisCompleteness: getAnalysisCompleteness(session),
    truncation: {
      truncated: truncationReasons.length > 0,
      complete: truncationReasons.length === 0,
      reasons: truncationReasons,
      limits,
      returnedPaths: formattedPaths.length,
      completedPaths: completedPaths.length - truncatedPathKeys.size,
      omittedPathBranches,
      omittedCandidates,
    },
    ...(targetResolution ? { targetResolution } : {}),
  };
}
