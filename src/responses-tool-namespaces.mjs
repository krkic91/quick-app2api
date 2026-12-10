/**
 * Collision-free alias registry for Responses API function-only `type: "namespace"` tools.
 * Preserves distinct `(namespace, name)` tuples in public Responses output & history replay.
 */

const IDENT_RE = /^[A-Za-z0-9_-]{1,64}$/;

function makeNsError(code, message, param = 'tools') {
  const err = new Error(message);
  err.status = 400;
  err.code = code;
  err.param = param;
  return err;
}

/**
 * Flatten Responses `tools` array (flat functions + function-only namespaces) into
 * collision-free internal tool declarations while keeping public `{ namespace, name }` identity.
 */
export function flattenResponsesTools(rawTools) {
  if (!Array.isArray(rawTools)) return { flatTools: [], aliasToIdentity: new Map(), identityToAlias: new Map() };

  const flatTools = [];
  const aliasToIdentity = new Map();
  const identityToAlias = new Map();
  const usedAliases = new Set();
  const seenNamespaces = new Set();

  const registerAlias = (namespace, name, toolDef) => {
    const idKey = `${namespace ?? ''}\0${name}`;
    if (identityToAlias.has(idKey)) {
      throw makeNsError('DUPLICATE_TOOL', `Duplicate tool declaration: ${namespace ? `${namespace}.` : ''}${name}`, 'tools');
    }
    let alias = namespace ? `${namespace}__${name}` : name;
    if (usedAliases.has(alias)) {
      let suffix = 2;
      while (usedAliases.has(`${alias}_${suffix}`)) suffix += 1;
      alias = `${alias}_${suffix}`;
    }
    usedAliases.add(alias);
    const identity = { namespace: namespace ?? null, name, alias };
    aliasToIdentity.set(alias, identity);
    identityToAlias.set(idKey, alias);
    flatTools.push({
      type: 'function',
      function: {
        name: alias,
        description: toolDef.description ?? '',
        parameters: toolDef.parameters ?? { type: 'object', properties: {} },
        ...(typeof toolDef.strict === 'boolean' ? { strict: toolDef.strict } : {}),
      },
      _identity: identity,
    });
  };

  for (let i = 0; i < rawTools.length; i += 1) {
    const entry = rawTools[i];
    if (!entry || typeof entry !== 'object') {
      throw makeNsError('INVALID_TOOL', `tools[${i}] must be an object`, `tools[${i}]`);
    }
    if (entry.type === 'function') {
      const fn = entry.function ?? entry;
      if (typeof fn.name !== 'string' || !IDENT_RE.test(fn.name)) {
        throw makeNsError('INVALID_TOOL_NAME', `Invalid function tool name at tools[${i}]`, `tools[${i}].name`);
      }
      registerAlias(null, fn.name, fn);
      continue;
    }
    if (entry.type === 'namespace') {
      if (typeof entry.name !== 'string' || !IDENT_RE.test(entry.name)) {
        throw makeNsError('INVALID_NAMESPACE', `Invalid namespace name at tools[${i}]`, `tools[${i}].name`);
      }
      if (typeof entry.description !== 'string' || !entry.description.trim()) {
        throw makeNsError('INVALID_NAMESPACE', `Namespace description is required at tools[${i}]`, `tools[${i}].description`);
      }
      if (seenNamespaces.has(entry.name)) {
        throw makeNsError('DUPLICATE_NAMESPACE', `Duplicate namespace: ${entry.name}`, `tools[${i}].name`);
      }
      seenNamespaces.add(entry.name);
      if (!Array.isArray(entry.tools) || entry.tools.length === 0) {
        throw makeNsError('EMPTY_NAMESPACE', `Namespace ${entry.name} must declare at least one function tool`, `tools[${i}].tools`);
      }
      for (let j = 0; j < entry.tools.length; j += 1) {
        const child = entry.tools[j];
        if (!child || typeof child !== 'object' || child.type !== 'function') {
          throw makeNsError(
            'UNSUPPORTED_TOOL_TYPE',
            `Namespace ${entry.name} only supports child type: "function"`,
            `tools[${i}].tools[${j}].type`
          );
        }
        const fn = child.function ?? child;
        if (typeof fn.name !== 'string' || !IDENT_RE.test(fn.name)) {
          throw makeNsError('INVALID_TOOL_NAME', `Invalid child function name in namespace ${entry.name}`, `tools[${i}].tools[${j}].name`);
        }
        registerAlias(entry.name, fn.name, fn);
      }
      continue;
    }
    throw makeNsError('UNSUPPORTED_TOOL_TYPE', `Unsupported tool type: ${entry.type}`, `tools[${i}].type`);
  }

  return { flatTools, aliasToIdentity, identityToAlias };
}
