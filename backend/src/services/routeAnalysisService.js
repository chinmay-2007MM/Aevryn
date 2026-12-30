import { resolveImportTarget } from './dependencyResolverService.js';

const EXPRESS_HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'delete',
  'patch',
  'options',
  'head',
  'all',
]);

const EXPRESS_TARGET_HINT = /(app|router|route|server)$/i;

function joinRoutePaths(prefix, localPath) {
  const cleanPrefix = typeof prefix === 'string' ? prefix.replace(/\/+$/, '') : '';
  const cleanLocal = typeof localPath === 'string' ? localPath.trim() : '';

  if (!cleanLocal || cleanLocal === '/') {
    return cleanPrefix || '/';
  }
  const normalizedLocal = cleanLocal.startsWith('/') ? cleanLocal : `/${cleanLocal}`;
  const combined = `${cleanPrefix}${normalizedLocal}`.replace(/\/+/g, '/');
  return combined.length > 1 ? combined.replace(/\/+$/, '') : combined;
}

/**
 * Extracts statically identifiable Express-style API routes from parsed AST call expressions.
 * Marks dynamically constructed route paths as unresolved instead of inventing paths.
 */
export function extractRoutesFromParsedFile(parsedFile) {
  if (!parsedFile || !parsedFile.ok) {
    return [];
  }

  const routes = [];

  for (const call of parsedFile.calls) {
    if (!call.objectName || !call.methodName) {
      continue;
    }

    const method = call.methodName.toLowerCase();
    if (!EXPRESS_HTTP_METHODS.has(method)) {
      continue;
    }

    if (!EXPRESS_TARGET_HINT.test(call.objectName)) {
      continue;
    }

    const args = call.rawArgs || [];
    if (args.length === 0) {
      continue;
    }

    const firstArg = args[0];
    const lastArg = args[args.length - 1];

    const routePath = firstArg.literalValue;
    const isResolved = typeof routePath === 'string' && routePath.length > 0;

    let handlerName = null;
    if (args.length >= 2 && lastArg?.text) {
      const trimmed = lastArg.text.trim();
      if (/^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(trimmed)) {
        handlerName = trimmed;
      } else {
        handlerName = '<inline>';
      }
    }

    routes.push({
      method: method.toUpperCase(),
      path: isResolved ? routePath : null,
      handlerName,
      objectName: call.objectName,
      relativePath: parsedFile.relativePath,
      line: call.line,
      lineEnd: call.endLine || call.line,
      ownerFunction: call.caller || '<module>',
      resolutionStatus: isResolved ? 'resolved' : 'unresolved',
    });
  }

  return routes;
}

function buildFileImportBindings(parsedFile, discoveredFileSet, resolutionContext) {
  const bindings = new Map();
  for (const imp of parsedFile.imports || []) {
    const resolved = resolveImportTarget(
      parsedFile.relativePath,
      imp.source,
      discoveredFileSet,
      resolutionContext
    );
    if (resolved.resolutionStatus !== 'resolved' || !resolved.targetPath) continue;
    if (imp.defaultImport) {
      bindings.set(imp.defaultImport, { targetPath: resolved.targetPath, importedName: 'default' });
    }
    const namedBindings = imp.namedImportBindings?.length
      ? imp.namedImportBindings
      : (imp.namedImports || []).map((name) => ({ importedName: name, localName: name }));
    for (const binding of namedBindings) {
      if (binding.localName) bindings.set(binding.localName, {
        targetPath: resolved.targetPath,
        importedName: binding.importedName,
      });
    }
  }
  return bindings;
}

/**
 * Resolves effective Express API paths across single, nested, and multi-mounted routers.
 * Distinguishes real router mounts from arbitrary middleware, prevents cycles, and deduplicates.
 */
export function resolveMountedRoutes(
  parsedFiles,
  discoveredFileSet,
  resolutionContext = null
) {
  const routesByScope = new Map();
  const routersByScope = new Map();
  const importsByFile = new Map();
  const scopeKey = (filePath, functionName = '<module>', routerName = '<module>') =>
    `${filePath}::${functionName || '<module>'}::${routerName || '<module>'}`;

  for (const pf of parsedFiles) {
    if (!pf?.ok) continue;
    for (const route of extractRoutesFromParsedFile(pf)) {
      const key = scopeKey(pf.relativePath, route.ownerFunction, route.objectName);
      if (!routesByScope.has(key)) routesByScope.set(key, []);
      routesByScope.get(key).push(route);
    }
    for (const routerVar of pf.routerVariables || []) {
      const key = scopeKey(pf.relativePath, routerVar.ownerFunction, routerVar.name);
      routersByScope.set(key, routerVar);
    }
    importsByFile.set(pf.relativePath, buildFileImportBindings(pf, discoveredFileSet, resolutionContext));
  }

  const mountsByParent = new Map();
  const addMount = (parentScope, mount) => {
    if (!mountsByParent.has(parentScope)) mountsByParent.set(parentScope, []);
    mountsByParent.get(parentScope).push(mount);
  };

  function exportedRouterScope(targetParsed, importedName) {
    if (!targetParsed) return null;
    let routerName = importedName;
    if (importedName === 'default') {
      routerName = targetParsed.exports?.find((item) => item.kind === 'default')?.name || null;
    }
    let routerVar = targetParsed.routerVariables?.find((item) =>
      item.ownerFunction === '<module>' && routerName && item.name === routerName
    );
    if (!routerVar && importedName === 'default') {
      const moduleRouters = (targetParsed.routerVariables || []).filter((item) => item.ownerFunction === '<module>' && item.kind === 'router');
      if (moduleRouters.length === 1) routerVar = moduleRouters[0];
    }
    return routerVar ? scopeKey(targetParsed.relativePath, routerVar.ownerFunction, routerVar.name) : null;
  }

  function factoryRouterScope(targetParsed, factoryName) {
    const returnedRouter = targetParsed?.routerReturns?.find((item) =>
      item.functionName === factoryName &&
      targetParsed.routerVariables?.some((router) =>
        router.ownerFunction === factoryName && router.name === item.variableName && router.kind === 'router'
      )
    );
    return returnedRouter
      ? scopeKey(targetParsed.relativePath, factoryName, returnedRouter.variableName)
      : null;
  }

  for (const pf of parsedFiles) {
    if (!pf?.ok) continue;
    const imports = importsByFile.get(pf.relativePath);
    const localRouterScopes = new Map();
    for (const routerVar of pf.routerVariables || []) {
      const owner = routerVar.ownerFunction || '<module>';
      localRouterScopes.set(`${owner}:${routerVar.name}`, scopeKey(pf.relativePath, owner, routerVar.name));
    }

    for (const call of pf.calls || []) {
      if (call.methodName !== 'use' || !call.objectName) continue;
      const parentFunction = call.caller || '<module>';
      const parentScope = scopeKey(pf.relativePath, parentFunction, call.objectName);
      const isLocalRouter = localRouterScopes.has(`${parentFunction}:${call.objectName}`);
      if (!EXPRESS_TARGET_HINT.test(call.objectName) && !isLocalRouter) continue;

      const args = call.rawArgs || [];
      if (args.length < 2) continue;
      const prefixArg = args[0];
      const prefixLiteral = typeof prefixArg?.literalValue === 'string' && prefixArg.literalValue.startsWith('/')
        ? prefixArg.literalValue
        : null;
      const isDynamicPrefix = prefixLiteral === null;
      const targetName = args.at(-1)?.text?.trim();
      if (!targetName) continue;

      let targetScope = null;
      const identifier = /^([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(targetName);
      const factoryCall = /^([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/.exec(targetName);
      if (factoryCall) {
        const factoryName = factoryCall[1];
        const importBinding = imports.get(factoryName);
        const targetPath = importBinding?.targetPath || pf.relativePath;
        const targetParsed = parsedFiles.find((item) => item.relativePath === targetPath);
        targetScope = factoryRouterScope(targetParsed, factoryName);
      } else if (identifier) {
        const targetNameIdentifier = identifier[1];
        targetScope = localRouterScopes.get(`${parentFunction}:${targetNameIdentifier}`) || null;
        if (!targetScope) {
          const factoryBinding = pf.routerFactoryBindings?.find((item) =>
            item.ownerFunction === parentFunction && item.variableName === targetNameIdentifier
          );
          if (factoryBinding) {
            const importBinding = imports.get(factoryBinding.factoryName);
            const targetPath = importBinding?.targetPath || pf.relativePath;
            const targetParsed = parsedFiles.find((item) => item.relativePath === targetPath);
            targetScope = factoryRouterScope(targetParsed, factoryBinding.factoryName);
          } else {
            const importBinding = imports.get(targetNameIdentifier);
            if (importBinding) {
            const targetParsed = parsedFiles.find((item) => item.relativePath === importBinding.targetPath);
            targetScope = exportedRouterScope(targetParsed, importBinding.importedName);
            }
          }
        }
      }
      if (!targetScope) continue;

      addMount(parentScope, {
        parentFile: pf.relativePath,
        targetScope,
        prefix: prefixLiteral,
        isDynamicPrefix,
        line: call.line,
      });
    }
  }

  function isRouterEvidence(scope, seen = new Set()) {
    if (seen.has(scope)) return false;
    seen.add(scope);
    if (routesByScope.has(scope) || routersByScope.has(scope)) return true;
    return (mountsByParent.get(scope) || []).some((mount) => isRouterEvidence(mount.targetScope, seen));
  }

  const effectivePrefixesByScope = new Map();
  function propagate(parentScope, currentPrefix, isDynamic, chain, visiting) {
    if (visiting.has(parentScope)) return;
    visiting.add(parentScope);
    for (const mount of mountsByParent.get(parentScope) || []) {
      if (!isRouterEvidence(mount.targetScope)) continue;
      const nextDynamic = isDynamic || mount.isDynamicPrefix;
      const nextPrefix = nextDynamic ? currentPrefix : joinRoutePaths(currentPrefix, mount.prefix || '');
      const nextChain = [...chain, {
        parentFile: mount.parentFile,
        line: mount.line,
        prefix: mount.isDynamicPrefix ? '<dynamic>' : mount.prefix,
      }];
      if (!effectivePrefixesByScope.has(mount.targetScope)) effectivePrefixesByScope.set(mount.targetScope, []);
      effectivePrefixesByScope.get(mount.targetScope).push({ prefix: nextPrefix, isDynamic: nextDynamic, chain: nextChain });
      propagate(mount.targetScope, nextPrefix, nextDynamic, nextChain, visiting);
    }
    visiting.delete(parentScope);
  }

  const mountedTargets = new Set();
  for (const mounts of mountsByParent.values()) {
    for (const mount of mounts) {
      if (isRouterEvidence(mount.targetScope)) mountedTargets.add(mount.targetScope);
    }
  }
  for (const parentScope of mountsByParent.keys()) {
    if (!mountedTargets.has(parentScope)) propagate(parentScope, '', false, [], new Set());
  }

  const dedupe = new Set();
  const resolvedRoutes = [];
  for (const pf of parsedFiles) {
    if (!pf?.ok) continue;
    for (const route of extractRoutesFromParsedFile(pf)) {
      const mounts = effectivePrefixesByScope.get(scopeKey(pf.relativePath, route.ownerFunction, route.objectName)) || [];
      if (mounts.length === 0) {
        const key = `${route.relativePath}:${route.line}:${route.method}:${route.path || '<dynamic>'}`;
        if (dedupe.has(key)) continue;
        dedupe.add(key);
        const isFactoryScoped = route.ownerFunction && route.ownerFunction !== '<module>';
        resolvedRoutes.push({
          ...route,
          path: isFactoryScoped ? null : route.path,
          localPath: route.path,
          prefix: isFactoryScoped ? '<unmounted-factory>' : '',
          fullPath: isFactoryScoped ? null : route.path,
          mountChain: [],
          resolutionStatus: isFactoryScoped ? 'partial' : route.resolutionStatus,
        });
        continue;
      }

      for (const mount of mounts) {
        let fullPath = null;
        let resolutionStatus = 'unresolved';
        if (route.path && !mount.isDynamic) {
          fullPath = joinRoutePaths(mount.prefix, route.path);
          resolutionStatus = 'resolved';
        } else if (route.path && mount.isDynamic) {
          resolutionStatus = 'partial';
        }
        const key = `${route.relativePath}:${route.line}:${route.method}:${fullPath || '<dynamic>'}:${mount.prefix}:${mount.isDynamic}`;
        if (dedupe.has(key)) continue;
        dedupe.add(key);
        resolvedRoutes.push({
          ...route,
          path: fullPath,
          localPath: route.path,
          prefix: mount.isDynamic ? '<dynamic>' : mount.prefix,
          fullPath,
          mountChain: mount.chain,
          resolutionStatus,
        });
      }
    }
  }
  return resolvedRoutes;
}
