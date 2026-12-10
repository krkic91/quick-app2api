import crypto from 'node:crypto';
import {
  TOOL_LIMITS,
  measureJsonGraph,
  assertValidSchemaDefinition,
  validateAgainstSchema,
} from './prompt-tool-schema.mjs';

const TOOL_NAME_RE = /^[A-Za-z0-9_-]{1,128}$/;
const FENCE_OPEN_RE = /^```[ \t]*tool_call[ \t]*$/;
const FENCE_CLOSE_RE = /^```[ \t]*$/;

export function makeToolProtocolError(status, code, message, param = null) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (param) err.param = param;
  return err;
}

/**
 * Validate & compile OpenAI function tool declarations + tool_choice into an immutable policy.
 */
export function compileToolPolicy(rawTools, rawToolChoice = 'auto', { parallelToolCalls = true } = {}) {
  if (!rawTools || rawTools.length === 0) {
    return {
      enabled: false,
      tools: [],
      byName: new Map(),
      toolChoice: 'none',
      requiredName: null,
      parallelToolCalls: Boolean(parallelToolCalls),
    };
  }
  if (!Array.isArray(rawTools)) {
    throw makeToolProtocolError(400, 'INVALID_TOOLS', 'tools must be an array', 'tools');
  }
  if (rawTools.length > TOOL_LIMITS.maxTools) {
    throw makeToolProtocolError(400, 'TOOL_SIZE_LIMIT', `Exceeds max ${TOOL_LIMITS.maxTools} tool declarations`, 'tools.count');
  }

  const serializedAll = JSON.stringify(rawTools);
  if (Buffer.byteLength(serializedAll, 'utf8') > TOOL_LIMITS.maxDeclarationBytes) {
    throw makeToolProtocolError(400, 'TOOL_SIZE_LIMIT', `Tools exceed ${TOOL_LIMITS.maxDeclarationBytes} bytes`, 'tools.bytes');
  }
  const allGraph = measureJsonGraph(rawTools, {
    maxNodes: TOOL_LIMITS.maxDeclarationNodes,
    maxDepth: TOOL_LIMITS.maxDepth + 4,
  });
  if (allGraph.exceeded === 'nodes') {
    throw makeToolProtocolError(400, 'TOOL_SIZE_LIMIT', `Tools exceed ${TOOL_LIMITS.maxDeclarationNodes} JSON nodes`, 'tools.nodes');
  }

  const byName = new Map();
  const tools = [];

  for (let i = 0; i < rawTools.length; i += 1) {
    const t = rawTools[i];
    if (!t || typeof t !== 'object' || t.type !== 'function' || !t.function || typeof t.function !== 'object') {
      throw makeToolProtocolError(400, 'UNSUPPORTED_TOOL_TYPE', `Only type: "function" tools are supported (tools[${i}])`, `tools[${i}].type`);
    }
    const fn = t.function;
    if (typeof fn.name !== 'string' || !TOOL_NAME_RE.test(fn.name)) {
      throw makeToolProtocolError(400, 'INVALID_TOOL_NAME', `Invalid tool name at tools[${i}]`, `tools[${i}].function.name`);
    }
    if (byName.has(fn.name)) {
      throw makeToolProtocolError(400, 'DUPLICATE_TOOL', `Duplicate tool name: ${fn.name}`, `tools[${i}].function.name`);
    }
    const parameters = fn.parameters ?? { type: 'object', properties: {} };
    assertValidSchemaDefinition(parameters, { mode: 'tool', paramPrefix: 'tools' });

    const compiled = {
      name: fn.name,
      description: typeof fn.description === 'string' ? fn.description : '',
      parameters,
      identity: t._identity ?? { namespace: null, name: fn.name, alias: fn.name },
    };
    byName.set(fn.name, compiled);
    tools.push(compiled);
  }

  let toolChoice = 'auto';
  let requiredName = null;
  if (rawToolChoice === undefined || rawToolChoice === null || rawToolChoice === 'auto') {
    toolChoice = 'auto';
  } else if (rawToolChoice === 'none' || rawToolChoice === 'required') {
    toolChoice = rawToolChoice;
  } else if (typeof rawToolChoice === 'object' && rawToolChoice.type === 'function' && rawToolChoice.function?.name) {
    const target = String(rawToolChoice.function.name);
    if (!byName.has(target)) {
      throw makeToolProtocolError(400, 'INVALID_TOOL_CHOICE', `Named tool_choice not declared: ${target}`, 'tool_choice');
    }
    toolChoice = 'named';
    requiredName = target;
  } else if (typeof rawToolChoice === 'object' && rawToolChoice.type === 'function' && typeof rawToolChoice.name === 'string') {
    const target = rawToolChoice.name;
    if (!byName.has(target)) {
      throw makeToolProtocolError(400, 'INVALID_TOOL_CHOICE', `Named tool_choice not declared: ${target}`, 'tool_choice');
    }
    toolChoice = 'named';
    requiredName = target;
  } else {
    throw makeToolProtocolError(400, 'INVALID_TOOL_CHOICE', 'Unsupported tool_choice value', 'tool_choice');
  }

  return {
    enabled: toolChoice !== 'none' && tools.length > 0,
    tools,
    byName,
    toolChoice,
    requiredName,
    parallelToolCalls: parallelToolCalls !== false,
  };
}

/**
 * Render strict caller-owned tool instructions injected into canonical prompt.
 */
export function renderToolPromptInstructions(policy) {
  if (!policy || !policy.enabled || policy.tools.length === 0) return '';
  const declarations = policy.tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const choiceHint =
    policy.toolChoice === 'required'
      ? 'You MUST emit at least one valid tool_call block in this turn.'
      : policy.toolChoice === 'named'
        ? `You MUST emit a tool_call block specifically calling "${policy.requiredName}".`
        : 'Emit a tool_call block only when needed.';

  const parallelHint = policy.parallelToolCalls
    ? `You may emit up to ${TOOL_LIMITS.maxCallsPerTurn} separate tool_call blocks if needed.`
    : 'Emit at most ONE tool_call block in this turn.';

  return [
    '# Available Caller Tools (do NOT execute tools yourself)',
    JSON.stringify(declarations),
    'To request tool execution, emit a standalone fenced block:',
    '```tool_call',
    '{"name":"tool_name","arguments":{}}',
    '```',
    choiceHint,
    parallelHint,
    'Stop immediately after emitting tool_call block(s). Never invent or echo tool results.',
  ].join('\n');
}

/**
 * Extract plain text and validated tool_call blocks from model output.
 */
export function parseAndValidateToolOutput(rawText, policy) {
  const text = String(rawText ?? '');
  if (!policy || !policy.enabled) {
    return { cleanText: text, toolCalls: [] };
  }

  const lines = text.split(/\r?\n/);
  const textLines = [];
  const toolCalls = [];
  let inFence = false;
  let fenceLines = [];

  for (const line of lines) {
    if (!inFence && FENCE_OPEN_RE.test(line.trim())) {
      inFence = true;
      fenceLines = [];
      continue;
    }
    if (inFence) {
      if (FENCE_CLOSE_RE.test(line.trim())) {
        inFence = false;
        const rawJson = fenceLines.join('\n').trim();
        let parsed;
        try {
          parsed = JSON.parse(rawJson);
        } catch {
          throw makeToolProtocolError(502, 'INVALID_TOOL_CALL_JSON', 'Model emitted invalid JSON inside tool_call fence');
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw makeToolProtocolError(502, 'INVALID_TOOL_CALL_SHAPE', 'tool_call payload must be a JSON object');
        }
        const name = parsed.name;
        const args = parsed.arguments;
        if (typeof name !== 'string' || !policy.byName.has(name)) {
          throw makeToolProtocolError(502, 'UNKNOWN_TOOL_CALL', `Model called undeclared tool: ${String(name)}`);
        }
        if (!args || typeof args !== 'object' || Array.isArray(args)) {
          throw makeToolProtocolError(502, 'INVALID_TOOL_ARGUMENTS', `Tool arguments for ${name} must be a JSON object`);
        }
        const argsJson = JSON.stringify(args);
        if (Buffer.byteLength(argsJson, 'utf8') > TOOL_LIMITS.maxItemBytes) {
          throw makeToolProtocolError(502, 'TOOL_ARGUMENTS_LIMIT', `Tool arguments for ${name} exceed byte limit`);
        }
        const graph = measureJsonGraph(args, { maxNodes: TOOL_LIMITS.maxItemNodes, maxDepth: TOOL_LIMITS.maxDepth });
        if (graph.exceeded) {
          throw makeToolProtocolError(502, 'TOOL_ARGUMENTS_LIMIT', `Tool arguments for ${name} exceed ${graph.exceeded} limit`);
        }
        const spec = policy.byName.get(name);
        const validation = validateAgainstSchema(args, spec.parameters);
        if (!validation.valid) {
          throw makeToolProtocolError(502, 'TOOL_SCHEMA_MISMATCH', `Tool ${name} arguments failed schema: ${validation.error}`);
        }
        toolCalls.push({
          id: `call_${crypto.randomBytes(12).toString('hex')}`,
          type: 'function',
          function: {
            name: spec.identity.name,
            arguments: argsJson,
          },
          namespace: spec.identity.namespace,
          internalAlias: name,
        });
        continue;
      }
      fenceLines.push(line);
      continue;
    }
    textLines.push(line);
  }

  if (inFence) {
    throw makeToolProtocolError(502, 'UNCLOSED_TOOL_CALL_FENCE', 'Model left an unclosed tool_call fence');
  }

  const maxCalls = policy.parallelToolCalls ? TOOL_LIMITS.maxCallsPerTurn : 1;
  if (toolCalls.length > maxCalls) {
    throw makeToolProtocolError(502, 'TOO_MANY_TOOL_CALLS', `Model emitted ${toolCalls.length} tool calls (max ${maxCalls})`);
  }

  if (policy.toolChoice === 'required' && toolCalls.length === 0) {
    throw makeToolProtocolError(502, 'TOOL_CHOICE_NOT_SATISFIED', 'tool_choice="required" was not satisfied by model output');
  }
  if (policy.toolChoice === 'named') {
    if (toolCalls.length === 0 || !toolCalls.some((c) => c.internalAlias === policy.requiredName)) {
      throw makeToolProtocolError(502, 'TOOL_CHOICE_NOT_SATISFIED', `Named tool_choice "${policy.requiredName}" was not called`);
    }
  }

  return {
    cleanText: textLines.join('\n').trim(),
    toolCalls,
  };
}
