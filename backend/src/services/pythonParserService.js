import path from 'node:path';

const DJANGO_VIEW_BASES = new Set([
  'View',
  'APIView',
  'GenericAPIView',
  'ModelViewSet',
  'ViewSet',
  'ReadOnlyModelViewSet',
  'ListAPIView',
  'CreateAPIView',
  'RetrieveAPIView',
  'UpdateAPIView',
  'DestroyAPIView',
  'ListCreateAPIView',
  'RetrieveUpdateDestroyAPIView',
  'TemplateView',
  'GraphQLView',
]);
const NON_CALL_KEYWORDS = new Set(['if', 'for', 'while', 'with', 'except', 'assert', 'return']);

function maskPythonStrings(line) {
  const chars = [...line];
  let quote = null;
  let triple = false;
  for (let i = 0; i < chars.length; i += 1) {
    if (!quote) {
      if (chars[i] === '#') {
        for (let j = i; j < chars.length; j += 1) chars[j] = ' ';
        break;
      }
      if (chars[i] === '\'' || chars[i] === '"') {
        quote = chars[i];
        triple = chars[i + 1] === quote && chars[i + 2] === quote;
        const count = triple ? 3 : 1;
        for (let j = i; j < Math.min(chars.length, i + count); j += 1) chars[j] = ' ';
        if (triple) i += 2;
      }
      continue;
    }
    if (chars[i] === '\\') {
      chars[i] = ' ';
      if (i + 1 < chars.length) chars[++i] = ' ';
      continue;
    }
    if (triple && chars[i] === quote && chars[i + 1] === quote && chars[i + 2] === quote) {
      chars[i] = chars[i + 1] = chars[i + 2] = ' ';
      i += 2;
      quote = null;
      triple = false;
    } else if (!triple && chars[i] === quote) {
      chars[i] = ' ';
      quote = null;
    } else {
      chars[i] = ' ';
    }
  }
  return chars.join('');
}

function countIndent(line) {
  let indent = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === ' ') indent += 1;
    else if (line[i] === '\t') indent += 4;
    else break;
  }
  return indent;
}

function findBlockEndLine(lines, startIdx, baseIndent) {
  let endIdx = startIdx;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    if (countIndent(lines[i]) <= baseIndent) {
      break;
    }
    endIdx = i;
  }
  return endIdx + 1;
}

function splitTopLevelParams(rawParams) {
  const parts = [];
  let current = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let quote = null;

  for (let i = 0; i < rawParams.length; i += 1) {
    const ch = rawParams[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < rawParams.length) {
        current += rawParams[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']' && bracketDepth > 0) bracketDepth -= 1;
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1;

    if (ch === ',' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      const part = current.trim();
      if (part) parts.push(part);
      current = '';
    } else {
      current += ch;
    }
  }
  const tail = current.trim();
  if (tail) parts.push(tail);

  return parts
    .map((part) => {
      if (part === '*' || part === '/') return part;
      // Split parameter name from top-level annotation (":") or default ("=")
      let name = part;
      let depth = 0;
      for (let i = 0; i < part.length; i += 1) {
        const ch = part[i];
        if (ch === '(' || ch === '[' || ch === '{') depth += 1;
        else if ((ch === ')' || ch === ']' || ch === '}') && depth > 0) depth -= 1;
        else if ((ch === ':' || ch === '=') && depth === 0) {
          name = part.slice(0, i);
          break;
        }
      }
      return name.trim();
    })
    .filter(Boolean);
}

function extractDependsTargets(sourceText) {
  const targets = [];
  const text = String(sourceText || '');
  const dependsRe = /\bDepends\s*\(/g;
  let match;
  while ((match = dependsRe.exec(text)) !== null) {
    const openIdx = text.indexOf('(', match.index);
    if (openIdx < 0) continue;
    let depth = 0;
    let endIdx = -1;
    let quote = null;
    for (let i = openIdx; i < text.length; i += 1) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '\'' || ch === '"') {
        quote = ch;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx < 0) continue;
    const inner = text.slice(openIdx + 1, endIdx).trim();
    if (!inner) continue;
    // Extract first positional argument (e.g. Depends(get_current_user, use_cache=True))
    const firstArg = inner.split(',')[0].trim();
    if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(firstArg)) {
      targets.push(firstArg);
    }
  }
  return targets;
}

function collectBalancedBlock(lines, startIdx, maxLines = 40) {
  let raw = '';
  let masked = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let endIdx = startIdx;
  let balanced = false;

  for (let j = startIdx; j < Math.min(lines.length, startIdx + maxLines); j += 1) {
    const line = lines[j];
    const lineMasked = maskPythonStrings(line);
    raw += (raw ? '\n' : '') + line;
    masked += (masked ? '\n' : '') + lineMasked;
    for (const ch of lineMasked) {
      if (ch === '(') parenDepth += 1;
      else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
      else if (ch === '[') bracketDepth += 1;
      else if (ch === ']' && bracketDepth > 0) bracketDepth -= 1;
      else if (ch === '{') braceDepth += 1;
      else if (ch === '}' && braceDepth > 0) braceDepth -= 1;
    }
    endIdx = j;
    if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      balanced = true;
      break;
    }
  }

  return { raw, masked, endIdx, balanced };
}

function parsePythonDefSignature(lines, startIdx) {
  const firstTrimmed = lines[startIdx].trim();
  const headerMatch = /^(async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(firstTrimmed);
  if (!headerMatch) return null;

  const isAsync = Boolean(headerMatch[1]);
  const name = headerMatch[2];
  const collected = collectBalancedBlock(lines, startIdx, 40);
  if (!collected.balanced) return null;

  // Locate opening "(" and its matching ")" inside masked signature text
  const openIdx = collected.masked.indexOf('(');
  if (openIdx < 0) return null;
  let depth = 0;
  let closeIdx = -1;
  for (let k = openIdx; k < collected.masked.length; k += 1) {
    const ch = collected.masked[k];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        closeIdx = k;
        break;
      }
    }
  }
  if (closeIdx < 0) return null;

  // Ensure the signature actually ends with ":" (optionally after a return annotation)
  let sigEndIdx = collected.endIdx;
  let trailingMasked = collected.masked.slice(closeIdx + 1);
  let trailingRaw = collected.raw.slice(closeIdx + 1);
  while (!trailingMasked.includes(':') && sigEndIdx + 1 < Math.min(lines.length, startIdx + 45)) {
    sigEndIdx += 1;
    const nextLine = lines[sigEndIdx];
    trailingMasked += `\n${maskPythonStrings(nextLine)}`;
    trailingRaw += `\n${nextLine}`;
  }
  if (!trailingMasked.includes(':')) return null;

  // Extract raw parameter text using the exact same indices (maskPythonStrings preserves length)
  const rawParams = collected.raw.slice(openIdx + 1, closeIdx);
  // Strip inline comments outside strings before splitting params
  const cleanParamLines = rawParams.split(/\r?\n/).map((pLine) => {
    const pMasked = maskPythonStrings(pLine);
    let commentIdx = pMasked.length;
    for (let c = 0; c < pLine.length; c += 1) {
      if (pLine[c] === '#' && pMasked[c] === ' ') {
        // Verify "#" itself was turned into space (i.e. comment, not inside string)
        commentIdx = c;
        break;
      }
    }
    return commentIdx < pLine.length ? pLine.slice(0, commentIdx) : pLine;
  });
  const params = splitTopLevelParams(cleanParamLines.join(' '));
  const paramRawText = cleanParamLines.join(' ');
  const paramDependsTargets = extractDependsTargets(paramRawText);
  // Extract type annotation identifiers used as parameters (e.g. CurrentUser, SessionDep)
  const paramAnnotationRefs = [];
  for (const seg of rawParams.split(',')) {
    const colonIdx = seg.indexOf(':');
    if (colonIdx < 0) continue;
    const ann = seg.slice(colonIdx + 1).split('=')[0].trim();
    const idMatch = /^([A-Za-z_][A-Za-z0-9_]*)$/.exec(ann);
    if (idMatch) paramAnnotationRefs.push(idMatch[1]);
  }

  return {
    isAsync,
    name,
    params,
    sigEndIdx,
    paramDependsTargets,
    paramAnnotationRefs,
    rawSignature: collected.raw,
  };
}

function splitImportItems(rawItems) {
  return String(rawItems || '')
    .replace(/[()]/g, '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, alias] = part.split(/\s+as\s+/i).map((s) => s.trim());
      return { name, alias: alias || null };
    });
}

/**
 * Purely static, zero-dependency Python parser extracting modules, imports,
 * classes, functions, Django apps, URL patterns, views, and Strawberry GraphQL types.
 * Never executes repository code.
 */
export function parsePythonSourceContent(relativePath, content, extension = '.py') {
  if (typeof content !== 'string') {
    return { ok: false, relativePath, error: 'Invalid Python source content' };
  }

  try {
    const lines = content.split(/\r?\n/);
    const imports = [];
    const exportsList = [];
    const functions = [];
    const classes = [];
    const components = [];
    const djangoApps = [];
    const djangoUrls = [];
    const djangoViews = [];
    const graphqlTypes = [];
    const calls = [];
    const dependencyRefs = [];
    const typeDependencyAliases = {};

    let pendingDecorators = [];
    let pendingDecoratorDepends = [];
    let currentClass = null;
    let currentFunction = null;
    let inTripleQuote = false;
    let tripleQuoteChar = '';

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const lineNo = i + 1;
      const trimmed = line.trim();

      // Track triple-quoted docstrings/strings crudely so we don't parse doc examples as code
      if (inTripleQuote) {
        if (trimmed.includes(tripleQuoteChar)) {
          inTripleQuote = false;
          tripleQuoteChar = '';
        }
        continue;
      }

      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }

      const tqMatch = /^("""|''')/.exec(trimmed);
      if (tqMatch) {
        const q = tqMatch[1];
        const rest = trimmed.slice(3);
        if (!rest.includes(q)) {
          inTripleQuote = true;
          tripleQuoteChar = q;
        }
        continue;
      }

      const indent = countIndent(line);
      if (currentClass && indent <= currentClass.indent) {
        currentClass = null;
      }
      if (currentFunction && indent <= currentFunction.indent) currentFunction = null;

      // Collect decorators (including multiline decorator calls like @router.post(\n ...))
      if (trimmed.startsWith('@')) {
        const decBlock = collectBalancedBlock(lines, i, 20);
        pendingDecorators.push(trimmed.slice(1).split('(')[0].trim());
        const decDepends = extractDependsTargets(decBlock.raw);
        if (decDepends.length > 0) {
          pendingDecoratorDepends.push(...decDepends.map((target) => ({ target, line: lineNo })));
        }
        if (decBlock.balanced && decBlock.endIdx > i) {
          i = decBlock.endIdx;
        }
        continue;
      }

      // 1. Imports: "from pkg.mod import A, B" (supports multi-line parenthesized imports)
      const fromImportMatch = /^from\s+(\.*[\w.]*)\s+import\s+(.+)$/.exec(trimmed);
      if (fromImportMatch) {
        const moduleSpec = fromImportMatch[1];
        let rawItems = fromImportMatch[2].replace(/#.*$/, '').trim();
        if (rawItems.includes('(') && !rawItems.includes(')')) {
          let j = i + 1;
          while (j < lines.length && j < i + 40) {
            const nextTrim = lines[j].replace(/#.*$/, '').trim();
            rawItems += ` ${nextTrim}`;
            if (nextTrim.includes(')')) {
              i = j;
              break;
            }
            j += 1;
          }
        }
        const items = splitImportItems(rawItems);
        const importLevel = (moduleSpec.match(/^\.+/) || [''])[0].length;
        const namedImportBindings = items.map((item) => ({
          importedName: item.name,
          localName: item.alias || item.name,
        }));
        imports.push({
          source: moduleSpec,
          moduleSpecifier: moduleSpec,
          importingFile: relativePath,
          importLevel,
          defaultImport: null,
          namedImports: items.map((it) => it.alias || it.name),
          namedImportBindings,
          namespaceImport: null,
          line: lineNo,
          kind: 'python_from_import',
        });
        pendingDecorators = [];
        continue;
      }

      // 2. Imports: "import a, b as c"
      const importMatch = /^import\s+(.+)$/.exec(trimmed);
      if (importMatch && !trimmed.startsWith('import(')) {
        const items = splitImportItems(importMatch[1].replace(/#.*$/, ''));
        for (const it of items) {
          imports.push({
            source: it.name,
            moduleSpecifier: it.name,
            importingFile: relativePath,
            importLevel: 0,
            defaultImport: it.alias || it.name.split('.')[0],
            namedImports: [],
            namedImportBindings: [],
            namespaceImport: null,
            line: lineNo,
            kind: 'python_import',
          });
        }
        pendingDecorators = [];
        continue;
      }

      // 3. Class declarations
      const classMatch = /^class\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\(([^)]*)\))?\s*:/.exec(trimmed);
      if (classMatch) {
        const name = classMatch[1];
        const bases = (classMatch[2] || '')
          .split(',')
          .map((b) => b.trim().split('[')[0].split('.').pop())
          .filter(Boolean);
        const endLine = findBlockEndLine(lines, i, indent);
        const decorators = pendingDecorators;
        pendingDecorators = [];

        const clsObj = {
          name,
          isExported: !name.startsWith('_'),
          hasConstructor: false,
          bases,
          decorators,
          methods: [],
          startLine: lineNo,
          endLine,
        };
        classes.push(clsObj);
        if (!name.startsWith('_')) {
          exportsList.push({ kind: 'named', name, line: lineNo });
        }

        if (bases.includes('AppConfig')) {
          let appName = name;
          for (let k = i + 1; k < Math.min(endLine, lines.length); k += 1) {
            const nameAttr = /^\s*name\s*=\s*['"]([^'"]+)['"]/.exec(lines[k]);
            if (nameAttr) {
              appName = nameAttr[1];
              break;
            }
          }
          djangoApps.push({ className: name, appName, line: lineNo });
        }

        if (bases.some((b) => DJANGO_VIEW_BASES.has(b))) {
          djangoViews.push({ name, kind: 'class', bases, line: lineNo });
        }

        if (decorators.some((d) => d.includes('strawberry.'))) {
          graphqlTypes.push({ name, decorators, line: lineNo });
        }

        currentClass = { obj: clsObj, indent };
        continue;
      }

      // 4. Function / method declarations (supports single-line & multiline signatures)
      const defSig = parsePythonDefSignature(lines, i);
      if (defSig) {
        const { isAsync, name, params, sigEndIdx, paramDependsTargets, paramAnnotationRefs } = defSig;
        const endLine = findBlockEndLine(lines, sigEndIdx, indent);
        const decorators = pendingDecorators;
        const decDepends = pendingDecoratorDepends;
        pendingDecorators = [];
        pendingDecoratorDepends = [];

        const isMethod = Boolean(currentClass && indent > currentClass.indent);
        const ownerName = isMethod ? `${currentClass.obj.name}.${name}` : name;

        if (isMethod) {
          if (name === '__init__') currentClass.obj.hasConstructor = true;
          currentClass.obj.methods.push({
            name,
            params,
            isAsync,
            decorators,
            startLine: lineNo,
            endLine,
          });
        } else {
          functions.push({
            name,
            kind: 'python_def',
            isAsync,
            isExported: !name.startsWith('_'),
            params,
            decorators,
            startLine: lineNo,
            endLine,
          });
          if (!name.startsWith('_')) {
            exportsList.push({ kind: 'named', name, line: lineNo });
          }
          if (
            decorators.some((d) => d.includes('api_view') || d.includes('require_')) ||
            (relativePath.toLowerCase().includes('views') && params[0] === 'request')
          ) {
            djangoViews.push({ name, kind: 'function', decorators, line: lineNo });
          }
        }

        // Record source-backed FastAPI Depends(...) and Annotated alias dependency references
        const scopeInfo = isMethod
          ? {
              kind: 'method',
              name: ownerName,
              startLine: lineNo,
              endLine,
              ownerName: currentClass.obj.name,
              ownerStartLine: currentClass.obj.startLine,
              ownerEndLine: currentClass.obj.endLine,
            }
          : {
              kind: 'function',
              name,
              startLine: lineNo,
              endLine,
            };
        for (const dep of decDepends) {
          dependencyRefs.push({
            caller: ownerName,
            callerScope: scopeInfo,
            callee: dep.target,
            line: dep.line,
            kind: 'fastapi_decorator_depends',
          });
        }
        for (const target of paramDependsTargets) {
          dependencyRefs.push({
            caller: ownerName,
            callerScope: scopeInfo,
            callee: target,
            line: lineNo,
            kind: 'fastapi_param_depends',
          });
        }
        for (const aliasName of paramAnnotationRefs) {
          if (typeDependencyAliases[aliasName]) {
            for (const target of typeDependencyAliases[aliasName]) {
              dependencyRefs.push({
                caller: ownerName,
                callerScope: scopeInfo,
                callee: target,
                alias: aliasName,
                line: lineNo,
                kind: 'fastapi_annotated_alias_depends',
              });
            }
          } else {
            dependencyRefs.push({
              caller: ownerName,
              callerScope: scopeInfo,
              callee: aliasName,
              line: lineNo,
              kind: 'fastapi_type_annotation_candidate',
            });
          }
        }

        currentFunction = { ...scopeInfo, indent };
        i = sigEndIdx;
        continue;
      }

      // 4b. Module-level Annotated[..., Depends(...)] alias declarations (e.g. CurrentUser = Annotated[User, Depends(get_current_user)])
      const aliasMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*Annotated\s*\[/.exec(trimmed);
      if (aliasMatch && !currentClass && !currentFunction) {
        const aliasName = aliasMatch[1];
        const aliasBlock = collectBalancedBlock(lines, i, 10);
        const depTargets = extractDependsTargets(aliasBlock.raw);
        if (depTargets.length > 0) {
          typeDependencyAliases[aliasName] = depTargets;
          for (const target of depTargets) {
            dependencyRefs.push({
              caller: '<module>',
              callerScope: { kind: 'module', name: '<module>' },
              callee: target,
              alias: aliasName,
              line: lineNo,
              kind: 'fastapi_annotated_alias',
            });
          }
        }
        if (aliasBlock.balanced && aliasBlock.endIdx > i) {
          i = aliasBlock.endIdx;
        }
        pendingDecorators = [];
        pendingDecoratorDepends = [];
        continue;
      }

      // 5. Django URL patterns: path("route/", view_or_include) / re_path(...)
      const urlMatch = /^(?:(?:path|re_path)\s*\(\s*r?['"]([^'"]*)['"]\s*,\s*(.+))/.exec(trimmed);
      if (urlMatch) {
        const routePattern = urlMatch[1];
        // Extract the second argument while respecting balanced parentheses
        let depth = 0;
        let secondArg = '';
        for (const ch of urlMatch[2]) {
          if (ch === '(') depth += 1;
          else if (ch === ')') {
            if (depth === 0) break;
            depth -= 1;
          } else if (ch === ',' && depth === 0) {
            break;
          }
          secondArg += ch;
        }
        const targetRaw = secondArg.trim();
        const includeMatch = /^include\s*\(\s*(?:['"]([^'"]+)['"]|([A-Za-z_][A-Za-z0-9_.]*))\s*\)/.exec(
          targetRaw
        );
        const cleanPath = routePattern.startsWith('/') ? routePattern : `/${routePattern}`;
        djangoUrls.push({
          method: 'ANY',
          path: cleanPath,
          includeTarget: includeMatch ? includeMatch[1] || includeMatch[2] : null,
          handlerName: includeMatch ? null : targetRaw.replace(/\.as_view\(\)$/, ''),
          relativePath,
          line: lineNo,
          resolutionStatus: 'resolved',
        });
        pendingDecorators = [];
        continue;
      }

      const codeLine = maskPythonStrings(line);
      const callRe = /\b(?:(\w+)\.)?(\w+)\s*\(/g;
      let callMatch;
      while ((callMatch = callRe.exec(codeLine)) !== null) {
        const objectName = callMatch[1] || null;
        const methodName = callMatch[2];
        if (NON_CALL_KEYWORDS.has(methodName)) continue;
        const open = codeLine.indexOf('(', callMatch.index);
        let depth = 0;
        let end = open;
        for (; end < codeLine.length; end += 1) {
          if (codeLine[end] === '(') depth += 1;
          else if (codeLine[end] === ')' && --depth === 0) break;
        }
        // Use the original source slice for evidence while keeping the masked line
        // for locating call boundaries (quotes and comments must not affect nesting).
        const argText = line.slice(open + 1, end).trim();
        const stringLiteral = /^(?:r|u|b|br|rb)?(['"])([\s\S]*)\1$/i.exec(argText);
        calls.push({
          caller: currentFunction?.name || '<module>',
          callerScope: currentFunction
            ? {
                kind: currentFunction.kind || 'function',
                name: currentFunction.name,
                startLine: currentFunction.startLine,
                endLine: currentFunction.endLine,
                ...(currentFunction.ownerName
                  ? {
                      ownerName: currentFunction.ownerName,
                      ownerStartLine: currentFunction.ownerStartLine,
                      ownerEndLine: currentFunction.ownerEndLine,
                    }
                  : {}),
              }
            : { kind: 'module', name: '<module>' },
          callee: objectName ? `${objectName}.${methodName}` : methodName,
          objectName,
          methodName,
          line: lineNo,
          argsPreview: [argText.slice(0, 100)],
          rawArgs: argText ? [{ text: argText, literalValue: stringLiteral ? stringLiteral[2] : null }] : [],
        });
      }

      // Clear decorators if a non-def/class statement is encountered
      pendingDecorators = [];
      pendingDecoratorDepends = [];
    }

    return {
      ok: true,
      language: 'python',
      relativePath,
      extension,
      imports,
      exports: exportsList,
      functions,
      classes,
      components,
      jsxUsages: [],
      eventHandlers: [],
      calls,
      dependencyRefs,
      typeDependencyAliases,
      routerVariables: [],
      djangoApps,
      djangoUrls,
      djangoViews,
      graphqlTypes,
    };
  } catch (err) {
    return {
      ok: false,
      relativePath,
      error: err?.message || 'Python parsing failed',
    };
  }
}

const PYTHON_PROJECT_MARKERS = new Set([
  'pyproject.toml',
  'manage.py',
  'setup.py',
  'setup.cfg',
  'pytest.ini',
  'pipfile',
]);

const TEST_DIR_SEGMENT_RE = /(^|\/)(tests?|__tests__|e2e|fuzz|cluster-fuzz-lite|fixtures?)(\/|$)/i;

function normalizeRootPrefix(dir) {
  if (!dir || dir === '.') return '';
  const clean = path.posix.normalize(dir).replace(/^\/+|\/+$/g, '');
  if (!clean || clean === '.' || clean === '..' || clean.startsWith('../')) return '';
  return `${clean}/`;
}

/**
 * Dynamically derives Python source roots from repository structure and project markers
 * (e.g. pyproject.toml, manage.py, setup.py, <any>/src/, top-level app dirs) without
 * hardcoding repository-specific paths. Excludes test/fixture directories.
 */
export function discoverPythonSourceRoots(discoveredFileSet) {
  const roots = new Set(['']);
  if (!discoveredFileSet || discoveredFileSet.size === 0) {
    return [''];
  }

  const pyDirs = new Set();
  for (const relPath of discoveredFileSet) {
    const norm = String(relPath || '').replace(/\\/g, '/');
    if (!norm) continue;
    const base = path.posix.basename(norm).toLowerCase();
    const dir = path.posix.dirname(norm);

    if (norm.endsWith('.py') || norm.endsWith('.pyi')) {
      if (!TEST_DIR_SEGMENT_RE.test(norm)) {
        // Track directories containing Python files so we can find nearest "src/" roots
        let cur = dir;
        while (cur && cur !== '.') {
          pyDirs.add(cur);
          if (path.posix.basename(cur).toLowerCase() === 'src') {
            roots.add(normalizeRootPrefix(cur));
          }
          const parent = path.posix.dirname(cur);
          if (parent === cur) break;
          cur = parent;
        }
      }
    }

    if (PYTHON_PROJECT_MARKERS.has(base) && !TEST_DIR_SEGMENT_RE.test(norm)) {
      const prefix = normalizeRootPrefix(dir);
      roots.add(prefix);
    }
  }

  // Also include <markerDir>/src/ when it actually contains Python files
  for (const root of Array.from(roots)) {
    const candidateSrc = root ? `${root}src` : 'src';
    if (pyDirs.has(candidateSrc)) {
      roots.add(`${candidateSrc}/`);
    }
  }

  // Include single-segment conventional top-level Python source roots only if they contain Python files
  for (const conventional of ['backend', 'server', 'app', 'api']) {
    if (pyDirs.has(conventional)) {
      roots.add(`${conventional}/`);
    }
  }

  // Include parent directories of top-level Python package directories inside a Python project root
  // (preferring deeper/more specific roots after repo root)
  return Array.from(roots).sort((a, b) => a.length - b.length);
}

export function discoverPythonProjectRoots(discoveredFileSet) {
  const projectRoots = new Set();
  for (const relPath of discoveredFileSet || []) {
    const normalized = String(relPath || '').replace(/\\/g, '/');
    if (!normalized || TEST_DIR_SEGMENT_RE.test(normalized)) continue;
    const baseName = path.posix.basename(normalized).toLowerCase();
    if (PYTHON_PROJECT_MARKERS.has(baseName)) {
      projectRoots.add(normalizeRootPrefix(path.posix.dirname(normalized)).replace(/\/$/, ''));
    }
  }
  return Array.from(projectRoots);
}

// This conservative module catalog records the earliest Python version that
// provides each recognized standard-library root. Unknown roots stay unresolved.
const PYTHON_STDLIB_MODULES = new Map([
  ['abc', [2, 7]], ['argparse', [2, 7]], ['array', [2, 7]], ['ast', [2, 7]],
  ['asyncio', [3, 4]], ['base64', [2, 7]], ['collections', [2, 7]],
  ['contextlib', [2, 7]], ['copy', [2, 7]], ['csv', [2, 7]], ['dataclasses', [3, 7]],
  ['datetime', [2, 7]], ['decimal', [2, 7]], ['enum', [3, 4]], ['functools', [2, 7]],
  ['hashlib', [2, 7]], ['heapq', [2, 7]], ['html', [2, 7]], ['http', [2, 7]],
  ['itertools', [2, 7]], ['json', [2, 7]], ['logging', [2, 7]], ['math', [2, 7]],
  ['operator', [2, 7]], ['os', [2, 7]], ['pathlib', [3, 4]], ['random', [2, 7]],
  ['re', [2, 7]], ['shutil', [2, 7]], ['socket', [2, 7]], ['sqlite3', [2, 7]],
  ['statistics', [3, 4]], ['string', [2, 7]], ['subprocess', [2, 7]], ['sys', [2, 7]],
  ['tempfile', [2, 7]], ['threading', [2, 7]], ['time', [2, 7]], ['typing', [3, 5]],
  ['unittest', [2, 7]], ['urllib', [2, 7]], ['uuid', [2, 7]], ['warnings', [2, 7]],
  ['xml', [2, 7]], ['zipfile', [2, 7]], ['zlib', [2, 7]],
]);

function minimumPythonVersion(requirement) {
  const match = /(?:^|[,\s])(>=|>|==|~=|\^)\s*(\d+)\.(\d+)/.exec(String(requirement || '').trim());
  if (!match) return null;
  const major = Number(match[2]);
  let minor = Number(match[3]);
  if (match[1] === '>') minor += 1;
  return [major, minor];
}

function isStandardLibraryModule(moduleName, pythonVersionRequirement) {
  const since = PYTHON_STDLIB_MODULES.get(moduleName);
  if (!since) return false;
  if (since[0] <= 2) return true;
  const declaredMinimum = minimumPythonVersion(pythonVersionRequirement);
  return Boolean(declaredMinimum && (
    declaredMinimum[0] > since[0] ||
    (declaredMinimum[0] === since[0] && declaredMinimum[1] >= since[1])
  ));
}

function canonicalPackageName(value) {
  return String(value || '').trim().toLowerCase().replace(/[-_.]+/g, '-');
}

function normalizedImportPath(value) {
  const clean = path.posix.normalize(String(value || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  return clean === '.' ? '' : clean;
}

function moduleFileCandidates(modulePath, discoveredFileSet) {
  const clean = normalizedImportPath(modulePath);
  if (!clean || clean === '..' || clean.startsWith('../')) return [];
  return [clean + '.py', clean + '.pyi', clean + '/__init__.py', clean + '/__init__.pyi']
    .filter((candidate) => discoveredFileSet.has(candidate));
}

function testRootForFile(relativePath) {
  const parts = normalizedImportPath(relativePath).split('/');
  const index = parts.findIndex((part) => TEST_DIR_SEGMENT_RE.test(part));
  return index < 0 ? null : parts.slice(0, index + 1).join('/');
}

function isWithinRoot(relativePath, root) {
  let cleanRoot = String(root || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (cleanRoot === '.') cleanRoot = '';
  const cleanPath = normalizedImportPath(relativePath);
  return !cleanRoot || cleanPath === cleanRoot || cleanPath.startsWith(cleanRoot + '/');
}

function moduleHasBinding(modulePath, importedName, sourceContents) {
  if (!(sourceContents instanceof Map)) return null;
  const content = sourceContents.get(modulePath);
  if (typeof content !== 'string') return null;
  const parsed = parsePythonSourceContent(modulePath, content);
  if (!parsed.ok) return null;
  if (
    parsed.exports.some((item) => item.name === importedName) ||
    parsed.imports.some((item) => (
      item.defaultImport === importedName ||
      (item.namedImportBindings || []).some((binding) => binding.localName === importedName)
    ))
  ) return true;
  return new RegExp('^' + importedName + '\\s*=', 'm').test(content);
}

function resolveLocalCandidates(sourceRelativePath, specifier, discoveredFileSet, roots, options) {
  const trimmed = String(specifier || '').trim();
  const sourceTestRoot = testRootForFile(sourceRelativePath);
  const filterTestCandidates = (candidates) => candidates.filter((candidate) => {
    const candidateTestRoot = testRootForFile(candidate);
    return !candidateTestRoot || (sourceTestRoot && candidateTestRoot === sourceTestRoot);
  });
  let moduleBases = [];
  let sourceRoot = null;

  if (trimmed.startsWith('.')) {
    const match = /^(\.+)(.*)$/.exec(trimmed);
    const level = match ? match[1].length : 1;
    const rest = match ? match[2].replace(/\./g, '/') : '';
    let dir = path.posix.dirname(normalizedImportPath(sourceRelativePath));
    for (let up = 1; up < level; up += 1) dir = path.posix.dirname(dir);
    const base = normalizedImportPath(rest ? path.posix.join(dir, rest) : dir);
    if (base && base !== '..' && !base.startsWith('../')) moduleBases = [base];
  } else {
    const asPath = trimmed.replace(/\./g, '/');
    const validRoots = Array.isArray(roots) ? roots : discoverPythonSourceRoots(discoveredFileSet);
    const projectDirs = Array.isArray(options.pythonProjectRoots)
      ? options.pythonProjectRoots
      : discoverPythonProjectRoots(discoveredFileSet);
    const applicableProjects = projectDirs
      .filter((projectDir) => isWithinRoot(sourceRelativePath, projectDir))
      .sort((a, b) => String(b || '').length - String(a || '').length);
    const projectDir = applicableProjects[0];
    const projectRoots = projectDir === undefined
      ? validRoots
      : validRoots.filter((root) => !root || isWithinRoot(root, projectDir));
    const scoped = projectRoots
      .map((root) => String(root || '').replace(/\\/g, '/'))
      .filter((root) => root && isWithinRoot(sourceRelativePath, root))
      .sort((a, b) => b.length - a.length);
    let selectedRoots = scoped.length > 0
      ? scoped.filter((root) => root.length === scoped[0].length)
      : projectRoots;
    moduleBases = selectedRoots.map((root) => String(root || '') + asPath);
    if (scoped.length > 0 && !moduleBases.some((base) => moduleFileCandidates(base, discoveredFileSet).length > 0)) {
      selectedRoots = projectRoots;
      moduleBases = selectedRoots.map((root) => String(root || '') + asPath);
    }
    sourceRoot = selectedRoots.length === 1 ? String(selectedRoots[0] || '') : null;
  }

  const baseTargets = [...new Set(filterTestCandidates(
    moduleBases.flatMap((base) => moduleFileCandidates(base, discoveredFileSet))
  ))];
  if (baseTargets.length > 1) {
    return { targets: [], ambiguous: true, candidates: baseTargets, sourceRoot };
  }
  const bindings = Array.isArray(options.namedImportBindings) ? options.namedImportBindings : [];
  const importedNames = [...new Set(bindings.map((item) => (
    typeof item === 'string' ? item : item?.importedName
  )).filter((name) => typeof name === 'string' && name))];
  if (importedNames.length === 0) {
    return { targets: baseTargets, ambiguous: false, candidates: baseTargets, sourceRoot };
  }

  const memberTargets = [];
  const unresolvedMembers = [];
  for (const importedName of importedNames) {
    const candidates = [...new Set(filterTestCandidates(moduleBases.flatMap((base) => (
      moduleFileCandidates(path.posix.join(base, importedName), discoveredFileSet)
    ))))];
    if (candidates.length > 1) {
      return { targets: [], ambiguous: true, candidates, sourceRoot };
    }
    const baseTarget = baseTargets[0] || null;
    const hasBaseBinding = baseTarget
      ? moduleHasBinding(baseTarget, importedName, options.sourceContents)
      : false;
    if (hasBaseBinding === true) {
      memberTargets.push(baseTarget);
    } else if (candidates.length === 1 && hasBaseBinding !== null) {
      memberTargets.push(candidates[0]);
    } else if (candidates.length === 1 && hasBaseBinding === null) {
      return { targets: [], ambiguous: true, candidates: [baseTarget, candidates[0]].filter(Boolean), sourceRoot };
    } else if (baseTarget && hasBaseBinding === null) {
      unresolvedMembers.push(importedName);
    } else {
      unresolvedMembers.push(importedName);
    }
  }
  return {
    targets: [...new Set(memberTargets)],
    ambiguous: false,
    candidates: [],
    sourceRoot,
    unresolvedMembers,
  };
}

/**
 * Resolves Python imports only when local source, standard-library catalog,
 * or manifest evidence supports the result. The fourth argument remains the
 * source-root array used by existing graph and REST-linker consumers.
 */
export function resolvePythonImportTarget(
  sourceRelativePath,
  specifier,
  discoveredFileSet,
  pythonSourceRoots = null,
  options = {}
) {
  if (!specifier || typeof specifier !== 'string' || !specifier.trim()) {
    return { resolutionStatus: 'unresolved', dependencyClassification: 'unresolved', targetPath: null, packageName: null };
  }

  const trimmed = specifier.trim();
  const roots = Array.isArray(pythonSourceRoots)
    ? pythonSourceRoots
    : discoverPythonSourceRoots(discoveredFileSet);
  const local = resolveLocalCandidates(sourceRelativePath, trimmed, discoveredFileSet, roots, options);
  if (local.ambiguous) {
    return {
      resolutionStatus: 'ambiguous',
      dependencyClassification: 'ambiguous',
      targetPath: null,
      targetPaths: [],
      packageName: trimmed.replace(/^\.+/, '').split('.')[0],
      candidates: local.candidates,
      resolutionEvidence: 'multiple_local_module_candidates',
    };
  }
  if (local.targets.length > 0) {
    return {
      resolutionStatus: 'resolved',
      dependencyClassification: 'local_repository',
      targetPath: local.targets[0],
      targetPaths: local.targets,
      packageName: null,
      unresolvedMembers: local.unresolvedMembers || [],
      resolutionEvidence: trimmed.startsWith('.')
        ? 'python_relative_import'
        : local.sourceRoot
          ? 'python_module_import:' + String(local.sourceRoot).replace(/\/$/, '')
          : 'python_module_import',
    };
  }

  const testRoot = testRootForFile(sourceRelativePath);
  const sourceIsTest = testRoot !== null;
  const modulePath = trimmed.startsWith('.') ? null : trimmed.replace(/\./g, '/');
  const testCandidates = modulePath
    ? [...discoveredFileSet].filter((candidate) => {
      const candidateTestRoot = testRootForFile(candidate);
      if (!candidateTestRoot) return false;
      const moduleSuffix = candidate.slice(candidateTestRoot.length)
        .replace(/^\//, '')
        .replace(/(?:\/__init__)?\.pyi?$/, '');
      if (sourceIsTest) return candidateTestRoot === testRoot && moduleSuffix === modulePath;
      return moduleSuffix === modulePath;
    })
    : [];
  if (testCandidates.length > 1) {
    return {
      resolutionStatus: 'ambiguous', dependencyClassification: 'ambiguous',
      targetPath: null, targetPaths: [], packageName: trimmed.split('.')[0],
      candidates: testCandidates, resolutionEvidence: 'multiple_test_scoped_module_candidates',
    };
  }
  if (testCandidates.length === 1) {
    if (sourceIsTest) {
      return {
        resolutionStatus: 'resolved', dependencyClassification: 'local_repository',
        targetPath: testCandidates[0], targetPaths: testCandidates, packageName: null,
        resolutionEvidence: 'python_test_local_module',
      };
    }
    return {
      resolutionStatus: 'unresolved', dependencyClassification: 'unresolved',
      targetPath: null, targetPaths: [], packageName: trimmed.split('.')[0],
      candidatePath: testCandidates[0],
      resolutionEvidence: 'test_scoped_local_candidate_not_runtime_resolved',
    };
  }

  const packageName = trimmed.replace(/^\.+/, '').split('.')[0];
  if (isStandardLibraryModule(packageName, options.pythonVersionRequirement)) {
    return {
      resolutionStatus: 'external',
      dependencyClassification: 'standard_library',
      targetPath: null,
      targetPaths: [],
      packageName,
      resolutionEvidence: 'python_standard_library_catalog',
      availability: 'provided_by_python_runtime_if_supported_version',
    };
  }

  const normalizedPackageName = canonicalPackageName(packageName);
  const declarations = Array.isArray(options.declaredDependencies) ? options.declaredDependencies : [];
  const scopedDeclarations = declarations.filter((item) => {
    const name = typeof item === 'string' ? item : item?.name;
    if (canonicalPackageName(name) !== normalizedPackageName) return false;
    const manifestPath = typeof item === 'string' ? '' : String(item?.manifestPath || '');
    const manifestDir = manifestPath ? path.posix.dirname(manifestPath) : '';
    return isWithinRoot(sourceRelativePath, manifestDir);
  });
  if (scopedDeclarations.length > 0) {
    return {
      resolutionStatus: 'external',
      dependencyClassification: 'third_party_declared',
      targetPath: null,
      targetPaths: [],
      packageName,
      resolutionEvidence: 'python_dependency_manifest',
      declaredIn: Array.from(new Set(scopedDeclarations
        .map((item) => typeof item === 'string' ? null : item.manifestPath)
        .filter(Boolean))),
      declarationEvidence: scopedDeclarations.map((item) => typeof item === 'string'
        ? { source: 'manifest', path: null }
        : { source: item.source || 'manifest', path: item.manifestPath, scope: item.scope || 'declared' }),
      availability: 'runtime_installation_not_verified',
    };
  }

  return {
    resolutionStatus: 'unresolved',
    dependencyClassification: 'unresolved',
    targetPath: null,
    targetPaths: [],
    packageName,
    resolutionEvidence: 'no_local_or_dependency_manifest_evidence',
  };
}
