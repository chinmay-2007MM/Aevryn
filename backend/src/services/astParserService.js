import { Project, ScriptKind, SyntaxKind } from 'ts-morph';

const SCRIPT_KIND_BY_EXT = {
  '.js': ScriptKind.JS,
  '.mjs': ScriptKind.JS,
  '.cjs': ScriptKind.JS,
  '.jsx': ScriptKind.JSX,
  '.ts': ScriptKind.TS,
  '.tsx': ScriptKind.TSX,
};

function getEnclosingSymbolName(node) {
  let current = node.getParent();
  while (current) {
    if (current.getKind() === SyntaxKind.FunctionDeclaration) {
      return current.getName() || '<anonymous>';
    }
    if (
      current.getKind() === SyntaxKind.ArrowFunction ||
      current.getKind() === SyntaxKind.FunctionExpression
    ) {
      const parent = current.getParent();
      if (parent && parent.getKind() === SyntaxKind.VariableDeclaration) {
        return parent.getName();
      }
      return '<anonymous>';
    }
    if (current.getKind() === SyntaxKind.MethodDeclaration) {
      const cls = current.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
      const clsName = cls?.getName() || '<class>';
      return `${clsName}.${current.getName()}`;
    }
    current = current.getParent();
  }
  return '<module>';
}

function getEnclosingCallScope(node) {
  let current = node.getParent();
  while (current) {
    const kindName = current.getKindName();
    if (kindName === 'FunctionDeclaration') {
      return {
        kind: 'function',
        name: current.getName() || '<anonymous>',
        startLine: current.getStartLineNumber(),
        endLine: current.getEndLineNumber(),
      };
    }
    if (kindName === 'MethodDeclaration' || kindName === 'Constructor') {
      const cls = current.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
      return {
        kind: 'method',
        name: kindName === 'Constructor' ? 'constructor' : current.getName(),
        ownerName: cls?.getName() || null,
        ownerStartLine: cls?.getStartLineNumber() || null,
        ownerEndLine: cls?.getEndLineNumber() || null,
        startLine: current.getStartLineNumber(),
        endLine: current.getEndLineNumber(),
      };
    }
    if (kindName === 'ArrowFunction' || kindName === 'FunctionExpression') {
      const parent = current.getParent();
      if (parent?.getKindName() === 'VariableDeclaration') {
        return {
          kind: 'function',
          name: parent.getName(),
          startLine: parent.getStartLineNumber(),
          endLine: parent.getEndLineNumber(),
        };
      }
      // Anonymous callbacks have no graph symbol; use their nearest named caller.
    }
    current = current.getParent();
  }
  return { kind: 'module', name: '<module>', startLine: 1, endLine: null };
}

function hasJsxReturnOrBody(fnNode) {
  return (
    fnNode.getDescendantsOfKind(SyntaxKind.JsxElement).length > 0 ||
    fnNode.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement).length > 0 ||
    fnNode.getDescendantsOfKind(SyntaxKind.JsxFragment).length > 0
  );
}

function extractFromSourceFile(relativePath, extension, sourceFile) {
  const parseDiagnostics = sourceFile.compilerNode.parseDiagnostics || [];
  if (parseDiagnostics.length > 0) {
    const first = parseDiagnostics[0];
    const msg =
      typeof first.messageText === 'string'
        ? first.messageText
        : first.messageText?.messageText || 'Syntax error';
    return {
      ok: false,
      relativePath,
      error: `Syntax error: ${msg}`,
    };
  }

  const imports = [];
  const exportsList = [];
  const functions = [];
  const classes = [];
  const components = [];
  const jsxUsages = [];
  const eventHandlers = [];
  const calls = [];
  const defaultExportBindings = [];
  const constructedBindings = [];
  const assignedCallBindings = [];
  const declaredBindings = [];
  let defaultExportLocalName = null;
  const seenComponentNames = new Set();

  // 1. ES Module Imports
  for (const imp of sourceFile.getImportDeclarations()) {
    imports.push({
      source: imp.getModuleSpecifierValue(),
      defaultImport: imp.getDefaultImport()?.getText() || null,
      namedImports: imp.getNamedImports().map((n) => n.getName()),
      namedImportBindings: imp.getNamedImports().map((n) => ({
        importedName: n.getName(),
        localName: n.getAliasNode()?.getText() || n.getName(),
        isTypeOnly: imp.isTypeOnly() || n.isTypeOnly(),
      })),
      namespaceImport: imp.getNamespaceImport()?.getText() || null,
      line: imp.getStartLineNumber(),
      kind: 'esm',
      isTypeOnly: imp.isTypeOnly(),
    });
  }

  // 2. Exports
  for (const expAssign of sourceFile.getExportAssignments()) {
    const expression = expAssign.getExpression();
    exportsList.push({
      kind: 'default',
      name: expression.getText().slice(0, 80),
      line: expAssign.getStartLineNumber(),
    });
    if (expression.getKind() === SyntaxKind.Identifier) {
      defaultExportLocalName = expression.getText();
    }
    const defaultObject = expression.getKind() === SyntaxKind.ObjectLiteralExpression
      ? expression
      : expression.getKind() === SyntaxKind.Identifier
        ? sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)
          .find((declaration) => declaration.getName() === expression.getText())
          ?.getInitializer()
        : null;
    if (defaultObject?.getKind() === SyntaxKind.ObjectLiteralExpression) {
      for (const property of defaultObject.getProperties()) {
        if (property.getKind() === SyntaxKind.ShorthandPropertyAssignment) {
          defaultExportBindings.push({
            exportedName: property.getName(),
            localName: property.getName(),
            line: property.getStartLineNumber(),
          });
        } else if (property.getKind() === SyntaxKind.PropertyAssignment) {
          const initializer = property.getInitializer();
          if (initializer?.getKind() === SyntaxKind.Identifier) {
            defaultExportBindings.push({
              exportedName: property.getName(),
              localName: initializer.getText(),
              line: property.getStartLineNumber(),
            });
          }
        }
      }
    }
  }

  const exportedLocalNames = new Set();
  for (const expDecl of sourceFile.getExportDeclarations()) {
    const moduleSpecifier = expDecl.getModuleSpecifierValue() || null;
    const named = expDecl.getNamedExports().map((n) => n.getName());
    if (!moduleSpecifier && !expDecl.isTypeOnly()) {
      for (const local of named) exportedLocalNames.add(local);
    }
    const namespaceExportName = expDecl.getNamespaceExport()?.getName() || null;
    exportsList.push({
      kind: moduleSpecifier ? 'reexport' : 'named',
      moduleSpecifier,
      namedExports: named,
      namedExportBindings: expDecl.getNamedExports().map((item) => ({
        localName: item.getName(),
        exportedName: item.getAliasNode()?.getText() || item.getName(),
      })),
      isNamespaceReexport: Boolean(namespaceExportName),
      namespaceExportName,
      isStarReexport: Boolean(moduleSpecifier && named.length === 0 && !namespaceExportName),
      isTypeOnly: expDecl.isTypeOnly(),
      line: expDecl.getStartLineNumber(),
    });
  }

  // 3. Function Declarations (top-level and nested, e.g. React event handlers)
  for (const fn of sourceFile.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) {
    const name = fn.getName() || '<anonymous>';
    const startLine = fn.getStartLineNumber();
    const endLine = fn.getEndLineNumber();
    const isExported = fn.isExported();

    functions.push({
      name,
      kind: 'declaration',
      isAsync: fn.isAsync(),
      isExported,
      isDefaultExport: fn.isDefaultExport(),
      scopeName: getEnclosingSymbolName(fn),
      hasBody: Boolean(fn.getBody()),
      params: fn.getParameters().map((p) => p.getName()),
      startLine,
      endLine,
    });

    if (isExported && name !== '<anonymous>') {
      exportsList.push({ kind: 'named', name, line: startLine });
    }

    if (/^[A-Z]/.test(name) && hasJsxReturnOrBody(fn) && !seenComponentNames.has(name)) {
      seenComponentNames.add(name);
      components.push({
        name,
        isExported,
        startLine,
        endLine,
      });
    }
  }

  // 4. Arrow Functions & Function Expressions assigned to variables (top-level and nested)
  for (const decl of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const varStmt = decl.getFirstAncestorByKind(SyntaxKind.VariableStatement);
    const stmtExported =
      varStmt && varStmt.getParent() === sourceFile ? varStmt.isExported() : false;
    const init = decl.getInitializer();
    declaredBindings.push({
      variableName: decl.getName(),
      line: decl.getStartLineNumber(),
      scope: getEnclosingCallScope(decl),
    });
    if (!init) continue;
    const initKind = init.getKind();
    if (initKind === SyntaxKind.NewExpression) {
      constructedBindings.push({
        variableName: decl.getName(),
        constructorName: init.getExpression().getText(),
        line: decl.getStartLineNumber(),
        scope: getEnclosingCallScope(decl),
      });
    } else if (initKind === SyntaxKind.CallExpression) {
      const expression = init.getExpression();
      const isPropertyCall = expression.getKind() === SyntaxKind.PropertyAccessExpression;
      assignedCallBindings.push({
        variableName: decl.getName(),
        callee: expression.getText(),
        objectName: isPropertyCall ? expression.getExpression().getText() : null,
        methodName: isPropertyCall ? expression.getName() : expression.getText(),
        line: decl.getStartLineNumber(),
        scope: getEnclosingCallScope(decl),
      });
    }
    if (
      initKind === SyntaxKind.ArrowFunction ||
      initKind === SyntaxKind.FunctionExpression
    ) {
      const name = decl.getName();
      const startLine = decl.getStartLineNumber();
      const endLine = decl.getEndLineNumber();

      functions.push({
        name,
        kind: initKind === SyntaxKind.ArrowFunction ? 'arrow' : 'expression',
        isAsync: init.isAsync(),
        isExported: stmtExported,
        scopeName: getEnclosingSymbolName(decl),
        hasBody: true,
        params: init.getParameters().map((p) => p.getName()),
        startLine,
        endLine,
      });

      if (stmtExported) {
        exportsList.push({ kind: 'named', name, line: startLine });
      }

      if (/^[A-Z]/.test(name) && hasJsxReturnOrBody(init) && !seenComponentNames.has(name)) {
        seenComponentNames.add(name);
        components.push({
          name,
          isExported: stmtExported,
          startLine,
          endLine,
        });
      }
    } else {
      const name = decl.getName();
      const isTopLevelStmt = Boolean(varStmt && varStmt.getParent() === sourceFile);
      const isExportedBinding =
        isTopLevelStmt &&
        (stmtExported || exportedLocalNames.has(name) || defaultExportLocalName === name);
      if (initKind === SyntaxKind.CallExpression && isExportedBinding) {
        functions.push({
          name,
          kind: 'call_expression',
          isAsync: false,
          isExported: true,
          isDefaultExport: defaultExportLocalName === name,
          scopeName: '<module>',
          hasBody: false,
          params: [],
          startLine: decl.getStartLineNumber(),
          endLine: decl.getEndLineNumber(),
        });
      }
      if (stmtExported) {
        exportsList.push({
          kind: 'named',
          name,
          line: decl.getStartLineNumber(),
        });
      }
    }
  }

  // 5. Classes
  for (const cls of sourceFile.getClasses()) {
    const name = cls.getName() || '<anonymous>';
    const startLine = cls.getStartLineNumber();
    const endLine = cls.getEndLineNumber();
    const isExported = cls.isExported();

    classes.push({
      name,
      isExported,
      hasConstructor: cls.getConstructors().length > 0,
      methods: cls.getMethods().map((m) => ({
        name: m.getName(),
        params: m.getParameters().map((p) => p.getName()),
        isAsync: m.isAsync(),
        startLine: m.getStartLineNumber(),
        endLine: m.getEndLineNumber(),
      })),
      startLine,
      endLine,
    });

    if (isExported && name !== '<anonymous>') {
      exportsList.push({ kind: 'named', name, line: startLine });
    }
  }

  // 6. JSX Component Usages & Event Handlers
  const jsxElements = [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
  ];
  for (const el of jsxElements) {
    const tagName = el.getTagNameNode().getText();
    if (/^[A-Z]/.test(tagName)) {
      jsxUsages.push({
        componentName: tagName,
        caller: getEnclosingSymbolName(el),
        line: el.getStartLineNumber(),
      });
    }

    for (const attr of el.getAttributes()) {
      if (attr.getKind() !== SyntaxKind.JsxAttribute) continue;
      const attrName = attr.getNameNode().getText();
      if (!/^on[A-Z]/.test(attrName)) continue;
      const init = attr.getInitializer();
      if (!init || init.getKind() !== SyntaxKind.JsxExpression) continue;
      const expr = init.getExpression();
      if (expr && expr.getKind() === SyntaxKind.Identifier) {
        eventHandlers.push({
          event: attrName,
          handlerName: expr.getText(),
          component: getEnclosingSymbolName(el),
          element: tagName,
          line: attr.getStartLineNumber(),
        });
      }
    }
  }

  // 7. Call Expressions (require, dynamic import, static function/method calls)
  for (const callExpr of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = callExpr.getExpression();
    const exprText = expr.getText();
    const args = callExpr.getArguments();
    const line = callExpr.getStartLineNumber();

    if (
      (exprText === 'require' || expr.getKind() === SyntaxKind.ImportKeyword) &&
      args.length > 0 &&
      (args[0].getKind() === SyntaxKind.StringLiteral ||
        args[0].getKind() === SyntaxKind.NoSubstitutionTemplateLiteral)
    ) {
      imports.push({
        source: args[0].getLiteralValue(),
        defaultImport: null,
        namedImports: [],
        namespaceImport: null,
        line,
        kind: exprText === 'require' ? 'require' : 'dynamic_import',
      });
      if (expr.getKind() === SyntaxKind.ImportKeyword) {
        calls.push({
          caller: getEnclosingSymbolName(callExpr),
          callerScope: getEnclosingCallScope(callExpr),
          callee: `import(${args[0].getText()})`,
          objectName: null,
          methodName: '<dynamic_import>',
          dynamicImport: true,
          dynamicDispatch: true,
          line,
          endLine: callExpr.getEndLineNumber(),
          argsPreview: [args[0].getText().slice(0, 60)],
          rawArgs: args.map((arg) => ({
            kind: arg.getKind(),
            text: arg.getText(),
            literalValue: arg.getKind() === SyntaxKind.StringLiteral ||
              arg.getKind() === SyntaxKind.NoSubstitutionTemplateLiteral
              ? arg.getLiteralValue()
              : null,
          })),
        });
      }
      continue;
    }

    if (expr.getKind() === SyntaxKind.Identifier) {
      calls.push({
        caller: getEnclosingSymbolName(callExpr),
        callerScope: getEnclosingCallScope(callExpr),
        callee: exprText,
        objectName: null,
        methodName: exprText,
        line,
        endLine: callExpr.getEndLineNumber(),
        argsPreview: args.slice(0, 2).map((a) => a.getText().slice(0, 60)),
        rawArgs: args.map((a) => ({
          kind: a.getKind(),
          text: a.getText(),
          literalValue:
            a.getKind() === SyntaxKind.StringLiteral ||
            a.getKind() === SyntaxKind.NoSubstitutionTemplateLiteral
              ? a.getLiteralValue()
              : null,
        })),
      });
    } else if (expr.getKind() === SyntaxKind.PropertyAccessExpression) {
      const objectName = expr.getExpression().getText();
      const methodName = expr.getName();
      calls.push({
        caller: getEnclosingSymbolName(callExpr),
        callerScope: getEnclosingCallScope(callExpr),
        callee: `${objectName}.${methodName}`,
        objectName,
        methodName,
        line,
        endLine: callExpr.getEndLineNumber(),
        argsPreview: args.slice(0, 2).map((a) => a.getText().slice(0, 60)),
        rawArgs: args.map((a) => ({
          kind: a.getKind(),
          text: a.getText(),
          literalValue:
            a.getKind() === SyntaxKind.StringLiteral ||
            a.getKind() === SyntaxKind.NoSubstitutionTemplateLiteral
              ? a.getLiteralValue()
              : null,
        })),
      });
    } else if (expr.getKind() === SyntaxKind.ElementAccessExpression) {
      const objectName = expr.getExpression().getText();
      const argument = expr.getArgumentExpression();
      const isLiteralName = argument && (
        argument.getKind() === SyntaxKind.StringLiteral ||
        argument.getKind() === SyntaxKind.NoSubstitutionTemplateLiteral
      );
      const methodName = isLiteralName ? argument.getLiteralValue() : '<dynamic>';
      calls.push({
        caller: getEnclosingSymbolName(callExpr),
        callerScope: getEnclosingCallScope(callExpr),
        callee: `${objectName}[${argument?.getText() || ''}]`,
        objectName,
        methodName,
        dynamicDispatch: !isLiteralName,
        line,
        endLine: callExpr.getEndLineNumber(),
        argsPreview: args.slice(0, 2).map((a) => a.getText().slice(0, 60)),
        rawArgs: args.map((a) => ({
          kind: a.getKind(),
          text: a.getText(),
          literalValue:
            a.getKind() === SyntaxKind.StringLiteral ||
            a.getKind() === SyntaxKind.NoSubstitutionTemplateLiteral
              ? a.getLiteralValue()
              : null,
        })),
      });
    } else if (expr.getKindName() === 'ImportKeyword') {
      calls.push({
        caller: getEnclosingSymbolName(callExpr),
        callerScope: getEnclosingCallScope(callExpr),
        callee: `import(${args[0]?.getText() || ''})`,
        objectName: null,
        methodName: '<dynamic_import>',
        dynamicImport: true,
        dynamicDispatch: true,
        line,
        endLine: callExpr.getEndLineNumber(),
        argsPreview: args.slice(0, 1).map((a) => a.getText().slice(0, 60)),
        rawArgs: args.map((a) => ({
          kind: a.getKind(),
          text: a.getText(),
          literalValue: null,
        })),
      });
    }
  }

  // 8. Identify Express router/app variable declarations with explicit call evidence
  const routerVariables = [];
  const routerReturns = [];
  const routerFactoryBindings = [];
  for (const decl of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const init = decl.getInitializer();
    if (!init || init.getKind() !== SyntaxKind.CallExpression) continue;
    const factoryName = init.getExpression().getText();
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(factoryName)) continue;
    routerFactoryBindings.push({
      variableName: decl.getName(),
      factoryName,
      ownerFunction: getEnclosingSymbolName(decl),
      line: decl.getStartLineNumber(),
    });
  }
  for (const decl of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const init = decl.getInitializer();
    if (!init || init.getKind() !== SyntaxKind.CallExpression) continue;
    const callee = init.getExpression().getText();
    if (callee === 'express.Router' || callee === 'Router' || callee === 'express') {
      routerVariables.push({
        name: decl.getName(),
        kind: callee === 'express' ? 'app' : 'router',
        line: decl.getStartLineNumber(),
        ownerFunction: getEnclosingSymbolName(decl),
      });
    }
  }

  for (const returnStatement of sourceFile.getDescendantsOfKind(SyntaxKind.ReturnStatement)) {
    const expression = returnStatement.getExpression();
    if (!expression || expression.getKind() !== SyntaxKind.Identifier) continue;
    const ownerFunction = getEnclosingSymbolName(returnStatement);
    if (ownerFunction === '<module>') continue;
    routerReturns.push({
      functionName: ownerFunction,
      variableName: expression.getText(),
      line: returnStatement.getStartLineNumber(),
    });
  }

  return {
    ok: true,
    relativePath,
    extension,
    imports,
    exports: exportsList,
    defaultExportLocalName,
    defaultExportBindings,
    constructedBindings,
    assignedCallBindings,
    declaredBindings,
    functions,
    classes,
    components,
    jsxUsages,
    eventHandlers,
    calls,
    routerVariables,
    routerReturns,
    routerFactoryBindings,
  };
}

/**
 * Creates a single shared in-memory ts-morph Project for a repository analysis.
 * Prevents per-file Project initialization overhead and deduplicates file parsing.
 */
export function createSharedAstProject() {
  const project = new Project({
    useInMemoryFileSystem: true,
    skipAddingFilesFromTsConfig: true,
    compilerOptions: {
      allowJs: true,
      jsx: 1, // JsxEmit.Preserve
      target: 99, // ScriptTarget.ESNext
    },
  });

  const parsedCache = new Map();
  let duplicateSkips = 0;

  return {
    parseSource(relativePath, content, extension) {
      const normalizedPath = String(relativePath || '').replace(/\\/g, '/');
      if (parsedCache.has(normalizedPath)) {
        duplicateSkips += 1;
        return parsedCache.get(normalizedPath);
      }

      const scriptKind = SCRIPT_KIND_BY_EXT[extension];
      if (!scriptKind) {
        const errResult = {
          ok: false,
          relativePath: normalizedPath,
          error: `Unsupported extension: ${extension}`,
        };
        parsedCache.set(normalizedPath, errResult);
        return errResult;
      }

      try {
        const sourceFile = project.createSourceFile(`/${normalizedPath}`, content, {
          overwrite: true,
          scriptKind,
        });
        const result = extractFromSourceFile(normalizedPath, extension, sourceFile);
        parsedCache.set(normalizedPath, result);
        return result;
      } catch (err) {
        const failResult = {
          ok: false,
          relativePath: normalizedPath,
          error: err?.message || 'AST parsing failed',
        };
        parsedCache.set(normalizedPath, failResult);
        return failResult;
      }
    },
    getStats() {
      return {
        projectInits: 1,
        parsedCount: parsedCache.size,
        duplicateSkips,
      };
    },
  };
}

/**
 * Parses a single JS/TS source string in memory using ts-morph without executing it.
 * Never throws on syntax errors; returns { ok: false, error } for malformed files.
 */
export function parseSourceContent(relativePath, content, extension) {
  const scriptKind = SCRIPT_KIND_BY_EXT[extension];
  if (!scriptKind) {
    return { ok: false, relativePath, error: `Unsupported extension: ${extension}` };
  }

  try {
    const project = new Project({
      useInMemoryFileSystem: true,
      skipAddingFilesFromTsConfig: true,
      compilerOptions: {
        allowJs: true,
        jsx: 1, // JsxEmit.Preserve
        target: 99, // ScriptTarget.ESNext
      },
    });

    const sourceFile = project.createSourceFile(relativePath, content, {
      overwrite: true,
      scriptKind,
    });

    return extractFromSourceFile(relativePath, extension, sourceFile);
  } catch (err) {
    return {
      ok: false,
      relativePath,
      error: err?.message || 'AST parsing failed',
    };
  }
}
