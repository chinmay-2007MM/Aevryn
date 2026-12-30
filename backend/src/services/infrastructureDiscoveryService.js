import fs from 'node:fs/promises';
import path from 'node:path';

const COMPOSE_FILE_RE = /^(?:docker-)?compose(?:\.[a-z0-9_-]+)?\.ya?ml$/i;
const MAX_COMPOSE_BYTES = 128 * 1024;

function countIndent(line) {
  let n = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === ' ') n += 1;
    else if (line[i] === '\t') n += 2;
    else break;
  }
  return n;
}

function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '\'' || ch === '"') {
      quote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquote(value) {
  const trimmed = String(value || '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith('\'') && trimmed.endsWith('\''))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function classifyServiceRole(name, image, labels) {
  const imgLower = String(image || '').toLowerCase();
  const nameLower = String(name || '').toLowerCase();
  if (/^(?:postgres|postgresql|mysql|mariadb|mongo|mongodb|redis|sqlite|clickhouse)(?:[:@/-]|$)/.test(imgLower) || /postgres|mysql|mongo|redis/.test(imgLower)) {
    return 'database';
  }
  if (/traefik|nginx|caddy|haproxy|envoy/.test(imgLower) || nameLower === 'proxy' || nameLower === 'traefik') {
    return 'reverse_proxy';
  }
  if (/mailpit|mailhog|smtp/.test(imgLower) || labels.some((l) => /mail/i.test(l))) {
    return 'mail';
  }
  return 'service';
}

/**
 * Parses Docker Compose YAML files strictly using indentation-based key extraction
 * (zero dependencies, zero code execution). Returns normalized services, dependencies,
 * Traefik routing rules, and database references with exact file/line provenance.
 */
export function parseComposeYaml(relativePath, content) {
  const lines = String(content || '').split(/\r?\n/);
  const services = new Map();

  let inServices = false;
  let servicesIndent = -1;
  let currentService = null;
  let serviceIndent = -1;
  let currentSection = null;
  let sectionIndent = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const clean = stripYamlComment(rawLine);
    const trimmed = clean.trim();
    if (!trimmed) continue;

    const indent = countIndent(clean);

    if (!inServices) {
      if (/^services\s*:\s*$/.test(trimmed) && indent === 0) {
        inServices = true;
        servicesIndent = indent;
      }
      continue;
    }

    if (indent <= servicesIndent) {
      inServices = false;
      currentService = null;
      currentSection = null;
      continue;
    }

    // Service name line (first level under `services:`)
    const keyVal = /^([A-Za-z0-9._-]+)\s*:\s*(.*)$/.exec(trimmed);
    if (keyVal && (currentService === null || indent === serviceIndent)) {
      const svcName = keyVal[1];
      serviceIndent = indent;
      currentSection = null;
      sectionIndent = -1;
      if (!services.has(svcName)) {
        services.set(svcName, {
          name: svcName,
          sourcePath: relativePath,
          line: i + 1,
          image: null,
          buildDockerfile: null,
          dependsOn: [],
          labels: [],
          ports: [],
          environment: [],
          traefikEnabled: false,
          traefikRules: [],
          traefikEntrypoints: [],
          traefikTls: false,
          traefikPort: null,
        });
      }
      currentService = services.get(svcName);
      continue;
    }

    if (!currentService || indent <= serviceIndent) continue;

    // Reset section when dedenting back to service property level
    if (currentSection && indent <= sectionIndent) {
      currentSection = null;
      sectionIndent = -1;
    }

    if (!currentSection && keyVal) {
      const prop = keyVal[1];
      const val = unquote(keyVal[2]);
      if (prop === 'image' && val) {
        currentService.image = val;
      } else if (['depends_on', 'labels', 'ports', 'environment', 'build', 'command'].includes(prop)) {
        currentSection = prop;
        sectionIndent = indent;
      }
      continue;
    }

    if (currentSection === 'build') {
      const dfMatch = /^dockerfile\s*:\s*(.+)$/.exec(trimmed);
      if (dfMatch) currentService.buildDockerfile = unquote(dfMatch[1]);
    } else if (currentSection === 'depends_on') {
      if (trimmed.startsWith('-')) {
        const dep = unquote(trimmed.slice(1));
        if (dep && !currentService.dependsOn.includes(dep)) currentService.dependsOn.push(dep);
      } else if (indent === sectionIndent + 2 || indent > sectionIndent) {
        const mapDep = /^([A-Za-z0-9._-]+)\s*:/.exec(trimmed);
        if (mapDep && mapDep[1] !== 'condition' && mapDep[1] !== 'restart' && mapDep[1] !== 'required') {
          if (!currentService.dependsOn.includes(mapDep[1])) currentService.dependsOn.push(mapDep[1]);
        }
      }
    } else if (currentSection === 'labels') {
      if (trimmed.startsWith('-')) {
        const label = unquote(trimmed.slice(1));
        currentService.labels.push(label);
        if (/^traefik\.enable\s*=\s*true$/i.test(label)) currentService.traefikEnabled = true;
        const ruleMatch = /^traefik\.http\.routers\.[^.=]+\.rule\s*=\s*(.+)$/i.exec(label);
        if (ruleMatch) currentService.traefikRules.push(ruleMatch[1].trim());
        const epMatch = /^traefik\.http\.routers\.[^.=]+\.entrypoints\s*=\s*(.+)$/i.exec(label);
        if (epMatch) currentService.traefikEntrypoints.push(epMatch[1].trim());
        if (/^traefik\.http\.routers\.[^.=]+\.tls\s*=\s*true$/i.test(label)) currentService.traefikTls = true;
        const portMatch = /^traefik\.http\.services\.[^.=]+\.loadbalancer\.server\.port\s*=\s*(\d+)$/i.exec(label);
        if (portMatch) currentService.traefikPort = Number(portMatch[1]);
      }
    } else if (currentSection === 'ports') {
      if (trimmed.startsWith('-')) {
        currentService.ports.push(unquote(trimmed.slice(1)));
      }
    } else if (currentSection === 'environment') {
      if (trimmed.startsWith('-')) {
        currentService.environment.push(unquote(trimmed.slice(1)));
      } else if (keyVal) {
        currentService.environment.push(`${keyVal[1]}=${unquote(keyVal[2])}`);
      }
    } else if (currentSection === 'command') {
      if (trimmed.startsWith('-') && /--entrypoints\.https/i.test(trimmed)) {
        currentService.traefikTls = true;
      }
    }
  }

  const result = [];
  for (const svc of services.values()) {
    svc.role = classifyServiceRole(svc.name, svc.image, svc.labels);
    result.push(svc);
  }
  return result;
}

/**
 * Discovers Compose/infrastructure services from repository YAML files and merges
 * multi-file Compose definitions (e.g., compose.yml + compose.override.yml + compose.deploy.yml).
 */
export async function discoverInfrastructureFromCompose(rootDir, discoveredFiles = []) {
  const composeFiles = discoveredFiles
    .map((f) => f.relativePath)
    .filter((relPath) => {
      const parts = String(relPath || '').replace(/\\/g, '/').split('/');
      return parts.length <= 2 && COMPOSE_FILE_RE.test(parts[parts.length - 1]);
    })
    .sort((a, b) => a.localeCompare(b));

  if (!rootDir || composeFiles.length === 0) {
    return { composeFiles: [], services: [], edges: [] };
  }

  const merged = new Map();
  const fileConfigs = [];

  for (const relPath of composeFiles) {
    try {
      const absPath = path.resolve(rootDir, relPath);
      const stat = await fs.stat(absPath);
      if (!stat.isFile() || stat.size > MAX_COMPOSE_BYTES) continue;
      const content = await fs.readFile(absPath, 'utf8');
      const parsed = parseComposeYaml(relPath, content);
      fileConfigs.push({ relativePath: relPath, services: parsed });
      for (const svc of parsed) {
        if (!merged.has(svc.name)) {
          merged.set(svc.name, {
            ...svc,
            sourceFiles: [relPath],
            dependsOn: [...svc.dependsOn],
            labels: [...svc.labels],
            ports: [...svc.ports],
            environment: [...svc.environment],
            traefikRules: [...svc.traefikRules],
            traefikEntrypoints: [...svc.traefikEntrypoints],
          });
        } else {
          const existing = merged.get(svc.name);
          if (!existing.sourceFiles.includes(relPath)) existing.sourceFiles.push(relPath);
          if (!existing.image && svc.image) existing.image = svc.image;
          if (!existing.buildDockerfile && svc.buildDockerfile) existing.buildDockerfile = svc.buildDockerfile;
          for (const d of svc.dependsOn) if (!existing.dependsOn.includes(d)) existing.dependsOn.push(d);
          for (const l of svc.labels) if (!existing.labels.includes(l)) existing.labels.push(l);
          for (const p of svc.ports) if (!existing.ports.includes(p)) existing.ports.push(p);
          for (const e of svc.environment) if (!existing.environment.includes(e)) existing.environment.push(e);
          if (svc.traefikEnabled) existing.traefikEnabled = true;
          for (const r of svc.traefikRules) if (!existing.traefikRules.includes(r)) existing.traefikRules.push(r);
          for (const ep of svc.traefikEntrypoints) if (!existing.traefikEntrypoints.includes(ep)) existing.traefikEntrypoints.push(ep);
          if (svc.traefikTls) existing.traefikTls = true;
          if (!existing.traefikPort && svc.traefikPort) existing.traefikPort = svc.traefikPort;
          existing.role = classifyServiceRole(existing.name, existing.image, existing.labels);
        }
      }
    } catch {
      // Skip unreadable compose files safely
    }
  }

  const services = Array.from(merged.values());
  const serviceNames = new Set(services.map((s) => s.name));
  const proxies = services.filter((s) => s.role === 'reverse_proxy');
  const dbServices = services.filter((s) => s.role === 'database');
  const edges = [];

  for (const svc of services) {
    for (const dep of svc.dependsOn) {
      if (serviceNames.has(dep)) {
        edges.push({
          sourceService: svc.name,
          targetService: dep,
          type: 'DEPENDS_ON',
          sourcePath: svc.sourcePath,
          line: svc.line,
          evidence: `Compose depends_on: ${dep}`,
          resolutionStatus: 'resolved',
        });
      }
    }

    // Reverse-proxy routing strictly when Traefik labels enable the service
    if (svc.traefikEnabled) {
      for (const proxy of proxies) {
        if (proxy.name === svc.name) continue;
        edges.push({
          sourceService: proxy.name,
          targetService: svc.name,
          type: 'ROUTES_TO',
          sourcePath: svc.sourcePath,
          line: svc.line,
          evidence: `traefik.enable=true${svc.traefikRules[0] ? ` (${svc.traefikRules[0]})` : ''}`,
          resolutionStatus: 'resolved',
        });
      }
    }

    // Database connection strictly when an env var references the DB service host
    for (const envEntry of svc.environment) {
      if (!/(?:DATABASE_URL|DB_HOST|POSTGRES_HOST)/i.test(envEntry)) continue;
      for (const dbSvc of dbServices) {
        if (dbSvc.name === svc.name) continue;
        const hostRe = new RegExp(`[@/=:](?:${dbSvc.name})(?:[:/]|$)`, 'i');
        if (hostRe.test(envEntry)) {
          edges.push({
            sourceService: svc.name,
            targetService: dbSvc.name,
            type: 'CONNECTS_TO',
            sourcePath: svc.sourcePath,
            line: svc.line,
            evidence: `Compose environment references ${dbSvc.name}`,
            resolutionStatus: 'resolved',
          });
        }
      }
    }
  }

  return { composeFiles, services, edges, fileConfigs };
}
