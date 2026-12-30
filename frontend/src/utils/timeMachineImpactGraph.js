const VALID_CERTAINTY = new Set(['verified', 'inferred']);
const NON_TRAVERSABLE_STATUSES = new Set([
  'unresolved',
  'dynamic',
  'unsupported',
  'ambiguous',
  'unresolved_out_of_bounds',
]);
const TRUNCATION_REASON_LABELS = {
  max_depth: 'maximum traversal depth reached',
  max_affected_nodes: 'maximum affected-node count reached',
  max_traversal_states: 'maximum traversal states reached',
  max_paths_per_node: 'maximum retained paths per node reached',
};

function sourceLine(value) {
  return Number.isInteger(value) && value > 0 ? value : null;
}

export function describeImpactTraversal(traversal, { omittedPathCount = 0, unbackedAffectedCount = 0 } = {}) {
  const invalidEvidence = omittedPathCount > 0 || unbackedAffectedCount > 0;
  const incomplete = traversal?.truncated === true || traversal?.complete === false || invalidEvidence;
  const reasons = (Array.isArray(traversal?.reasons) ? traversal.reasons : [])
    .map((reason) => TRUNCATION_REASON_LABELS[reason] || reason);
  if (omittedPathCount > 0) reasons.push(`${omittedPathCount} impact path(s) failed frontend continuity checks`);
  if (unbackedAffectedCount > 0) reasons.push(`${unbackedAffectedCount} affected item(s) lacked path evidence`);
  const limits = traversal?.limits || {};
  const limitsText = [
    Number.isInteger(limits.maxDepth) && `depth ${limits.maxDepth}`,
    Number.isInteger(limits.maxAffectedNodes) && `${limits.maxAffectedNodes} affected nodes`,
    Number.isInteger(limits.maxTraversalStates) && `${limits.maxTraversalStates} traversal states`,
    Number.isInteger(limits.maxPathsPerNode) && `${limits.maxPathsPerNode} paths per node`,
  ].filter(Boolean).join(' · ');
  return {
    incomplete,
    title: incomplete ? 'Impact analysis is incomplete' : null,
    message: 'Available evidence paths are shown below. Unvisited or omitted relationships are not inferred.',
    reasons,
    limitsText,
  };
}

export function resolveImpactAnalysisResponse(response) {
  if (response?.disambiguationRequired === true) {
    return {
      kind: 'disambiguation',
      candidates: Array.isArray(response.candidates) ? response.candidates : [],
    };
  }
  if (
    response?.impactAnalysis &&
    typeof response.impactAnalysis === 'object' &&
    !Array.isArray(response.impactAnalysis) &&
    response.impactAnalysis.target?.id
  ) {
    return { kind: 'result', impact: response.impactAnalysis };
  }
  return { kind: 'invalid' };
}

export function createImpactSourceTarget({ filePath, line, title, evidence }) {
  if (!filePath) return null;
  const target = { filePath, title, evidence };
  if (sourceLine(line) !== null) {
    target.lineStart = line;
    target.lineEnd = line;
  }
  return target;
}

export function getImpactEdgePresentation(edge) {
  const inferred = edge?.certainty === 'inferred';
  const impactLabel = (Array.isArray(edge?.impactKinds) ? edge.impactKinds : [])
    .map((kind) => kind.toUpperCase())
    .join(' / ');
  return {
    inferred,
    color: inferred ? '#fbbf24' : '#22d3ee',
    strokeDasharray: inferred ? '6 5' : undefined,
    label: `${impactLabel}${impactLabel ? ' · ' : ''}${edge?.type || 'RELATIONSHIP'}${inferred ? ' · INFERRED' : ''}`,
  };
}

function pathSignature(path) {
  return `${path.dependentId}:${path.edges.map((edge) => edge.id || [
    edge.type,
    edge.traversedFromNodeId,
    edge.traversedToNodeId,
    edge.sourcePath,
    edge.line,
    edge.targetPath,
    edge.targetLine,
  ].join(':')).join('|')}`;
}

function edgeSignature(edge) {
  return JSON.stringify([
    edge.id || null,
    edge.type,
    edge.traversedFromNodeId,
    edge.traversedToNodeId,
    edge.sourcePath || null,
    sourceLine(edge.line),
    edge.targetPath || null,
    sourceLine(edge.targetLine),
    edge.evidence || null,
  ]);
}

function normalizeUnresolved(impact) {
  const items = [
    ...(Array.isArray(impact?.unresolvedRelationships) ? impact.unresolvedRelationships : []),
    ...(Array.isArray(impact?.unresolvedDependencies) ? impact.unresolvedDependencies : []).map((item) => ({
      ...item,
      type: item.type || item.relationshipType || 'IMPORTS',
      targetPath: item.targetPath || item.specifier || null,
    })),
  ];
  const unique = new Map();
  for (const item of items) {
    const normalized = {
      type: item?.type || 'UNRESOLVED',
      sourcePath: item?.sourcePath || null,
      line: sourceLine(item?.line),
      targetPath: item?.targetPath || null,
      targetLine: sourceLine(item?.targetLine),
      resolutionStatus: item?.resolutionStatus || 'unresolved',
      evidence: item?.evidence || item?.reason || null,
    };
    const key = JSON.stringify(normalized);
    if (!unique.has(key)) unique.set(key, { id: `unresolved:${key}`, ...normalized });
  }
  return [...unique.values()];
}

function validatePath(path, targetId, nodesById) {
  if (!path || !VALID_CERTAINTY.has(path.certainty) || !Array.isArray(path.edges) || path.edges.length === 0) {
    return false;
  }
  if (!path.dependentId || path.depth !== path.edges.length || !nodesById.has(path.dependentId)) return false;

  let currentId = targetId;
  const visited = new Set([targetId]);
  for (const edge of path.edges) {
    const edgeStatus = String(edge?.resolutionStatus || '').toLowerCase();
    if (
      !edge?.type ||
      NON_TRAVERSABLE_STATUSES.has(edgeStatus) ||
      edge.traversedFromNodeId !== currentId ||
      (edge.targetNodeId && edge.targetNodeId !== edge.traversedFromNodeId) ||
      (edge.sourceNodeId && edge.sourceNodeId !== edge.traversedToNodeId) ||
      !edge.traversedToNodeId ||
      !nodesById.has(edge.traversedToNodeId) ||
      visited.has(edge.traversedToNodeId)
    ) return false;
    visited.add(edge.traversedToNodeId);
    currentId = edge.traversedToNodeId;
  }
  return currentId === path.dependentId;
}

/**
 * Builds a display model exclusively from backend impactPaths. The dependent
 * arrays provide node metadata only; they never create graph relationships.
 */
export function buildImpactGraphModel(impact) {
  const target = impact?.target || null;
  const affected = [
    ...(Array.isArray(impact?.directDependents) ? impact.directDependents : []),
    ...(Array.isArray(impact?.indirectDependents) ? impact.indirectDependents : []),
  ];
  const nodesById = new Map();
  for (const node of [...(target ? [target] : []), ...affected]) {
    if (node?.id && !nodesById.has(node.id)) nodesById.set(node.id, node);
  }

  const rawPaths = Array.isArray(impact?.impactPaths) ? impact.impactPaths : [];
  const acceptedPaths = [];
  const seenPathSignatures = new Set();
  let omittedPathCount = 0;
  for (const path of rawPaths) {
    if (!target?.id || !validatePath(path, target.id, nodesById)) {
      omittedPathCount += 1;
      continue;
    }
    const signature = pathSignature(path);
    if (seenPathSignatures.has(signature)) continue;
    seenPathSignatures.add(signature);
    acceptedPaths.push({ ...path, signature });
  }

  const nodeDepths = new Map([[target?.id, 0]]);
  const nodeCertainties = new Map();
  const nodeImpactKinds = new Map();
  const edgesBySignature = new Map();
  for (const path of acceptedPaths) {
    path.edges.forEach((edge, index) => {
      const depth = index + 1;
      const nodeId = edge.traversedToNodeId;
      nodeDepths.set(nodeId, Math.min(nodeDepths.get(nodeId) ?? Infinity, depth));
      if (!nodeCertainties.has(nodeId)) nodeCertainties.set(nodeId, new Set());
      nodeCertainties.get(nodeId).add(path.certainty);
      if (!nodeImpactKinds.has(nodeId)) nodeImpactKinds.set(nodeId, new Set());
      nodeImpactKinds.get(nodeId).add(depth === 1 ? 'direct' : 'transitive');

      const key = edgeSignature(edge);
      let displayEdge = edgesBySignature.get(key);
      if (!displayEdge) {
        displayEdge = {
          id: `impact:${key}`,
          source: edge.traversedFromNodeId,
          target: edge.traversedToNodeId,
          type: edge.type,
          sourcePath: edge.sourcePath || null,
          line: sourceLine(edge.line),
          targetPath: edge.targetPath || null,
          targetLine: sourceLine(edge.targetLine),
          resolutionStatus: edge.resolutionStatus || path.resolutionStatus || 'unknown',
          evidence: edge.evidence || null,
          certainties: new Set(),
          impactKinds: new Set(),
          pathIds: new Set(),
        };
        edgesBySignature.set(key, displayEdge);
      }
      displayEdge.certainties.add(path.certainty);
      displayEdge.impactKinds.add(path.edges.length === 1 ? 'direct' : 'transitive');
      displayEdge.pathIds.add(path.signature);
    });
  }

  const ids = [...nodeDepths.keys()].filter(Boolean);
  ids.sort((leftId, rightId) => {
    const left = nodesById.get(leftId);
    const right = nodesById.get(rightId);
    return nodeDepths.get(leftId) - nodeDepths.get(rightId) ||
      String(left?.relativePath || left?.label || leftId).localeCompare(String(right?.relativePath || right?.label || rightId)) ||
      String(leftId).localeCompare(String(rightId));
  });
  const rowsByDepth = new Map();
  const nodes = ids.map((id) => {
    const record = nodesById.get(id) || {};
    const depth = nodeDepths.get(id);
    const row = rowsByDepth.get(depth) || 0;
    rowsByDepth.set(depth, row + 1);
    const certainties = nodeCertainties.get(id) || new Set();
    const kinds = nodeImpactKinds.get(id) || new Set();
    return {
      id,
      type: record.type || 'file',
      label: record.label || record.relativePath || id,
      relativePath: record.relativePath || null,
      startLine: sourceLine(record.startLine),
      endLine: sourceLine(record.endLine),
      depth,
      impactKinds: [...kinds],
      certainty: certainties.has('verified') ? 'verified' : certainties.has('inferred') ? 'inferred' : 'target',
      position: { x: depth * 360 + 32, y: row * 132 + 32 },
    };
  });

  const edges = [...edgesBySignature.values()].map((edge) => ({
    ...edge,
    certainty: edge.certainties.has('verified') ? 'verified' : 'inferred',
    certainties: [...edge.certainties],
    impactKinds: [...edge.impactKinds],
    pathIds: [...edge.pathIds],
  }));
  const unresolvedRelationships = normalizeUnresolved(impact);
  const traversal = impact?.traversal || null;
  const isIncomplete = traversal?.complete === false || traversal?.truncated === true || omittedPathCount > 0;

  return {
    nodes,
    edges,
    paths: acceptedPaths,
    unresolvedRelationships,
    traversal,
    isIncomplete,
    truncationReasons: [
      ...(Array.isArray(traversal?.reasons) ? traversal.reasons : []),
      ...(omittedPathCount > 0 ? ['unrenderable_impact_paths'] : []),
    ],
    omittedPathCount,
    hasPathEvidence: acceptedPaths.length > 0,
    unbackedAffectedCount: affected.filter((item) => item?.id && !nodeDepths.has(item.id)).length,
  };
}
