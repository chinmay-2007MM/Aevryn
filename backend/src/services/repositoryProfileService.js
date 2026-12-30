import fs from 'node:fs/promises';
import path from 'node:path';
import { isExcludedDirectory } from '../utils/repositoryFilters.js';

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_README_BYTES = 64 * 1024;
const MAX_README_SUMMARY_CHARS = 800;
const MAX_PACKAGES = 40;
const MAX_SCRIPTS_PER_PACKAGE = 20;
const MAX_DEPENDENCIES_SUMMARY = 30;
const AST_SUPPORTED_LANGUAGES = ['javascript', 'typescript', 'python'];

const DEPENDENCY_CLASSIFIERS = [
  { name: 'react', label: 'React', category: 'framework' },
  { name: 'react-dom', label: 'React DOM', category: 'ui-library' },
  { name: 'next', label: 'Next.js', category: 'framework' },
  { name: 'express', label: 'Express', category: 'framework' },
  { name: 'fastify', label: 'Fastify', category: 'framework' },
  { name: '@nestjs/core', label: 'NestJS', category: 'framework' },
  { name: 'vue', label: 'Vue', category: 'framework' },
  { name: '@angular/core', label: 'Angular', category: 'framework' },
  { name: 'koa', label: 'Koa', category: 'framework' },
  { name: 'hono', label: 'Hono', category: 'framework' },
  { name: 'svelte', label: 'Svelte', category: 'framework' },
  { name: 'vite', label: 'Vite', category: 'build-tool' },
  { name: 'webpack', label: 'Webpack', category: 'build-tool' },
  { name: 'esbuild', label: 'esbuild', category: 'build-tool' },
  { name: 'turbo', label: 'Turborepo', category: 'build-tool' },
  { name: 'tailwindcss', label: 'Tailwind CSS', category: 'ui-library' },
  { name: '@mui/material', label: 'Material UI', category: 'ui-library' },
  { name: 'lucide-react', label: 'Lucide React', category: 'ui-library' },
  { name: '@xyflow/react', label: 'React Flow', category: 'ui-library' },
  { name: 'typescript', label: 'TypeScript', category: 'language-tooling' },
  { name: 'eslint', label: 'ESLint', category: 'language-tooling' },
  { name: 'prettier', label: 'Prettier', category: 'language-tooling' },
  { name: 'jest', label: 'Jest', category: 'testing-tool' },
  { name: 'vitest', label: 'Vitest', category: 'testing-tool' },
  { name: 'mocha', label: 'Mocha', category: 'testing-tool' },
  { name: 'playwright', label: 'Playwright', category: 'testing-tool' },
  { name: '@playwright/test', label: 'Playwright', category: 'testing-tool' },
  { name: 'cypress', label: 'Cypress', category: 'testing-tool' },
  { name: 'mongoose', label: 'Mongoose', category: 'library' },
  { name: 'prisma', label: 'Prisma', category: 'library' },
  { name: 'axios', label: 'Axios', category: 'library' },
];

const PYTHON_DEPENDENCY_CLASSIFIERS = [
  { name: 'django', label: 'Django', category: 'framework' },
  { name: 'djangorestframework', label: 'Django REST Framework', category: 'framework' },
  { name: 'fastapi', label: 'FastAPI', category: 'framework' },
  { name: 'flask', label: 'Flask', category: 'framework' },
  { name: 'starlette', label: 'Starlette', category: 'framework' },
  { name: 'strawberry-graphql', label: 'Strawberry GraphQL', category: 'library' },
  { name: 'graphene-django', label: 'Graphene Django', category: 'library' },
  { name: 'celery', label: 'Celery', category: 'library' },
  { name: 'sqlalchemy', label: 'SQLAlchemy', category: 'library' },
  { name: 'pydantic', label: 'Pydantic', category: 'library' },
  { name: 'pytest', label: 'pytest', category: 'testing-tool' },
  { name: 'ruff', label: 'Ruff', category: 'language-tooling' },
  { name: 'mypy', label: 'mypy', category: 'language-tooling' },
  { name: 'poetry', label: 'Poetry', category: 'build-tool' },
  { name: 'uvicorn', label: 'Uvicorn', category: 'library' },
  { name: 'gunicorn', label: 'Gunicorn', category: 'library' },
  { name: 'redis', label: 'Redis', category: 'library' },
  { name: 'psycopg', label: 'psycopg', category: 'library' },
  { name: 'psycopg2', label: 'psycopg2', category: 'library' },
  { name: 'psycopg2-binary', label: 'psycopg2', category: 'library' },
  { name: 'algoliasearch', label: 'Algolia', category: 'library' },
];

const CONVENTION_ENTRY_FILES = new Set([
  'index.js',
  'index.ts',
  'index.jsx',
  'index.tsx',
  'main.js',
  'main.ts',
  'main.jsx',
  'main.tsx',
  'server.js',
  'server.ts',
  'app.js',
  'app.ts',
  'manage.py',
  'wsgi.py',
  'asgi.py',
]);

function isWithinRoot(rootDir, relativePath) {
  if (!rootDir || !relativePath || relativePath.includes('..')) return false;
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);
  const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  return resolvedTarget.startsWith(rootWithSep);
}

function isExcludedPath(relativePath) {
  const segments = String(relativePath || '').replace(/\\/g, '/').split('/');
  return segments.some((s) => s && isExcludedDirectory(s));
}

async function readSafeText(rootDir, relativePath, maxBytes) {
  if (!isWithinRoot(rootDir, relativePath) || isExcludedPath(relativePath)) {
    return { ok: false, reason: 'excluded' };
  }
  const fullPath = path.resolve(rootDir, relativePath);
  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) return { ok: false, reason: 'not_file' };
    if (stat.size > maxBytes) return { ok: false, reason: 'too_large', size: stat.size };
    const content = await fs.readFile(fullPath, 'utf8');
    if (content.includes('\u0000')) return { ok: false, reason: 'binary' };
    return { ok: true, content, size: stat.size };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

/**
 * Deterministic, string-aware JSONC scanner for tsconfig.json / jsconfig.json.
 * Strips // and /* *\/ comments and trailing commas ONLY outside double-quoted strings.
 * Preserves string contents verbatim (e.g. "@/*" and "src/*").
 */
export function parseJsonc(raw) {
  const input = String(raw || '');
  let out = '';
  let i = 0;
  let inString = false;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < input.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      let closed = false;
      while (i < input.length) {
        if (input[i] === '*' && input[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new SyntaxError('Unterminated block comment in JSONC.');
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  // Second string-aware pass to remove trailing commas before '}' or ']'
  let clean = '';
  let j = 0;
  inString = false;
  while (j < out.length) {
    const ch = out[j];
    const next = out[j + 1];

    if (inString) {
      clean += ch;
      if (ch === '\\' && j + 1 < out.length) {
        clean += next;
        j += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      j += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      clean += ch;
      j += 1;
      continue;
    }

    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) {
        k += 1;
      }
      if (out[k] === '}' || out[k] === ']') {
        j += 1;
        continue;
      }
    }

    clean += ch;
    j += 1;
  }

  return JSON.parse(clean);
}

function classifyPackageDependencies(depsObj = {}, devDepsObj = {}) {
  const allDeps = [
    ...Object.entries(depsObj).map(([name, version]) => ({ name, version: String(version), scope: 'runtime' })),
    ...Object.entries(devDepsObj).map(([name, version]) => ({ name, version: String(version), scope: 'dev' })),
  ];

  const classified = [];
  const frameworks = new Map();
  const tooling = new Map();

  for (const dep of allDeps) {
    const match = DEPENDENCY_CLASSIFIERS.find((c) => c.name === dep.name);
    const category = match ? match.category : 'library';
    if (match && category === 'framework') {
      frameworks.set(match.label, { name: match.label, package: dep.name, scope: dep.scope });
    } else if (match && ['build-tool', 'ui-library', 'language-tooling', 'testing-tool'].includes(category)) {
      tooling.set(match.label, { name: match.label, package: dep.name, category, scope: dep.scope });
    }

    classified.push({
      name: dep.name,
      version: dep.version,
      scope: dep.scope,
      category,
    });
  }

  return {
    dependencies: classified,
    frameworks: Array.from(frameworks.values()),
    tooling: Array.from(tooling.values()),
  };
}

function mergeFrameworkEvidence(frameworksMap, framework, evidence) {
  const previous = frameworksMap.get(framework.name) || { ...framework, evidence: [] };
  const evidenceList = previous.evidence || [];
  if (!evidenceList.some((item) => item.type === evidence.type && item.path === evidence.path && item.package === evidence.package)) {
    evidenceList.push(evidence);
  }
  const confidence = evidenceList.some((item) => item.confidence === 'high')
    ? 'high'
    : evidenceList.length > 0 ? 'medium' : 'low';
  frameworksMap.set(framework.name, { ...framework, ...previous, evidence: evidenceList, confidence });
}

function parseRequirements(content) {
  const dependencies = [];
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    const match = /^([A-Za-z0-9][A-Za-z0-9_.-]*)(?:\[[^\]]+\])?\s*(?:[<>=!~;@]|$)/.exec(line);
    if (!match) continue;
    dependencies.push(match[1].toLowerCase().replace(/_/g, '-'));
  }
  return dependencies;
}

function parsePythonLockfileDependencies(filePath, content) {
  const baseName = path.posix.basename(filePath).toLowerCase();
  const names = new Set();
  if (baseName === 'pipfile.lock') {
    try {
      const parsed = JSON.parse(content);
      for (const section of ['default', 'develop']) {
        for (const name of Object.keys(parsed?.[section] || {})) names.add(name);
      }
    } catch {
      return [];
    }
  } else {
    const blocks = String(content || '').split(/^\[\[package\]\]\s*$/m).slice(1);
    for (const block of blocks) {
      const match = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(block);
      if (match) names.add(match[1]);
    }
  }
  return Array.from(names).map((name) => ({
    name: String(name).toLowerCase().replace(/_/g, '-'),
    manifestPath: filePath,
    source: 'python_lockfile',
    scope: 'locked',
  }));
}

const FRAMEWORK_SOURCE_EVIDENCE = [
  { name: 'FastAPI', package: 'fastapi', patterns: [/\bfrom\s+fastapi\s+import\b/, /\bFastAPI\s*\(/] },
  { name: 'Django', package: 'django', patterns: [/\bfrom\s+django\b/, /\bDJANGO_SETTINGS_MODULE\b/] },
  { name: 'Flask', package: 'flask', patterns: [/\bfrom\s+flask\s+import\b/, /\bFlask\s*\(/] },
  { name: 'React', package: 'react', patterns: [/\bfrom\s+['"]react['"]/, /\bReactDOM\./] },
  { name: 'Next.js', package: 'next', patterns: [/\bfrom\s+['"]next\//] },
  { name: 'Express', package: 'express', patterns: [/\bfrom\s+['"]express['"]/, /require\s*\(\s*['"]express['"]\s*\)/] },
];

function parsePyprojectToml(content) {
  const lines = String(content || '').split(/\r?\n/);
  let currentSection = '';
  let inArrayKey = null;
  let arrayBuffer = '';
  const sections = {};

  const assignValue = (section, key, rawVal) => {
    if (!sections[section]) sections[section] = {};
    sections[section][key] = rawVal;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (inArrayKey) {
      arrayBuffer += ` ${trimmed}`;
      if (trimmed.includes(']')) {
        assignValue(currentSection, inArrayKey, arrayBuffer);
        inArrayKey = null;
        arrayBuffer = '';
      }
      continue;
    }

    const sectionMatch = /^\[+([^\]]+)\]+$/.exec(trimmed);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim().toLowerCase();
      if (!sections[currentSection]) sections[currentSection] = {};
      continue;
    }

    const kvMatch = /^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(trimmed);
    if (!kvMatch) continue;
    const key = kvMatch[1].trim();
    const val = kvMatch[2].trim();

    if (val.startsWith('[') && !val.includes(']')) {
      inArrayKey = key;
      arrayBuffer = val;
      continue;
    }

    assignValue(currentSection, key, val);
  }

  const stripQuotes = (s) => {
    if (typeof s !== 'string') return null;
    const cleaned = s.replace(/\s+#.*$/, '').trim();
    const match = /^["']([\s\S]*)["']$/.exec(cleaned);
    return match ? match[1].trim() : null;
  };

  const extractStringArray = (s) => {
    if (typeof s !== 'string') return [];
    const items = [];
    const regex = /["']([^"']+)["']/g;
    let m;
    while ((m = regex.exec(s)) !== null) {
      items.push(m[1].trim());
    }
    return items;
  };

  const normalizeDepName = (spec) => {
    const m = /^([A-Za-z0-9_.-]+)/.exec(String(spec || '').trim());
    return m ? m[1].toLowerCase().replace(/_/g, '-') : '';
  };

  const projectSec = sections.project || {};
  const poetrySec = sections['tool.poetry'] || {};
  const depNames = new Set();
  const pythonSourceRoots = new Set();

  for (const sourceRoot of extractStringArray(sections['tool.setuptools.packages.find']?.where)) {
    pythonSourceRoots.add(sourceRoot);
  }
  const packageDir = sections['tool.setuptools']?.['package-dir'];
  if (typeof packageDir === 'string') {
    const packageDirValue = /["']\s*=\s*["']([^"']+)["']/.exec(packageDir)?.[1];
    if (packageDirValue) pythonSourceRoots.add(packageDirValue);
  }

  for (const spec of extractStringArray(projectSec.dependencies)) {
    const n = normalizeDepName(spec);
    if (n) depNames.add(n);
  }

  for (const [secName, secData] of Object.entries(sections)) {
    if (
      secName === 'tool.poetry.dependencies' ||
      secName === 'tool.poetry.dev-dependencies' ||
      secName.startsWith('tool.poetry.group.') ||
      secName === 'dependency-groups'
    ) {
      for (const [k, v] of Object.entries(secData)) {
        if (secName === 'dependency-groups') {
          for (const spec of extractStringArray(v)) {
            const n = normalizeDepName(spec);
            if (n) depNames.add(n);
          }
        } else if (k.toLowerCase() !== 'python') {
          depNames.add(k.toLowerCase().replace(/_/g, '-'));
        }
      }
    }
  }

  const scripts = [];
  for (const [secName, secData] of Object.entries(sections)) {
    if (secName === 'project.scripts' || secName === 'tool.poetry.scripts') {
      for (const [name, rawCmd] of Object.entries(secData)) {
        const cmd = stripQuotes(rawCmd) || String(rawCmd);
        scripts.push({ name, command: cmd.slice(0, 200) });
      }
    }
  }

  const frameworks = [];
  const tooling = [];
  const dependencies = [];
  for (const depName of depNames) {
    const match = PYTHON_DEPENDENCY_CLASSIFIERS.find((c) => c.name === depName);
    const category = match ? match.category : 'library';
    if (match && category === 'framework') {
      frameworks.push({ name: match.label, package: depName, scope: 'runtime' });
    } else if (match && ['build-tool', 'language-tooling', 'testing-tool'].includes(category)) {
      tooling.push({ name: match.label, package: depName, category, scope: 'dev' });
    }
    dependencies.push({ name: depName, version: '*', scope: 'runtime', category });
  }

  if (sections['tool.poetry'] || sections['tool.poetry.dependencies']) {
    tooling.push({ name: 'Poetry', package: 'poetry', category: 'build-tool', scope: 'dev' });
  }
  if (sections['tool.uv']) {
    tooling.push({ name: 'uv', package: 'uv', category: 'build-tool', scope: 'dev' });
  }
  if (sections['tool.ruff']) {
    tooling.push({ name: 'Ruff', package: 'ruff', category: 'language-tooling', scope: 'dev' });
  }

  return {
    name: stripQuotes(projectSec.name) || stripQuotes(poetrySec.name) || null,
    version: stripQuotes(projectSec.version) || stripQuotes(poetrySec.version) || null,
    description: stripQuotes(projectSec.description) || stripQuotes(poetrySec.description) || null,
    requiresPython: stripQuotes(projectSec['requires-python']) || stripQuotes(poetrySec.python) || null,
    sourceRoots: Array.from(pythonSourceRoots),
    frameworks,
    tooling,
    dependencies,
    scripts,
  };
}

function detectPackageManagers(rootFilesSet, rootManifest, warnings) {
  const lockManagers = new Set();
  if (rootFilesSet.has('pnpm-lock.yaml')) {
    lockManagers.add('pnpm');
  }
  if (rootFilesSet.has('yarn.lock')) {
    lockManagers.add('yarn');
  }
  if (rootFilesSet.has('package-lock.json')) {
    lockManagers.add('npm');
  }
  if (rootFilesSet.has('bun.lockb') || rootFilesSet.has('bun.lock')) {
    lockManagers.add('bun');
  }

  let declaredManager = null;
  if (rootManifest?.packageManager && typeof rootManifest.packageManager === 'string') {
    const pm = rootManifest.packageManager.split('@')[0].trim().toLowerCase();
    if (pm) declaredManager = pm;
  }

  const allDetected = new Set(lockManagers);
  if (declaredManager) {
    allDetected.add(declaredManager);
  }

  if (lockManagers.size > 1) {
    warnings.push(
      `Conflicting lockfile indicators detected: ${Array.from(lockManagers).join(', ')}.`
    );
  }
  if (declaredManager && lockManagers.size > 0 && !lockManagers.has(declaredManager)) {
    warnings.push(
      `Declared packageManager (${declaredManager}) conflicts with lockfile evidence (${Array.from(lockManagers).join(', ')}).`
    );
  }

  // Deterministic precedence: explicit packageManager field first, then lockfile order
  if (declaredManager) {
    return [declaredManager];
  }
  return Array.from(allDetected).slice(0, 1);
}

function parsePnpmWorkspacePatterns(content) {
  const patterns = [];
  const lines = String(content || '').split(/\r?\n/);
  let inPackages = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^packages\s*:/.test(trimmed)) {
      inPackages = true;
      continue;
    }
    if (inPackages) {
      const match = /^-\s*['"]?([^'"#]+)['"]?/.exec(trimmed);
      if (match) {
        patterns.push(match[1].trim().replace(/\\/g, '/'));
      } else if (!line.startsWith(' ') && !line.startsWith('\t')) {
        inPackages = false;
      }
    }
  }
  return patterns;
}

function matchesWorkspacePattern(dirPath, pattern) {
  const cleanDir = dirPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const cleanPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
  if (!cleanPattern) return false;
  if (cleanPattern.endsWith('/*')) {
    const prefix = cleanPattern.slice(0, -2);
    return cleanDir.startsWith(`${prefix}/`) && !cleanDir.slice(prefix.length + 1).includes('/');
  }
  return cleanDir === cleanPattern;
}

function stripMarkdownBadgeNoise(line) {
  let cleaned = String(line || '').trim();
  if (!cleaned) return '';
  // Skip code fences, HTML comments, pure setext underlines, and pure horizontal rules
  if (
    cleaned.startsWith('```') ||
    /^<!--.*-->$/.test(cleaned) ||
    /^[=\-*_]{3,}$/.test(cleaned)
  ) {
    return '';
  }
  // Remove linked Markdown badges: [![alt](img)](link)
  cleaned = cleaned.replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '');
  // Remove standalone Markdown images/badges: ![alt](img)
  cleaned = cleaned.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  // Remove HTML badge/image wrappers: <a ...><img ...></a> and standalone <img ...>
  cleaned = cleaned.replace(/<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>/gi, '');
  cleaned = cleaned.replace(/<img\b[^>]*>/gi, '');
  // Remove bare alignment/wrapper tags commonly used around badges
  cleaned = cleaned.replace(/<\/?(?:p|div|span|center|br)\b[^>]*>/gi, '');
  // Collapse whitespace left behind after stripping badges
  cleaned = cleaned.replace(/\s{2,}/g, ' ').trim();
  // Drop leftover punctuation/separators only (e.g. "|" or "-")
  if (!cleaned || /^[|\-•·/\\]+$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function extractReadmeInfo(readmePath, content) {
  const normalized = String(content || '').trim();
  if (!normalized) {
    return {
      available: true,
      path: readmePath,
      source: 'documented',
      summary: null,
      sections: [],
      truncated: false,
    };
  }

  const lines = normalized.split(/\r?\n/);
  const headings = [];
  const summaryLines = [];
  let inCodeBlock = false;
  let inHtmlComment = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    if (inHtmlComment) {
      if (trimmed.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (trimmed.startsWith('<!--')) {
      if (!trimmed.includes('-->')) inHtmlComment = true;
      continue;
    }

    const headingMatch = /^#{1,3}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      headings.push(headingMatch[1].trim());
      continue;
    }
    if (summaryLines.join(' ').length < MAX_README_SUMMARY_CHARS) {
      const clean = stripMarkdownBadgeNoise(trimmed);
      if (clean) {
        summaryLines.push(clean);
      }
    }
  }

  const rawSummary = summaryLines.join(' ').trim();
  const truncated = rawSummary.length > MAX_README_SUMMARY_CHARS || content.length >= MAX_README_BYTES;
  const summary = rawSummary
    ? rawSummary.slice(0, MAX_README_SUMMARY_CHARS) + (rawSummary.length > MAX_README_SUMMARY_CHARS ? '...' : '')
    : null;

  return {
    available: true,
    path: readmePath,
    source: 'documented',
    summary,
    sections: headings.slice(0, 12),
    truncated,
  };
}

function extractTsOrJsConfig(relativePath, content) {
  try {
    const parsed = parseJsonc(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: 'Invalid JSON structure' };
    }
    const co = parsed.compilerOptions && typeof parsed.compilerOptions === 'object'
      ? parsed.compilerOptions
      : {};
    const paths = co.paths && typeof co.paths === 'object' && !Array.isArray(co.paths)
      ? co.paths
      : null;

    return {
      ok: true,
      config: {
        path: relativePath,
        type: path.posix.basename(relativePath).toLowerCase().startsWith('tsconfig')
          ? 'tsconfig'
          : 'jsconfig',
        extends:
          typeof parsed.extends === 'string'
            ? parsed.extends
            : Array.isArray(parsed.extends)
              ? parsed.extends.filter((x) => typeof x === 'string')
              : null,
        baseUrl: typeof co.baseUrl === 'string' ? co.baseUrl : null,
        paths,
        moduleResolution: typeof co.moduleResolution === 'string' ? co.moduleResolution : null,
        jsx: typeof co.jsx === 'string' ? co.jsx : null,
        references: Array.isArray(parsed.references)
          ? parsed.references
              .map((r) => (r && typeof r.path === 'string' ? r.path : null))
              .filter(Boolean)
          : [],
      },
    };
  } catch {
    return { ok: false, reason: 'Malformed JSON/JSONC' };
  }
}

function collectExportTargets(value, conditionPath = '', out = []) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed && !trimmed.includes('*')) {
      out.push({ target: trimmed, condition: conditionPath || 'default' });
    }
    return out;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return out;
  }
  for (const [key, val] of Object.entries(value)) {
    if (key.includes('*')) continue; // Skip wildcard export patterns
    const label = conditionPath ? `${conditionPath}.${key}` : key;
    collectExportTargets(val, label, out);
  }
  return out;
}

function detectEntryPoints({ manifests, discoveredFilesSet, scripts }) {
  const seen = new Set();
  const entryPoints = [];

  const addEntry = (filePath, confidence, reason, { allowBuildOutput = false } = {}) => {
    const norm = String(filePath || '')
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .replace(/\/+/g, '/');
    if (!norm || norm.includes('*') || norm.includes('..') || seen.has(norm)) return;
    if (!allowBuildOutput && isExcludedPath(norm)) return;
    seen.add(norm);
    entryPoints.push({
      path: norm,
      confidence,
      exists: discoveredFilesSet.has(norm),
      reason,
    });
  };

  // 1. Explicit manifest entry points (main, module, bin, exports)
  // Allow unbuilt dist/ or build/ targets so they are accurately reported with exists: false.
  for (const m of manifests) {
    const dirPrefix = m.dir === '.' ? '' : `${m.dir}/`;
    for (const field of ['main', 'module']) {
      if (typeof m.raw[field] === 'string' && m.raw[field].trim()) {
        const candidate = `${dirPrefix}${m.raw[field].trim().replace(/^\.\//, '')}`;
        addEntry(candidate, 'explicit', `Declared in ${m.path} (${field})`, {
          allowBuildOutput: true,
        });
      }
    }
    if (typeof m.raw.bin === 'string' && m.raw.bin.trim()) {
      const candidate = `${dirPrefix}${m.raw.bin.trim().replace(/^\.\//, '')}`;
      addEntry(candidate, 'explicit', `Declared in ${m.path} (bin)`, {
        allowBuildOutput: true,
      });
    } else if (m.raw.bin && typeof m.raw.bin === 'object' && !Array.isArray(m.raw.bin)) {
      for (const [binName, binTarget] of Object.entries(m.raw.bin)) {
        if (typeof binTarget === 'string' && binTarget.trim()) {
          const candidate = `${dirPrefix}${binTarget.trim().replace(/^\.\//, '')}`;
          addEntry(candidate, 'explicit', `Declared in ${m.path} (bin.${binName})`, {
            allowBuildOutput: true,
          });
        }
      }
    }
    if (m.raw.exports) {
      for (const exp of collectExportTargets(m.raw.exports)) {
        const candidate = `${dirPrefix}${exp.target.replace(/^\.\//, '')}`;
        addEntry(candidate, 'explicit', `Declared in ${m.path} (exports:${exp.condition})`, {
          allowBuildOutput: true,
        });
      }
    }
  }

  // 2. Inferred from package.json scripts (e.g., node src/server.js)
  for (const s of scripts) {
    const match = /\b(?:node|tsx|ts-node|nodemon)\s+(?:--[a-z0-9-]+\s+)*([A-Za-z0-9_./-]+\.(?:js|mjs|cjs|ts))/i.exec(
      s.command
    );
    if (match) {
      const dirPrefix = s.packageDir === '.' ? '' : `${s.packageDir}/`;
      const candidate = `${dirPrefix}${match[1].replace(/^\.\//, '')}`;
      if (discoveredFilesSet.has(candidate)) {
        addEntry(candidate, 'inferred', `Referenced by script "${s.name}" in ${s.manifestPath}`);
      }
    }
  }

  // 3. Convention-based candidates
  for (const relPath of discoveredFilesSet) {
    const base = path.posix.basename(relPath).toLowerCase();
    const depth = relPath.split('/').length;
    if (depth <= 3 && CONVENTION_ENTRY_FILES.has(base)) {
      addEntry(relPath, 'convention', `Matches common entry-point filename (${base})`);
    }
  }

  return entryPoints.slice(0, 20);
}

/**
 * Deterministically builds a project-level Repository Profile from ingested files.
 * Never executes repository scripts, installs packages, or calls external APIs.
 */
export async function buildRepositoryProfile(session, analysisContext = {}) {
  const rootDir = session?.tempDir;
  const discoveredFiles = session?.discovery?.files || [];
  const discoveredFilesSet = new Set(discoveredFiles.map((f) => f.relativePath));
  const warnings = [];

  // Read top-level directory entries to spot lockfiles / pnpm-workspace.yaml even if outside supported extensions
  let rootEntryNames = new Set();
  if (rootDir) {
    try {
      const entries = await fs.readdir(rootDir);
      rootEntryNames = new Set(entries.map((e) => e.toLowerCase()));
    } catch {
      warnings.push('Unable to inspect repository root directory entries.');
    }
  }

  // 1. Parse package.json files
  const packageJsonPaths = discoveredFiles
    .map((f) => f.relativePath)
    .filter((p) => path.posix.basename(p).toLowerCase() === 'package.json' && !isExcludedPath(p))
    .slice(0, MAX_PACKAGES);

  const manifests = [];
  for (const relPath of packageJsonPaths) {
    const read = await readSafeText(rootDir, relPath, MAX_MANIFEST_BYTES);
    if (!read.ok) {
      warnings.push(`Skipped ${relPath}: ${read.reason}`);
      continue;
    }
    try {
      const parsed = JSON.parse(read.content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        warnings.push(`Malformed package.json structure at ${relPath}`);
        continue;
      }
      manifests.push({
        path: relPath,
        dir: path.posix.dirname(relPath),
        raw: parsed,
      });
    } catch {
      warnings.push(`Malformed JSON in ${relPath}`);
    }
  }

  const rootManifestEntry = manifests.find((m) => m.path === 'package.json') || null;
  const rootManifest = rootManifestEntry?.raw || null;

  // 2. Detect frameworks, tooling, scripts, and dependencies across manifests
  const frameworksMap = new Map();
  const toolingMap = new Map();
  const allDependencies = [];
  const pythonDependencyDeclarations = [];
  const scripts = [];

  for (const m of manifests) {
    const classified = classifyPackageDependencies(m.raw.dependencies, m.raw.devDependencies);
    for (const fw of classified.frameworks) {
      mergeFrameworkEvidence(frameworksMap, fw, {
        type: 'dependency', path: m.path, package: fw.package, confidence: 'high',
      });
    }
    for (const tl of classified.tooling) toolingMap.set(tl.name, tl);

    if (m.path === 'package.json' || !rootManifest) {
      for (const dep of classified.dependencies) {
        if (allDependencies.length < MAX_DEPENDENCIES_SUMMARY) {
          allDependencies.push(dep);
        }
      }
    }

    if (m.raw.scripts && typeof m.raw.scripts === 'object' && !Array.isArray(m.raw.scripts)) {
      let count = 0;
      for (const [name, command] of Object.entries(m.raw.scripts)) {
        if (typeof command !== 'string') continue;
        if (count >= MAX_SCRIPTS_PER_PACKAGE) break;
        scripts.push({
          name,
          command: command.slice(0, 200),
          packageDir: m.dir,
          manifestPath: m.path,
        });
        count += 1;
      }
    }
  }

  // 2b. Parse pyproject.toml files for Python / Django / FastAPI / Flask intelligence
  const pyprojectPaths = discoveredFiles
    .map((f) => f.relativePath)
    .filter((p) => path.posix.basename(p).toLowerCase() === 'pyproject.toml' && !isExcludedPath(p))
    .slice(0, 10);

  const pythonManifests = [];
  for (const relPath of pyprojectPaths) {
    const read = await readSafeText(rootDir, relPath, MAX_MANIFEST_BYTES);
    if (!read.ok) {
      warnings.push(`Skipped ${relPath}: ${read.reason}`);
      continue;
    }
    try {
      const parsed = parsePyprojectToml(read.content);
      pythonManifests.push({
        path: relPath,
        dir: path.posix.dirname(relPath),
        ...parsed,
      });
      for (const fw of parsed.frameworks) {
        mergeFrameworkEvidence(frameworksMap, fw, {
          type: 'dependency', path: relPath, package: fw.package, confidence: 'high',
        });
      }
      for (const tl of parsed.tooling) toolingMap.set(tl.name, tl);
      for (const dep of parsed.dependencies) {
        pythonDependencyDeclarations.push({
          name: dep.name,
          manifestPath: relPath,
          source: 'pyproject.toml',
          scope: dep.scope || 'declared',
        });
        if (allDependencies.length < MAX_DEPENDENCIES_SUMMARY) {
          allDependencies.push(dep);
        }
      }
      for (const s of parsed.scripts.slice(0, MAX_SCRIPTS_PER_PACKAGE)) {
        scripts.push({
          name: s.name,
          command: s.command,
          packageDir: path.posix.dirname(relPath),
          manifestPath: relPath,
        });
      }
    } catch {
      warnings.push(`Could not parse ${relPath}`);
    }
  }

  // requirements files are parsed as dependency declarations, never as prose.
  const requirementsPaths = discoveredFiles
    .map((f) => f.relativePath)
    .filter((p) => /^requirements(?:[\w.-]*)\.txt$/i.test(path.posix.basename(p)) && !isExcludedPath(p))
    .slice(0, 20);
  for (const relPath of requirementsPaths) {
    const read = await readSafeText(rootDir, relPath, MAX_MANIFEST_BYTES);
    if (!read.ok) {
      warnings.push(`Skipped ${relPath}: ${read.reason}`);
      continue;
    }
    for (const dependency of parseRequirements(read.content)) {
      pythonDependencyDeclarations.push({
        name: dependency,
        manifestPath: relPath,
        source: 'requirements',
        scope: 'declared',
      });
      const match = PYTHON_DEPENDENCY_CLASSIFIERS.find((item) => item.name === dependency);
      if (match?.category === 'framework') {
        mergeFrameworkEvidence(frameworksMap, { name: match.label, package: dependency, scope: 'runtime' }, {
          type: 'dependency', path: relPath, package: dependency, confidence: 'high',
        });
      }
    }
  }

  const pythonLockPaths = discoveredFiles
    .map((file) => file.relativePath)
    .filter((relPath) => ['poetry.lock', 'uv.lock', 'pipfile.lock'].includes(path.posix.basename(relPath).toLowerCase()))
    .slice(0, 10);
  for (const relPath of pythonLockPaths) {
    const read = await readSafeText(rootDir, relPath, MAX_MANIFEST_BYTES);
    if (!read.ok) {
      warnings.push(`Skipped ${relPath}: ${read.reason}`);
      continue;
    }
    pythonDependencyDeclarations.push(...parsePythonLockfileDependencies(relPath, read.content));
  }

  // Source and framework configuration are independent evidence channels.
  // README and other documentation are intentionally not scanned here.
  for (const file of discoveredFiles) {
    const baseName = path.posix.basename(file.relativePath).toLowerCase();
    const configMatches = [
      { name: 'Django', package: 'django', paths: ['manage.py', 'wsgi.py', 'asgi.py', 'settings.py'] },
      { name: 'Next.js', package: 'next', paths: ['next.config.js', 'next.config.mjs', 'next.config.ts'] },
    ];
    for (const candidate of configMatches) {
      if (candidate.paths.includes(baseName)) {
        mergeFrameworkEvidence(frameworksMap, { name: candidate.name, package: candidate.package, scope: 'configuration' }, {
          type: 'configuration', path: file.relativePath, confidence: 'medium',
        });
      }
    }
    if (!['javascript', 'typescript', 'python'].includes(file.language)) continue;
    const read = await readSafeText(rootDir, file.relativePath, MAX_MANIFEST_BYTES);
    if (!read.ok) continue;
    for (const candidate of FRAMEWORK_SOURCE_EVIDENCE) {
      if (candidate.patterns.some((pattern) => pattern.test(read.content))) {
        mergeFrameworkEvidence(frameworksMap, { name: candidate.name, package: candidate.package, scope: 'source' }, {
          type: 'source', path: file.relativePath, confidence: 'high',
        });
      }
    }
  }

  // 3. Language summary from discovery
  const NON_CODE_LANGUAGES = new Set([
    'json',
    'yaml',
    'toml',
    'markdown',
    'html',
    'css',
    'scss',
  ]);
  const langCounts = session?.discovery?.languages || {};
  const languages = Object.entries(langCounts)
    .sort(([, a], [, b]) => b - a)
    .map(([name, fileCount]) => ({ name, fileCount }));
  const sourceInventory = session?.discovery?.sourceInventory || discoveredFiles
    .filter((file) => !NON_CODE_LANGUAGES.has(file.language))
    .map((file) => ({ relativePath: file.relativePath, language: file.language, excludedReason: null }));
  const detectedCounts = new Map();
  const eligibleCounts = new Map();
  const excludedReasonsByLanguage = new Map();
  for (const file of sourceInventory) {
    detectedCounts.set(file.language, (detectedCounts.get(file.language) || 0) + 1);
    const exclusionReason = file.excludedReason ||
      (!AST_SUPPORTED_LANGUAGES.includes(file.language) ? 'unsupported_ast_language' : null);
    if (file.excludedReason) {
      // Generated and oversized files are not representative source inventory
      // for primary-language selection.
    } else {
      eligibleCounts.set(file.language, (eligibleCounts.get(file.language) || 0) + 1);
    }
    if (exclusionReason) {
      const reasons = excludedReasonsByLanguage.get(file.language) || new Map();
      reasons.set(exclusionReason, (reasons.get(exclusionReason) || 0) + 1);
      excludedReasonsByLanguage.set(file.language, reasons);
    }
  }
  const detectedLanguages = Array.from(detectedCounts, ([name, fileCount]) => ({ name, fileCount }))
    .sort((a, b) => b.fileCount - a.fileCount);
  const primaryLanguage = Array.from(eligibleCounts)
    .sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const analyzedCounts = new Map();
  for (const file of analysisContext.parsedFiles || []) {
    const lang = file.extension === '.py' || file.extension === '.pyi'
      ? 'python'
      : (file.extension === '.ts' || file.extension === '.tsx' ? 'typescript' : 'javascript');
    analyzedCounts.set(lang, (analyzedCounts.get(lang) || 0) + 1);
  }
  const analyzedLanguages = Array.from(analyzedCounts, ([name, fileCount]) => ({ name, fileCount }))
    .sort((a, b) => b.fileCount - a.fileCount || a.name.localeCompare(b.name));
  const excludedLanguages = Array.from(excludedReasonsByLanguage, ([name, reasons]) => ({
    name,
    fileCount: Array.from(reasons.values()).reduce((total, count) => total + count, 0),
    reasons: Array.from(reasons, ([reason, fileCount]) => ({ reason, fileCount })),
  })).sort((a, b) => b.fileCount - a.fileCount);

  // 4. Workspace / monorepo detection (requires explicit workspace config)
  let workspacePatterns = [];
  let workspaceType = null;

  if (Array.isArray(rootManifest?.workspaces)) {
    workspacePatterns = rootManifest.workspaces.filter((p) => typeof p === 'string');
    workspaceType = 'npm/yarn';
  } else if (Array.isArray(rootManifest?.workspaces?.packages)) {
    workspacePatterns = rootManifest.workspaces.packages.filter((p) => typeof p === 'string');
    workspaceType = 'yarn';
  }

  if (rootEntryNames.has('pnpm-workspace.yaml')) {
    const pnpmRead = await readSafeText(rootDir, 'pnpm-workspace.yaml', MAX_MANIFEST_BYTES);
    if (pnpmRead.ok) {
      const pnpmPatterns = parsePnpmWorkspacePatterns(pnpmRead.content);
      if (pnpmPatterns.length > 0) {
        if (workspacePatterns.length > 0) {
          warnings.push(
            'Both package.json workspaces and pnpm-workspace.yaml are defined; using pnpm-workspace.yaml.'
          );
        }
        workspacePatterns = pnpmPatterns;
        workspaceType = 'pnpm';
      }
    } else {
      warnings.push(`Skipped pnpm-workspace.yaml: ${pnpmRead.reason}`);
    }
  }

  for (const pat of workspacePatterns) {
    const normalizedPat = pat.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
    if (
      normalizedPat.startsWith('!') ||
      normalizedPat.includes('**') ||
      (normalizedPat.includes('*') && !normalizedPat.endsWith('/*'))
    ) {
      warnings.push(`Unsupported workspace glob pattern skipped for exact matching: "${pat}".`);
    }
  }

  const isMonorepo = workspacePatterns.length > 0;
  const members = [];
  const applications = [];
  const packages = [];

  for (const m of manifests) {
    if (m.path === 'package.json') continue;
    const isMember = isMonorepo && workspacePatterns.some((pat) => matchesWorkspacePattern(m.dir, pat));
    const classified = classifyPackageDependencies(m.raw.dependencies, m.raw.devDependencies);
    const info = {
      name: typeof m.raw.name === 'string' ? m.raw.name : path.posix.basename(m.dir),
      path: m.dir,
      manifestPath: m.path,
      version: typeof m.raw.version === 'string' ? m.raw.version : null,
      frameworks: classified.frameworks.map((f) => f.name),
      isWorkspaceMember: isMember,
    };

    if (isMember) members.push(info);
    if (m.dir.startsWith('apps/') || m.dir === 'frontend' || m.dir === 'backend' || m.dir === 'web' || m.dir === 'api') {
      applications.push(info);
    } else {
      packages.push(info);
    }
  }

  // 5. README extraction (prefer root README)
  const readmeCandidates = discoveredFiles
    .map((f) => f.relativePath)
    .filter((p) => /^readme(\.[a-z0-9]+)?$/i.test(path.posix.basename(p)) && !isExcludedPath(p))
    .sort((a, b) => a.split('/').length - b.split('/').length);

  let readme = {
    available: false,
    path: null,
    source: 'documented',
    summary: null,
    sections: [],
    truncated: false,
  };

  if (readmeCandidates.length > 0) {
    const chosen = readmeCandidates[0];
    const read = await readSafeText(rootDir, chosen, MAX_README_BYTES);
    if (read.ok) {
      readme = extractReadmeInfo(chosen, read.content);
    } else {
      warnings.push(`Skipped ${chosen}: ${read.reason}`);
    }
  }

  // 6. tsconfig.json / jsconfig.json extraction (structured for Stage 1B.2 reuse)
  const configPaths = discoveredFiles
    .map((f) => f.relativePath)
    .filter((p) => /^(tsconfig|jsconfig)(\.[a-z0-9_-]+)?\.json$/i.test(path.posix.basename(p)) && !isExcludedPath(p))
    .slice(0, 10);

  const configurationFiles = [];
  for (const relPath of configPaths) {
    const read = await readSafeText(rootDir, relPath, MAX_MANIFEST_BYTES);
    if (!read.ok) {
      warnings.push(`Skipped ${relPath}: ${read.reason}`);
      continue;
    }
    const parsed = extractTsOrJsConfig(relPath, read.content);
    if (parsed.ok) {
      configurationFiles.push(parsed.config);
    } else {
      warnings.push(`Could not parse ${relPath}: ${parsed.reason}`);
    }
  }

  // 7. Entry-point detection (JS/TS manifests, scripts, conventions, plus Python framework entry points)
  const entryPoints = detectEntryPoints({
    manifests,
    discoveredFilesSet,
    scripts,
  });

  // Detect Python ASGI/WSGI/CLI entry points generically from parsed source content
  // (e.g., FastAPI()/Flask()/Django WSGI/ASGI apps) without hardcoding repository paths.
  if (rootDir) {
    const pyEntryCandidates = discoveredFiles
      .map((f) => f.relativePath)
      .filter((relPath) => {
        if (isExcludedPath(relPath)) return false;
        if (!/\.py$/i.test(relPath)) return false;
        const base = path.posix.basename(relPath).toLowerCase();
        const depth = relPath.split('/').length;
        if (depth > 4) return false;
        if (/(^|\/)(tests?|__tests__|migrations?|alembic|fixtures?)(\/|$)/i.test(relPath)) return false;
        return /^(main|app|wsgi|asgi|server|manage|cli)\.py$/i.test(base);
      })
      .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));

    for (const relPath of pyEntryCandidates.slice(0, 12)) {
      if (entryPoints.some((e) => e.path === relPath)) continue;
      const read = await readSafeText(rootDir, relPath, 64 * 1024);
      if (!read.ok) continue;
      const content = read.content;
      if (/\b(?:FastAPI)\s*\(/.test(content) && /\bapp\s*(?::[^=]+)?=\s*FastAPI\s*\(/.test(content)) {
        entryPoints.push({
          path: relPath,
          confidence: 'inferred',
          exists: true,
          reason: 'Instantiates FastAPI application (`app = FastAPI(...)`)',
        });
      } else if (/\bFlask\s*\(/.test(content) && /\bapp\s*(?::[^=]+)?=\s*Flask\s*\(/.test(content)) {
        entryPoints.push({
          path: relPath,
          confidence: 'inferred',
          exists: true,
          reason: 'Instantiates Flask application (`app = Flask(...)`)',
        });
      } else if (/\bget_(?:wsgi|asgi)_application\s*\(/.test(content)) {
        entryPoints.push({
          path: relPath,
          confidence: 'inferred',
          exists: true,
          reason: 'Defines Django WSGI/ASGI application entry point',
        });
      } else if (/\bif\s+__name__\s*==\s*['"]__main__['"]\s*:/.test(content)) {
        entryPoints.push({
          path: relPath,
          confidence: 'convention',
          exists: true,
          reason: 'Python executable module (`if __name__ == "__main__"`)',
        });
      }
    }
  }

  const primaryPyManifest =
    pythonManifests.find((m) => m.path === 'pyproject.toml') || pythonManifests[0] || null;
  const packageManagers = detectPackageManagers(rootEntryNames, rootManifest, warnings);
  if (rootEntryNames.has('poetry.lock') && !packageManagers.includes('poetry')) {
    packageManagers.push('poetry');
  }
  if (rootEntryNames.has('uv.lock') && !packageManagers.includes('uv')) {
    packageManagers.push('uv');
  }
  if (rootEntryNames.has('pipfile.lock') && !packageManagers.includes('pipenv')) {
    packageManagers.push('pipenv');
  }

  const hasManagePy = discoveredFiles.some(
    (f) => path.posix.basename(f.relativePath).toLowerCase() === 'manage.py' && !isExcludedPath(f.relativePath)
  );
  if (hasManagePy) {
    const manageEntry = discoveredFiles.find(
      (f) => path.posix.basename(f.relativePath).toLowerCase() === 'manage.py' && !isExcludedPath(f.relativePath)
    );
    if (manageEntry && !entryPoints.some((e) => e.path === manageEntry.relativePath)) {
      entryPoints.unshift({
        path: manageEntry.relativePath,
        confidence: 'convention',
        exists: true,
        reason: 'Standard Django management entry point (manage.py)',
      });
    }
  }

  return {
    projectName:
      typeof rootManifest?.name === 'string' && rootManifest.name.trim()
        ? rootManifest.name.trim()
        : primaryPyManifest?.name || session?.name || null,
    version:
      typeof rootManifest?.version === 'string'
        ? rootManifest.version
        : primaryPyManifest?.version || null,
    description:
      typeof rootManifest?.description === 'string' && rootManifest.description.trim()
        ? rootManifest.description.trim()
        : primaryPyManifest?.description || null,
    primaryLanguage,
    languages,
    detectedLanguages,
    supportedLanguages: AST_SUPPORTED_LANGUAGES,
    analyzedLanguages,
    excludedLanguages,
    frameworks: Array.from(frameworksMap.values()),
    tooling: Array.from(toolingMap.values()),
    packageManagers,
    dependencies: allDependencies,
    pythonDependencyDeclarations,
    scripts,
    entryPoints,
    applications,
    packages,
    workspace: {
      isMonorepo,
      type: workspaceType,
      patterns: workspacePatterns,
      members,
    },
    readme,
    configurationFiles,
    pythonManifests: pythonManifests.map((m) => ({
      path: m.path,
      dir: m.dir,
      name: m.name,
      version: m.version,
      description: m.description,
      requiresPython: m.requiresPython,
      sourceRoots: m.sourceRoots || [],
      frameworks: m.frameworks.map((f) => f.name),
    })),
    warnings,
    meta: {
      generatedAt: new Date().toISOString(),
      manifestCount: manifests.length + pythonManifests.length,
      parsedFilesCount: Array.isArray(analysisContext.parsedFiles)
        ? analysisContext.parsedFiles.length
        : 0,
    },
  };
}
