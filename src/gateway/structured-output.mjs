import {
  assertValidSchemaDefinition,
  validateAgainstSchema,
} from '../prompt-tool-schema.mjs';

function makeOutputError(status, code, message, param = 'response_format') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (param) err.param = param;
  return err;
}

/**
 * Normalize Chat `response_format` or Responses `text.format`.
 * Supported types: 'text', 'json_object', 'json_schema'.
 */
export function normalizeStructuredOutput(rawFormat, { paramName = 'response_format' } = {}) {
  if (rawFormat === undefined || rawFormat === null) {
    return { type: 'text', schema: null, name: null };
  }
  if (typeof rawFormat !== 'object' || Array.isArray(rawFormat)) {
    throw makeOutputError(400, 'INVALID_RESPONSE_FORMAT', `${paramName} must be an object`, paramName);
  }
  if (rawFormat.type === 'text') {
    return { type: 'text', schema: null, name: null };
  }
  if (rawFormat.type === 'json_object') {
    return { type: 'json_object', schema: null, name: null };
  }
  if (rawFormat.type === 'json_schema') {
    // Chat nests under json_schema: { name, schema }; Responses flattens { name, schema }
    const spec = rawFormat.json_schema && typeof rawFormat.json_schema === 'object'
      ? rawFormat.json_schema
      : rawFormat;
    const name = typeof spec.name === 'string' && spec.name.trim() ? spec.name.trim() : null;
    if (!name) {
      throw makeOutputError(400, 'INVALID_RESPONSE_FORMAT', `${paramName} json_schema requires a name`, paramName);
    }
    if (!spec.schema || typeof spec.schema !== 'object' || Array.isArray(spec.schema)) {
      throw makeOutputError(400, 'INVALID_RESPONSE_FORMAT', `${paramName} json_schema requires an object schema`, paramName);
    }
    assertValidSchemaDefinition(spec.schema, { mode: 'output', paramPrefix: paramName });
    return {
      type: 'json_schema',
      name,
      description: typeof spec.description === 'string' ? spec.description : '',
      schema: spec.schema,
    };
  }
  throw makeOutputError(400, 'UNSUPPORTED_RESPONSE_FORMAT', `Unsupported ${paramName}.type: ${rawFormat.type}`, paramName);
}

export function renderStructuredOutputInstructions(format) {
  if (!format || format.type === 'text') return '';
  if (format.type === 'json_object') {
    return 'Return ONLY a single valid JSON object (no markdown fences or surrounding prose).';
  }
  return [
    `Return ONLY valid JSON conforming strictly to schema "${format.name}" (no markdown fences or prose):`,
    JSON.stringify(format.schema),
  ].join('\n');
}

function stripOptionalJsonFence(text) {
  const trimmed = String(text ?? '').trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/**
 * Terminal validation for json_object / json_schema responses.
 * Always fails closed with 502 INVALID_STRUCTURED_OUTPUT_JSON or 502 STRUCTURED_OUTPUT_SCHEMA_MISMATCH.
 */
export function validateStructuredOutputText(rawText, format) {
  if (!format || format.type === 'text') return String(rawText ?? '');
  const candidate = stripOptionalJsonFence(rawText);
  let parsed;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw makeOutputError(502, 'INVALID_STRUCTURED_OUTPUT_JSON', 'Model output is not valid JSON', null);
  }
  if (format.type === 'json_object') {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw makeOutputError(502, 'STRUCTURED_OUTPUT_SCHEMA_MISMATCH', 'Expected a JSON object for response_format json_object', null);
    }
    return candidate;
  }
  if (format.type === 'json_schema') {
    const check = validateAgainstSchema(parsed, format.schema);
    if (!check.valid) {
      throw makeOutputError(502, 'STRUCTURED_OUTPUT_SCHEMA_MISMATCH', `JSON output failed schema validation: ${check.error}`, null);
    }
    return candidate;
  }
  return candidate;
}
