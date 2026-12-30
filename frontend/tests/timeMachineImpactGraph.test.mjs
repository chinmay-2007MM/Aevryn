import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildImpactGraphModel,
  createImpactSourceTarget,
  describeImpactTraversal,
  getImpactEdgePresentation,
  resolveImpactAnalysisResponse,
} from '../src/utils/timeMachineImpactGraph.js';

const target = { id: 'symbol:core', type: 'function', label: 'core', relativePath: 'src/core.js', startLine: 2 };
const directNode = { id: 'symbol:middle', type: 'function', label: 'middle', relativePath: 'src/middle.js', startLine: 4, depth: 1 };
const indirectNode = { id: 'symbol:consumer', type: 'function', label: 'consumer', relativePath: 'src/consumer.js', startLine: 6, depth: 2 };

function evidenceEdge({ id, type = 'IMPORTS', from, to, sourcePath, line, targetPath, targetLine, resolutionStatus = 'resolved' }) {
  return {
    id,
    type,
    sourceNodeId: to,
    targetNodeId: from,
    traversedFromNodeId: from,
    traversedToNodeId: to,
    sourcePath,
    line,
    targetPath,
    targetLine,
    resolutionStatus,
    evidence: `${type} source evidence`,
  };
}

function path(dependentId, edges, certainty = 'verified') {
  return {
    dependentId,
    dependentType: 'function',
    dependentPath: dependentId === directNode.id ? directNode.relativePath : indirectNode.relativePath,
    depth: edges.length,
    certainty,
    resolutionStatus: certainty === 'verified' ? 'confirmed' : 'inferred',
    dependencyPath: [target.label, dependentId],
    edges,
  };
}

function impact(overrides = {}) {
  return {
    target,
    directDependents: [directNode],
    indirectDependents: [indirectNode],
    impactPaths: [path(directNode.id, [evidenceEdge({
      id: 'import:core-middle', from: target.id, to: directNode.id,
      sourcePath: 'src/middle.js', line: 1, targetPath: 'src/core.js', targetLine: 2,
    })])],
    traversal: { complete: true, truncated: false, reasons: [], limits: {} },
    ...overrides,
  };
}

test('renders a verified direct impact only from its backend impact path', () => {
  const model = buildImpactGraphModel(impact());
  assert.deepEqual(model.edges.map(({ source, target: edgeTarget, type, certainty }) => ({ source, target: edgeTarget, type, certainty })), [
    { source: target.id, target: directNode.id, type: 'IMPORTS', certainty: 'verified' },
  ]);
  assert.equal(model.edges[0].sourcePath, 'src/middle.js');
  assert.equal(model.edges[0].line, 1);
  assert.equal(model.nodes.find((node) => node.id === directNode.id).impactKinds[0], 'direct');
});

test('renders a verified multi-hop path as the exact ordered backend edges', () => {
  const first = evidenceEdge({
    id: 'import:core-middle', from: target.id, to: directNode.id,
    sourcePath: 'src/middle.js', line: 1, targetPath: 'src/core.js', targetLine: 2,
  });
  const second = evidenceEdge({
    id: 'import:middle-consumer', from: directNode.id, to: indirectNode.id,
    sourcePath: 'src/consumer.js', line: 1, targetPath: 'src/middle.js', targetLine: 4,
  });
  const model = buildImpactGraphModel(impact({ impactPaths: [path(indirectNode.id, [first, second])] }));
  assert.deepEqual(model.edges.map((edge) => [edge.source, edge.target, edge.type]), [
    [target.id, directNode.id, 'IMPORTS'],
    [directNode.id, indirectNode.id, 'IMPORTS'],
  ]);
  assert.equal(model.nodes.find((node) => node.id === indirectNode.id).depth, 2);
  assert.deepEqual(model.nodes.find((node) => node.id === indirectNode.id).impactKinds, ['transitive']);
});

test('retains two supported paths to one node without duplicate nodes or extra connections', () => {
  const left = { id: 'symbol:left', type: 'function', label: 'left', relativePath: 'src/left.js', startLine: 1 };
  const right = { id: 'symbol:right', type: 'function', label: 'right', relativePath: 'src/right.js', startLine: 1 };
  const consumer = { id: 'symbol:consumer', type: 'function', label: 'consumer', relativePath: 'src/consumer.js', startLine: 1 };
  const leftPath = [
    evidenceEdge({ id: 'core-left', from: target.id, to: left.id, sourcePath: 'src/left.js', line: 1 }),
    evidenceEdge({ id: 'left-consumer', from: left.id, to: consumer.id, sourcePath: 'src/consumer.js', line: 1 }),
  ];
  const rightPath = [
    evidenceEdge({ id: 'core-right', from: target.id, to: right.id, sourcePath: 'src/right.js', line: 1 }),
    evidenceEdge({ id: 'right-consumer', from: right.id, to: consumer.id, sourcePath: 'src/consumer.js', line: 2 }),
  ];
  const model = buildImpactGraphModel(impact({
    directDependents: [left, right],
    indirectDependents: [consumer],
    impactPaths: [path(consumer.id, leftPath), path(consumer.id, rightPath)],
  }));
  assert.equal(model.paths.length, 2);
  assert.equal(model.nodes.filter((node) => node.id === consumer.id).length, 1);
  assert.equal(model.edges.length, 4);
  assert.deepEqual(new Set(model.edges.map((edge) => edge.id)).size, 4);
});

test('keeps inferred relationships visibly distinct from verified relationships', () => {
  const inferred = evidenceEdge({
    id: 'call:middle-consumer', type: 'CALLS', from: target.id, to: directNode.id,
    sourcePath: 'src/middle.js', line: 7, resolutionStatus: 'inferred',
  });
  const model = buildImpactGraphModel(impact({ impactPaths: [path(directNode.id, [inferred], 'inferred')] }));
  assert.equal(model.edges[0].certainty, 'inferred');
  assert.equal(model.edges[0].resolutionStatus, 'inferred');
  assert.ok(model.edges[0].impactKinds.includes('direct'));
  const inferredPresentation = getImpactEdgePresentation(model.edges[0]);
  const verifiedPresentation = getImpactEdgePresentation({
    type: 'IMPORTS', certainty: 'verified', impactKinds: ['transitive'],
  });
  assert.equal(inferredPresentation.inferred, true);
  assert.equal(inferredPresentation.strokeDasharray, '6 5');
  assert.match(inferredPresentation.label, /INFERRED/);
  assert.equal(verifiedPresentation.inferred, false);
  assert.equal(verifiedPresentation.strokeDasharray, undefined);
  assert.equal(verifiedPresentation.color, '#22d3ee');
});

test('keeps unresolved relationships separate and never turns them into graph edges', () => {
  const unresolvedEdge = evidenceEdge({
    id: 'unresolved-dispatch', type: 'ROUTE_DISPATCHES_TO', from: target.id, to: directNode.id,
    sourcePath: 'backend/routes.js', line: 12, resolutionStatus: 'unresolved',
  });
  const model = buildImpactGraphModel(impact({
    impactPaths: [path(directNode.id, [unresolvedEdge], 'verified')],
    unresolvedRelationships: [{
      type: 'ROUTE_DISPATCHES_TO', sourcePath: 'backend/routes.js', line: 12,
      targetPath: null, resolutionStatus: 'unresolved', evidence: 'Dynamic handler binding',
    }],
  }));
  assert.equal(model.edges.length, 0);
  assert.equal(model.omittedPathCount, 1);
  assert.equal(model.unresolvedRelationships.length, 1);
  assert.equal(model.unresolvedRelationships[0].sourcePath, 'backend/routes.js');
  assert.equal(model.unresolvedRelationships[0].line, 12);
  assert.equal(model.unresolvedRelationships[0].targetPath, null);
});

test('propagates backend truncation state and reason without labeling it complete', () => {
  const traversal = { complete: false, truncated: true, reasons: ['max_depth'], limits: { maxDepth: 6 } };
  const model = buildImpactGraphModel(impact({ traversal }));
  const notice = describeImpactTraversal(model.traversal);
  assert.equal(model.isIncomplete, true);
  assert.deepEqual(model.truncationReasons, ['max_depth']);
  assert.equal(model.traversal.limits.maxDepth, 6);
  assert.equal(notice.incomplete, true);
  assert.equal(notice.title, 'Impact analysis is incomplete');
  assert.match(notice.message, /Unvisited or omitted relationships are not inferred/);
  assert.deepEqual(notice.reasons, ['maximum traversal depth reached']);
  assert.equal(notice.limitsText, 'depth 6');
});

test('keeps a missing source line unavailable instead of substituting line 1', () => {
  const noLocation = evidenceEdge({ id: 'edge-without-location', from: target.id, to: directNode.id });
  const model = buildImpactGraphModel(impact({ impactPaths: [path(directNode.id, [noLocation])] }));
  assert.equal(model.edges[0].sourcePath, null);
  assert.equal(model.edges[0].line, null);
  assert.equal(model.nodes.find((node) => node.id === directNode.id).startLine, 4);
  assert.deepEqual(createImpactSourceTarget({
    filePath: 'src/middle.js', line: null, title: 'IMPORTS', evidence: 'Import declaration',
  }), { filePath: 'src/middle.js', title: 'IMPORTS', evidence: 'Import declaration' });
  assert.equal(createImpactSourceTarget({ filePath: null, line: null }), null);
  assert.deepEqual(createImpactSourceTarget({
    filePath: 'src/middle.js', line: 7, title: 'CALLS', evidence: 'literal call',
  }), { filePath: 'src/middle.js', title: 'CALLS', evidence: 'literal call', lineStart: 7, lineEnd: 7 });
});

test('excludes affected-list nodes that have no backend path evidence', () => {
  const unrelated = { id: 'symbol:unrelated', type: 'function', label: 'unrelated', relativePath: 'src/unrelated.js' };
  const model = buildImpactGraphModel(impact({
    directDependents: [directNode, unrelated],
    indirectDependents: [],
  }));
  assert.equal(model.nodes.some((node) => node.id === unrelated.id), false);
  assert.equal(model.unbackedAffectedCount, 1);
  assert.equal(describeImpactTraversal(null, { unbackedAffectedCount: model.unbackedAffectedCount }).incomplete, true);
});

test('does not fabricate any edges when dependency lists have no impactPaths', () => {
  const model = buildImpactGraphModel(impact({ impactPaths: [] }));
  assert.equal(model.edges.length, 0);
  assert.equal(model.hasPathEvidence, false);
  assert.deepEqual(model.nodes.map((node) => node.id), [target.id]);
});

test('rejects discontinuous paths rather than drawing unsupported partial edges', () => {
  const broken = path(indirectNode.id, [
    evidenceEdge({
      id: 'bad-first-edge', from: target.id, to: directNode.id,
      sourcePath: 'src/middle.js', line: 1,
    }),
    evidenceEdge({
      id: 'bad-second-edge', from: target.id, to: indirectNode.id,
      sourcePath: 'src/consumer.js', line: 1,
    }),
  ]);
  const model = buildImpactGraphModel(impact({ impactPaths: [broken] }));
  assert.equal(model.edges.length, 0);
  assert.equal(model.omittedPathCount, 1);
  assert.equal(model.isIncomplete, true);
  assert.ok(model.truncationReasons.includes('unrenderable_impact_paths'));
  assert.equal(describeImpactTraversal(null, { omittedPathCount: model.omittedPathCount }).incomplete, true);
});

test('keeps route-dispatch and REST relationship types from the evidence path', () => {
  const route = { id: 'route:items', type: 'api_route', label: 'GET /items', relativePath: 'backend/routes.js', startLine: 4 };
  const call = { id: 'call:items', type: 'api_call', label: 'GET /items', relativePath: 'frontend/client.js', startLine: 2 };
  const caller = { id: 'function:load', type: 'function', label: 'loadItems', relativePath: 'frontend/client.js', startLine: 1 };
  const edges = [
    evidenceEdge({ id: 'dispatch', type: 'ROUTE_DISPATCHES_TO', from: target.id, to: route.id, sourcePath: 'backend/routes.js', line: 4 }),
    evidenceEdge({ id: 'rest', type: 'REST_CALLS', from: route.id, to: call.id, sourcePath: 'frontend/client.js', line: 2 }),
    evidenceEdge({ id: 'issues', type: 'ISSUES_REQUEST', from: call.id, to: caller.id, sourcePath: 'frontend/client.js', line: 2 }),
  ];
  const model = buildImpactGraphModel(impact({
    directDependents: [route],
    indirectDependents: [call, caller],
    impactPaths: [path(caller.id, edges)],
  }));
  assert.deepEqual(model.edges.map((edge) => edge.type), [
    'ROUTE_DISPATCHES_TO', 'REST_CALLS', 'ISSUES_REQUEST',
  ]);
  assert.deepEqual(model.edges.map((edge) => edge.line), [4, 2, 2]);
});

test('preserves Time Machine result and disambiguation response handling and rejects invalid responses', () => {
  const analysis = { target, directDependents: [], indirectDependents: [], impactPaths: [] };
  assert.deepEqual(resolveImpactAnalysisResponse({ impactAnalysis: analysis }), { kind: 'result', impact: analysis });
  const candidates = [{ id: 'candidate-1', label: 'loadItems' }];
  assert.deepEqual(resolveImpactAnalysisResponse({ disambiguationRequired: true, candidates }), {
    kind: 'disambiguation', candidates,
  });
  assert.deepEqual(resolveImpactAnalysisResponse(null), { kind: 'invalid' });
  assert.deepEqual(resolveImpactAnalysisResponse({ impactAnalysis: {} }), { kind: 'invalid' });
});
