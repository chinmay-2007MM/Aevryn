import fs from 'node:fs/promises';
import path from 'node:path';
import { createSharedAstProject } from './astParserService.js';
import {
  buildModuleResolutionContext,
  resolveImportTarget,
} from './dependencyResolverService.js';
import { buildRepositoryProfile } from './repositoryProfileService.js';
import { buildRestApiLinks } from './restApiLinkerService.js';
import { resolveStaticCallSite } from './callSiteResolutionService.js';
import {
  discoverPythonProjectRoots,
  discoverPythonSourceRoots,
  parsePythonSourceContent,
  resolvePythonImportTarget,
} from './pythonParserService.js';
import {
  buildCrossLanguageLinks,
  extractFileArchitectureSignals,
} from './architectureAdapters.js';
import { discoverInfrastructureFromCompose } from './infrastructureDiscoveryService.js';

const JS_TS_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
const PYTHON_EXTENSIONS = new Set(['.py', '.pyi']);
const YIELD_BATCH_SIZE = 25;
const MAX_CALL_SITE_EVIDENCE = 500;

function callSiteOwnerNodeId(parsedFile, call, fileNodeId) {
  const scope = call.callerScope;
  if (!scope || scope.kind === 'module') return fileNodeId;

  if (scope.kind === 'function') {
    const functions = parsedFile.functions.filter((fn) =>
      fn.name === scope.name && fn.startLine === scope.startLine && fn.endLine === scope.endLine
    );
    if (functions.length !== 1) return fileNodeId;
    const component = parsedFile.components.filter((item) =>
      item.name === scope.name && item.startLine === scope.startLine && item.endLine === scope.endLine
    );
    if (component.length === 1) return `comp:${parsedFile.relativePath}:${scope.name}:${scope.startLine}`;
    return `fn:${parsedFile.relativePath}:${scope.name}:${scope.startLine}`;
  }

  if (scope.kind === 'method' && scope.ownerName) {
    const classes = parsedFile.classes.filter((item) =>
      item.name === scope.ownerName && item.startLine === scope.ownerStartLine && item.endLine === scope.ownerEndLine
    );
    if (classes.length === 1) {
      return `class:${parsedFile.relativePath}:${scope.ownerName}:${scope.ownerStartLine}`;
    }
  }
  return fileNodeId;
}

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = new Error('Repository analysis was cancelled.');
    err.code = 'ANALYSIS_CANCELLED';
    err.statusCode = 499;
    throw err;
  }
}

/**
 * Analyzes an ingested repository session's discovered files (JS/TS + Python)
 * incrementally with optional progress callbacks and cancellation support.
 */
export async function analyzeRepositorySession(session, options = {}) {
  const { onProgress = null, signal = null } = options;
  const discoveredFiles = session.discovery?.files || [];
  const discoveredFileSet = new Set(discoveredFiles.map((f) => f.relativePath));

  const codeFiles = discoveredFiles.filter(
    (f) => JS_TS_EXTENSIONS.has(f.extension) || PYTHON_EXTENSIONS.has(f.extension)
  );
  const totalCodeFiles = codeFiles.length;

  const nodesMap = new Map();
  const edgesMap = new Map();
  const unresolvedDependencies = [];
  const unresolvedCallSites = [];
  const callResolutionCounts = {
    resolved: 0,
    unresolved: 0,
    ambiguous: 0,
    unsupported: 0,
    external: 0,
    ignored: 0,
  };
  let omittedCallSiteEvidence = 0;
  const failedFiles = [];
  const parsedFiles = [];
  const sourceContents = new Map();
  const architectureSignals = [];

  const addNode = (node) => {
    if (!nodesMap.has(node.id)) {
      nodesMap.set(node.id, node);
      return;
    }
    const current = nodesMap.get(node.id);
    if (current?.type === 'external_package' && node?.dependencyClassification) {
      const classifications = new Set([
        ...(current.dependencyClassifications || (current.dependencyClassification ? [current.dependencyClassification] : [])),
        node.dependencyClassification,
      ]);
      current.dependencyClassifications = Array.from(classifications);
      current.dependencyLanguages = Array.from(new Set([
        ...(current.dependencyLanguages || (current.dependencyLanguage ? [current.dependencyLanguage] : [])),
        ...(node.dependencyLanguage ? [node.dependencyLanguage] : []),
      ]));
      current.dependencyEvidence = [
        ...(current.dependencyEvidence || []),
        ...(node.dependencyEvidence || []),
      ];
      if (!current.dependencyClassification || current.dependencyClassification === 'external_unclassified') {
        current.dependencyClassification = node.dependencyClassification;
      }
    }
  };

  const edgesByDedupKey = new Map();
  let deduplicatedEdgeCount = 0;

  const addEdge = (edge) => {
    if (edgesMap.has(edge.id)) {
      return;
    }
    // Preserve distinct caller functions for CALLS edges while deduplicating repeated
    // identical (source, type, target, callerNodeId) relationships and retaining call-site evidence.
    const dedupKey = edge.type === 'CALLS'
      ? `${edge.source}|${edge.type}|${edge.target}|${edge.callerNodeId || ''}`
      : `${edge.source}|${edge.type}|${edge.target}`;
    const existing = edgesByDedupKey.get(dedupKey);
    if (existing) {
      deduplicatedEdgeCount += 1;
      existing.occurrenceCount = (existing.occurrenceCount || 1) + 1;
      if (!Array.isArray(existing.evidenceLocations)) {
        existing.evidenceLocations = [
          {
            line: existing.line ?? null,
            evidence: existing.evidence || null,
            resolutionStatus: existing.resolutionStatus || null,
          },
        ];
      }
      if (existing.evidenceLocations.length < 50) {
        existing.evidenceLocations.push({
          line: edge.line ?? null,
          evidence: edge.evidence || null,
          resolutionStatus: edge.resolutionStatus || null,
        });
      }
      return;
    }
    edgesMap.set(edge.id, edge);
    edgesByDedupKey.set(dedupKey, edge);
  };

  const reportProgress = (phase, analyzedCount, extra = {}) => {
    if (typeof onProgress === 'function') {
      onProgress({
        phase,
        totalCodeFiles,
        analyzedFiles: analyzedCount,
        pendingFiles: Math.max(0, totalCodeFiles - analyzedCount),
        failedFiles: failedFiles.length,
        percent:
          totalCodeFiles > 0
            ? Math.min(100, Math.round((analyzedCount / totalCodeFiles) * 100))
            : 100,
        ...extra,
      });
    }
  };

  // Root repository node
  const repoNodeId = `repo:${session.id}`;
  addNode({
    id: repoNodeId,
    type: 'repository',
    label: session.name,
    relativePath: '',
    startLine: null,
    endLine: null,
    metadata: { source: session.source },
  });

  // Parse all discovered JS/TS and Python files incrementally
  const sharedAst = createSharedAstProject();
  let analyzedFilesCount = 0;
  let jsTsAnalyzedCount = 0;
  let pythonAnalyzedCount = 0;

  reportProgress('parsing', 0);

  for (let idx = 0; idx < codeFiles.length; idx += 1) {
    throwIfAborted(signal);
    const fileInfo = codeFiles[idx];
    const fullPath = path.join(session.tempDir, fileInfo.relativePath);
    let content;
    try {
      content = await fs.readFile(fullPath, 'utf8');
    } catch (err) {
      failedFiles.push({
        relativePath: fileInfo.relativePath,
        error: err?.message || 'Unable to read file',
      });
      continue;
    }

    const isPython = PYTHON_EXTENSIONS.has(fileInfo.extension);
    sourceContents.set(fileInfo.relativePath, content);
    const parsed = isPython
      ? parsePythonSourceContent(fileInfo.relativePath, content, fileInfo.extension)
      : sharedAst.parseSource(fileInfo.relativePath, content, fileInfo.extension);

    if (!parsed.ok) {
      failedFiles.push({
        relativePath: fileInfo.relativePath,
        error: parsed.error,
      });
      continue;
    }

    analyzedFilesCount += 1;
    if (isPython) pythonAnalyzedCount += 1;
    else jsTsAnalyzedCount += 1;
    parsedFiles.push(parsed);

    const fileSignals = extractFileArchitectureSignals(fileInfo, content, parsed);
    if (fileSignals.length > 0) {
      architectureSignals.push(...fileSignals);
    }

    if ((idx + 1) % YIELD_BATCH_SIZE === 0) {
      reportProgress('parsing', idx + 1);
      await yieldToEventLoop();
    }
  }

  throwIfAborted(signal);
  reportProgress('profiling', totalCodeFiles);

  // Build profile and module-resolution context once per analysis
  let profile = null;
  try {
    profile = await buildRepositoryProfile(session, { parsedFiles });
  } catch {
    profile = null;
  }

  throwIfAborted(signal);
  reportProgress('building_graph', totalCodeFiles);

  const resolutionContext = await buildModuleResolutionContext({
    rootDir: session.tempDir,
    discoveredFileSet,
    profile,
  });

  // Discover conventional roots and include only source roots stated in supported
  // setuptools package-discovery configuration. Dynamic sys.path edits stay unresolved.
  const configuredPythonSourceRoots = (profile?.pythonManifests || []).flatMap((manifest) => (
    (manifest.sourceRoots || []).map((configuredRoot) => {
      const rawRoot = String(configuredRoot || '').replace(/\\/g, '/');
      if (!rawRoot || rawRoot.startsWith('/') || /^[A-Za-z]:/.test(rawRoot)) return null;
      const joined = path.posix.normalize(path.posix.join(
        manifest.dir && manifest.dir !== '.' ? manifest.dir : '',
        rawRoot
      ));
      if (!joined || joined === '..' || joined.startsWith('../')) return null;
      return joined.replace(/\/$/, '') + '/';
    }).filter(Boolean)
  ));
  const pythonSourceRoots = Array.from(new Set([
    ...discoverPythonSourceRoots(discoveredFileSet),
    ...configuredPythonSourceRoots,
  ]));
  const pythonProjectRoots = discoverPythonProjectRoots(discoveredFileSet);
  const restApiLinks = await buildRestApiLinks({
    parsedFiles,
    rootDir: session.tempDir,
    discoveredFileSet,
    resolutionContext,
    sourceContents,
    profile,
  });
  const mountedRoutesByFile = new Map();
  for (const route of restApiLinks.routes) {
    if (!mountedRoutesByFile.has(route.relativePath)) mountedRoutesByFile.set(route.relativePath, []);
    mountedRoutesByFile.get(route.relativePath).push(route);
  }

  // Index functions & components by name for static call/render resolution
  const symbolIndex = new Map();
  const parsedByPath = new Map(parsedFiles.map((item) => [item.relativePath, item]));
  for (const parsed of parsedFiles) {
    for (const fn of parsed.functions) {
      if (fn.name && fn.name !== '<anonymous>') {
        if (!symbolIndex.has(fn.name)) symbolIndex.set(fn.name, []);
        symbolIndex.get(fn.name).push({
          nodeId: `fn:${parsed.relativePath}:${fn.name}:${fn.startLine}`,
          relativePath: parsed.relativePath,
        });
      }
    }
    for (const comp of parsed.components) {
      if (!symbolIndex.has(comp.name)) symbolIndex.set(comp.name, []);
      symbolIndex.get(comp.name).push({
        nodeId: `comp:${parsed.relativePath}:${comp.name}:${comp.startLine}`,
        relativePath: parsed.relativePath,
      });
    }
  }

  let totalFunctions = 0;
  let totalClasses = 0;
  let totalComponents = 0;
  let totalRoutes = 0;
  let totalDependencies = 0;
  const pythonDependencyCounts = {
    localImports: 0,
    standardLibrary: 0,
    thirdPartyDeclared: 0,
    unresolved: 0,
    ambiguous: 0,
  };

  // Build folder, file, symbol, route, and dependency nodes/edges
  for (const parsed of parsedFiles) {
    const relPath = parsed.relativePath;
    const dirName = path.posix.dirname(relPath);
    let parentId = repoNodeId;

    if (dirName && dirName !== '.') {
      const folderId = `folder:${dirName}`;
      addNode({
        id: folderId,
        type: 'folder',
        label: dirName,
        relativePath: dirName,
        startLine: null,
        endLine: null,
      });
      addEdge({
        id: `edge:CONTAINS:${repoNodeId}->${folderId}`,
        source: repoNodeId,
        target: folderId,
        type: 'CONTAINS',
        sourcePath: dirName,
        line: null,
        evidence: 'directory_structure',
        resolutionStatus: 'resolved',
      });
      parentId = folderId;
    }

    const fileNodeId = `file:${relPath}`;
    const routes = mountedRoutesByFile.get(relPath) || [];

    addNode({
      id: fileNodeId,
      type: 'file',
      label: path.posix.basename(relPath),
      relativePath: relPath,
      startLine: 1,
      endLine: null,
      metadata: {
        extension: parsed.extension,
        functionsCount: parsed.functions.length,
        classesCount: parsed.classes.length,
        componentsCount: parsed.components.length,
        routesCount: routes.length,
        exports: parsed.exports.slice(0, 6).map((e) => e.name || e.kind),
      },
    });

    addEdge({
      id: `edge:CONTAINS:${parentId}->${fileNodeId}`,
      source: parentId,
      target: fileNodeId,
      type: 'CONTAINS',
      sourcePath: relPath,
      line: 1,
      evidence: 'file_discovery',
      resolutionStatus: 'resolved',
    });

    // Functions
    for (const fn of parsed.functions) {
      totalFunctions += 1;
      const fnId = `fn:${relPath}:${fn.name}:${fn.startLine}`;
      addNode({
        id: fnId,
        type: 'function',
        label: fn.name,
        relativePath: relPath,
        startLine: fn.startLine,
        endLine: fn.endLine,
        metadata: {
          kind: fn.kind,
          isAsync: fn.isAsync,
          isExported: fn.isExported,
          params: fn.params,
        },
      });
      addEdge({
        id: `edge:DEFINES:${fileNodeId}->${fnId}`,
        source: fileNodeId,
        target: fnId,
        type: 'DEFINES',
        sourcePath: relPath,
        line: fn.startLine,
        evidence: 'ast_function',
        resolutionStatus: 'resolved',
      });
    }

    // Classes
    for (const cls of parsed.classes) {
      totalClasses += 1;
      const clsId = `class:${relPath}:${cls.name}:${cls.startLine}`;
      addNode({
        id: clsId,
        type: 'class',
        label: cls.name,
        relativePath: relPath,
        startLine: cls.startLine,
        endLine: cls.endLine,
        metadata: {
          isExported: cls.isExported,
          hasConstructor: cls.hasConstructor,
          methods: cls.methods.map((m) => m.name),
          ...(Array.isArray(cls.bases) && cls.bases.length > 0 ? { bases: cls.bases } : {}),
        },
      });
      addEdge({
        id: `edge:DEFINES:${fileNodeId}->${clsId}`,
        source: fileNodeId,
        target: clsId,
        type: 'DEFINES',
        sourcePath: relPath,
        line: cls.startLine,
        evidence: 'ast_class',
        resolutionStatus: 'resolved',
      });
    }

    // React Components
    for (const comp of parsed.components) {
      totalComponents += 1;
      const compId = `comp:${relPath}:${comp.name}:${comp.startLine}`;
      addNode({
        id: compId,
        type: 'component',
        label: comp.name,
        relativePath: relPath,
        startLine: comp.startLine,
        endLine: comp.endLine,
        metadata: { isExported: comp.isExported },
      });
      addEdge({
        id: `edge:DEFINES:${fileNodeId}->${compId}`,
        source: fileNodeId,
        target: compId,
        type: 'DEFINES',
        sourcePath: relPath,
        line: comp.startLine,
        evidence: 'ast_react_component',
        resolutionStatus: 'resolved',
      });
    }

    // API Routes
    for (const route of routes) {
      totalRoutes += 1;
      const routeLabel = route.path ? `${route.method} ${route.path}` : `${route.method} <dynamic>`;
      const routeId = `route:${relPath}:${route.method}:${route.path || 'dynamic'}:${route.line}`;
      addNode({
        id: routeId,
        type: 'api_route',
        label: routeLabel,
        relativePath: relPath,
        startLine: route.line,
        endLine: route.lineEnd || route.line,
        metadata: {
          method: route.method,
          path: route.path,
          localPath: route.localPath ?? route.path,
          mountPrefix: route.prefix || '',
          mountChain: route.mountChain || [],
          handlerName: route.handlerName,
          handlerTargetPath: route.handlerTargetPath || relPath,
          handlerLine: route.handlerLine || null,
          framework: route.framework || null,
          resolutionStatus: route.resolutionStatus,
        },
      });
      addEdge({
        id: `edge:HANDLES_ROUTE:${fileNodeId}->${routeId}`,
        source: fileNodeId,
        target: routeId,
        type: 'HANDLES_ROUTE',
        sourcePath: relPath,
        line: route.line,
        evidence: `${route.objectName}.${route.method.toLowerCase()}`,
        resolutionStatus: route.resolutionStatus,
      });
      const handlerName = String(route.handlerName || '').split('.').at(-1);
      const handlerFile = parsedFiles.find((item) => item.relativePath === (route.handlerTargetPath || relPath)) || parsed;
      const localHandler = handlerFile.functions.find((fn) => fn.name === handlerName);
      if (localHandler) {
        const handlerId = `fn:${handlerFile.relativePath}:${localHandler.name}:${localHandler.startLine}`;
        addEdge({
          id: `edge:ROUTE_DISPATCHES_TO:${routeId}->${handlerId}`,
          source: routeId,
          target: handlerId,
          type: 'ROUTE_DISPATCHES_TO',
          sourcePath: relPath,
          line: route.line,
          targetPath: handlerFile.relativePath,
          targetLine: route.handlerLine || localHandler.startLine,
          evidence: `Static route handler ${route.handlerName}`,
          resolutionStatus: 'resolved',
        });
      }
    }

    // Imports & Dependencies (JS/TS alias/baseUrl/workspace + Python module resolution)
    const resolvedLocalTargets = new Set();
    const isPythonFile = PYTHON_EXTENSIONS.has(parsed.extension);
    for (const imp of parsed.imports) {
      const applicablePythonManifest = isPythonFile
        ? (profile?.pythonManifests || [])
          .filter((manifest) => {
            const dir = String(manifest.dir || '');
            return !dir || dir === '.' || relPath === dir || relPath.startsWith(`${dir}/`);
          })
          .sort((a, b) => String(b.dir || '').length - String(a.dir || '').length)[0]
        : null;
      const resolved = isPythonFile
        ? resolvePythonImportTarget(relPath, imp.source, discoveredFileSet, pythonSourceRoots, {
          namedImportBindings: imp.namedImportBindings || [],
          declaredDependencies: profile?.pythonDependencyDeclarations || [],
          pythonProjectRoots,
          pythonVersionRequirement: applicablePythonManifest?.requiresPython || null,
          sourceContents,
        })
        : resolveImportTarget(relPath, imp.source, discoveredFileSet, resolutionContext);

      if (resolved.resolutionStatus === 'resolved') {
        const targetPaths = resolved.targetPaths?.length
          ? resolved.targetPaths
          : (resolved.targetPath ? [resolved.targetPath] : []);
        for (const targetPath of targetPaths) {
          totalDependencies += 1;
          if (isPythonFile) pythonDependencyCounts.localImports += 1;
          resolvedLocalTargets.add(targetPath);
          const targetFileId = `file:${targetPath}`;
          addEdge({
            id: `edge:IMPORTS:${fileNodeId}->${targetFileId}:${imp.line}`,
            source: fileNodeId,
            target: targetFileId,
            type: 'IMPORTS',
            sourcePath: relPath,
            line: imp.line,
            evidence: `import "${imp.source}"`,
            resolutionEvidence: resolved.resolutionEvidence || 'relative_path',
            resolutionStatus: 'resolved',
            dependencyClassification: isPythonFile ? 'local_repository' : undefined,
          });
        }
        if (isPythonFile && resolved.unresolvedMembers?.length > 0) {
          pythonDependencyCounts.unresolved += 1;
          unresolvedDependencies.push({
            sourcePath: relPath,
            specifier: imp.source,
            line: imp.line,
            importedMembers: resolved.unresolvedMembers,
            resolutionStatus: 'unresolved',
            dependencyClassification: 'unresolved',
            resolutionEvidence: 'unresolved_imported_member',
          });
        }
      } else if (resolved.resolutionStatus === 'external') {
        totalDependencies += 1;
        if (isPythonFile && resolved.dependencyClassification === 'standard_library') {
          pythonDependencyCounts.standardLibrary += 1;
        } else if (isPythonFile && resolved.dependencyClassification === 'third_party_declared') {
          pythonDependencyCounts.thirdPartyDeclared += 1;
        }
        const pkgId = `pkg:${resolved.packageName}`;
        addNode({
          id: pkgId,
          type: 'external_package',
          label: resolved.packageName,
          relativePath: null,
          startLine: null,
          endLine: null,
          dependencyClassification: resolved.dependencyClassification || 'external_unclassified',
          dependencyClassifications: [resolved.dependencyClassification || 'external_unclassified'],
          dependencyLanguage: isPythonFile ? 'python' : 'javascript_typescript',
          dependencyLanguages: [isPythonFile ? 'python' : 'javascript_typescript'],
          dependencyEvidence: [{
            sourcePath: relPath,
            line: imp.line,
            language: isPythonFile ? 'python' : 'javascript_typescript',
            classification: resolved.dependencyClassification || 'external_unclassified',
            resolutionEvidence: resolved.resolutionEvidence || 'external_package',
            declarationEvidence: resolved.declarationEvidence || [],
          }],
          availability: resolved.availability || null,
        });
        addEdge({
          id: `edge:DEPENDS_ON:${fileNodeId}->${pkgId}:${imp.line}`,
          source: fileNodeId,
          target: pkgId,
          type: 'DEPENDS_ON',
          sourcePath: relPath,
          line: imp.line,
          evidence: `import "${imp.source}"`,
          resolutionStatus: 'external',
          dependencyClassification: resolved.dependencyClassification || 'external_unclassified',
          dependencyLanguage: isPythonFile ? 'python' : 'javascript_typescript',
          resolutionEvidence: resolved.resolutionEvidence || 'external_package',
          declaredIn: resolved.declaredIn || [],
          declarationEvidence: resolved.declarationEvidence || [],
          availability: resolved.availability || null,
        });
      } else {
        if (isPythonFile && resolved.resolutionStatus === 'ambiguous') {
          pythonDependencyCounts.ambiguous += 1;
        } else if (isPythonFile) {
          pythonDependencyCounts.unresolved += 1;
        }
        unresolvedDependencies.push({
          sourcePath: relPath,
          specifier: imp.source,
          line: imp.line,
          resolutionStatus: resolved.resolutionStatus,
          dependencyClassification: resolved.dependencyClassification || resolved.resolutionStatus,
          candidates: resolved.candidates || [],
          resolutionEvidence: resolved.resolutionEvidence || null,
        });
      }
    }

    // Statically resolvable JSX component rendering edges
    for (const jsx of parsed.jsxUsages) {
      const candidates = symbolIndex.get(jsx.componentName) || [];
      const matched = candidates.find(
        (c) => c.relativePath === relPath || resolvedLocalTargets.has(c.relativePath)
      );
      if (matched) {
        addEdge({
          id: `edge:RENDERS_COMPONENT:${fileNodeId}->${matched.nodeId}:${jsx.line}`,
          source: fileNodeId,
          target: matched.nodeId,
          type: 'RENDERS_COMPONENT',
          sourcePath: relPath,
          line: jsx.line,
          evidence: `<${jsx.componentName} />`,
          resolutionStatus: 'resolved',
        });
      }
    }

    // Resolve each call through its local import binding and the target module's
    // source-backed export definition. Do not use repository-wide name matching.
    const pythonCallContext = isPythonFile
      ? {
        resolvePythonImportTarget,
        pythonSourceRoots,
        pythonProjectRoots,
        declaredDependencies: profile?.pythonDependencyDeclarations || [],
        pythonVersionRequirement:
          (profile?.pythonManifests || [])
            .filter((manifest) => {
              const dir = String(manifest.dir || '');
              return !dir || dir === '.' || relPath === dir || relPath.startsWith(`${dir}/`);
            })
            .sort((a, b) => String(b.dir || '').length - String(a.dir || '').length)[0]?.requiresPython || null,
        sourceContents,
      }
      : {};
    const callCtx = {
      parsedByPath,
      discoveredFileSet,
      resolutionContext,
      symbolIndex,
      ...pythonCallContext,
    };
    for (const [callIndex, call] of parsed.calls.entries()) {
      const resolution = resolveStaticCallSite(parsed, call, callCtx);

      if (resolution.status === 'resolved' && resolution.definition) {
        callResolutionCounts.resolved += 1;
        const target = resolution.definition;
        const targetNodeId = `fn:${target.relativePath}:${target.name}:${target.startLine}`;
        const callerNodeId = callSiteOwnerNodeId(parsed, call, fileNodeId);
        addEdge({
          id: `edge:CALLS:${fileNodeId}->${targetNodeId}:${call.line}:${callIndex}`,
          source: fileNodeId,
          target: targetNodeId,
          callerNodeId,
          callerScope: call.callerScope || { kind: 'module', name: '<module>' },
          type: 'CALLS',
          sourcePath: relPath,
          line: call.line,
          targetPath: target.relativePath,
          targetLine: target.startLine,
          evidence: resolution.evidence || `${call.callee} -> ${target.name}`,
          resolutionEvidence: resolution.evidence ? 'import_binding' : 'local_symbol',
          resolutionStatus: 'resolved',
        });
        continue;
      }

      if (resolution.status === 'external') {
        callResolutionCounts.external += 1;
        continue;
      }
      if (resolution.status === 'ignored') {
        callResolutionCounts.ignored += 1;
        continue;
      }
      if (resolution.status === 'ambiguous') callResolutionCounts.ambiguous += 1;
      else if (resolution.status === 'unsupported') callResolutionCounts.unsupported += 1;
      else callResolutionCounts.unresolved += 1;

      const callEvidence = {
        sourcePath: relPath,
        line: Number.isInteger(call.line) ? call.line : null,
        caller: call.caller || '<module>',
        callerNodeId: callSiteOwnerNodeId(parsed, call, fileNodeId),
        callerScope: call.callerScope || { kind: 'module', name: '<module>' },
        callee: call.callee || call.methodName || '<unknown>',
        status: resolution.status,
        reason: resolution.reason || 'unresolved_call_target',
        targetPath: resolution.targetPath || null,
        candidatePaths: Array.isArray(resolution.candidatePaths) ? resolution.candidatePaths : [],
        evidence: call.callee || call.methodName || null,
      };
      if (unresolvedCallSites.length < MAX_CALL_SITE_EVIDENCE) {
        unresolvedCallSites.push(callEvidence);
      } else {
        omittedCallSiteEvidence += 1;
      }
    }

    // Resolve Python FastAPI Depends(...) and Annotated[..., Depends(...)] dependency references
    if (isPythonFile && Array.isArray(parsed.dependencyRefs) && parsed.dependencyRefs.length > 0) {
      const seenDepEdgeKeys = new Set();
      for (const [depIndex, ref] of parsed.dependencyRefs.entries()) {
        if (!ref?.callee) continue;
        // Skip module-level Annotated alias declarations (`CurrentUser = Annotated[User, Depends(fn)]`):
        // attaching them to the defining file node creates false file-level fan-out to every route in
        // modules that import deps.py (including public endpoints). Consumers using the alias get exact
        // function-level edges via `fastapi_annotated_alias_depends` / `fastapi_type_annotation_candidate`.
        if (ref.kind === 'fastapi_annotated_alias') continue;
        const callerNodeId = callSiteOwnerNodeId(parsed, ref, fileNodeId);

        if (ref.kind === 'fastapi_type_annotation_candidate') {
          // Resolve imported Annotated alias (e.g. CurrentUser imported from app.api.deps)
          const binding = (parsed.imports || [])
            .flatMap((imp) => (imp.namedImportBindings || []).map((b) => ({ source: imp.source, ...b })))
            .find((b) => b.localName === ref.callee);
          if (!binding) continue;
          const modRes = resolvePythonImportTarget(
            relPath,
            binding.source,
            discoveredFileSet,
            pythonSourceRoots,
            {
              namedImportBindings: [{ importedName: binding.importedName, localName: binding.localName }],
              declaredDependencies: pythonCallContext.declaredDependencies,
              pythonProjectRoots,
              pythonVersionRequirement: pythonCallContext.pythonVersionRequirement,
              sourceContents,
            }
          );
          if (modRes.resolutionStatus !== 'resolved' || !modRes.targetPath) continue;
          const targetParsed = parsedByPath.get(modRes.targetPath);
          const aliasedTargets = targetParsed?.typeDependencyAliases?.[binding.importedName] || [];
          if (!aliasedTargets.length) continue;
          const aliasCallCtx = {
            parsedByPath,
            discoveredFileSet,
            resolutionContext,
            symbolIndex,
            resolvePythonImportTarget,
            pythonSourceRoots,
            pythonProjectRoots,
            declaredDependencies: pythonCallContext.declaredDependencies,
            pythonVersionRequirement: pythonCallContext.pythonVersionRequirement,
            sourceContents,
          };
          for (const targetExpr of aliasedTargets) {
            const parts = targetExpr.split('.');
            const synthCall = parts.length > 1
              ? { objectName: parts.slice(0, -1).join('.'), methodName: parts.at(-1), callee: targetExpr }
              : { objectName: null, methodName: targetExpr, callee: targetExpr };
            const res = resolveStaticCallSite(targetParsed, synthCall, aliasCallCtx);
            if (res.status !== 'resolved' || !res.definition) continue;
            const targetDef = res.definition;
            const targetNodeId = `fn:${targetDef.relativePath}:${targetDef.name}:${targetDef.startLine}`;
            const dedupeKey = `${callerNodeId}->${targetNodeId}:${ref.line}:${ref.callee}`;
            if (seenDepEdgeKeys.has(dedupeKey)) continue;
            seenDepEdgeKeys.add(dedupeKey);
            addEdge({
              id: `edge:CALLS:${fileNodeId}->${targetNodeId}:dep:${ref.line}:${depIndex}:${targetDef.name}`,
              source: fileNodeId,
              target: targetNodeId,
              callerNodeId,
              callerScope: ref.callerScope || { kind: 'module', name: '<module>' },
              type: 'CALLS',
              sourcePath: relPath,
              line: ref.line,
              targetPath: targetDef.relativePath,
              targetLine: targetDef.startLine,
              evidence: `${ref.callee} -> Depends(${targetExpr}) in ${modRes.targetPath}`,
              resolutionEvidence: 'fastapi_annotated_alias_depends',
              resolutionStatus: 'resolved',
            });
          }
          continue;
        }

        // Direct Depends(fn) in decorator, parameter default, or local Annotated alias
        const parts = ref.callee.split('.');
        const synthCall = parts.length > 1
          ? { objectName: parts.slice(0, -1).join('.'), methodName: parts.at(-1), callee: ref.callee }
          : { objectName: null, methodName: ref.callee, callee: ref.callee };
        const res = resolveStaticCallSite(parsed, synthCall, callCtx);
        if (res.status !== 'resolved' || !res.definition) continue;
        const targetDef = res.definition;
        const targetNodeId = `fn:${targetDef.relativePath}:${targetDef.name}:${targetDef.startLine}`;
        const dedupeKey = `${callerNodeId}->${targetNodeId}:${ref.line}:${ref.callee}`;
        if (seenDepEdgeKeys.has(dedupeKey)) continue;
        seenDepEdgeKeys.add(dedupeKey);
        addEdge({
          id: `edge:CALLS:${fileNodeId}->${targetNodeId}:dep:${ref.line}:${depIndex}`,
          source: fileNodeId,
          target: targetNodeId,
          callerNodeId,
          callerScope: ref.callerScope || { kind: 'module', name: '<module>' },
          type: 'CALLS',
          sourcePath: relPath,
          line: ref.line,
          targetPath: targetDef.relativePath,
          targetLine: targetDef.startLine,
          evidence: ref.alias ? `${ref.alias} -> Depends(${ref.callee})` : `Depends(${ref.callee})`,
          resolutionEvidence: ref.kind,
          resolutionStatus: 'resolved',
        });
      }
    }
  }

  // Build evidence-backed cross-language links (e.g., GraphQL operation -> backend resolver)
  const crossLanguage = buildCrossLanguageLinks(architectureSignals);
  for (const link of crossLanguage.links) {
    const srcFileId = `file:${link.sourcePath}`;
    const tgtFileId = `file:${link.targetPath}`;
    if (!nodesMap.has(srcFileId) || !nodesMap.has(tgtFileId)) continue;
    addEdge({
      id: `edge:CROSS_LANGUAGE_CALLS:${srcFileId}->${tgtFileId}:${link.rootField}:${link.sourceLine}`,
      source: srcFileId,
      target: tgtFileId,
      type: 'CROSS_LANGUAGE_CALLS',
      sourcePath: link.sourcePath,
      line: link.sourceLine,
      evidence: `${link.operationType} ${link.operationName} (${link.rootField}) -> ${link.targetField}`,
      resolutionEvidence: link.provenance,
      resolutionStatus: link.resolutionStatus,
      targetPath: link.targetPath,
      targetLine: link.targetLine,
      missingLinks: link.missingLinks,
    });
  }

  const restLinkByCallId = new Map(restApiLinks.links.map((link) => [link.sourceCallId, link]));
  for (const call of restApiLinks.calls) {
    const matchingLink = restLinkByCallId.get(call.id);
    const callNodeId = call.id;
    addNode({
      id: callNodeId,
      type: 'api_call',
      label: `${call.method} ${call.endpoint || '<dynamic>'}`,
      relativePath: call.sourcePath,
      startLine: call.sourceLine,
      endLine: call.sourceEndLine,
      metadata: {
        method: call.method,
        endpoint: call.endpoint,
        rawUrl: call.rawUrl,
        client: call.client,
        caller: call.caller,
        resolutionStatus: call.resolutionStatus,
        linkStatus: matchingLink?.resolutionStatus || 'unresolved',
      },
    });
    const owner = parsedFiles.find((pf) => pf.relativePath === call.sourcePath);
    const ownerSymbol = owner && [...owner.components, ...owner.functions]
      .find((symbol) => symbol.name === call.caller);
    const ownerId = ownerSymbol
      ? `${ownerSymbol.kind === 'component' || owner.components.includes(ownerSymbol) ? 'comp' : 'fn'}:${call.sourcePath}:${ownerSymbol.name}:${ownerSymbol.startLine}`
      : `file:${call.sourcePath}`;
    addEdge({
      id: `edge:ISSUES_REQUEST:${ownerId}->${callNodeId}`,
      source: ownerId,
      target: callNodeId,
      type: 'ISSUES_REQUEST',
      sourcePath: call.sourcePath,
      line: call.sourceLine,
      evidence: `${call.client} ${call.method} request`,
      resolutionStatus: call.resolutionStatus === 'resolved' ? 'resolved' : 'unresolved',
    });
  }
  for (const link of restApiLinks.links) {
    if (!nodesMap.has(link.sourceCallId) || !nodesMap.has(link.targetRouteId)) continue;
    addEdge({
      id: `edge:REST_CALLS:${link.sourceCallId}->${link.targetRouteId}`,
      source: link.sourceCallId,
      target: link.targetRouteId,
      type: 'REST_CALLS',
      sourcePath: link.sourcePath,
      line: link.sourceLine,
      targetPath: link.targetPath,
      targetLine: link.targetLine,
      evidence: link.evidence,
      resolutionEvidence: link.provenance,
      resolutionStatus: link.resolutionStatus,
      confidence: link.confidence,
      method: link.method,
      endpoint: link.endpoint,
      framework: link.framework,
      mountChain: link.mountChain,
      openApiOperationIds: link.openApiOperationIds,
    });
  }

  // Discover Docker Compose / Traefik / database infrastructure from repository YAML files
  const infrastructure = await discoverInfrastructureFromCompose(session.tempDir, discoveredFiles);
  for (const composeRelPath of infrastructure.composeFiles) {
    const composeFileId = `file:${composeRelPath}`;
    addNode({
      id: composeFileId,
      type: 'file',
      label: path.posix.basename(composeRelPath),
      relativePath: composeRelPath,
      startLine: 1,
      endLine: null,
      metadata: {
        extension: path.posix.extname(composeRelPath).toLowerCase(),
        kind: 'infrastructure_config',
      },
    });
    addEdge({
      id: `edge:CONTAINS:${repoNodeId}->${composeFileId}`,
      source: repoNodeId,
      target: composeFileId,
      type: 'CONTAINS',
      sourcePath: composeRelPath,
      line: 1,
      evidence: 'compose_file_discovery',
      resolutionStatus: 'resolved',
    });
  }
  for (const svc of infrastructure.services) {
    const svcNodeId = `infra:${svc.name}`;
    addNode({
      id: svcNodeId,
      type: 'infrastructure_service',
      label: svc.name,
      relativePath: svc.sourcePath,
      startLine: svc.line,
      endLine: null,
      metadata: {
        role: svc.role,
        image: svc.image,
        sourceFiles: svc.sourceFiles,
        ports: svc.ports.slice(0, 6),
        traefikEnabled: svc.traefikEnabled,
        traefikRules: svc.traefikRules.slice(0, 4),
        traefikEntrypoints: svc.traefikEntrypoints.slice(0, 4),
        traefikTls: svc.traefikTls,
        traefikPort: svc.traefikPort,
      },
    });
    for (const srcFile of svc.sourceFiles) {
      addEdge({
        id: `edge:CONFIGURES:file:${srcFile}->${svcNodeId}`,
        source: `file:${srcFile}`,
        target: svcNodeId,
        type: 'CONFIGURES',
        sourcePath: srcFile,
        line: svc.line,
        evidence: `Compose service "${svc.name}"${svc.image ? ` (${svc.image})` : ''}`,
        resolutionStatus: 'resolved',
      });
    }
  }
  for (const infraEdge of infrastructure.edges) {
    const srcId = `infra:${infraEdge.sourceService}`;
    const tgtId = `infra:${infraEdge.targetService}`;
    if (!nodesMap.has(srcId) || !nodesMap.has(tgtId)) continue;
    addEdge({
      id: `edge:${infraEdge.type}:${srcId}->${tgtId}`,
      source: srcId,
      target: tgtId,
      type: infraEdge.type,
      sourcePath: infraEdge.sourcePath,
      line: infraEdge.line,
      evidence: infraEdge.evidence,
      resolutionStatus: infraEdge.resolutionStatus,
    });
  }
  // Connect backend database session/engine files to Compose database service(s) when
  // SQLAlchemy/SQLModel/PostgreSQL configuration evidence exists in source.
  const dbInfraServices = infrastructure.services.filter((s) => s.role === 'database');
  if (dbInfraServices.length > 0) {
    for (const parsed of parsedFiles) {
      const content = sourceContents.get(parsed.relativePath) || '';
      const hasDbEngine =
        /\bcreate_engine\s*\(/.test(content) ||
        /\bDATABASE_URL\b/.test(content);
      const isDbModule = /(?:^|\/)(?:db|database|session)\.(?:py|ts|js)$/i.test(parsed.relativePath);
      if (hasDbEngine && isDbModule) {
        const dbFileId = `file:${parsed.relativePath}`;
        for (const dbSvc of dbInfraServices) {
          addEdge({
            id: `edge:CONNECTS_TO:${dbFileId}->infra:${dbSvc.name}`,
            source: dbFileId,
            target: `infra:${dbSvc.name}`,
            type: 'CONNECTS_TO',
            sourcePath: parsed.relativePath,
            line: 1,
            evidence: `Database engine/session module references DATABASE_URL (${dbSvc.image || dbSvc.name})`,
            resolutionStatus: 'inferred',
          });
        }
      }
    }
  }

  // Python class inheritance edges (EXTENDS): only emitted when the base class resolves
  // unambiguously to a same-file definition or a resolved Python import target.
  const classesByFileAndName = new Map();
  for (const parsed of parsedFiles) {
    if (!PYTHON_EXTENSIONS.has(parsed.extension)) continue;
    for (const cls of parsed.classes || []) {
      const key = `${parsed.relativePath}::${cls.name}`;
      if (!classesByFileAndName.has(key)) classesByFileAndName.set(key, []);
      classesByFileAndName.get(key).push({
        id: `class:${parsed.relativePath}:${cls.name}:${cls.startLine}`,
        relativePath: parsed.relativePath,
        startLine: cls.startLine,
      });
    }
  }
  for (const parsed of parsedFiles) {
    if (!PYTHON_EXTENSIONS.has(parsed.extension)) continue;
    const relPath = parsed.relativePath;
    const importedBaseTargets = new Map();
    for (const imp of parsed.imports || []) {
      const bindings = imp.namedImportBindings?.length
        ? imp.namedImportBindings
        : (imp.namedImports || []).map((name) => ({ importedName: name, localName: name }));
      if (bindings.length === 0) continue;
      for (const binding of bindings) {
        const res = resolvePythonImportTarget(relPath, imp.source, discoveredFileSet, pythonSourceRoots, {
          namedImportBindings: [binding],
          declaredDependencies: profile?.pythonDependencyDeclarations || [],
          pythonProjectRoots,
          sourceContents,
        });
        if (res.resolutionStatus === 'resolved') {
          const targetPath = res.targetPaths?.[0] || res.targetPath || null;
          if (targetPath) {
            if (!importedBaseTargets.has(binding.localName)) {
              importedBaseTargets.set(binding.localName, []);
            }
            importedBaseTargets.get(binding.localName).push({
              targetPath,
              importedName: binding.importedName,
            });
          }
        }
      }
    }

    for (const cls of parsed.classes || []) {
      if (!Array.isArray(cls.bases) || cls.bases.length === 0) continue;
      const clsId = `class:${relPath}:${cls.name}:${cls.startLine}`;
      for (const baseName of cls.bases) {
        if (!baseName || baseName === cls.name) continue;
        const localMatches = classesByFileAndName.get(`${relPath}::${baseName}`) || [];
        let target = null;
        if (localMatches.length === 1) {
          target = localMatches[0];
        } else if (localMatches.length === 0) {
          const impMatches = importedBaseTargets.get(baseName) || [];
          const resolvedBases = [];
          for (const entry of impMatches) {
            const matches = classesByFileAndName.get(`${entry.targetPath}::${entry.importedName}`) || [];
            if (matches.length === 1) resolvedBases.push(matches[0]);
          }
          const uniqueBases = Array.from(new Map(resolvedBases.map((m) => [m.id, m])).values());
          if (uniqueBases.length === 1) target = uniqueBases[0];
        }
        if (target && target.id !== clsId) {
          addEdge({
            id: `edge:EXTENDS:${clsId}->${target.id}`,
            source: clsId,
            target: target.id,
            type: 'EXTENDS',
            sourcePath: relPath,
            line: cls.startLine,
            targetPath: target.relativePath,
            targetLine: target.startLine,
            evidence: 'python_class_base',
            resolutionStatus: 'resolved',
          });
        }
      }
    }
  }

  const nodes = Array.from(nodesMap.values());
  const edges = Array.from(edgesMap.values());

  const graph = {
    nodes,
    edges,
  };

  const analysisStatus = failedFiles.length > 0 ? 'partial' : 'completed';
  const discoveryComplete = session.discovery?.complete === true;
  const supportedDiscoveredPaths = new Set(discoveredFiles.map((item) => item.relativePath));
  const unsupportedSourceFiles = (session.discovery?.sourceInventory || [])
    .filter((item) => !supportedDiscoveredPaths.has(item.relativePath) && !item.excludedReason)
    .map((item) => item.relativePath);
  const completenessReasons = [];
  if (!discoveryComplete) completenessReasons.push('repository_discovery_completeness_unknown');
  if (failedFiles.length > 0) completenessReasons.push('file_parse_failures');
  const unresolvedImportCount = unresolvedDependencies.filter((item) => item.resolutionStatus !== 'ambiguous').length;
  const ambiguousImportCount = unresolvedDependencies.filter((item) => item.resolutionStatus === 'ambiguous').length;
  if (unresolvedImportCount > 0) completenessReasons.push('unresolved_imports');
  if (ambiguousImportCount > 0) completenessReasons.push('ambiguous_imports');
  if (callResolutionCounts.unresolved > 0) completenessReasons.push('unresolved_call_sites');
  if (callResolutionCounts.ambiguous > 0) completenessReasons.push('ambiguous_call_sites');
  if (callResolutionCounts.unsupported > 0) completenessReasons.push('unsupported_call_sites');
  if (callResolutionCounts.ignored > 0) completenessReasons.push('unclassified_call_sites');
  if (omittedCallSiteEvidence > 0) completenessReasons.push('omitted_call_site_evidence');
  if (unsupportedSourceFiles.length > 0) completenessReasons.push('unsupported_source_languages');
  const completeness = {
    repositoryDiscovery: {
      complete: discoveryComplete,
      status: discoveryComplete ? 'complete' : 'unknown',
      enumeratedFiles: session.discovery?.totalFiles ?? discoveredFiles.length,
      supportedFiles: session.discovery?.supportedFiles ?? discoveredFiles.length,
      excludedFiles: session.discovery?.excludedFiles ?? null,
      unsupportedSourceFiles: unsupportedSourceFiles.length,
      exclusionBreakdown: session.discovery?.excludedBreakdown || null,
    },
    fileParsing: {
      complete: failedFiles.length === 0 && analyzedFilesCount === totalCodeFiles,
      totalSupportedCodeFiles: totalCodeFiles,
      parsedFiles: analyzedFilesCount,
      failedFiles: failedFiles.length,
      failedFilePaths: failedFiles.map((item) => item.relativePath),
    },
    dependencyGraph: {
      complete: completenessReasons.length === 0,
      reasons: completenessReasons,
      unresolvedImports: unresolvedImportCount,
      ambiguousImports: ambiguousImportCount,
      standardLibraryImports: pythonDependencyCounts.standardLibrary,
      thirdPartyDeclaredImports: pythonDependencyCounts.thirdPartyDeclared,
      localPythonImports: pythonDependencyCounts.localImports,
      resolvedCallSites: callResolutionCounts.resolved,
      unresolvedCallSites: callResolutionCounts.unresolved,
      ambiguousCallSites: callResolutionCounts.ambiguous,
      unsupportedCallSites: callResolutionCounts.unsupported,
      unclassifiedCallSites: callResolutionCounts.ignored,
      externalCallSites: callResolutionCounts.external,
      omittedCallSiteEvidence,
      unsupportedSourceFiles: unsupportedSourceFiles.length,
    },
  };

  const summary = {
    repositoryId: session.id,
    status: analysisStatus,
    totalFiles: session.discovery?.totalFiles || discoveredFiles.length,
    totalCodeFiles,
    analyzedFiles: analyzedFilesCount,
    jsTsAnalyzedFiles: jsTsAnalyzedCount,
    pythonAnalyzedFiles: pythonAnalyzedCount,
    pendingFiles: Math.max(0, totalCodeFiles - analyzedFilesCount - failedFiles.length),
    failedFiles: failedFiles.length,
    functions: totalFunctions,
    classes: totalClasses,
    components: totalComponents,
    routes: totalRoutes,
    dependencies: totalDependencies,
    pythonDependencyCounts,
    nodes: nodes.length,
    edges: edges.length,
    deduplicatedEdges: deduplicatedEdgeCount,
    infrastructureServicesCount: infrastructure.services.length,
    architectureSignalCount: architectureSignals.length,
    crossLanguageEdgesCount: crossLanguage.links.length,
    crossLanguageCapabilities: crossLanguage.capabilities,
    restApiLinksCount: restApiLinks.links.length,
    profile,
    infrastructure: {
      composeFiles: infrastructure.composeFiles,
      services: infrastructure.services.map((s) => ({
        name: s.name,
        role: s.role,
        image: s.image,
        sourcePath: s.sourcePath,
        line: s.line,
        sourceFiles: s.sourceFiles,
        traefikEnabled: s.traefikEnabled,
        traefikRules: s.traefikRules,
        traefikTls: s.traefikTls,
        dependsOn: s.dependsOn,
      })),
    },
    completeness,
  };

  reportProgress(analysisStatus, totalCodeFiles);

  return {
    summary,
    failedFiles,
    unresolvedDependencies,
    unresolvedCallSites,
    callResolutionCounts,
    completeness,
    parsedFiles,
    architectureSignals,
    crossLanguageLinks: crossLanguage,
    restApiLinks,
    profile,
    resolutionContext,
    graph,
  };
}
