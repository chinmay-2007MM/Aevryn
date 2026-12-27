import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArchitectureMapData,
  computeClusteredGridLayout,
} from '../src/utils/architectureLayout.js';

const sampleNodes = [
  ...Array.from({ length: 16 }, (_, i) => ({
    id: `file-${i}`,
    type: 'file',
    label: `service${i}.js`,
    relativePath: `src/service${i}.js`,
  })),
  { id: 'route-1', type: 'api_route', label: 'GET /api/users', relativePath: 'src/routes.js' },
  { id: 'pkg-1', type: 'external_package', label: 'express' },
  { id: 'cls-1', type: 'class', label: 'AuthService', relativePath: 'src/auth.js' },
];

const sampleEdges = [
  { id: 'e1', source: 'route-1', target: 'file-0', type: 'HANDLES_ROUTE' },
  { id: 'e2', source: 'file-0', target: 'cls-1', type: 'DEFINES' },
  { id: 'e3', source: 'file-0', target: 'pkg-1', type: 'DEPENDS_ON' },
  { id: 'e4', source: 'file-1', target: 'pkg-1', type: 'DEPENDS_ON' },
];

test('computeClusteredGridLayout spreads large node groups across multiple columns instead of 1 tall strip', () => {
  const visible = new Set(['file', 'api_route', 'class', 'external_package']);
  const layout = computeClusteredGridLayout(sampleNodes, sampleEdges, visible);

  const fileNodes = layout.flowNodes.filter((n) => n.type === 'architecture' && n.data.type === 'file');
  assert.equal(fileNodes.length, 16);

  const distinctX = new Set(fileNodes.map((n) => n.position.x));
  const distinctY = new Set(fileNodes.map((n) => n.position.y));
  assert.ok(distinctX.size >= 3, `Expected multi-column file grid, got ${distinctX.size} column(s)`);
  assert.ok(distinctY.size <= 6, `Expected compact height, got ${distinctY.size} rows`);

  // Zone container node is created for each visible layer
  const zones = layout.flowNodes.filter((n) => n.type === 'zoneGroup');
  assert.equal(zones.length, 4);
});

test('buildArchitectureMapData groups layers left-to-right and aggregates exact cross-layer edge counts', () => {
  const visible = new Set(['file', 'api_route', 'class', 'external_package']);
  const mapData = buildArchitectureMapData(sampleNodes, sampleEdges, visible);

  assert.equal(mapData.totalVisibleNodes, 19);
  assert.ok(mapData.columns.length >= 3);

  const pkgFlow = mapData.flows.find((f) => f.fromType === 'file' && f.toType === 'external_package');
  assert.ok(pkgFlow);
  assert.equal(pkgFlow.count, 2);
  assert.equal(pkgFlow.primaryRelation, 'DEPENDS_ON');

  // Highest-degree file appears first inside its layer
  const fileLayer = mapData.columns.flatMap((c) => c.layers).find((l) => l.id === 'file');
  assert.equal(fileLayer.nodes[0].id, 'file-0');
});
