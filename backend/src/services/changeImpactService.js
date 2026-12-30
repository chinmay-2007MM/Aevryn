import crypto from 'node:crypto';
import { resolveImportTarget } from './dependencyResolverService.js';
import { traceRepositoryDataFlow } from './dataFlowTracingService.js';

const MAX_IMPACT_DEPTH = 6;
const MAX_AFFECTED_NODES = 120;
const MAX_IMPACT_STATES = 2000;
const MAX_PATHS_PER_NODE = 8;

const AUTH_PATTERN = /(auth|login|logout|token|jwt|session|password|credential|permission|rbac|oauth)/i;
const DB_PATTERN = /(model|schema|mongoose|prisma|sequelize|knex|query|database|db|repository)/i;

export class TargetResolutionError extends Error {
  constructor(message, code, statusCode = 400, extra = {}) {
    super(message);
    this.name = 'TargetResolutionError';
    this.code = code;
    this.statusCode = statusCode;
    Object.assign(this, extra);
  }
}

/**
 * Resolves a user-specified file or symbol target against the analyzed knowledge graph.
 * Returns { ambiguous: true, candidates } if multiple symbols/files match without guessing.
 */
export function resolveImpactTarget(graph, targetInput) {
  const rawType = targetInput?.type || 'auto';
  const rawValue = typeof targetInput?.value === 'string' ? targetInput.value.trim() : '';

  if (!rawValue) {
    throw new TargetResolutionError('Target value is required.', 'INVALID_IMPACT_TARGET', 400);
  }

  const nodes = graph?.nodes || [];
  const fileNodes = nodes.filter((n) => n.type === 'file');
  const symbolNodes = nodes.filter((n) =>
    n.type === 'function' || n.type === 'class' || n.type === 'component'
  );

  // Clean natural-language wrappers like "Analyze changes to authService.js"
  const cleaned = rawValue
    .replace(/^(analyze\s+changes\s+to|what\s+depends\s+on|what\s+could\s+break\s+if\s+i\s+(change|modify))\s+/i, '')
    .replace(/[?`"']/g, '')
    .trim();

  if (rawType === 'file' || (rawType === 'auto' && /\.(js|jsx|ts|tsx|mjs|cjs)$/i.test(cleaned))) {
    const normalized = cleaned.replace(/\\/g, '/').replace(/^\.\//, '');
    const exact = fileNodes.find((n) => n.relativePath === normalized);
    if (exact) {
      return { ambiguous: false, targetNode: exact, ownerFileNode: exact };
    }

    const suffixMatches = fileNodes.filter(
      (n) => n.relativePath === normalized || n.relativePath.endsWith(`/${normalized}`)
    );

    if (suffixMatches.length === 1) {
      return {
        ambiguous: false,
        targetNode: suffixMatches[0],
        ownerFileNode: suffixMatches[0],
      };
    }

    if (suffixMatches.length > 1) {
      return {
        ambiguous: true,
        candidates: suffixMatches.map((n) => ({
          id: n.id,
          type: n.type,
          label: n.label,
          relativePath: n.relativePath,
          startLine: n.startLine,
        })),
      };
    }

    if (rawType === 'file') {
      throw new TargetResolutionError(
        `Target file "${cleaned}" was not found in the analyzed repository.`,
        'TARGET_NOT_FOUND',
        404
      );
    }
  }

  // Symbol lookup (function, class, component)
  const symbolMatches = symbolNodes.filter(
    (n) => n.label === cleaned || n.label.toLowerCase() === cleaned.toLowerCase()
  );

  if (symbolMatches.length === 1) {
    const sym = symbolMatches[0];
    const ownerFile = fileNodes.find((f) => f.relativePath === sym.relativePath) || null;
    return { ambiguous: false, targetNode: sym, ownerFileNode: ownerFile };
  }

  if (symbolMatches.length > 1) {
    return {
      ambiguous: true,
      candidates: symbolMatches.map((n) => ({
        id: n.id,
        type: n.type,
        label: n.label,
        relativePath: n.relativePath,
        startLine: n.startLine,
      })),
    };
  }

  // Fallback for auto mode: try file basename without extension
  if (rawType === 'auto') {
    const fileMatches = fileNodes.filter(
      (n) => n.label.toLowerCase().startsWith(`${cleaned.toLowerCase()}.`)
    );
    if (fileMatches.length === 1) {
      return {
        ambiguous: false,
        targetNode: fileMatches[0],
        ownerFileNode: fileMatches[0],
      };
    }
    if (fileMatches.length > 1) {
      return {
        ambiguous: true,
        candidates: fileMatches.map((n) => ({
          id: n.id,
          type: n.type,
          label: n.label,
          relativePath: n.relativePath,
          startLine: n.startLine,
        })),
      };
    }
  }

  throw new TargetResolutionError(
    `Target "${cleaned}" was not found in the analyzed repository.`,
    'TARGET_NOT_FOUND',
    404
  );
}

function uniqueFunctionDefinition(functions) {
  if (functions.length <= 1) return functions[0] || null;
  const implementations = functions.filter((fn) => fn.hasBody);
  return implementations.length === 1 ? implementations[0] : null;
}

function localNameForExport(parsedFile, exportName) {
  const names = [];
  for (const item of parsedFile.exports || []) {
    if (item.kind !== 'named') continue;
    if (item.name === exportName) names.push(item.name);
    for (const binding of item.namedExportBindings || []) {
      if (binding.exportedName === exportName) names.push(binding.localName);
    }
  }
  const unique = [...new Set(names)];
  return unique.length === 1 ? unique[0] : null;
}

function findImportedBinding(parsedFile, localName, session, discoveredFileSet) {
  const matches = [];
  for (const declaration of parsedFile.imports || []) {
    let importedName = null;
    let namespace = false;
    if (declaration.defaultImport === localName) importedName = 'default';
    if (declaration.namespaceImport === localName) {
      importedName = '*';
      namespace = true;
    }
    const named = (declaration.namedImportBindings || []).find((item) => item.localName === localName);
    if (named) importedName = named.importedName;
    if (!importedName) continue;
    const resolved = resolveImportTarget(
      parsedFile.relativePath,
      declaration.source,
      discoveredFileSet,
      session.resolutionContext || null
    );
    matches.push({ declaration, importedName, namespace, resolved });
  }
  return matches.length === 1 ? matches[0] : null;
}

function resolveRouteHandlerNode(routeNode, session, nodeById, parsedByPath, discoveredFileSet) {
  const handlerName = String(routeNode.metadata?.handlerName || '');
  if (!handlerName || handlerName === '<inline>') return { node: null, unresolved: null };
  const routeFile = parsedByPath.get(routeNode.relativePath);
  if (!routeFile) return { node: null, unresolved: 'Route source file was not analyzed.' };
  const declaredTargetPath = routeNode.metadata?.handlerTargetPath;
  const declaredTarget = declaredTargetPath ? parsedByPath.get(declaredTargetPath) : null;
  if (declaredTarget && declaredTargetPath !== routeNode.relativePath) {
    const handlerLast = handlerName.split('.').at(-1);
    const expectedLine = routeNode.metadata?.handlerLine;
    const definitions = declaredTarget.functions.filter((fn) =>
      fn.name === handlerLast && (!Number.isInteger(expectedLine) || fn.startLine === expectedLine)
    );
    const definition = uniqueFunctionDefinition(definitions);
    const node = definition && (session.graph?.nodes || []).find((item) =>
      item.type === 'function' && item.relativePath === declaredTargetPath &&
      item.label === definition.name && item.startLine === definition.startLine
    );
    if (node) return { node, unresolved: null };
  }
  const parts = handlerName.split('.');
  const localBinding = parts[0];
  let targetFile = routeFile;
  let targetName = handlerName;
  let imported = null;

  if (parts.length > 1) {
    imported = findImportedBinding(routeFile, localBinding, session, discoveredFileSet);
    if (!imported || !imported.namespace || imported.resolved.resolutionStatus !== 'resolved') {
      return { node: null, unresolved: `Route handler module binding for "${handlerName}" is unresolved or ambiguous.` };
    }
    targetFile = parsedByPath.get(imported.resolved.targetPath);
    targetName = parts.at(-1);
  } else {
    const localFunctions = routeFile.functions.filter((fn) => fn.name === handlerName);
    const localFunction = uniqueFunctionDefinition(localFunctions);
    if (localFunction) {
      const node = (session.graph?.nodes || []).find((item) =>
        item.type === 'function' && item.relativePath === routeFile.relativePath &&
        item.label === localFunction.name && item.startLine === localFunction.startLine
      );
      if (node) return { node, unresolved: null };
    }
    imported = findImportedBinding(routeFile, handlerName, session, discoveredFileSet);
    if (!imported || imported.resolved.resolutionStatus !== 'resolved') {
      return { node: null, unresolved: `Route handler "${handlerName}" has no unique local or imported definition.` };
    }
    targetFile = parsedByPath.get(imported.resolved.targetPath);
    if (imported.importedName !== 'default') targetName = imported.importedName;
  }

  if (!targetFile) return { node: null, unresolved: `Route handler module for "${handlerName}" was not analyzed.` };
  let targetFunction = null;
  if (imported?.importedName === 'default') {
    targetFunction = uniqueFunctionDefinition(targetFile.functions.filter((fn) => fn.isDefaultExport));
    if (!targetFunction) {
      const defaultName = (targetFile.exports || []).find((item) => item.kind === 'default')?.name
        ?.match(/[A-Za-z_$][\w$]*\s*$/)?.[0]?.trim();
      if (defaultName) targetFunction = uniqueFunctionDefinition(targetFile.functions.filter((fn) => fn.name === defaultName));
    }
  } else {
    const localExportName = localNameForExport(targetFile, targetName);
    if (localExportName) {
      targetFunction = uniqueFunctionDefinition(targetFile.functions.filter((fn) => fn.name === localExportName));
    }
  }
  if (!targetFunction) return { node: null, unresolved: `Route handler export "${targetName}" has no unique function definition.` };
  const targetNode = (session.graph?.nodes || []).find((item) =>
    item.type === 'function' && item.relativePath === targetFile.relativePath &&
    item.label === targetFunction.name && item.startLine === targetFunction.startLine
  );
  return targetNode
    ? { node: targetNode, unresolved: null }
    : { node: null, unresolved: `Route handler definition for "${targetName}" has no graph node.` };
}

function buildRouteDispatchEvidence(session, nodeById) {
  const parsedFiles = session.parsedFiles || [];
  const parsedByPath = new Map(parsedFiles.map((item) => [item.relativePath, item]));
  const discoveredFileSet = new Set((session.discovery?.files || []).map((item) => item.relativePath));
  const edges = [];
  for (const routeNode of (session.graph?.nodes || []).filter((node) => node.type === 'api_route')) {
    const handlerName = routeNode.metadata?.handlerName;
    if (!handlerName || handlerName === '<inline>') continue;
    const resolved = resolveRouteHandlerNode(routeNode, session, nodeById, parsedByPath, discoveredFileSet);
    const routePath = routeNode.relativePath;
    const line = Number.isInteger(routeNode.startLine) ? routeNode.startLine : null;
    if (resolved.node) {
      const id = `edge:ROUTE_DISPATCHES_TO:${routeNode.id}->${resolved.node.id}`;
      edges.push({
        id,
        source: routeNode.id,
        target: resolved.node.id,
        type: 'ROUTE_DISPATCHES_TO',
        sourcePath: routePath,
        line,
        targetPath: resolved.node.relativePath,
        targetLine: resolved.node.startLine,
        evidence: `Static route handler ${handlerName}`,
        resolutionStatus: 'resolved',
      });
    } else {
      edges.push({
        id: `unresolved-route-dispatch:${routeNode.id}:${handlerName}`,
        source: routeNode.id,
        target: null,
        type: 'ROUTE_DISPATCHES_TO',
        sourcePath: routePath,
        line,
        targetPath: null,
        targetLine: null,
        evidence: resolved.unresolved,
        resolutionStatus: 'unresolved',
      });
    }
  }
  return edges;
}

function impactEdgeCertainty(edge, dependentNode) {
  const status = String(edge.resolutionStatus || '').toLowerCase();
  if (edge.type === 'IMPORTS') return status === 'resolved' ? 'verified' : null;
  if (edge.type === 'EXTENDS') return status === 'resolved' ? 'verified' : null;
  if (edge.type === 'ISSUES_REQUEST') return status === 'resolved' ? 'verified' : null;
  if (edge.type === 'ROUTE_DISPATCHES_TO') {
    if (status !== 'resolved') return null;
    return dependentNode?.type === 'api_route' &&
      dependentNode.metadata?.resolutionStatus && dependentNode.metadata.resolutionStatus !== 'resolved'
      ? 'inferred'
      : 'verified';
  }
  if (edge.type === 'HANDLES_ROUTE') {
    if (status === 'resolved') return 'verified';
    return status === 'partial' || status === 'inferred' ? 'inferred' : null;
  }
  if (edge.type === 'REST_CALLS') {
    if (status === 'confirmed') return 'verified';
    return status === 'inferred' ? 'inferred' : null;
  }
  // These graph edges originate in source, but their destination is selected by
  // symbol/name matching. Keep them usable only with explicit inferred status.
  if (edge.type === 'CALLS' || edge.type === 'RENDERS_COMPONENT') {
    if (edge.type === 'CALLS' && status === 'resolved' && edge.callerNodeId === edge.source) return 'verified';
    return status === 'resolved' || status === 'inferred' ? 'inferred' : null;
  }
  if (edge.type === 'CROSS_LANGUAGE_CALLS') {
    if (status === 'confirmed' || status === 'resolved') return 'verified';
    return status === 'inferred' ? 'inferred' : null;
  }
  return null;
}

function impactEdgeEvidence(edge, nodeById) {
  const sourceNode = nodeById.get(edge.source);
  const targetNode = nodeById.get(edge.target);
  return {
    id: edge.id,
    type: edge.type,
    sourceNodeId: edge.source,
    targetNodeId: edge.target,
    traversedFromNodeId: edge.target,
    traversedToNodeId: edge.source,
    sourcePath: edge.sourcePath || sourceNode?.relativePath || null,
    line: Number.isInteger(edge.line) ? edge.line : null,
    targetPath: edge.targetPath || targetNode?.relativePath || null,
    targetLine: Number.isInteger(edge.targetLine) ? edge.targetLine : null,
    resolutionStatus: edge.resolutionStatus || 'unknown',
    evidence: edge.evidence || null,
    resolutionEvidence: edge.resolutionEvidence || null,
    confidence: edge.confidence || null,
    callerScope: edge.callerScope || null,
  };
}

/**
 * Transparent, explainable risk scoring model (0-100).
 * Formula:
 * - Direct dependents: min(directCount * 8, 24)
 * - Indirect dependents: min(indirectCount * 4, 20)
 * - Public/exported surface affected: +10
 * - API routes affected: min(routeCount * 10, 20)
 * - Auth/security logic involved: +15
 * - Database operations involved: +15
 * - Multiple frontend components affected (>= 2): +10
 * - Unresolved dependencies present: +6
 */
function assessImpactRisk({
  targetNode,
  ownerFileNode,
  directDependents,
  indirectDependents,
  affectedRoutes,
  affectedComponents,
  relatedTraces,
  unresolvedDependencies,
  unresolvedRelationships = [],
  inferredAffectedRoutes = [],
  traversal = null,
  analysisCompleteness = null,
}) {
  const factors = [];
  let score = 0;

  if (directDependents.length > 0) {
    const pts = Math.min(directDependents.length * 8, 24);
    score += pts;
    factors.push({
      name: 'Direct Dependents',
      points: pts,
      evidence: `${directDependents.length} direct dependent(s): ${directDependents.filter((item) => item.certainty === 'verified').length} verified and ${directDependents.filter((item) => item.certainty !== 'verified').length} inferred.`,
    });
  }

  if (indirectDependents.length > 0) {
    const pts = Math.min(indirectDependents.length * 4, 20);
    score += pts;
    factors.push({
      name: 'Transitive Dependents',
      points: pts,
      evidence: `${indirectDependents.length} transitive dependent(s): ${indirectDependents.filter((item) => item.certainty === 'verified').length} verified and ${indirectDependents.filter((item) => item.certainty !== 'verified').length} inferred.`,
    });
  }

  const hasPublicExports =
    Boolean(targetNode.metadata?.isExported) ||
    (ownerFileNode?.metadata?.exports?.length || 0) > 0;
  if (hasPublicExports) {
    score += 10;
    factors.push({
      name: 'Public Exports Affected',
      points: 10,
      evidence: `Target exposes exported symbols consumed by other modules.`,
    });
  }

  if (affectedRoutes.length > 0) {
    const pts = Math.min(affectedRoutes.length * 10, 20);
    score += pts;
    factors.push({
      name: 'API Contract Surface',
      points: pts,
      evidence: `${affectedRoutes.length} API route(s) are connected to this target.`,
    });
  }

  const combinedText = [
    targetNode.relativePath,
    targetNode.label,
    ...directDependents.map((d) => `${d.relativePath} ${d.label}`),
    ...affectedRoutes.map((r) => r.label),
  ].join(' ');

  if (AUTH_PATTERN.test(combinedText)) {
    score += 15;
    factors.push({
      name: 'Authentication / Security Logic',
      points: 15,
      evidence: 'Target or affected path involves authentication, session, or token handling.',
    });
  }

  const hasDbInTrace = relatedTraces.some((t) => t.relatedDatabaseOperations.length > 0);
  if (hasDbInTrace || DB_PATTERN.test(combinedText)) {
    score += 15;
    factors.push({
      name: 'Database / Persistence Layer',
      points: 15,
      evidence: hasDbInTrace
        ? 'Related data-flow traces include database operations.'
        : 'Target or dependents reference database/model layer symbols.',
    });
  }

  if (affectedComponents.length >= 2) {
    score += 10;
    factors.push({
      name: 'Multiple Frontend Consumers',
      points: 10,
      evidence: `${affectedComponents.length} frontend components may be affected.`,
    });
  }

  if (unresolvedDependencies.length > 0) {
    score += 6;
    factors.push({
      name: 'Unresolved Dependencies',
      points: 6,
      evidence: `${unresolvedDependencies.length} unresolved import(s) introduce static analysis uncertainty.`,
    });
  }
  score = Math.min(score, 100);

  let level = 'LOW';
  if (score >= 75) level = 'CRITICAL';
  else if (score >= 50) level = 'HIGH';
  else if (score >= 25) level = 'MEDIUM';

  const uncertainty = [
    'Risk is estimated from static AST and dependency analysis, not runtime execution.',
  ];
  if (unresolvedDependencies.length > 0) {
    uncertainty.push(
      `${unresolvedDependencies.length} unresolved import(s) could hide additional downstream consumers.`
    );
  }
  if (relatedTraces.length === 0) {
    uncertainty.push('No end-to-end data-flow trace was matched for this target.');
  }
  if (unresolvedRelationships.length > 0) {
    uncertainty.push(`${unresolvedRelationships.length} source relationships remain unresolved near the affected graph.`);
  }
  if (inferredAffectedRoutes.length > 0) {
    uncertainty.push(`${inferredAffectedRoutes.length} route(s) have only inferred dependency paths and are not listed as confirmed affected routes.`);
  }
  if (traversal?.truncated) {
    uncertainty.push(`Impact traversal is incomplete: ${traversal.reasons.join(', ')}.`);
  }
  if (analysisCompleteness && analysisCompleteness.dependencyGraph?.complete === false) {
    const depReasons = Array.isArray(analysisCompleteness.dependencyGraph.reasons) &&
      analysisCompleteness.dependencyGraph.reasons.length > 0
      ? analysisCompleteness.dependencyGraph.reasons.join(', ')
      : 'incomplete_dependency_graph';
    uncertainty.push(
      `Dependency graph is incomplete (${depReasons}); missing or unresolved relationships may hide additional dependents.`
    );
  }
  if (
    directDependents.length === 0 &&
    indirectDependents.length === 0 &&
    analysisCompleteness?.complete === false
  ) {
    uncertainty.push(
      'Zero discovered dependents does not prove this target is unused because repository analysis or traversal is incomplete.'
    );
  }

  return {
    level,
    score,
    maxScore: 100,
    formula:
      'min(direct*8,24) + min(indirect*4,20) + exports(10) + min(routes*10,20) + auth(15) + db(15) + multiUI(10) + unresolved(6)',
    factors,
    uncertainty,
  };
}

function buildDeterministicPlan({
  targetNode,
  ownerFileNode,
  directDependents,
  indirectDependents,
  affectedRoutes,
  affectedComponents,
  relatedTraces,
  discoveredFiles,
}) {
  const existingTestFiles = (discoveredFiles || [])
    .filter((f) => /\.(test|spec)\.(js|jsx|ts|tsx)$/i.test(f.relativePath))
    .map((f) => f.relativePath);

  const requiredChanges = [
    {
      filePath: targetNode.relativePath || ownerFileNode?.relativePath,
      symbol: targetNode.label,
      priority: 'required',
      reason: 'Primary target selected for modification.',
      suggestedChange: `Implement intended update in ${targetNode.label} while auditing exported signatures and return shapes.`,
      dependenciesToPreserve: directDependents.slice(0, 5).map((d) => d.relativePath || d.label),
      compatibilityConcerns:
        directDependents.length > 0
          ? `Signature or behavior changes will directly impact ${directDependents.length} dependent(s).`
          : 'No direct internal dependents detected; verify external callers if exported.',
      recommendedTests: ['Unit tests covering modified behavior and edge cases.'],
    },
  ];

  const recommendedChanges = directDependents
    .filter((d) => d.relativePath && d.relativePath !== targetNode.relativePath)
    .slice(0, 8)
    .map((dep) => ({
      filePath: dep.relativePath,
      symbol: dep.label,
      priority: 'recommended',
      reason: `Direct dependency via ${dep.relationshipType} (${dep.certainty}; ${dep.evidence || 'source edge recorded'}).`,
      suggestedChange: `Verify call sites and imports in ${dep.relativePath} (line ${dep.line || dep.startLine || 1}) remain compatible.`,
      dependenciesToPreserve: [targetNode.label],
      compatibilityConcerns:
        dep.type === 'api_route'
          ? 'Route handler contract or HTTP response shape may change.'
          : 'Caller expectations on arguments or return values may be affected.',
      recommendedTests:
        dep.type === 'api_route'
          ? [`API integration test for ${dep.label}`]
          : [`Integration test verifying ${dep.label} with updated ${targetNode.label}`],
    }));

  const optionalImprovements = indirectDependents
    .filter((d) => d.relativePath)
    .slice(0, 5)
    .map((dep) => ({
      filePath: dep.relativePath,
      symbol: dep.label,
      priority: 'optional',
      reason: `Transitively affected at depth ${dep.depth} via ${dep.dependencyPath.join(' -> ')}.`,
      suggestedChange: `Review downstream behavior in ${dep.relativePath} for regression safety.`,
      dependenciesToPreserve: dep.dependencyPath,
      compatibilityConcerns: 'Indirect behavioral side effects.',
      recommendedTests: ['Regression smoke test'],
    }));

  // Testing recommendations tied to affected functionality
  const testingRecommendations = [
    {
      category: 'Unit Tests',
      protects: `${targetNode.label} in ${targetNode.relativePath}`,
      recommendation: `Add or update unit tests for ${targetNode.label} covering normal, boundary, and error paths.`,
    },
  ];

  if (directDependents.length > 0) {
    testingRecommendations.push({
      category: 'Integration Tests',
      protects: `${directDependents.length} direct dependent module(s)`,
      recommendation: `Verify integration between ${targetNode.label} and direct consumers (${directDependents
        .slice(0, 3)
        .map((d) => d.label)
        .join(', ')}).`,
    });
  }

  if (affectedRoutes.length > 0) {
    testingRecommendations.push({
      category: 'API Tests',
      protects: `Express routes: ${affectedRoutes.map((r) => r.label).join(', ')}`,
      recommendation: `Test HTTP status codes, request validation, and response payloads for affected endpoints.`,
    });
  }

  if (affectedComponents.length > 0) {
    testingRecommendations.push({
      category: 'Frontend Component Tests',
      protects: `UI components: ${affectedComponents.map((c) => c.label).join(', ')}`,
      recommendation: `Verify component rendering, event handlers, and error states for affected UI views.`,
    });
  }

  if (AUTH_PATTERN.test(`${targetNode.relativePath} ${targetNode.label}`)) {
    testingRecommendations.push({
      category: 'Authentication & Authorization Tests',
      protects: 'Auth/session security boundaries',
      recommendation: 'Verify invalid credentials, expired tokens, and unauthorized access remain rejected.',
    });
  }

  if (relatedTraces.some((t) => t.relatedDatabaseOperations.length > 0)) {
    testingRecommendations.push({
      category: 'Database Tests',
      protects: 'Persistence queries and model contracts',
      recommendation: 'Verify database read/write queries and schema assumptions against test fixtures.',
    });
  }

  return {
    implementationPlan: {
      requiredChanges,
      recommendedChanges,
      optionalImprovements,
    },
    testingRecommendations,
    existingTestsFound: existingTestFiles,
  };
}

/**
 * Runs deterministic static change-impact analysis on an analyzed repository session.
 */
export function analyzeChangeImpact(session, targetInput) {
  const graph = session.graph;
  if (!graph) {
    throw new TargetResolutionError(
      'Repository must be analyzed before running impact analysis.',
      'ANALYSIS_NOT_READY',
      409
    );
  }

  const resolution = resolveImpactTarget(graph, targetInput);
  if (resolution.ambiguous) {
    return {
      disambiguationRequired: true,
      candidates: resolution.candidates,
    };
  }

  const { targetNode, ownerFileNode } = resolution;
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const edges = graph.edges || [];

  // Build reverse adjacency from source-supported graph edges. Edges whose target
  // was selected heuristically stay explicitly inferred; unresolved edges never
  // participate in confirmed dependency paths.
  const reverseAdj = new Map();
  const unresolvedGraphEdges = [];
  const addReverse = (key, entry) => {
    if (!reverseAdj.has(key)) reverseAdj.set(key, []);
    reverseAdj.get(key).push(entry);
  };

  const routeDispatchEdges = buildRouteDispatchEvidence(session, nodeById);
  const impactEdges = [
    ...edges.filter((edge) => edge.type !== 'ROUTE_DISPATCHES_TO'),
    ...routeDispatchEdges,
  ];
  for (const edge of impactEdges) {
    const callerNode = edge.type === 'CALLS' && edge.callerNodeId
      ? nodeById.get(edge.callerNodeId)
      : null;
    const impactEdge = callerNode ? { ...edge, source: callerNode.id } : edge;
    const isFileHandledRoute = impactEdge.type === 'HANDLES_ROUTE';
    const dependent = nodeById.get(isFileHandledRoute ? impactEdge.target : impactEdge.source);
    const dependency = nodeById.get(isFileHandledRoute ? impactEdge.source : impactEdge.target);
    if (['unresolved', 'dynamic', 'unsupported', 'ambiguous', 'unresolved_out_of_bounds'].includes(
      String(impactEdge.resolutionStatus || '').toLowerCase()
    )) {
      if (dependent || dependency) unresolvedGraphEdges.push(impactEdge);
      continue;
    }
    if (!dependent || !dependency) continue;
    const certainty = impactEdgeCertainty(impactEdge, dependent);
    if (!certainty) continue;
    const orientedEdge = isFileHandledRoute
      ? { ...impactEdge, source: impactEdge.target, target: impactEdge.source }
      : impactEdge;
    addReverse(orientedEdge.target, { dependent, edge: orientedEdge, edgeCertainty: certainty });
  }
  for (const entries of reverseAdj.values()) {
    entries.sort((a, b) =>
      String(a.dependent.relativePath || a.dependent.label).localeCompare(String(b.dependent.relativePath || b.dependent.label)) ||
      (a.edge.line || 0) - (b.edge.line || 0) ||
      String(a.edge.id).localeCompare(String(b.edge.id))
    );
  }

  const queue = [{ nodeId: targetNode.id, depth: 0, nodePath: [targetNode.id], edgePath: [], visited: new Set([targetNode.id]), certainty: 'verified' }];
  const dependentRecords = new Map();
  const reachedNodeIds = new Set([targetNode.id]);
  const truncationReasons = new Set();
  let queueIndex = 0;
  let exploredStates = 0;
  let omittedPaths = 0;
  let stopForNodeLimit = false;

  while (queueIndex < queue.length && exploredStates < MAX_IMPACT_STATES) {
    const current = queue[queueIndex++];
    exploredStates += 1;
    const neighbors = reverseAdj.get(current.nodeId) || [];
    if (current.depth >= MAX_IMPACT_DEPTH) {
      if (neighbors.some(({ dependent }) => !current.visited.has(dependent.id))) {
        truncationReasons.add('max_depth');
      }
      continue;
    }

    for (const { dependent, edge, edgeCertainty } of neighbors) {
      if (current.visited.has(dependent.id)) continue;
      let record = dependentRecords.get(dependent.id);
      if (!record && dependentRecords.size >= MAX_AFFECTED_NODES) {
        truncationReasons.add('max_affected_nodes');
        stopForNodeLimit = true;
        break;
      }

      const nextCertainty = current.certainty === 'inferred' || edgeCertainty === 'inferred'
        ? 'inferred'
        : 'verified';
      const nodePath = [...current.nodePath, dependent.id];
      const edgePath = [...current.edgePath, edge];
      const dependencyPath = [
        targetNode.label,
        ...nodePath.slice(1).map((id) => {
          const node = nodeById.get(id);
          if (node?.type === 'api_route') return `${node.label} (${node.relativePath}:${node.startLine})`;
          return node?.relativePath || node?.label || id;
        }),
      ];
      const pathSignature = edgePath.map((item) => item.id).join('|');
      const pathEvidence = {
        certainty: nextCertainty,
        resolutionStatus: nextCertainty === 'verified' ? 'confirmed' : 'inferred',
        dependencyPath,
        edges: edgePath.map((item) => impactEdgeEvidence(item, nodeById)),
      };

      if (!record) {
        record = {
          id: dependent.id,
          type: dependent.type,
          label: dependent.label,
          relativePath: dependent.relativePath,
          startLine: dependent.startLine,
          endLine: dependent.endLine,
          relationshipType: edge.type,
          evidence: edge.evidence || null,
          line: Number.isInteger(edge.line) ? edge.line : null,
          depth: current.depth + 1,
          dependencyPath,
          dependencyPaths: [],
          certainty: nextCertainty,
          resolutionStatus: pathEvidence.resolutionStatus,
        };
        dependentRecords.set(dependent.id, record);
      }

      if (!record.dependencyPaths.some((item) => item.signature === pathSignature)) {
        if (record.dependencyPaths.length < MAX_PATHS_PER_NODE) {
          record.dependencyPaths.push({ signature: pathSignature, ...pathEvidence });
        } else {
          omittedPaths += 1;
          truncationReasons.add('max_paths_per_node');
        }
      }
      if (record.dependencyPaths.some((item) => item.certainty === 'verified')) {
        record.certainty = 'verified';
        record.resolutionStatus = 'confirmed';
      }
      reachedNodeIds.add(dependent.id);

      const nextVisited = new Set(current.visited);
      nextVisited.add(dependent.id);
      queue.push({
        nodeId: dependent.id,
        depth: current.depth + 1,
        nodePath,
        edgePath,
        visited: nextVisited,
        certainty: nextCertainty,
      });
    }
    if (stopForNodeLimit) break;
  }
  if (queueIndex < queue.length && exploredStates >= MAX_IMPACT_STATES) {
    truncationReasons.add('max_traversal_states');
  }

  const allAffected = Array.from(dependentRecords.values());
  const directDependents = allAffected.filter((record) => record.depth === 1);
  const indirectDependents = allAffected.filter((record) => record.depth > 1);
  const routeRecords = allAffected.filter((record) => record.type === 'api_route');
  const hasVerifiedPath = (record) => record.dependencyPaths.some((item) => item.certainty === 'verified');
  const affectedRoutes = routeRecords.filter(hasVerifiedPath);
  const inferredAffectedRoutes = routeRecords.filter((record) => !hasVerifiedPath(record));
  const componentRecords = allAffected.filter((record) => record.type === 'component');
  const affectedComponents = componentRecords.filter(hasVerifiedPath);
  const inferredAffectedComponents = componentRecords.filter((record) => !hasVerifiedPath(record));
  const impactPaths = allAffected.flatMap((record) => record.dependencyPaths.map((item) => ({
    dependentId: record.id,
    dependentType: record.type,
    dependentPath: record.relativePath,
    depth: item.edges.length,
    certainty: item.certainty,
    resolutionStatus: item.resolutionStatus,
    dependencyPath: item.dependencyPath,
    edges: item.edges,
  })));
  const evidenceList = allAffected.map((record) => ({
    source: record.relativePath || record.label,
    target: targetNode.relativePath || targetNode.label,
    relationship: record.relationshipType,
    line: record.line,
    evidence: record.evidence,
    impactDepth: record.depth,
    certainty: record.certainty,
    dependencyPaths: record.dependencyPaths.map(({ signature, ...item }) => item),
  }));

  const unresolvedRelationships = unresolvedGraphEdges
    .filter((edge) => reachedNodeIds.has(edge.source) || reachedNodeIds.has(edge.target))
    .map((edge) => ({
      type: edge.type,
      sourcePath: edge.sourcePath || nodeById.get(edge.source)?.relativePath || null,
      line: Number.isInteger(edge.line) ? edge.line : null,
      targetPath: edge.targetPath || nodeById.get(edge.target)?.relativePath || null,
      targetLine: Number.isInteger(edge.targetLine) ? edge.targetLine : null,
      resolutionStatus: edge.resolutionStatus,
      evidence: edge.evidence || null,
    }));

  // Related data flows: run tracer on target + check existing session traces
  const traceCandidate = traceRepositoryDataFlow(session, targetNode.label);
  const allTraces = [traceCandidate, ...Array.from(session.traces?.values() || [])];
  const seenTraceIds = new Set();
  const relatedTraces = [];

  const targetRelPath = targetNode.relativePath || ownerFileNode?.relativePath;

  for (const tr of allTraces) {
    if (!tr || seenTraceIds.has(tr.traceId)) continue;
    for (const pathObj of tr.paths || []) {
      const matchesTarget = pathObj.steps.some((step) => targetNode.type === 'file'
        ? step.filePath === targetRelPath
        : step.filePath === targetNode.relativePath &&
          step.symbolName === targetNode.label &&
          step.startLine === targetNode.startLine);
      if (!matchesTarget) continue;

      seenTraceIds.add(tr.traceId);
      const first = pathObj.steps[0];
      const last = pathObj.steps[pathObj.steps.length - 1];
      relatedTraces.push({
        traceId: tr.traceId,
        entryPoint: first ? `${first.symbolName} (${first.filePath}:${first.startLine})` : null,
        targetSymbol: targetNode.label,
        exitPoint: last ? `${last.symbolName} (${last.filePath}:${last.startLine})` : null,
        affectedComponents: pathObj.steps
          .filter((s) => s.operationType === 'component')
          .map((s) => ({ symbol: s.symbolName, filePath: s.filePath, line: s.startLine })),
        relatedRoutes: pathObj.steps
          .filter((s) => s.operationType === 'api_route')
          .map((s) => ({ symbol: s.symbolName, filePath: s.filePath, line: s.startLine })),
        relatedControllersAndServices: pathObj.steps
          .filter((s) => s.operationType === 'controller' || s.operationType === 'service')
          .map((s) => ({ symbol: s.symbolName, filePath: s.filePath, line: s.startLine })),
        relatedDatabaseOperations: pathObj.steps
          .filter((s) => s.operationType === 'database_operation')
          .map((s) => ({ symbol: s.symbolName, filePath: s.filePath, line: s.startLine })),
        steps: pathObj.steps,
      });
      break;
    }
  }

  const affectedPathSet = new Set([
    targetRelPath,
    ...allAffected.map((d) => d.relativePath).filter(Boolean),
  ]);
  const unresolvedDependencies = (session.analysis?.unresolvedDependencies || []).filter((u) =>
    affectedPathSet.has(u.sourcePath)
  );
  const unresolvedCallSites = (session.analysis?.unresolvedCallSites || [])
    .filter((item) => {
      const evidencePaths = [item.targetPath, ...(item.candidatePaths || [])].filter(Boolean);
      const callerReached = item.callerNodeId
        ? reachedNodeIds.has(item.callerNodeId)
        : affectedPathSet.has(item.sourcePath);
      return callerReached || evidencePaths.some((relativePath) => affectedPathSet.has(relativePath));
    })
    .map((item) => ({
      type: 'CALLS',
      sourcePath: item.sourcePath || null,
      line: Number.isInteger(item.line) ? item.line : null,
      targetPath: item.targetPath || null,
      targetLine: null,
      callerNodeId: item.callerNodeId || null,
      resolutionStatus: item.status || 'unresolved',
      reason: item.reason || 'unresolved_call_target',
      evidence: item.evidence || item.callee || null,
    }));
  const uniqueUnresolved = new Map();
  for (const item of [...unresolvedRelationships, ...unresolvedCallSites]) {
    const key = `${item.type}:${item.sourcePath}:${item.line}:${item.targetPath}:${item.resolutionStatus}:${item.evidence}`;
    if (!uniqueUnresolved.has(key)) uniqueUnresolved.set(key, item);
  }
  const relevantUnresolvedRelationships = Array.from(uniqueUnresolved.values());

  const graphCompleteness = session.analysis?.completeness || session.completeness || null;
  const discoveryComplete = graphCompleteness?.repositoryDiscovery?.complete === true;
  const parsingComplete = graphCompleteness?.fileParsing?.complete === true;
  const dependencyGraphComplete = graphCompleteness?.dependencyGraph?.complete === true;
  const traversalBudgetComplete = truncationReasons.size === 0;
  const overallComplete =
    discoveryComplete &&
    parsingComplete &&
    dependencyGraphComplete &&
    traversalBudgetComplete;

  const traversal = {
    complete: traversalBudgetComplete,
    scope: 'bfs_budget_only',
    graphComplete: dependencyGraphComplete,
    impactComplete: overallComplete,
    truncated: truncationReasons.size > 0,
    reasons: Array.from(truncationReasons),
    limits: {
      maxDepth: MAX_IMPACT_DEPTH,
      maxAffectedNodes: MAX_AFFECTED_NODES,
      maxTraversalStates: MAX_IMPACT_STATES,
      maxPathsPerNode: MAX_PATHS_PER_NODE,
    },
    exploredStates,
    affectedNodes: allAffected.length,
    recordedImpactPaths: impactPaths.length,
    omittedPaths,
  };

  const analysisCompleteness = {
    repositoryDiscovery: graphCompleteness?.repositoryDiscovery || {
      complete: false,
      status: 'unknown',
      reasons: ['repository_discovery_completeness_unavailable'],
    },
    fileParsing: graphCompleteness?.fileParsing || {
      complete: false,
      reasons: ['file_parsing_completeness_unavailable'],
    },
    dependencyGraph: graphCompleteness?.dependencyGraph || {
      complete: false,
      reasons: ['dependency_graph_completeness_unavailable'],
    },
    traversal,
  };
  analysisCompleteness.complete = overallComplete;
  analysisCompleteness.status = overallComplete
    ? 'complete'
    : traversal.truncated
      ? 'incomplete_traversal'
      : 'incomplete_analysis';

  const impactCompletenessReasons = Array.from(new Set([
    ...Array.from(truncationReasons),
    ...(Array.isArray(analysisCompleteness.dependencyGraph?.reasons)
      ? analysisCompleteness.dependencyGraph.reasons
      : []),
    ...(Array.isArray(analysisCompleteness.fileParsing?.reasons)
      ? analysisCompleteness.fileParsing.reasons
      : []),
    ...(Array.isArray(analysisCompleteness.repositoryDiscovery?.reasons)
      ? analysisCompleteness.repositoryDiscovery.reasons
      : []),
  ]));
  const impactCompleteness = {
    complete: overallComplete,
    status: analysisCompleteness.status,
    traversalBudgetComplete,
    graphComplete: dependencyGraphComplete,
    reasons: impactCompletenessReasons,
  };

  const riskAssessment = assessImpactRisk({
    targetNode,
    ownerFileNode,
    directDependents,
    indirectDependents,
    affectedRoutes,
    affectedComponents,
    relatedTraces,
    unresolvedDependencies,
    unresolvedRelationships: relevantUnresolvedRelationships,
    inferredAffectedRoutes,
    traversal,
    analysisCompleteness,
  });

  const { implementationPlan, testingRecommendations, existingTestsFound } =
    buildDeterministicPlan({
      targetNode,
      ownerFileNode,
      directDependents,
      indirectDependents,
      affectedRoutes,
      affectedComponents,
      relatedTraces,
      discoveredFiles: session.discovery?.files || [],
    });

  return {
    disambiguationRequired: false,
    analysisId: crypto.randomUUID(),
    repositoryId: session.id,
    createdAt: new Date().toISOString(),
    target: {
      id: targetNode.id,
      type: targetNode.type,
      label: targetNode.label,
      relativePath: targetNode.relativePath,
      startLine: targetNode.startLine,
      endLine: targetNode.endLine,
    },
    directDependents,
    indirectDependents,
    affectedRoutes,
    inferredAffectedRoutes,
    affectedComponents,
    inferredAffectedComponents,
    impactPaths,
    traversal,
    impactCompleteness,
    relatedTraces,
    riskAssessment,
    evidence: evidenceList,
    unresolvedDependencies,
    unresolvedRelationships: relevantUnresolvedRelationships,
    analysisCompleteness,
    implementationPlan,
    testingRecommendations,
    existingTestsFound,
    limitations: riskAssessment.uncertainty,
  };
}
