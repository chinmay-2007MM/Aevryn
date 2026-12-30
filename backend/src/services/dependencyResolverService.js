import fs from 'node:fs/promises';
import path from 'node:path';
import { parseJsonc } from './repositoryProfileService.js';
import { isExcludedDirectory } from '../utils/repositoryFilters.js';

const RESOLVABLE_EXTENSIONS = [
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
  '.json',
];

const INDEX_FILES = [
  'index.js',
  'index.jsx',
  'index.ts',
  'index.tsx',
];

function isExcludedPath(relPath) {
  return String(relPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .some((s) => s && isExcludedDirectory(s));
}

function isWithinRepoBoundary(joined) {
  if (!joined || joined === '..' || joined.startsWith('../') || path.posix.isAbsolute(joined)) {
    return false;
  }
  return !isExcludedPath(joined);
}

function tryResolveLocalCandidate(joinedPath, discoveredFileSet) {
  if (!isWithinRepoBoundary(joinedPath)) {
    return null;
  }

  if (discoveredFileSet.has(joinedPath)) {
    return joinedPath;
  }

  for (const ext of RESOLVABLE_EXTENSIONS) {
    const candidate = `${joinedPath}${ext}`;
    if (discoveredFileSet.has(candidate)) {
      return candidate;
    }
  }

  for (const indexFile of INDEX_FILES) {
    const candidate = path.posix.join(joinedPath, indexFile);
    if (discoveredFileSet.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

function resolveConfigExtendsPath(fromConfigPath, extendSpecifier, discoveredFileSet) {
  if (typeof extendSpecifier !== 'string' || !extendSpecifier.trim()) return null;
  const spec = extendSpecifier.trim();
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;

  const dir = path.posix.dirname(fromConfigPath);
  let joined = path.posix.normalize(path.posix.join(dir, spec));
  if (!isWithinRepoBoundary(joined)) return null;

  if (discoveredFileSet.has(joined)) return joined;
  if (!joined.endsWith('.json') && discoveredFileSet.has(`${joined}.json`)) {
    return `${joined}.json`;
  }
  if (discoveredFileSet.has(path.posix.join(joined, 'tsconfig.json'))) {
    return path.posix.join(joined, 'tsconfig.json');
  }
  return null;
}

function isConfigFilePath(relativePath) {
  const base = path.posix.basename(relativePath);
  return /^(tsconfig|jsconfig)(\.[a-z0-9_-]+)?\.json$/i.test(base);
}

function resolveConfigReferencePath(fromConfigPath, referencePath, discoveredFileSet) {
  if (typeof referencePath !== 'string' || !referencePath.trim()) return null;
  const specifier = referencePath.trim().replace(/\\/g, '/');
  if (path.posix.isAbsolute(specifier) || /^[A-Za-z]:/.test(specifier)) return null;

  const configDir = path.posix.dirname(fromConfigPath);
  const joined = path.posix.normalize(path.posix.join(configDir, specifier));
  if (!isWithinRepoBoundary(joined)) return null;

  if (isConfigFilePath(joined) && discoveredFileSet.has(joined)) return joined;

  const directoryConfig = path.posix.join(joined, 'tsconfig.json');
  if (isWithinRepoBoundary(directoryConfig) && discoveredFileSet.has(directoryConfig)) {
    return directoryConfig;
  }
  return null;
}

function configPatternMatchesFile(pattern, configDir, sourceRelativePath) {
  if (typeof pattern !== 'string' || !pattern.trim()) return false;
  const normalizedPattern = pattern.trim().replace(/\\/g, '/');
  if (path.posix.isAbsolute(normalizedPattern) || /^[A-Za-z]:/.test(normalizedPattern)) return false;

  const joinedPattern = path.posix.normalize(
    path.posix.join(configDir === '.' ? '' : configDir, normalizedPattern)
  );
  if (!isWithinRepoBoundary(joinedPattern)) return false;

  if (!/[*?]/.test(joinedPattern)) {
    return sourceRelativePath === joinedPattern || sourceRelativePath.startsWith(`${joinedPattern}/`);
  }

  let regexSource = '^';
  for (let index = 0; index < joinedPattern.length; index += 1) {
    const char = joinedPattern[index];
    if (char === '*' && joinedPattern[index + 1] === '*') {
      if (joinedPattern[index + 2] === '/') {
        regexSource += '(?:.*/)?';
        index += 2;
      } else {
        regexSource += '.*';
        index += 1;
      }
    } else if (char === '*') {
      regexSource += '[^/]*';
    } else if (char === '?') {
      regexSource += '[^/]';
    } else {
      regexSource += char.replace(/[|\\{}()[\]^$+.]/g, '\\$&');
    }
  }
  regexSource += '$';
  return new RegExp(regexSource).test(sourceRelativePath);
}

function configProjectIncludesFile(config, sourceRelativePath) {
  const scope = config?.projectScope;
  if (!scope) return true;
  if (scope.unresolved) return false;

  const sourcePath = sourceRelativePath.replace(/\\/g, '/');
  const listedFiles = scope.files;
  const explicitlyListed = Array.isArray(listedFiles) && listedFiles.some((entry) => {
    const filePath = typeof entry === 'string' ? entry : entry?.path;
    const baseDir = typeof entry === 'string' ? config.dir : entry?.baseDir;
    if (typeof filePath !== 'string' || typeof baseDir !== 'string') return false;
    const joined = path.posix.normalize(
      path.posix.join(baseDir === '.' ? '' : baseDir, filePath.replace(/\\/g, '/'))
    );
    return isWithinRepoBoundary(joined) && joined === sourcePath;
  });
  if (explicitlyListed) return true;

  if (Array.isArray(listedFiles) && !scope.include) return false;
  const includePatterns = scope.include || [{ pattern: '**/*', baseDir: config.dir }];
  const isIncluded = includePatterns.some((entry) =>
    configPatternMatchesFile(entry.pattern, entry.baseDir, sourcePath)
  );
  if (!isIncluded) return false;

  return !(scope.exclude || []).some((entry) =>
    configPatternMatchesFile(entry.pattern, entry.baseDir, sourcePath)
  );
}

function configPathAliasMatches(specifier, config) {
  for (const pattern of Object.keys(config?.paths || {})) {
    if (!pattern.includes('*')) {
      if (specifier === pattern) return true;
      continue;
    }
    if (pattern === '*') continue;
    const starIndex = pattern.indexOf('*');
    const prefix = pattern.slice(0, starIndex);
    const suffix = pattern.slice(starIndex + 1);
    if (specifier.startsWith(prefix) && specifier.endsWith(suffix)) return true;
  }
  return false;
}

/**
 * Loads and flattens tsconfig/jsconfig inheritance chains safely within the repo root.
 * Detects cycles and preserves per-directory scoping so aliases never leak across apps.
 */
export async function buildModuleResolutionContext({
  rootDir,
  discoveredFileSet,
  profile = null,
}) {
  const rawConfigCache = new Map();
  const warnings = [];

  const configPaths = Array.from(discoveredFileSet).filter((p) => {
    const base = path.posix.basename(p).toLowerCase();
    return /^(tsconfig|jsconfig)(\.[a-z0-9_-]+)?\.json$/i.test(base) && !isExcludedPath(p);
  });

  async function loadConfig(relPath) {
    if (rawConfigCache.has(relPath)) return rawConfigCache.get(relPath);
    if (!rootDir || !isWithinRepoBoundary(relPath)) return null;

    const resolvedRoot = path.resolve(rootDir);
    const fullPath = path.resolve(resolvedRoot, relPath);
    const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
    if (!fullPath.startsWith(rootWithSep)) return null;

    try {
      const content = await fs.readFile(fullPath, 'utf8');
      const parsed = parseJsonc(content);
      rawConfigCache.set(relPath, parsed && typeof parsed === 'object' ? parsed : null);
    } catch {
      warnings.push(`Malformed or unreadable config: ${relPath}`);
      rawConfigCache.set(relPath, null);
    }
    return rawConfigCache.get(relPath);
  }

  async function flattenConfig(relPath, visiting = new Set()) {
    if (visiting.has(relPath)) {
      warnings.push(`Circular tsconfig/jsconfig extends detected at ${relPath}`);
      return { baseUrl: null, baseDir: path.posix.dirname(relPath), paths: {}, pathOrigins: {} };
    }
    visiting.add(relPath);

    const raw = await loadConfig(relPath);
    const configDir = path.posix.dirname(relPath);
    let merged = {
      baseUrl: null,
      baseDir: configDir,
      paths: {},
      pathOrigins: {},
    };

    if (!raw) {
      visiting.delete(relPath);
      return merged;
    }

    const extendsList = typeof raw.extends === 'string'
      ? [raw.extends]
      : Array.isArray(raw.extends)
        ? raw.extends.filter((x) => typeof x === 'string')
        : [];

    for (const extSpec of extendsList) {
      const parentPath = resolveConfigExtendsPath(relPath, extSpec, discoveredFileSet);
      if (!parentPath) {
        if (extSpec.startsWith('./') || extSpec.startsWith('../')) {
          warnings.push(`Missing parent config "${extSpec}" referenced by ${relPath}`);
        }
        continue;
      }
      const parent = await flattenConfig(parentPath, visiting);
      if (parent.baseUrl !== null) {
        merged.baseUrl = parent.baseUrl;
        merged.baseDir = parent.baseDir;
      }
      Object.assign(merged.paths, parent.paths);
      Object.assign(merged.pathOrigins, parent.pathOrigins);
    }

    const co = raw.compilerOptions && typeof raw.compilerOptions === 'object' ? raw.compilerOptions : {};
    if (typeof co.baseUrl === 'string' && co.baseUrl.trim()) {
      merged.baseUrl = co.baseUrl.trim();
      merged.baseDir = configDir;
    }

    if (co.paths && typeof co.paths === 'object' && !Array.isArray(co.paths)) {
      for (const [aliasPattern, targets] of Object.entries(co.paths)) {
        if (!Array.isArray(targets)) continue;
        merged.paths[aliasPattern] = targets.filter((t) => typeof t === 'string');
        merged.pathOrigins[aliasPattern] = configDir;
      }
    }

    visiting.delete(relPath);
    return merged;
  }

  async function flattenProjectScope(relPath, visiting = new Set()) {
    if (visiting.has(relPath)) {
      return { files: null, include: null, exclude: [], unresolved: true };
    }
    const nextVisiting = new Set(visiting);
    nextVisiting.add(relPath);
    const raw = await loadConfig(relPath);
    const configDir = path.posix.dirname(relPath);
    let merged = { files: null, include: null, exclude: [], unresolved: false };
    if (!raw) return { ...merged, unresolved: true };

    const extendsList = typeof raw.extends === 'string'
      ? [raw.extends]
      : Array.isArray(raw.extends)
        ? raw.extends.filter((specifier) => typeof specifier === 'string')
        : [];
    for (const extendSpecifier of extendsList) {
      const parentPath = resolveConfigExtendsPath(relPath, extendSpecifier, discoveredFileSet);
      if (!parentPath) continue;
      const parentScope = await flattenProjectScope(parentPath, nextVisiting);
      merged = {
        files: parentScope.files,
        include: parentScope.include,
        exclude: parentScope.exclude,
        unresolved: parentScope.unresolved,
      };
    }

    if (Array.isArray(raw.files)) {
      merged.files = raw.files
        .filter((filePath) => typeof filePath === 'string')
        .map((filePath) => ({ path: filePath, baseDir: configDir }));
    }
    if (Array.isArray(raw.include)) {
      merged.include = raw.include
        .filter((pattern) => typeof pattern === 'string')
        .map((pattern) => ({ pattern, baseDir: configDir }));
    }
    if (Array.isArray(raw.exclude)) {
      merged.exclude = raw.exclude
        .filter((pattern) => typeof pattern === 'string')
        .map((pattern) => ({ pattern, baseDir: configDir }));
    }
    if (Array.isArray(raw.files) || Array.isArray(raw.include)) merged.unresolved = false;
    return merged;
  }

  const configsByDir = [];
  const configsByPath = new Map();
  for (const cfgPath of configPaths) {
    const base = path.posix.basename(cfgPath).toLowerCase();
    const configDir = path.posix.dirname(cfgPath);
    const raw = await loadConfig(cfgPath);
    const flattened = await flattenConfig(cfgPath);
    const references = Array.isArray(raw?.references)
      ? raw.references.map((reference) => reference?.path).filter((referencePath) => typeof referencePath === 'string')
      : [];
    const projectScope = await flattenProjectScope(cfgPath);
    const config = {
      path: cfgPath,
      dir: configDir,
      ...flattened,
      projectScope,
      hasProjectReferences: references.length > 0,
      referencePaths: references,
      references: [],
    };
    configsByPath.set(cfgPath, config);

    // Keep the existing primary-config preference for ordinary directory lookup.
    // Referenced secondary configs are retained separately and selected by project scope.
    if (
      base !== 'tsconfig.json' &&
      base !== 'jsconfig.json' &&
      discoveredFileSet.has(path.posix.join(configDir === '.' ? '' : configDir, 'tsconfig.json'))
    ) {
      continue;
    }
    configsByDir.push(config);
  }

  for (const config of configsByPath.values()) {
    for (const referencePath of config.referencePaths) {
      const resolvedPath = resolveConfigReferencePath(config.path, referencePath, discoveredFileSet);
      if (!resolvedPath || !configsByPath.has(resolvedPath)) {
        warnings.push(`Invalid project reference "${referencePath}" referenced by ${config.path}`);
        continue;
      }
      config.references.push(resolvedPath);
    }
  }

  // Sort longest directory prefix first so nested app configs match before root config
  configsByDir.sort((a, b) => {
    const lenA = a.dir === '.' ? 0 : a.dir.length;
    const lenB = b.dir === '.' ? 0 : b.dir.length;
    return lenB - lenA;
  });

  // Explicit workspace package map (only from verified workspace members)
  const workspaceMembers = new Map();
  if (profile?.workspace?.isMonorepo && Array.isArray(profile.workspace.members)) {
    for (const member of profile.workspace.members) {
      if (member?.name && member?.path && !isExcludedPath(member.path)) {
        workspaceMembers.set(member.name, member.path);
      }
    }
  }

  return {
    configsByDir,
    configsByPath,
    workspaceMembers,
    warnings,
  };
}

function selectReferencedConfigForFile(sourceRelativePath, config, resolutionContext, visiting = new Set()) {
  if (!config.hasProjectReferences) return { status: 'resolved', config };
  if (visiting.has(config.path)) return { status: 'unresolved', candidates: [] };
  const nextVisiting = new Set(visiting);
  nextVisiting.add(config.path);

  const referencedConfigs = (config.references || [])
    .map((configPath) => resolutionContext.configsByPath?.get(configPath))
    .filter(Boolean);
  const applicableReferences = referencedConfigs.filter((candidate) =>
    configProjectIncludesFile(candidate, sourceRelativePath)
  );

  if (applicableReferences.length > 1) {
    return { status: 'ambiguous', candidates: applicableReferences };
  }
  if (applicableReferences.length === 1) {
    return selectReferencedConfigForFile(
      sourceRelativePath,
      applicableReferences[0],
      resolutionContext,
      nextVisiting
    );
  }

  if (configProjectIncludesFile(config, sourceRelativePath)) {
    return { status: 'resolved', config };
  }
  return { status: 'unresolved', candidates: referencedConfigs };
}

function selectConfigForFile(sourceRelativePath, resolutionContext) {
  if (!resolutionContext?.configsByDir?.length) return { status: 'none', config: null };
  const sourceDir = path.posix.dirname(sourceRelativePath);
  const matchingConfigs = resolutionContext.configsByDir.filter((cfg) =>
    cfg.dir === '.' || sourceDir === cfg.dir || sourceDir.startsWith(`${cfg.dir}/`)
  );
  if (!matchingConfigs.length) return { status: 'none', config: null };

  const longestDirLength = Math.max(...matchingConfigs.map((cfg) => cfg.dir === '.' ? 0 : cfg.dir.length));
  const nearestConfigs = matchingConfigs.filter((cfg) =>
    (cfg.dir === '.' ? 0 : cfg.dir.length) === longestDirLength
  );
  let config = nearestConfigs[0];
  if (nearestConfigs.length > 1) {
    const scopedMatches = nearestConfigs.filter((candidate) =>
      configProjectIncludesFile(candidate, sourceRelativePath)
    );
    if (scopedMatches.length !== 1) {
      return { status: 'ambiguous', candidates: scopedMatches.length ? scopedMatches : nearestConfigs };
    }
    config = scopedMatches[0];
  }

  return selectReferencedConfigForFile(sourceRelativePath, config, resolutionContext);
}

function resolveWithPaths(specifier, cfg, discoveredFileSet) {
  if (!cfg?.paths) return { status: 'none' };

  const matches = new Set();
  let matchedExplicitAlias = false;
  for (const [pattern, targets] of Object.entries(cfg.paths)) {
    const originDir = cfg.pathOrigins?.[pattern] ?? cfg.dir;
    const effectiveBase =
      cfg.baseUrl && cfg.baseDir === originDir
        ? path.posix.normalize(path.posix.join(cfg.baseDir, cfg.baseUrl))
        : originDir;

    if (!pattern.includes('*')) {
      if (specifier !== pattern) continue;
      matchedExplicitAlias = true;
      for (const target of targets) {
        const joined = path.posix.normalize(path.posix.join(effectiveBase, target));
        const resolved = tryResolveLocalCandidate(joined, discoveredFileSet);
        if (resolved) matches.add(resolved);
      }
    } else {
      const starIdx = pattern.indexOf('*');
      const prefix = pattern.slice(0, starIdx);
      const suffix = pattern.slice(starIdx + 1);
      if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue;
      if (pattern !== '*') matchedExplicitAlias = true;
      const wildcardMatch = specifier.slice(prefix.length, specifier.length - suffix.length);
      if (!wildcardMatch || wildcardMatch.includes('..')) continue;

      for (const target of targets) {
        const replaced = target.includes('*') ? target.replace('*', wildcardMatch) : target;
        const joined = path.posix.normalize(path.posix.join(effectiveBase, replaced));
        const resolved = tryResolveLocalCandidate(joined, discoveredFileSet);
        if (resolved) matches.add(resolved);
      }
    }
  }

  if (matches.size === 1) {
    return { status: 'resolved', targetPath: Array.from(matches)[0] };
  }
  if (matches.size > 1) {
    return { status: 'ambiguous', candidates: Array.from(matches) };
  }
  if (matchedExplicitAlias) return { status: 'unresolved' };
  return { status: 'none' };
}

/**
 * Resolves an import specifier from sourceRelativePath against discoveredFileSet.
 * Supports relative imports, tsconfig/jsconfig paths aliases (with extends), baseUrl,
 * and explicit workspace packages. Never escapes repository boundaries.
 */
export function resolveImportTarget(
  sourceRelativePath,
  specifier,
  discoveredFileSet,
  resolutionContext = null
) {
  if (!specifier || typeof specifier !== 'string') {
    return {
      sourcePath: sourceRelativePath,
      specifier: String(specifier || ''),
      targetPath: null,
      packageName: null,
      kind: 'unresolved',
      resolutionStatus: 'unresolved',
      resolutionEvidence: null,
    };
  }

  const isRelative =
    specifier.startsWith('./') ||
    specifier.startsWith('../') ||
    specifier === '.' ||
    specifier === '..';

  if (isRelative) {
    const sourceDir = path.posix.dirname(sourceRelativePath);
    const joined = path.posix.normalize(path.posix.join(sourceDir, specifier));

    if (joined === '..' || joined.startsWith('../') || path.posix.isAbsolute(joined)) {
      return {
        sourcePath: sourceRelativePath,
        specifier,
        targetPath: null,
        packageName: null,
        kind: 'unresolved',
        resolutionStatus: 'unresolved_out_of_bounds',
        resolutionEvidence: null,
      };
    }

    const resolved = tryResolveLocalCandidate(joined, discoveredFileSet);
    if (resolved) {
      return {
        sourcePath: sourceRelativePath,
        specifier,
        targetPath: resolved,
        packageName: null,
        kind: 'local_file',
        resolutionStatus: 'resolved',
        resolutionEvidence: 'relative_path',
      };
    }

    return {
      sourcePath: sourceRelativePath,
      specifier,
      targetPath: null,
      packageName: null,
      kind: 'unresolved',
      resolutionStatus: 'unresolved',
      resolutionEvidence: null,
    };
  }

  // Reject absolute OS paths or drive letters
  if (specifier.startsWith('/') || /^[A-Za-z]:/.test(specifier)) {
    return {
      sourcePath: sourceRelativePath,
      specifier,
      targetPath: null,
      packageName: null,
      kind: 'unresolved',
      resolutionStatus: 'unresolved',
      resolutionEvidence: null,
    };
  }

  // Select only the config proven applicable to this file. Project-reference overlap
  // remains ambiguous instead of depending on discovery order.
  const configSelection = selectConfigForFile(sourceRelativePath, resolutionContext);
  const configCandidates = configSelection.status === 'resolved'
    ? [configSelection.config]
    : configSelection.candidates || [];
  if (configSelection.status === 'ambiguous' || configSelection.status === 'unresolved') {
    const matchingAliasConfigs = configCandidates.filter((candidate) =>
      configPathAliasMatches(specifier, candidate)
    );
    if (matchingAliasConfigs.length) {
      return {
        sourcePath: sourceRelativePath,
        specifier,
        targetPath: null,
        packageName: null,
        kind: 'unresolved',
        resolutionStatus: configSelection.status === 'ambiguous' ? 'ambiguous' : 'unresolved',
        resolutionEvidence: 'tsconfig_project_reference',
      };
    }
  }

  const cfg = configSelection.status === 'resolved' ? configSelection.config : null;
  if (cfg) {
    const aliasResult = resolveWithPaths(specifier, cfg, discoveredFileSet);
    if (aliasResult.status === 'resolved') {
      return {
        sourcePath: sourceRelativePath,
        specifier,
        targetPath: aliasResult.targetPath,
        packageName: null,
        kind: 'local_file',
        resolutionStatus: 'resolved',
        resolutionEvidence: 'tsconfig_path_alias',
      };
    }
    if (aliasResult.status === 'ambiguous') {
      return {
        sourcePath: sourceRelativePath,
        specifier,
        targetPath: null,
        packageName: null,
        kind: 'unresolved',
        resolutionStatus: 'ambiguous',
        resolutionEvidence: 'tsconfig_path_alias',
        candidates: aliasResult.candidates,
      };
    }
    if (aliasResult.status === 'unresolved') {
      return {
        sourcePath: sourceRelativePath,
        specifier,
        targetPath: null,
        packageName: null,
        kind: 'unresolved',
        resolutionStatus: 'unresolved',
        resolutionEvidence: 'tsconfig_path_alias',
      };
    }

    if (cfg.baseUrl) {
      const baseJoined = path.posix.normalize(path.posix.join(cfg.baseDir, cfg.baseUrl, specifier));
      const baseResolved = tryResolveLocalCandidate(baseJoined, discoveredFileSet);
      if (baseResolved) {
        return {
          sourcePath: sourceRelativePath,
          specifier,
          targetPath: baseResolved,
          packageName: null,
          kind: 'local_file',
          resolutionStatus: 'resolved',
          resolutionEvidence: 'tsconfig_base_url',
        };
      }
    }
  }

  // Try explicit workspace package resolution
  if (resolutionContext?.workspaceMembers?.size > 0) {
    const parts = specifier.split('/');
    const pkgName = specifier.startsWith('@') && parts.length >= 2
      ? `${parts[0]}/${parts[1]}`
      : parts[0];
    const memberDir = resolutionContext.workspaceMembers.get(pkgName);
    if (memberDir) {
      const subPath = specifier.slice(pkgName.length).replace(/^\/+/, '');
      const joined = subPath
        ? path.posix.normalize(path.posix.join(memberDir, subPath))
        : path.posix.normalize(path.posix.join(memberDir, 'src'));
      const resolved = tryResolveLocalCandidate(joined, discoveredFileSet) ||
        tryResolveLocalCandidate(memberDir, discoveredFileSet);
      if (resolved) {
        return {
          sourcePath: sourceRelativePath,
          specifier,
          targetPath: resolved,
          packageName: null,
          kind: 'local_file',
          resolutionStatus: 'resolved',
          resolutionEvidence: 'workspace_package',
        };
      }
    }
  }

  // Otherwise classify as external npm package
  const parts = specifier.split('/');
  const packageName = specifier.startsWith('@') && parts.length >= 2
    ? `${parts[0]}/${parts[1]}`
    : parts[0];

  return {
    sourcePath: sourceRelativePath,
    specifier,
    targetPath: null,
    packageName,
    kind: 'external_package',
    resolutionStatus: 'external',
    resolutionEvidence: 'external_package',
  };
}
