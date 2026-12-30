import fs from 'node:fs/promises';
import path from 'node:path';
import { classifyQuestion } from './questionClassifier.js';

const MAX_EXCERPT_FILES = 5;
const MAX_LINES_PER_EXCERPT = 75;
const MAX_TOTAL_EXCERPT_CHARS = 12000;
const MAX_GRAPH_NODES = 28;
const MAX_GRAPH_EDGES = 36;
const MAX_FILE_READ_BYTES = 256 * 1024;

const STOP_WORDS = new Set([
  'the',
  'is',
  'in',
  'at',
  'of',
  'on',
  'to',
  'a',
  'an',
  'and',
  'or',
  'for',
  'with',
  'how',
  'what',
  'where',
  'which',
  'who',
  'why',
  'when',
  'does',
  'do',
  'this',
  'that',
  'it',
  'from',
  'are',
  'be',
  'can',
  'you',
  'explain',
  'tell',
  'me',
  'about',
  'show',
  'repo',
  'repository',
  'code',
  'file',
  'files',
]);

const ARCHITECTURAL_KEYWORDS = new Set([
  'architecture',
  'overview',
  'structure',
  'summary',
  'stack',
  'organized',
  'modules',
  'layers',
  'entrypoints',
  'project',
  'purpose',
  'solve',
  'problem',
  'tech',
  'technology',
  'technologies',
  'framework',
  'frameworks',
  'backend',
  'frontend',
  'component',
  'components',
  'request',
  'flow',
  'django',
  'python',
  'nextjs',
  'next',
  'api',
]);

const GENERAL_REPO_PATTERNS = [
  /\bwhat\s+is\s+this\s+(project|repo|repository|codebase|app)\b/i,
  /\bwhat\s+does\s+this\s+(project|repo|repository|codebase|app)\s+do\b/i,
  /\bexplain\s+(what\s+)?this\s+(project|repo|repository|codebase|app)\b/i,
  /\bwhat\s+problem\s+does\s+(it|this)\s+solve\b/i,
  /\bwhich\s+(technologies|frameworks|languages|tools)\b/i,
  /\btech\s+stack\b/i,
  /\bmain\s+(backend|frontend|components|modules)\b/i,
  /\bhow\s+does\s+a\s+request\s+flow\b/i,
  /\bproject\s+about\b/i,
];

const SENSITIVE_PATH_PATTERNS = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)node_modules(\/|$)/i,
  /(^|\/)(dist|build|coverage)(\/|$)/i,
  /(^|\/)(credentials|secrets?|private)(\/|\.|_|-|$)/i,
  /\.(pem|key|p12|pfx|crt|cer|der|env|bak)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
];

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.svg',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.zip',
  '.tar',
  '.gz',
  '.pdf',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.mp4',
  '.mp3',
  '.webm',
]);

export function isExcludedContextPath(relativePath) {
  if (!relativePath || typeof relativePath !== 'string') return true;
  const normalized = relativePath.replace(/\\/g, '/').trim();
  if (!normalized || /(^|\/)\.\.(\/|$)/.test(normalized)) return true;

  for (const pattern of SENSITIVE_PATH_PATTERNS) {
    if (pattern.test(normalized)) {
      return true;
    }
  }

  const ext = path.posix.extname(normalized).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    return true;
  }

  return false;
}

const TOKEN_SYNONYMS = {
  authentication: ['auth', 'login', 'session'],
  authenticate: ['auth', 'login'],
  authorization: ['auth', 'permission', 'role'],
  database: ['db', 'model', 'schema'],
  configuration: ['config'],
  dependencies: ['depend', 'import'],
  dependency: ['depend', 'import'],
};

function tokenizeQuestion(question) {
  const raw = String(question || '').toLowerCase();
  const baseTokens = raw
    .split(/[^a-z0-9_./-]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const expanded = new Set(baseTokens);
  for (const t of baseTokens) {
    if (TOKEN_SYNONYMS[t]) {
      for (const syn of TOKEN_SYNONYMS[t]) expanded.add(syn);
    }
    if (t.length >= 5 && t.endsWith('s')) {
      expanded.add(t.slice(0, -1));
    }
  }

  return Array.from(expanded);
}

function isArchitecturalQuery(tokens, question = '') {
  if (tokens.some((t) => ARCHITECTURAL_KEYWORDS.has(t))) return true;
  return GENERAL_REPO_PATTERNS.some((re) => re.test(String(question || '')));
}

/**
 * Splits camelCase, PascalCase, snake_case, kebab-case, and paths into normalized word tokens.
 */
function splitIdentifierTokens(text) {
  const raw = String(text || '');
  if (!raw) return [];
  const camelSplit = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  return camelSplit
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

function scoreText(text, tokens) {
  if (!text || tokens.length === 0) return 0;
  const lower = String(text).toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (lower === token) {
      score += 6;
    } else if (lower.includes(token)) {
      score += 3;
    }
  }
  return score;
}

const PRECISION_GENERIC_WORDS = new Set([
  'request',
  'requests',
  'response',
  'responses',
  'fail',
  'fails',
  'failed',
  'failure',
  'error',
  'errors',
  'wrong',
  'return',
  'returns',
  'result',
  'results',
  'submit',
  'submitted',
  'when',
  'not',
]);

/**
 * Token-aware scoring for precision bug investigations.
 * Avoids substring collisions (e.g. "post" matching "posts" or "pull_requests")
 * while supporting camelCase, PascalCase, snake_case, kebab-case, and paths.
 */
function scoreTextPrecision(text, tokens) {
  if (!text || tokens.length === 0) return 0;
  const wordSet = new Set(splitIdentifierTokens(text));
  const lower = String(text).toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (PRECISION_GENERIC_WORDS.has(token)) continue;
    const tokenParts = splitIdentifierTokens(token);
    if (lower === token) {
      score += 8;
    } else if (wordSet.has(token)) {
      score += 5;
    } else if (
      tokenParts.length > 1 &&
      tokenParts.every((p) => wordSet.has(p))
    ) {
      score += 4;
    } else if (token.length >= 5 && wordSet.size > 0) {
      for (const w of wordSet) {
        if (w.length >= 5 && w.startsWith(token)) {
          score += 2;
          break;
        }
      }
    }
  }
  return score;
}

function isInvestigationNoisePath(relPath) {
  return /(^|\/)(tests?|__tests__|fuzz|e2e|fixtures?|migrations?|mocks?|__mocks__)(\/|$)|\.(test|spec)\.[jt]sx?$|_test\.py$|testutil\.[jt]sx?$/i.test(
    String(relPath || '')
  );
}

async function readSafeSourceExcerpt(session, relativePath, focusLineRanges = [], maxLines = MAX_LINES_PER_EXCERPT) {
  if (isExcludedContextPath(relativePath) || !session?.tempDir) {
    return null;
  }

  const rootResolved = path.resolve(session.tempDir);
  const fullPath = path.resolve(rootResolved, relativePath);
  if (!fullPath.startsWith(rootResolved + path.sep) && fullPath !== rootResolved) {
    return null;
  }

  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile() || stat.size > MAX_FILE_READ_BYTES) {
      return null;
    }

    const content = await fs.readFile(fullPath, 'utf8');
    if (content.includes('\u0000')) {
      return null;
    }

    const allLines = content.split(/\r?\n/);
    if (allLines.length === 0) return null;

    const effectiveMaxLines = Math.max(MAX_LINES_PER_EXCERPT, maxLines);
    let lineStart = 1;
    let lineEnd = Math.min(allLines.length, effectiveMaxLines);

    if (focusLineRanges.length > 0) {
      const sorted = [...focusLineRanges].sort((a, b) => {
        const pa = typeof a.priority === 'number' ? a.priority : 0;
        const pb = typeof b.priority === 'number' ? b.priority : 0;
        if (pb !== pa) return pb - pa;
        return (a.startLine || 1) - (b.startLine || 1);
      });
      const first = sorted[0];
      lineStart = Math.max(1, (first.startLine || 1) - 10);
      lineEnd = Math.min(allLines.length, lineStart + effectiveMaxLines - 1);
      // If a small/medium file has a trailing model/class declaration just past the end,
      // shift/expand only within the bounded ceiling so class declarations stay intact.
      if (lineEnd < allLines.length && allLines.length <= effectiveMaxLines) {
        lineStart = 1;
        lineEnd = allLines.length;
      }
    }

    const numberedLines = [];
    for (let i = lineStart; i <= lineEnd; i += 1) {
      numberedLines.push(`${i}: ${allLines[i - 1]}`);
    }

    return {
      filePath: relativePath,
      lineStart,
      lineEnd,
      totalLines: allLines.length,
      content: numberedLines.join('\n'),
    };
  } catch {
    return null;
  }
}

/**
 * Retrieves focused, evidence-only context from an analyzed repository session
 * using combined lexical scoring, stack-frame/route hints, and 1-hop graph-neighborhood
 * expansion. Never includes .env or secret files.
 */
export async function retrieveRepositoryContext(session, question, options = {}) {
  const tokens = tokenizeQuestion(question);
  const questionIntent = classifyQuestion(question);
  const broadArchitecture =
    isArchitecturalQuery(tokens, question) || questionIntent.isGeneralOverview;
  const hintPaths = Array.isArray(options.hintPaths)
    ? options.hintPaths.filter((p) => typeof p === 'string' && !isExcludedContextPath(p))
    : [];
  const hintLineRanges = options.hintLineRanges instanceof Map ? options.hintLineRanges : new Map();
  const endpointHint =
    typeof options.endpoint === 'string' && options.endpoint.trim()
      ? options.endpoint.trim().toLowerCase()
      : null;
  const methodHint =
    typeof options.method === 'string' && options.method.trim()
      ? options.method.trim().toUpperCase()
      : null;

  const graphNodes = Array.isArray(session?.graph?.nodes) ? session.graph.nodes : [];
  const graphEdges = Array.isArray(session?.graph?.edges) ? session.graph.edges : [];
  const parsedFiles = Array.isArray(session?.parsedFiles) ? session.parsedFiles : [];
  const discoveredFiles = Array.isArray(session?.discovery?.files) ? session.discovery.files : [];

  const safeDiscoveredPaths = discoveredFiles
    .map((f) => f.relativePath)
    .filter((p) => !isExcludedContextPath(p))
    .slice(0, 60);

  const nodeById = new Map();
  for (const node of graphNodes) {
    nodeById.set(node.id, node);
  }

  const hintPathSet = new Set(hintPaths);
  const precisionMode = Boolean(options.precisionMode);
  const excludeNoiseFiles = Boolean(options.excludeNoiseFiles);
  // In precision mode, exclude ALL-CAPS HTTP verbs used in request context (e.g. "POST requests")
  // so they don't collide with domain entity names like a "Post" model or "PostCard" component.
  const HTTP_VERB_TOKENS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
  const GENERIC_PATH_TOKENS = new Set([
    'backend', 'frontend', 'src', 'app', 'apps', 'server', 'client',
    'internal', 'common', 'core', 'query', 'queries', 'mutation', 'mutations',
    'parsing', 'parse', 'routing', 'api', 'endpoint', 'endpoints',
    'url', 'urls', 'route', 'routes', 'router', 'routers', 'rest',
    // Framework & language names must not act as unrelated file/symbol matchers
    'django', 'express', 'fastapi', 'flask', 'react', 'nextjs', 'next',
    'graphql', 'strawberry', 'apollo', 'python', 'javascript', 'typescript',
    'node', 'spring', 'rails', 'laravel',
  ]);
  const effectiveTokens = precisionMode
    ? tokens.filter((t) => {
        if (GENERIC_PATH_TOKENS.has(t)) return false;
        if (!HTTP_VERB_TOKENS.has(t)) return true;
        const httpVerbRe = new RegExp(`\\b${t.toUpperCase()}\\s+(?:request|requests|endpoint|endpoints|api|call|calls|handler|route|/)`);
        return !httpVerbRe.test(String(question || ''));
      })
    : tokens;
  const maxExcerptFiles =
    typeof options.maxExcerptFiles === 'number' && options.maxExcerptFiles > 0
      ? Math.min(12, Math.floor(options.maxExcerptFiles))
      : MAX_EXCERPT_FILES;
  const maxTotalExcerptChars =
    typeof options.maxTotalExcerptChars === 'number' && options.maxTotalExcerptChars > 0
      ? Math.min(28000, Math.floor(options.maxTotalExcerptChars))
      : MAX_TOTAL_EXCERPT_CHARS;
  const scoreFn = precisionMode ? scoreTextPrecision : scoreText;

  const isTestQuery = questionIntent.isTestQuery;
  const isTestPath = (relPath) =>
    /(^|\/)(tests?|__tests__|fuzz|e2e)(\/|$)|\.(test|spec)\.[jt]sx?$/i.test(String(relPath || ''));

  // Detect explicit code-identifier mentions (mixed-case PascalCase/camelCase or snake_case)
  // so exact symbol owners rank above broad synonym matches (e.g. "APIView" -> views.py over
  // test_auth). Require at least one lowercase letter for mixed-case tokens so ALL-CAPS words
  // like "POST" or "CSRF" never collide with domain models like "Post".
  const explicitIdentifierSet = new Set(
    (String(question || '').match(/\b(?:[A-Z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*|[a-z]+[A-Z][a-zA-Z0-9]*|[a-zA-Z][a-zA-Z0-9]*_[a-zA-Z0-9_]+)\b/g) || [])
      .filter((rawId) => /[a-z]/.test(rawId))
      .map((id) => id.toLowerCase())
      .filter((id) => id.length >= 3 && !STOP_WORDS.has(id) && !(precisionMode && HTTP_VERB_TOKENS.has(id)))
  );

  // 1. Seed scoring (lexical + explicit stack-trace/route hints)
  const seedScoreMap = new Map(); // nodeId -> { score, reasons: Set<string> }
  const addNodeScore = (nodeId, delta, reason) => {
    if (!seedScoreMap.has(nodeId)) {
      seedScoreMap.set(nodeId, { score: 0, reasons: new Set() });
    }
    const entry = seedScoreMap.get(nodeId);
    entry.score += delta;
    if (reason) entry.reasons.add(reason);
  };

  for (const node of graphNodes) {
    if (node.type === 'repository') continue;
    if (isExcludedContextPath(node.relativePath || 'safe')) continue;
    const isTestNode = Boolean(node.relativePath && isTestPath(node.relativePath));
    const isHinted = Boolean(node.relativePath && hintPathSet.has(node.relativePath));

    let lexical =
      scoreFn(node.label, effectiveTokens) * 2 +
      scoreFn(node.relativePath, effectiveTokens) * 2 +
      scoreFn(node.metadata?.method, effectiveTokens) +
      scoreFn(node.metadata?.path, effectiveTokens);

    if (lexical > 0) {
      if (!isTestQuery && isTestNode && !isHinted) {
        lexical = Math.max(1, Math.floor(lexical * 0.2));
      }
      addNodeScore(node.id, lexical, 'lexical_match');
    }

    if (
      explicitIdentifierSet.size > 0 &&
      (node.type === 'class' || node.type === 'function' || node.type === 'component') &&
      typeof node.label === 'string' &&
      explicitIdentifierSet.has(node.label.trim().toLowerCase()) &&
      (!isTestNode || isTestQuery || isHinted)
    ) {
      addNodeScore(node.id, 18, 'exact_symbol_match');
    }

    if (isHinted) {
      addNodeScore(node.id, 24, 'stack_frame_match');
    }

    if (endpointHint && node.type === 'api_route') {
      const routePath = String(node.metadata?.path || '').toLowerCase();
      const localPath = String(node.metadata?.localPath || '').toLowerCase();
      const methodMatch = !methodHint || String(node.metadata?.method || '').toUpperCase() === methodHint;
      if (
        methodMatch &&
        (routePath === endpointHint ||
          localPath === endpointHint ||
          (routePath && endpointHint.startsWith(routePath.replace(/\/:[^/]+/g, '/'))) ||
          (routePath && routePath.includes(endpointHint)))
      ) {
        addNodeScore(node.id, 30, 'route_match');
      }
    }

    if (broadArchitecture && !precisionMode && (!isTestNode || isTestQuery || isHinted)) {
      if (node.type === 'api_route') addNodeScore(node.id, 4, 'architecture_overview');
      else if (node.type === 'file' || node.type === 'component') {
        addNodeScore(node.id, 2, 'architecture_overview');
      }
    }
  }

  // 2. 1-hop graph-neighborhood expansion from strongest seed nodes
  const topSeeds = Array.from(seedScoreMap.entries())
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 10);

  const neighborBonusTypes = new Set([
    'IMPORTS',
    'CALLS',
    'RENDERS_COMPONENT',
    'HANDLES_ROUTE',
    'DEFINES',
  ]);

  const routeChainFrontier = new Set();

  for (const [seedId, seedMeta] of topSeeds) {
    if (seedMeta.score < 6) continue;
    const seedNode = nodeById.get(seedId);
    const seedLabel = seedNode?.label || seedId;
    const isRouteSeed =
      seedMeta.reasons.has('route_match') || seedNode?.type === 'api_route';

    for (const edge of graphEdges) {
      if (!neighborBonusTypes.has(edge.type)) continue;
      let neighborId = null;
      if (edge.source === seedId) neighborId = edge.target;
      else if (edge.target === seedId) neighborId = edge.source;
      if (!neighborId || neighborId === seedId) continue;

      const neighborNode = nodeById.get(neighborId);
      if (!neighborNode || neighborNode.type === 'repository' || neighborNode.type === 'folder') {
        continue;
      }
      if (isExcludedContextPath(neighborNode.relativePath || 'safe')) continue;
      if (!isTestQuery && neighborNode.relativePath && isTestPath(neighborNode.relativePath) && !hintPathSet.has(neighborNode.relativePath)) {
        continue;
      }

      const weight =
        edge.type === 'HANDLES_ROUTE'
          ? 7
          : edge.type === 'IMPORTS' || edge.type === 'CALLS'
            ? 5
            : 3;
      addNodeScore(neighborId, weight, `graph_neighbor:${seedLabel}`);

      if (isRouteSeed && neighborNode.type === 'file') {
        routeChainFrontier.add(neighborId);
      }
    }
  }

  // Bounded route-to-controller-to-service traversal (2 additional outgoing IMPORTS/CALLS hops)
  const visitedRouteFiles = new Set(routeChainFrontier);
  let currentFrontier = Array.from(routeChainFrontier);
  for (let hop = 0; hop < 2 && currentFrontier.length > 0; hop += 1) {
    const nextFrontier = [];
    for (const fileNodeId of currentFrontier) {
      const fromNode = nodeById.get(fileNodeId);
      const fromLabel = fromNode?.label || fileNodeId;
      for (const edge of graphEdges) {
        if (edge.source !== fileNodeId) continue;
        if (edge.type !== 'IMPORTS' && edge.type !== 'CALLS') continue;
        const targetNode = nodeById.get(edge.target);
        if (!targetNode || targetNode.type !== 'file') continue;
        if (isExcludedContextPath(targetNode.relativePath || 'safe')) continue;
        if (visitedRouteFiles.has(targetNode.id)) continue;

        visitedRouteFiles.add(targetNode.id);
        addNodeScore(
          targetNode.id,
          hop === 0 ? 12 : 8,
          `route_downstream:${fromLabel}`
        );
        nextFrontier.push(targetNode.id);
      }
    }
    currentFrontier = nextFrontier.slice(0, 8);
  }

  // 3. Final ranked node selection
  const scoredNodes = Array.from(seedScoreMap.entries())
    .map(([nodeId, meta]) => ({
      node: nodeById.get(nodeId),
      score: meta.score,
      reasons: Array.from(meta.reasons),
    }))
    .filter((item) => item.node && item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_GRAPH_NODES);

  const selectedNodes = scoredNodes.map((item) => ({
    id: item.node.id,
    type: item.node.type,
    label: item.node.label,
    relativePath: item.node.relativePath || null,
    startLine: item.node.startLine ?? null,
    endLine: item.node.endLine ?? null,
    metadata: item.node.metadata || {},
    selectionReasons: item.reasons.slice(0, 3),
  }));

  const selectedNodeIds = new Set(selectedNodes.map((n) => n.id));
  const selectedFilePaths = new Set(
    selectedNodes.map((n) => n.relativePath).filter((p) => p && !isExcludedContextPath(p))
  );

  // 4. Retrieve edges connected to selected nodes
  const selectedEdges = graphEdges
    .filter((edge) => selectedNodeIds.has(edge.source) || selectedNodeIds.has(edge.target))
    .slice(0, MAX_GRAPH_EDGES)
    .map((edge) => ({
      type: edge.type,
      source: edge.source,
      target: edge.target,
      label: edge.label || edge.type,
      evidence: edge.evidence || null,
      resolutionEvidence: edge.resolutionEvidence || null,
    }));

  // 5. Reuse matching existing data-flow traces
  const allTraces = session?.traces ? Array.from(session.traces.values()) : [];
  const matchingTraces = allTraces
    .map((trace) => {
      const traceText = [
        trace.query,
        trace.summary,
        JSON.stringify(trace.paths || []),
      ].join(' ');
      return { trace, score: scoreText(traceText, tokens) + (broadArchitecture ? 1 : 0) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ trace }) => ({
      traceId: trace.traceId,
      query: trace.query,
      status: trace.status,
      paths: (trace.paths || []).slice(0, 3),
      unresolvedSteps: trace.unresolvedSteps || [],
    }));

  // 6. Reuse matching existing change-impact analyses
  const allImpacts = session?.impactAnalyses ? Array.from(session.impactAnalyses.values()) : [];
  const matchingImpacts = allImpacts
    .map((impact) => {
      const impactText = [
        impact.target?.label,
        impact.target?.relativePath,
        (impact.affectedRoutes || []).map((r) => r.path || r.label).join(' '),
      ].join(' ');
      return { impact, score: scoreText(impactText, tokens) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ impact }) => ({
      analysisId: impact.analysisId,
      target: impact.target,
      riskLevel: impact.risk?.level || impact.riskLevel || null,
      riskScore: impact.risk?.score ?? impact.riskScore ?? null,
      directDependents: (impact.directDependents || []).slice(0, 8),
      indirectDependents: (impact.indirectDependents || []).slice(0, 8),
      affectedRoutes: (impact.affectedRoutes || []).slice(0, 8),
    }));

  // 7. Rank files for deduplicated source excerpt retrieval
  const fileScoreMap = new Map();
  const fileReasonsMap = new Map();
  const focusLinesByFile = new Map();

  const recordFileReason = (relPath, reason) => {
    if (!fileReasonsMap.has(relPath)) fileReasonsMap.set(relPath, new Set());
    fileReasonsMap.get(relPath).add(reason);
  };

  for (const hp of hintPaths) {
    fileScoreMap.set(hp, (fileScoreMap.get(hp) || 0) + 40);
    recordFileReason(hp, 'stack_frame_match');
    const ranges = hintLineRanges.get(hp);
    if (Array.isArray(ranges) && ranges.length > 0) {
      focusLinesByFile.set(
        hp,
        ranges.map((r) => ({ ...r, priority: 100 }))
      );
    }
  }

  for (const { node, score, reasons } of scoredNodes) {
    if (node.relativePath && !isExcludedContextPath(node.relativePath)) {
      fileScoreMap.set(
        node.relativePath,
        (fileScoreMap.get(node.relativePath) || 0) + score
      );
      for (const r of reasons) recordFileReason(node.relativePath, r);
      if (node.startLine) {
        if (!focusLinesByFile.has(node.relativePath)) {
          focusLinesByFile.set(node.relativePath, []);
        }
        // Avoid letting generic file-node startLine: 1 override matched symbol/resolver lines
        const isGenericFileStart = node.type === 'file' && node.startLine === 1;
        focusLinesByFile.get(node.relativePath).push({
          startLine: node.startLine,
          endLine: node.endLine || node.startLine,
          priority: isGenericFileStart ? 0 : 20 + Math.min(30, score),
        });
      }
    }
  }

  // Score files using framework-independent normalized architecture signals from adapters
  const allSignals = Array.isArray(session?.architectureSignals)
    ? session.architectureSignals
    : [];
  const roleSource =
    Array.isArray(options.preferredRolesOverride) && options.preferredRolesOverride.length > 0
      ? options.preferredRolesOverride
      : questionIntent.preferredRoles || [];
  const preferredRolesSet = new Set(roleSource);
  const matchedSignals = [];

  for (const sig of allSignals) {
    if (!sig?.relativePath || isExcludedContextPath(sig.relativePath)) continue;
    const roleMatches = preferredRolesSet.has(sig.role);
    const lexicalSig = scoreFn(`${sig.label} ${sig.evidence} ${sig.relativePath}`, effectiveTokens);
    if (!roleMatches && lexicalSig === 0) continue;
    if (!isTestQuery && isTestPath(sig.relativePath)) continue;
    if (excludeNoiseFiles && !isTestQuery && !hintPathSet.has(sig.relativePath) && isInvestigationNoisePath(sig.relativePath)) {
      continue;
    }

    const roleBoost = precisionMode
      ? roleMatches
        ? lexicalSig > 0
          ? 34
          : 6
        : 0
      : roleMatches
        ? 32
        : 0;
    matchedSignals.push({
      ...sig,
      _score: roleBoost + lexicalSig * 2,
    });
    const boost = roleBoost + Math.min(24, lexicalSig * 2);
    fileScoreMap.set(sig.relativePath, (fileScoreMap.get(sig.relativePath) || 0) + boost);
    recordFileReason(sig.relativePath, `architecture_signal:${sig.adapter}:${sig.role}`);
    if (sig.line) {
      if (!focusLinesByFile.has(sig.relativePath)) {
        focusLinesByFile.set(sig.relativePath, []);
      }
      focusLinesByFile.get(sig.relativePath).push({
        startLine: sig.line,
        endLine: sig.line,
        priority: 40 + Math.min(40, lexicalSig * 6),
      });
    }
  }

  matchedSignals.sort((a, b) => b._score - a._score);
  const selectedSignals = matchedSignals.slice(0, 18).map(({ _score, ...rest }) => rest);

  // Also boost endpoints of cross-language links for GraphQL / flow / matching bug queries
  const crossLinks = session?.crossLanguageLinks?.links || [];
  const isRoutingOnlyQuery =
    questionIntent.categories.includes('api_routing') &&
    !questionIntent.categories.includes('graphql') &&
    !questionIntent.categories.includes('authentication');
  const scoredCrossLinks = crossLinks
    .map((l) => {
      const lex = scoreFn(
        precisionMode
          ? `${l.operationName} ${l.rootField} ${l.targetField}`
          : `${l.operationName} ${l.rootField} ${l.targetField} ${l.sourcePath} ${l.targetPath}`,
        effectiveTokens
      );
      if (precisionMode && lex === 0) {
        return { link: l, score: 0 };
      }
      if (precisionMode && isRoutingOnlyQuery && l.provenance === 'graphql_root_field_match') {
        return { link: l, score: 0 };
      }
      const isFlowQuery =
        questionIntent.categories.includes('graphql') ||
        questionIntent.categories.includes('frontend_backend_flow');
      return { link: l, score: lex * 4 + (isFlowQuery ? 1 : 0) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);
  const relevantCrossLinks = scoredCrossLinks.map((item) => item.link);

  const allRestLinks = session?.restApiLinks?.links || [];
  const flowQuestion = questionIntent.categories.includes('frontend_backend_flow') ||
    questionIntent.categories.includes('api_routing') || questionIntent.categories.includes('bug_investigation');
  const relevantRestApiLinks = allRestLinks
    .map((link) => ({
      link,
      score: scoreFn(`${link.method} ${link.endpoint} ${link.targetHandler || ''} ${link.sourceCaller || ''} ${link.sourcePath} ${link.targetPath} ${link.targetHandlerPath || ''}`, effectiveTokens),
    }))
    .filter(({ score }) => score > 0 || flowQuestion)
    .sort((a, b) => b.score - a.score || Number(b.link.resolutionStatus === 'confirmed') - Number(a.link.resolutionStatus === 'confirmed'))
    .slice(0, 10)
    .map(({ link }) => link);
  const unresolvedRestApiLinks = (session?.restApiLinks?.unresolved || [])
    .filter((link) => scoreFn(`${link.method} ${link.endpoint || link.rawUrl || ''} ${link.sourcePath}`, effectiveTokens) > 0 || flowQuestion)
    .slice(0, 10);
  for (const link of relevantRestApiLinks) {
    for (const [filePath, line] of [
      [link.sourcePath, link.sourceLine],
      [link.targetPath, link.targetLine],
      [link.targetHandlerPath, link.targetHandlerLine],
    ]) {
      if (!filePath || isExcludedContextPath(filePath)) continue;
      fileScoreMap.set(filePath, (fileScoreMap.get(filePath) || 0) + 32);
      recordFileReason(filePath, `rest_api_link:${link.resolutionStatus}`);
      if (line) {
        if (!focusLinesByFile.has(filePath)) focusLinesByFile.set(filePath, []);
        focusLinesByFile.get(filePath).push({ startLine: line, endLine: line, priority: 82 });
      }
    }
  }

  for (const { link, score } of scoredCrossLinks) {
    const linkBoost = precisionMode ? Math.min(48, 12 + score) : 26;
    if (link.sourcePath && !isExcludedContextPath(link.sourcePath)) {
      fileScoreMap.set(link.sourcePath, (fileScoreMap.get(link.sourcePath) || 0) + linkBoost);
      recordFileReason(link.sourcePath, `cross_language:${link.provenance}`);
      if (link.sourceLine) {
        if (!focusLinesByFile.has(link.sourcePath)) {
          focusLinesByFile.set(link.sourcePath, []);
        }
        focusLinesByFile.get(link.sourcePath).push({
          startLine: link.sourceLine,
          endLine: link.sourceLine,
          priority: 80 + Math.min(20, score),
        });
      }
    }
    if (link.targetPath && !isExcludedContextPath(link.targetPath)) {
      fileScoreMap.set(link.targetPath, (fileScoreMap.get(link.targetPath) || 0) + linkBoost);
      recordFileReason(link.targetPath, `cross_language:${link.provenance}`);
      if (link.targetLine) {
        if (!focusLinesByFile.has(link.targetPath)) {
          focusLinesByFile.set(link.targetPath, []);
        }
        focusLinesByFile.get(link.targetPath).push({
          startLine: link.targetLine,
          endLine: link.targetLine,
          priority: 85 + Math.min(20, score),
        });
      }
    }
  }

  for (const parsed of parsedFiles) {
    if (isExcludedContextPath(parsed.relativePath)) continue;
    const symbolNames = [
      ...(parsed.functions || []).map((f) => f.name),
      ...(parsed.classes || []).map((c) => c.name),
      ...(parsed.components || []).map((c) => c.name),
      ...(parsed.routes || []).map((r) => `${r.method} ${r.path}`),
    ].join(' ');
    let s = scoreFn(parsed.relativePath, effectiveTokens) * 2 + scoreFn(symbolNames, effectiveTokens);

    if (!isTestQuery && isTestPath(parsed.relativePath) && s > 0) {
      s = Math.max(1, Math.floor(s * 0.25));
    }

    if (
      s > 0 ||
      (!precisionMode && broadArchitecture && fileScoreMap.size < maxExcerptFiles)
    ) {
      fileScoreMap.set(parsed.relativePath, (fileScoreMap.get(parsed.relativePath) || 0) + s);
      if (s > 0) recordFileReason(parsed.relativePath, 'lexical_match');
    }
  }

  // Apply test/noise filtering uniformly after all boosts (unless user asked about tests or frame matched)
  const asksAboutScripts = /\b(?:scripts?|cli|release|automation|tooling)\b/i.test(String(question || ''));
  if (!isTestQuery) {
    for (const [relPath, score] of fileScoreMap.entries()) {
      if (hintPathSet.has(relPath)) continue;
      if (excludeNoiseFiles && isInvestigationNoisePath(relPath)) {
        fileScoreMap.delete(relPath);
      } else if (isTestPath(relPath) && score > 0) {
        fileScoreMap.set(relPath, Math.max(1, Math.floor(score * 0.2)));
      } else if (
        broadArchitecture &&
        !asksAboutScripts &&
        /(?:^|\/)(?:scripts|tools|hack)\//i.test(relPath) &&
        score > 0
      ) {
        // Deprioritize maintenance scripts so core architecture/entry files stay visible on overviews
        fileScoreMap.set(relPath, Math.max(1, Math.floor(score * 0.25)));
      }
    }
  }

  for (const relPath of selectedFilePaths) {
    if (!fileScoreMap.has(relPath)) {
      if (excludeNoiseFiles && !isTestQuery && !hintPathSet.has(relPath) && isInvestigationNoisePath(relPath)) {
        continue;
      }
      if (
        !isTestQuery &&
        !hintPathSet.has(relPath) &&
        (isTestPath(relPath) || (broadArchitecture && !asksAboutScripts && /(?:^|\/)(?:scripts|tools|hack)\//i.test(relPath)))
      ) {
        continue;
      }
      fileScoreMap.set(relPath, 1);
      recordFileReason(relPath, 'graph_neighbor');
    }
  }

  const sortedCandidates = Array.from(fileScoreMap.entries()).sort((a, b) => {
    if (!isTestQuery) {
      const aTest = isTestPath(a[0]) && !hintPathSet.has(a[0]) ? 1 : 0;
      const bTest = isTestPath(b[0]) && !hintPathSet.has(b[0]) ? 1 : 0;
      if (aTest !== bTest) return aTest - bTest;
    }
    return b[1] - a[1];
  });

  const candidateFilePaths = sortedCandidates
    .slice(0, maxExcerptFiles)
    .map(([relPath]) => relPath);

  const rawProfile = session?.profile || session?.analysis?.profile || null;
  const safeDiscoveredFileSet = new Set(
    discoveredFiles
      .map((f) => f.relativePath)
      .filter((p) => !isExcludedContextPath(p))
  );

  const MANIFEST_BASENAMES = new Set([
    'package.json',
    'pyproject.toml',
    'setup.py',
    'setup.cfg',
    'requirements.txt',
    'pipfile',
    'cargo.toml',
    'go.mod',
    'pom.xml',
    'build.gradle',
    'composer.json',
    'gemfile',
    'manage.py',
  ]);
  const ENTRYPOINT_BASENAMES = new Set([
    'main.py',
    'app.py',
    'wsgi.py',
    'asgi.py',
    'server.js',
    'server.ts',
    'index.js',
    'index.ts',
    'main.js',
    'main.ts',
    'app.js',
    'app.ts',
  ]);

  const discoveredManifestPaths = [];
  const discoveredReadmePaths = [];
  const discoveredEntryCandidates = [];
  const normalizedProjectStem = String(rawProfile?.projectName || session?.name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  for (const f of discoveredFiles) {
    if (isExcludedContextPath(f.relativePath)) continue;
    const parts = f.relativePath.split('/');
    const depth = parts.length;
    const base = parts[parts.length - 1].toLowerCase();
    if (/^readme(\.(?:md|rst|txt))?$/.test(base) && depth <= 2) {
      discoveredReadmePaths.push(f.relativePath);
    } else if (MANIFEST_BASENAMES.has(base) && depth <= 2) {
      discoveredManifestPaths.push(f.relativePath);
    } else if (depth === 1) {
      const stem = base.replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]/g, '');
      if (
        ENTRYPOINT_BASENAMES.has(base) ||
        (normalizedProjectStem &&
          normalizedProjectStem.includes(stem) &&
          stem.length >= 3 &&
          /\.(py|js|mjs|cjs|ts|go|rs)$/.test(base))
      ) {
        discoveredEntryCandidates.push(f.relativePath);
      }
    }
  }

  // Prefer root-level README / manifests first
  const sortByDepthThenPath = (a, b) => {
    const da = a.split('/').length;
    const db = b.split('/').length;
    if (da !== db) return da - db;
    return a.localeCompare(b);
  };
  discoveredReadmePaths.sort(sortByDepthThenPath);
  discoveredManifestPaths.sort(sortByDepthThenPath);
  discoveredEntryCandidates.sort(sortByDepthThenPath);

  const manifestPaths = Array.from(
    new Set([
      ...(rawProfile?.pythonManifests || [])
        .map((m) => m.path)
        .filter((p) => p && safeDiscoveredFileSet.has(p)),
      ...discoveredManifestPaths,
    ])
  ).slice(0, 12);

  const profileEntryPoints = (rawProfile?.entryPoints || [])
    .map((e) => e.path)
    .filter((p) => p && safeDiscoveredFileSet.has(p));
  const resolvedEntryPaths =
    profileEntryPoints.length > 0 ? profileEntryPoints : discoveredEntryCandidates;

  const shouldIncludeProfileDocs =
    broadArchitecture ||
    (candidateFilePaths.length === 0 && Boolean(rawProfile || discoveredFiles.length > 0));

  // Deployment / infrastructure questions (or broad project identity overviews when Compose exists)
  const isInfraQuery = /\b(?:docker|compose|traefik|container|reverse[- ]?proxy|deploy|deployment|nginx|caddy|services?|networks?|tls|https|ssl)\b/i.test(
    String(question || '')
  );
  const composePaths = discoveredFiles
    .map((f) => f.relativePath)
    .filter((relPath) => {
      if (isExcludedContextPath(relPath)) return false;
      const parts = relPath.split('/');
      return (
        parts.length <= 2 &&
        /^(?:docker-)?compose(?:\.[a-z0-9_-]+)?\.ya?ml$/i.test(parts[parts.length - 1])
      );
    })
    .sort((a, b) => a.length - b.length || a.localeCompare(b));

  const placePriorityFiles = (files, reason, { maxSlots = 2, front = false } = {}) => {
    const selected = files.filter((p) => p && !candidateFilePaths.includes(p)).slice(0, maxSlots);
    if (selected.length === 0) return;
    if (front) {
      for (const p of selected.reverse()) {
        if (candidateFilePaths.length >= maxExcerptFiles) candidateFilePaths.pop();
        candidateFilePaths.unshift(p);
        recordFileReason(p, reason);
      }
      return;
    }
    // Replace distinct tail slots (never overwrite the same last index twice)
    let replaceIdx = candidateFilePaths.length - 1;
    for (const p of selected) {
      if (candidateFilePaths.length < maxExcerptFiles) {
        candidateFilePaths.push(p);
      } else if (replaceIdx >= 0) {
        // Avoid replacing a file that was just placed as priority by another rule in this block
        while (
          replaceIdx >= 0 &&
          (fileReasonsMap.get(candidateFilePaths[replaceIdx])?.has('auth_priority') ||
            fileReasonsMap.get(candidateFilePaths[replaceIdx])?.has('database_priority') ||
            fileReasonsMap.get(candidateFilePaths[replaceIdx])?.has('infrastructure_config'))
        ) {
          replaceIdx -= 1;
        }
        if (replaceIdx >= 0) {
          candidateFilePaths[replaceIdx] = p;
          replaceIdx -= 1;
        }
      }
      recordFileReason(p, reason);
    }
  };

  if (isInfraQuery && composePaths.length > 0) {
    placePriorityFiles(composePaths, 'infrastructure_config', {
      maxSlots: Math.min(3, maxExcerptFiles),
      front: true,
    });
  }

  // Authentication questions (match inflections: authentication, logs in, credentials, tokens, sessions)
  const isAuthQuery = /\b(?:auth(?:entication|orization|enticate|enticated)?|log(?:s|ged|ging)?\s*in|login|signin|sign(?:s|ed|ing)?\s*in|tokens?|jwt|sessions?|passwords?|credentials?)\b/i.test(
    String(question || '')
  );
  if (isAuthQuery && !precisionMode) {
    const authPriorityFiles = discoveredFiles
      .map((f) => f.relativePath)
      .filter((relPath) => {
        if (isExcludedContextPath(relPath) || isTestPath(relPath)) return false;
        return /(?:^|\/)(?:useAuth|authContext|authService|authStore|security|auth)\.(?:ts|tsx|js|jsx|py)$/i.test(relPath);
      })
      .sort((a, b) => {
        // Balance frontend auth hook and backend security module so both appear
        const aFe = /(?:^|\/)(?:useAuth|authContext|authStore)\./i.test(a) ? 0 : 1;
        const bFe = /(?:^|\/)(?:useAuth|authContext|authStore)\./i.test(b) ? 0 : 1;
        if (aFe !== bFe) return aFe - bFe;
        return a.split('/').length - b.split('/').length || a.localeCompare(b);
      });
    placePriorityFiles(authPriorityFiles, 'auth_priority', { maxSlots: 2 });
  }

  // Database architecture / models / session questions: retrieve models + db engine/session setup
  const isDbQuery = /\b(?:database|db|models?|tables?|schemas?|sqlmodel|sqlalchemy|orm|migrations?|foreign\s+keys?|relationships?|sessions?)\b/i.test(
    String(question || '')
  ) && !/\b(?:auth(?:entication|orization)?|login|logs\s+in|password)\b/i.test(String(question || ''));
  if (isDbQuery && !precisionMode) {
    const modelFiles = discoveredFiles
      .map((f) => f.relativePath)
      .filter((relPath) => {
        if (isExcludedContextPath(relPath) || isTestPath(relPath)) return false;
        return /(?:^|\/)(?:models?|schema)\.(?:py|ts|js|prisma)$/i.test(relPath);
      })
      .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
    const dbSetupFiles = discoveredFiles
      .map((f) => f.relativePath)
      .filter((relPath) => {
        if (isExcludedContextPath(relPath) || isTestPath(relPath)) return false;
        return /(?:^|\/)(?:db|database|session|deps)\.(?:py|ts|js)$/i.test(relPath);
      })
      .sort((a, b) => {
        const aCore = /(?:^|\/)(?:db|database|session)\./i.test(a) ? 0 : 1;
        const bCore = /(?:^|\/)(?:db|database|session)\./i.test(b) ? 0 : 1;
        if (aCore !== bCore) return aCore - bCore;
        return a.split('/').length - b.split('/').length || a.localeCompare(b);
      });

    placePriorityFiles(
      [...modelFiles.slice(0, 1), ...dbSetupFiles.slice(0, 2)],
      'database_priority',
      { maxSlots: 3, front: true }
    );
  }

  if (shouldIncludeProfileDocs) {
    const readmePriority = [];
    if (rawProfile?.readme?.path && safeDiscoveredFileSet.has(rawProfile.readme.path)) {
      readmePriority.push(rawProfile.readme.path);
    }
    for (const p of discoveredReadmePaths) {
      if (!readmePriority.includes(p)) readmePriority.push(p);
    }

    const overviewPriorityDocs = Array.from(
      new Set([
        ...readmePriority.slice(0, 1),
        ...manifestPaths.slice(0, 2),
        ...resolvedEntryPaths.slice(0, 2),
      ])
    );

    if (questionIntent.isGeneralOverview) {
      // Reserve up to min(3, maxExcerptFiles) leading slots for README, primary manifest, and entry point
      // while keeping the remaining slots for the highest-scoring source files.
      const reservedCount = Math.min(overviewPriorityDocs.length, Math.max(1, Math.min(3, maxExcerptFiles)));
      const merged = [];
      for (const docPath of overviewPriorityDocs.slice(0, reservedCount)) {
        if (!merged.includes(docPath)) {
          merged.push(docPath);
          recordFileReason(docPath, 'repository_profile');
        }
      }
      for (const relPath of candidateFilePaths) {
        if (merged.length >= maxExcerptFiles) break;
        if (!merged.includes(relPath)) merged.push(relPath);
      }
      for (const docPath of overviewPriorityDocs.slice(reservedCount)) {
        if (merged.length >= maxExcerptFiles) break;
        if (!merged.includes(docPath)) {
          merged.push(docPath);
          recordFileReason(docPath, 'repository_profile');
        }
      }
      candidateFilePaths.length = 0;
      candidateFilePaths.push(...merged);
    } else {
      const priorityDocs = Array.from(
        new Set([...readmePriority, ...manifestPaths, ...resolvedEntryPaths.slice(0, 2)])
      );
      for (const docPath of priorityDocs) {
        if (!candidateFilePaths.includes(docPath) && candidateFilePaths.length < maxExcerptFiles) {
          candidateFilePaths.push(docPath);
          recordFileReason(docPath, 'repository_profile');
        }
      }
    }
  }

  if (!isInfraQuery && questionIntent.isGeneralOverview && composePaths.length > 0) {
    // Run after overview doc merging so the primary Compose file isn't pushed out of the excerpt window
    placePriorityFiles([composePaths[0]], 'infrastructure_config', {
      maxSlots: 1,
      front: false,
    });
  }

  const sourceExcerpts = [];
  const seenExcerpts = new Set();
  let totalChars = 0;

  for (const relPath of candidateFilePaths) {
    if (seenExcerpts.has(relPath) || totalChars >= maxTotalExcerptChars) continue;
    // Allow complete small/medium model & schema definitions (up to 160 lines, still bounded by maxTotalExcerptChars)
    const isModelOrSchema =
      isDbQuery && /(?:^|\/)(?:models?|schema)\.(?:py|ts|js|prisma)$/i.test(relPath);
    const excerpt = await readSafeSourceExcerpt(
      session,
      relPath,
      focusLinesByFile.get(relPath) || [],
      isModelOrSchema ? 160 : MAX_LINES_PER_EXCERPT
    );
    if (!excerpt) continue;

    if (totalChars + excerpt.content.length > maxTotalExcerptChars) {
      const remaining = maxTotalExcerptChars - totalChars;
      if (remaining < 200) break;
      excerpt.content = `${excerpt.content.slice(0, remaining)}\n... [truncated for context budget]`;
    }

    seenExcerpts.add(relPath);
    totalChars += excerpt.content.length;
    sourceExcerpts.push({
      ...excerpt,
      selectionReasons: Array.from(fileReasonsMap.get(relPath) || []).slice(0, 3),
    });
  }

  const unresolvedDependencies = (session?.analysis?.unresolvedDependencies || [])
    .filter((u) => !isExcludedContextPath(u.sourceFile || u.sourcePath || ''))
    .slice(0, 15);

  const topLevelDirs = Array.from(
    new Set(
      discoveredFiles
        .map((f) => f.relativePath.split('/'))
        .filter((parts) => parts.length > 1)
        .map((parts) => parts[0])
        .filter((d) => !isExcludedContextPath(`${d}/index.js`))
    )
  ).slice(0, 20);

  const profileSummary = rawProfile
    ? {
        projectName: rawProfile.projectName || null,
        description: rawProfile.description || null,
        primaryLanguage: rawProfile.primaryLanguage || null,
        languages: (rawProfile.languages || []).slice(0, 10),
        frameworks: (rawProfile.frameworks || []).map((f) => f.name).slice(0, 12),
        tooling: (rawProfile.tooling || []).map((t) => t.name).slice(0, 10),
        packageManagers: (rawProfile.packageManagers || []).slice(0, 4),
        entryPoints: (rawProfile.entryPoints || []).slice(0, 8).map((e) => e.path),
        applications: (rawProfile.applications || []).slice(0, 6).map((a) => ({
          name: a.name,
          path: a.path,
          frameworks: a.frameworks || [],
        })),
        workspace: rawProfile.workspace
          ? {
              isMonorepo: Boolean(rawProfile.workspace.isMonorepo),
              type: rawProfile.workspace.type || null,
            }
          : null,
        readmePath: rawProfile.readme?.path || null,
        readmeSummary: rawProfile.readme?.summary
          ? rawProfile.readme.summary.slice(0, 600)
          : null,
        manifestPaths,
        topLevelDirs,
      }
    : topLevelDirs.length > 0 || manifestPaths.length > 0
      ? {
          ...(manifestPaths.length > 0 ? { manifestPaths } : {}),
          ...(resolvedEntryPaths.length > 0 ? { entryPoints: resolvedEntryPaths.slice(0, 8) } : {}),
          topLevelDirs,
        }
      : null;

  return {
    repository: {
      id: session.id,
      name: session.name,
      source: session.source,
      summary: session.analysis || null,
      profile: profileSummary,
      files: safeDiscoveredPaths,
    },
    tokens,
    questionIntent,
    architectureSignals: selectedSignals,
    crossLanguageLinks: relevantCrossLinks,
    restApiLinks: relevantRestApiLinks,
    unresolvedRestApiLinks,
    unresolvedCrossLanguageOps: (session?.crossLanguageLinks?.unresolvedOperations || []).slice(0, 8),
    matchedNodes: selectedNodes,
    matchedEdges: selectedEdges,
    matchingTraces,
    matchingImpacts,
    unresolvedDependencies,
    sourceExcerpts,
    discoveredFileSet: safeDiscoveredFileSet,
  };
}
