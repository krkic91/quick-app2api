/**
 * Bounded JSON Schema validator for tool declarations, tool call arguments, and structured outputs.
 * - Never fetches external $ref.
 * - Never executes arbitrary regex patterns (ReDoS-safe).
 * - Enforces hard limits on tool count, serialized bytes, JSON nodes, and nesting depth.
 */

export const TOOL_LIMITS = Object.freeze({
  maxTools: 256,
  maxDeclarationBytes: 512 * 1024,
  maxDeclarationNodes: 16_384,
  maxItemBytes: 256 * 1024,
  maxItemNodes: 4_096,
  maxDepth: 16,
  maxCallsPerTurn: 32,
});

const UNSUPPORTED_OUTPUT_KEYWORDS = new Set([
  'pattern',
  'contains',
  'if',
  'then',
  'else',
  'dependentRequired',
  'dependentSchemas',
  'unevaluatedProperties',
  'unevaluatedItems',
]);

function makeSchemaError(status, code, message, param = null) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (param) err.param = param;
  return err;
}

export function measureJsonGraph(value, { maxNodes, maxDepth }) {
  let nodes = 0;
  let maxSeenDepth = 0;

  function walk(v, depth) {
    nodes += 1;
    if (nodes > maxNodes) {
      return { exceeded: 'nodes', nodes, depth };
    }
    if (depth > maxSeenDepth) maxSeenDepth = depth;
    if (depth > maxDepth) {
      return { exceeded: 'depth', nodes, depth };
    }
    if (v && typeof v === 'object') {
      if (Array.isArray(v)) {
        for (const item of v) {
          const res = walk(item, depth + 1);
          if (res?.exceeded) return res;
        }
      } else {
        for (const key of Object.keys(v)) {
          const res = walk(v[key], depth + 1);
          if (res?.exceeded) return res;
        }
      }
    }
    return null;
  }

  const err = walk(value, 0);
  return { exceeded: err?.exceeded ?? null, nodes, depth: maxSeenDepth };
}

export function assertValidSchemaDefinition(schema, { mode = 'tool', paramPrefix = 'tools' } = {}) {
  if (schema === undefined || schema === null) return;
  if (typeof schema !== 'object' || Array.isArray(schema)) {
    throw makeSchemaError(400, 'INVALID_SCHEMA', 'JSON Schema must be an object', paramPrefix);
  }
  const serialized = JSON.stringify(schema);
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > TOOL_LIMITS.maxItemBytes) {
    throw makeSchemaError(400, 'TOOL_SIZE_LIMIT', `Schema exceeds ${TOOL_LIMITS.maxItemBytes} bytes`, `${paramPrefix}.bytes`);
  }
  const graph = measureJsonGraph(schema, {
    maxNodes: TOOL_LIMITS.maxItemNodes,
    maxDepth: TOOL_LIMITS.maxDepth,
  });
  if (graph.exceeded === 'nodes') {
    throw makeSchemaError(400, 'TOOL_SIZE_LIMIT', `Schema exceeds ${TOOL_LIMITS.maxItemNodes} nodes`, `${paramPrefix}.nodes`);
  }
  if (graph.exceeded === 'depth') {
    throw makeSchemaError(400, 'TOOL_SIZE_LIMIT', `Schema exceeds nesting depth ${TOOL_LIMITS.maxDepth}`, `${paramPrefix}.depth`);
  }

  const checkNode = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > TOOL_LIMITS.maxDepth) return;
    if (typeof node.$ref === 'string') {
      if (!node.$ref.startsWith('#/$defs/') && !node.$ref.startsWith('#/definitions/')) {
        throw makeSchemaError(400, 'UNSUPPORTED_OUTPUT_SCHEMA', `External or unsupported $ref: ${node.$ref}`, paramPrefix);
      }
    }
    if (mode === 'output') {
      for (const kw of UNSUPPORTED_OUTPUT_KEYWORDS) {
        if (Object.prototype.hasOwnProperty.call(node, kw)) {
          throw makeSchemaError(400, 'UNSUPPORTED_OUTPUT_SCHEMA', `Unsupported output schema keyword: ${kw}`, paramPrefix);
        }
      }
    }
    if (node.patternProperties && typeof node.patternProperties === 'object') {
      for (const pat of Object.keys(node.patternProperties)) {
        if (pat !== '^(.*)$' && pat !== '^.*$') {
          throw makeSchemaError(400, 'UNSUPPORTED_OUTPUT_SCHEMA', `Unsupported patternProperties key: ${pat}`, paramPrefix);
        }
      }
    }
    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') {
        if (Array.isArray(val)) {
          for (const item of val) checkNode(item, depth + 1);
        } else {
          checkNode(val, depth + 1);
        }
      }
    }
  };
  checkNode(schema, 0);
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function matchesType(value, typeName) {
  switch (typeName) {
    case 'null': return value === null;
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'array': return Array.isArray(value);
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    default: return true;
  }
}

function resolveLocalRef(rootSchema, ref) {
  if (typeof ref !== 'string') return null;
  if (ref.startsWith('#/$defs/')) {
    return rootSchema?.$defs?.[ref.slice('#/$defs/'.length)] ?? null;
  }
  if (ref.startsWith('#/definitions/')) {
    return rootSchema?.definitions?.[ref.slice('#/definitions/'.length)] ?? null;
  }
  return null;
}

/**
 * Validate a JSON value against a bounded JSON Schema subset.
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateAgainstSchema(value, schema, rootSchema = schema, depth = 0, path = '$') {
  if (depth > TOOL_LIMITS.maxDepth) {
    return { valid: false, error: `${path}: schema validation exceeded max depth` };
  }
  if (!schema || typeof schema !== 'object') return { valid: true };

  if (schema.$ref) {
    const resolved = resolveLocalRef(rootSchema, schema.$ref);
    if (!resolved) return { valid: false, error: `${path}: unresolved $ref ${schema.$ref}` };
    return validateAgainstSchema(value, resolved, rootSchema, depth + 1, path);
  }

  if (schema.nullable === true && value === null) {
    return { valid: true };
  }

  if (Object.prototype.hasOwnProperty.call(schema, 'const')) {
    if (!deepEqual(value, schema.const)) {
      return { valid: false, error: `${path}: value does not match const` };
    }
  }

  if (Array.isArray(schema.enum)) {
    if (!schema.enum.some((item) => deepEqual(value, item))) {
      return { valid: false, error: `${path}: value not in enum` };
    }
  }

  if (schema.type !== undefined) {
    const allowedTypes = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowedTypes.some((t) => matchesType(value, t))) {
      return { valid: false, error: `${path}: expected type ${allowedTypes.join('|')}` };
    }
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      const res = validateAgainstSchema(value, sub, rootSchema, depth + 1, path);
      if (!res.valid) return res;
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((sub) => validateAgainstSchema(value, sub, rootSchema, depth + 1, path).valid);
    if (!ok) return { valid: false, error: `${path}: failed anyOf` };
  }

  if (Array.isArray(schema.oneOf)) {
    let matches = 0;
    for (const sub of schema.oneOf) {
      if (validateAgainstSchema(value, sub, rootSchema, depth + 1, path).valid) matches += 1;
    }
    if (matches !== 1) return { valid: false, error: `${path}: failed oneOf (matched ${matches})` };
  }

  if (schema.not) {
    if (validateAgainstSchema(value, schema.not, rootSchema, depth + 1, path).valid) {
      return { valid: false, error: `${path}: matched forbidden not schema` };
    }
  }

  if (typeof value === 'string') {
    const len = Array.from(value).length;
    if (typeof schema.minLength === 'number' && len < schema.minLength) {
      return { valid: false, error: `${path}: string shorter than minLength ${schema.minLength}` };
    }
    if (typeof schema.maxLength === 'number' && len > schema.maxLength) {
      return { valid: false, error: `${path}: string longer than maxLength ${schema.maxLength}` };
    }
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      return { valid: false, error: `${path}: value < minimum ${schema.minimum}` };
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      return { valid: false, error: `${path}: value > maximum ${schema.maximum}` };
    }
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) {
      return { valid: false, error: `${path}: value <= exclusiveMinimum` };
    }
    if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) {
      return { valid: false, error: `${path}: value >= exclusiveMaximum` };
    }
    if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0) {
      const q = value / schema.multipleOf;
      if (Math.abs(q - Math.round(q)) > 1e-9) {
        return { valid: false, error: `${path}: not a multipleOf ${schema.multipleOf}` };
      }
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      return { valid: false, error: `${path}: array shorter than minItems ${schema.minItems}` };
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      return { valid: false, error: `${path}: array longer than maxItems ${schema.maxItems}` };
    }
    if (schema.uniqueItems === true) {
      for (let i = 0; i < value.length; i += 1) {
        for (let j = i + 1; j < value.length; j += 1) {
          if (deepEqual(value[i], value[j])) {
            return { valid: false, error: `${path}: duplicate array items` };
          }
        }
      }
    }
    const prefixItems = Array.isArray(schema.prefixItems) ? schema.prefixItems : null;
    for (let i = 0; i < value.length; i += 1) {
      if (prefixItems && i < prefixItems.length) {
        const res = validateAgainstSchema(value[i], prefixItems[i], rootSchema, depth + 1, `${path}[${i}]`);
        if (!res.valid) return res;
      } else if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
        const res = validateAgainstSchema(value[i], schema.items, rootSchema, depth + 1, `${path}[${i}]`);
        if (!res.valid) return res;
      } else if (schema.items === false && prefixItems && i >= prefixItems.length) {
        return { valid: false, error: `${path}[${i}]: additional tuple item not allowed` };
      }
    }
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (typeof schema.minProperties === 'number' && keys.length < schema.minProperties) {
      return { valid: false, error: `${path}: fewer than minProperties ${schema.minProperties}` };
    }
    if (typeof schema.maxProperties === 'number' && keys.length > schema.maxProperties) {
      return { valid: false, error: `${path}: more than maxProperties ${schema.maxProperties}` };
    }
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, reqKey)) {
          return { valid: false, error: `${path}: missing required property "${reqKey}"` };
        }
      }
    }
    const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    const wildcardPatternSchema = schema.patternProperties?.['^(.*)$'] ?? schema.patternProperties?.['^.*$'] ?? null;
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(props, k)) {
        const res = validateAgainstSchema(value[k], props[k], rootSchema, depth + 1, `${path}.${k}`);
        if (!res.valid) return res;
      } else if (wildcardPatternSchema) {
        const res = validateAgainstSchema(value[k], wildcardPatternSchema, rootSchema, depth + 1, `${path}.${k}`);
        if (!res.valid) return res;
      } else if (schema.additionalProperties === false) {
        return { valid: false, error: `${path}.${k}: additionalProperties not allowed` };
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        const res = validateAgainstSchema(value[k], schema.additionalProperties, rootSchema, depth + 1, `${path}.${k}`);
        if (!res.valid) return res;
      }
    }
  }

  return { valid: true };
}
