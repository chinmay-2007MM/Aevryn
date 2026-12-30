import { resolveImportTarget } from './dependencyResolverService.js';

function unique(values) {
  return Array.from(new Set(values));
}

function definitionKey(definition) {
  return `${definition.relativePath}:${definition.name}:${definition.startLine}`;
}

function findLocalFunction(parsedFile, name) {
  const matches = (parsedFile?.functions || []).filter((fn) => fn.name === name);
  const implementations = matches.filter((fn) => fn.hasBody);
  const candidates = implementations.length ? implementations : matches;
  if (candidates.length > 1) {
    return { status: 'ambiguous', reason: 'ambiguous_local_definition' };
  }
  if (!candidates.length) {
    return { status: 'unresolved', reason: 'missing_export' };
  }
  const fn = candidates[0];
  return {
    status: 'resolved',
    definition: {
      relativePath: parsedFile.relativePath,
      name: fn.name,
      startLine: fn.startLine,
      endLine: fn.endLine,
      kind: 'function',
    },
  };
}

function findImportBindings(parsedFile, localName) {
  const bindings = [];
  for (const declaration of parsedFile?.imports || []) {
    if (declaration.defaultImport === localName) {
      bindings.push({
        kind: 'default',
        localName,
        source: declaration.source,
        isTypeOnly: declaration.isTypeOnly === true,
        line: declaration.line,
      });
    }
    if (declaration.namespaceImport === localName) {
      bindings.push({
        kind: 'namespace',
        localName,
        source: declaration.source,
        isTypeOnly: declaration.isTypeOnly === true,
        line: declaration.line,
      });
    }
    for (const named of declaration.namedImportBindings || []) {
      if (named.localName !== localName) continue;
      bindings.push({
        kind: 'named',
        localName,
        importedName: named.importedName,
        source: declaration.source,
        isTypeOnly: declaration.isTypeOnly === true || named.isTypeOnly === true,
        line: declaration.line,
      });
    }
  }
  return bindings;
}

function directExportLocalNames(parsedFile, exportedName) {
  const names = [];
  for (const item of parsedFile?.exports || []) {
    if (item.kind !== 'named' || item.isTypeOnly) continue;
    if (item.name === exportedName) names.push(item.name);
    for (const binding of item.namedExportBindings || []) {
      if (binding.exportedName === exportedName) names.push(binding.localName);
    }
  }
  return unique(names);
}

function uniqueResolvedDefinitions(results) {
  const definitions = new Map();
  for (const result of results) {
    if (result.status === 'resolved' && result.definition) {
      definitions.set(definitionKey(result.definition), result.definition);
    }
  }
  return Array.from(definitions.values());
}

function resolveDefaultObjectProperty(parsedFile, propertyName) {
  const bindings = (parsedFile?.defaultExportBindings || []).filter(
    (binding) => binding.exportedName === propertyName
  );
  if (bindings.length > 1) return { status: 'ambiguous', reason: 'ambiguous_export' };
  if (!bindings.length) return { status: 'unresolved', reason: 'missing_export' };
  return findLocalFunction(parsedFile, bindings[0].localName);
}

function resolveExport(parsedByPath, relativePath, exportedName, context, visiting = new Set()) {
  const visitKey = `${relativePath}\u0000${exportedName}`;
  if (visiting.has(visitKey)) {
    return { status: 'unresolved', reason: 'cyclic_reexport' };
  }
  const parsedFile = parsedByPath.get(relativePath);
  if (!parsedFile) return { status: 'unresolved', reason: 'module_not_analyzed' };
  const nextVisiting = new Set(visiting);
  nextVisiting.add(visitKey);

  const directResults = [];
  if (exportedName === 'default') {
    for (const fn of parsedFile.functions || []) {
      if (!fn.isDefaultExport) continue;
      directResults.push({
        status: 'resolved',
        definition: {
          relativePath,
          name: fn.name,
          startLine: fn.startLine,
          endLine: fn.endLine,
          kind: 'function',
        },
      });
    }
    if (parsedFile.defaultExportLocalName) {
      directResults.push(findLocalFunction(parsedFile, parsedFile.defaultExportLocalName));
    }
  } else {
    for (const localName of directExportLocalNames(parsedFile, exportedName)) {
      directResults.push(findLocalFunction(parsedFile, localName));
    }
  }

  const nestedAmbiguity = directResults.some((result) => result.status === 'ambiguous');
  const explicitReexportResults = [];
  const starReexportResults = [];
  for (const item of parsedFile.exports || []) {
    if (item.kind !== 'reexport' || item.isTypeOnly || !item.moduleSpecifier) continue;
    const bindings = (item.namedExportBindings || []).filter(
      (binding) => binding.exportedName === exportedName
    );
    if (item.isNamespaceReexport && item.namespaceExportName === exportedName) {
      const module = resolveImportTarget(relativePath, item.moduleSpecifier, context.discoveredFileSet, context.resolutionContext);
      if (module.resolutionStatus === 'resolved') {
        explicitReexportResults.push({ status: 'namespace', relativePath: module.targetPath });
      } else {
        explicitReexportResults.push({
          status: module.resolutionStatus === 'ambiguous' ? 'ambiguous' : 'unresolved',
          reason: module.resolutionStatus === 'ambiguous' ? 'ambiguous_reexport_module' : 'unresolved_reexport_module',
          candidatePaths: module.candidates || [],
        });
      }
    }
    if (bindings.length > 1) {
      explicitReexportResults.push({ status: 'ambiguous', reason: 'ambiguous_export' });
    }
    const reexportNames = bindings.map((binding) => binding.localName);
    if (item.isStarReexport && exportedName !== 'default') reexportNames.push(exportedName);
    const destination = item.isStarReexport && exportedName !== 'default'
      ? starReexportResults
      : explicitReexportResults;

    for (const reexportName of unique(reexportNames)) {
      const module = resolveImportTarget(relativePath, item.moduleSpecifier, context.discoveredFileSet, context.resolutionContext);
      if (module.resolutionStatus !== 'resolved') {
        destination.push({
          status: module.resolutionStatus === 'ambiguous' ? 'ambiguous' : 'unresolved',
          reason: module.resolutionStatus === 'ambiguous' ? 'ambiguous_reexport_module' : 'unresolved_reexport_module',
          candidatePaths: module.candidates || [],
        });
        continue;
      }
      destination.push(
        resolveExport(parsedByPath, module.targetPath, reexportName, context, nextVisiting)
      );
    }
  }

  // Explicit local or named exports shadow star exports. Only consult star
  // re-exports when this module has no explicit binding for the requested name.
  const explicitResults = [...directResults, ...explicitReexportResults];
  const selectedReexportResults = explicitResults.length ? explicitReexportResults : starReexportResults;
  const selectedResults = [...directResults, ...selectedReexportResults];
  const definitions = uniqueResolvedDefinitions(selectedResults);
  if (definitions.length > 1 || nestedAmbiguity || selectedResults.some((result) => result.status === 'ambiguous')) {
    return { status: 'ambiguous', reason: 'ambiguous_export' };
  }
  const incompleteReexport = selectedResults.find((result) =>
    result.status === 'unresolved' && result.reason !== 'missing_export'
  );
  if (incompleteReexport) {
    return { status: 'unresolved', reason: incompleteReexport.reason || 'incomplete_reexport_resolution' };
  }
  if (definitions.length === 1) {
    return { status: 'resolved', definition: definitions[0] };
  }
  const namespaceResult = selectedReexportResults.find((result) => result.status === 'namespace');
  if (namespaceResult) return namespaceResult;
  if (selectedReexportResults.some((result) => result.status === 'unresolved')) {
    return selectedReexportResults.find((result) => result.status === 'unresolved');
  }
  return { status: 'unresolved', reason: 'missing_export' };
}

function isPythonSubmoduleTarget(targetPath, importedName) {
  if (!targetPath || !importedName) return false;
  const normalized = String(targetPath).replace(/\\/g, '/');
  return (
    normalized.endsWith(`/${importedName}.py`) ||
    normalized === `${importedName}.py` ||
    normalized.endsWith(`/${importedName}.pyi`) ||
    normalized === `${importedName}.pyi` ||
    normalized.endsWith(`/${importedName}/__init__.py`) ||
    normalized.endsWith(`/${importedName}/__init__.pyi`)
  );
}

function resolveImportModule(sourceFile, binding, context) {
  if (binding.isTypeOnly) return { status: 'unsupported', reason: 'type_only_import' };

  const isPython = sourceFile?.language === 'python' && typeof context.resolvePythonImportTarget === 'function';
  const module = isPython
    ? context.resolvePythonImportTarget(
      sourceFile.relativePath,
      binding.source,
      context.discoveredFileSet,
      context.pythonSourceRoots || null,
      {
        namedImportBindings:
          binding.kind === 'named' && binding.importedName
            ? [{ importedName: binding.importedName, localName: binding.localName }]
            : [],
        declaredDependencies: context.declaredDependencies || [],
        pythonProjectRoots: context.pythonProjectRoots || [],
        pythonVersionRequirement: context.pythonVersionRequirement || null,
        sourceContents: context.sourceContents,
      }
    )
    : resolveImportTarget(
      sourceFile.relativePath,
      binding.source,
      context.discoveredFileSet,
      context.resolutionContext
    );

  if (module.resolutionStatus === 'external') return { status: 'external' };
  if (module.resolutionStatus === 'ambiguous') {
    return {
      status: 'ambiguous',
      reason: 'ambiguous_import_module',
      candidatePaths: module.candidates || [],
    };
  }
  if (module.resolutionStatus !== 'resolved') {
    return {
      status: 'unresolved',
      reason: module.resolutionStatus === 'unresolved_out_of_bounds'
        ? 'import_out_of_repository_boundary'
        : isPython
          ? (module.resolutionEvidence || 'unresolved_python_import_module')
          : 'unresolved_import_module',
    };
  }
  return {
    status: 'resolved',
    relativePath: module.targetPath,
    isPythonSubmodule: isPython && binding.kind === 'named' && isPythonSubmoduleTarget(module.targetPath, binding.importedName),
  };
}

function withResolvedExport(exportResult, binding, call, modulePath) {
  if (exportResult.status !== 'resolved') {
    return { ...exportResult, targetPath: exportResult.targetPath || modulePath };
  }
  return {
    ...exportResult,
    targetPath: exportResult.definition.relativePath,
    evidence: `${call.callee}() -> ${exportResult.definition.name} via ${binding.kind} import from ${binding.source}`,
  };
}

function resolveImportedCall(sourceFile, call, binding, context) {
  const module = resolveImportModule(sourceFile, binding, context);
  if (module.status !== 'resolved') return module;
  const parsedTarget = context.parsedByPath.get(module.relativePath);
  if (!parsedTarget) return { status: 'unresolved', reason: 'module_not_analyzed' };

  if (call.objectName) {
    if (call.dynamicDispatch || call.methodName === '<dynamic>') {
      return { status: 'unsupported', reason: 'dynamic_property_dispatch', targetPath: module.relativePath };
    }
    if (binding.kind === 'namespace') {
      return withResolvedExport(
        resolveExport(context.parsedByPath, module.relativePath, call.methodName, context),
        binding,
        call,
        module.relativePath
      );
    }
    if (binding.kind === 'default') {
      const property = resolveDefaultObjectProperty(parsedTarget, call.methodName);
      return withResolvedExport(property, binding, call, module.relativePath);
    }
    if (binding.kind === 'named') {
      // Python: "from app import crud" -> crud.authenticate() resolves inside app/crud.py
      if (module.isPythonSubmodule) {
        return withResolvedExport(
          findLocalFunction(parsedTarget, call.methodName),
          binding,
          call,
          module.relativePath
        );
      }
      // Python: "from app.api.routes import items" where module is already app/api/routes/items.py
      const exported = resolveExport(context.parsedByPath, module.relativePath, binding.importedName, context);
      if (exported.status === 'namespace') {
        return withResolvedExport(
          resolveExport(context.parsedByPath, exported.relativePath, call.methodName, context),
          binding,
          call,
          exported.relativePath
        );
      }
      return { status: 'unsupported', reason: 'named_object_dispatch', targetPath: module.relativePath };
    }
    return { status: 'unsupported', reason: 'unsupported_property_binding', targetPath: module.relativePath };
  }

  if (binding.kind === 'namespace') {
    return { status: 'unsupported', reason: 'namespace_called_as_function', targetPath: module.relativePath };
  }
  if (binding.kind === 'default') {
    return withResolvedExport(
      resolveExport(context.parsedByPath, module.relativePath, 'default', context),
      binding,
      call,
      module.relativePath
    );
  }
  return withResolvedExport(
    resolveExport(context.parsedByPath, module.relativePath, binding.importedName, context),
    binding,
    call,
    module.relativePath
  );
}

/** Resolves one static call only when its local binding and exported definition are provable. */
export function resolveStaticCallSite(sourceFile, call, context) {
  if (call.dynamicImport) {
    return { status: 'unsupported', reason: 'dynamic_import_dispatch' };
  }
  const isSimpleObject = typeof call.objectName === 'string' && /^[A-Za-z_$][\w$]*$/.test(call.objectName);
  if (call.objectName) {
    const bindingName = isSimpleObject
      ? call.objectName
      : String(call.objectName).split('.')[0];
    const bindings = bindingName ? findImportBindings(sourceFile, bindingName) : [];
    if (bindings.length > 1) return { status: 'ambiguous', reason: 'ambiguous_import_binding' };
    if (!bindings.length) {
      if (call.dynamicDispatch || call.methodName === '<dynamic>') {
        return { status: 'unsupported', reason: 'dynamic_property_dispatch' };
      }
      if (call.objectName === 'this' || call.objectName === 'super') {
        return { status: 'unsupported', reason: 'unresolved_class_dispatch' };
      }
      return { status: 'unsupported', reason: 'unbound_object_dispatch' };
    }
    if (!isSimpleObject) {
      return { status: 'unsupported', reason: 'nested_property_dispatch' };
    }
    return resolveImportedCall(sourceFile, call, bindings[0], context);
  }

  const bindings = findImportBindings(sourceFile, call.methodName);
  if (bindings.length > 1) return { status: 'ambiguous', reason: 'ambiguous_import_binding' };
  if (bindings.length === 1) return resolveImportedCall(sourceFile, call, bindings[0], context);

  const local = findLocalFunction(sourceFile, call.methodName);
  if (local.status === 'resolved' || local.status === 'ambiguous') return local;
  const crossFileCandidates = context.symbolIndex.get(call.methodName) || [];
  const candidatePaths = unique(crossFileCandidates
    .map((candidate) => candidate.relativePath)
    .filter((relativePath) => relativePath !== sourceFile.relativePath));
  if (candidatePaths.length) {
    return { status: 'unresolved', reason: 'same_name_without_import_binding', candidatePaths };
  }
  return { status: 'ignored' };
}
