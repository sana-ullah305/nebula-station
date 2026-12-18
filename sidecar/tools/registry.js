/**
 * @fileoverview Tool Registry — 14 built-in families, dispatch pipeline
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from '../ubus.js';
import { validateSchema } from '../utils/schema.js';

/**
 * Tool definition
 * @typedef {object} ToolDef
 * @property {string} name
 * @property {string} description
 * @property {object} inputSchema - JSON Schema
 * @property {object} [outputSchema] - JSON Schema
 * @property {string} [capability] - Required capability
 * @property {string} [scope] - 'read'|'write'|'execute'
 * @property {boolean} [requiresConsent=true]
 * @property {boolean} [network=false]
 * @property {boolean} [deferred=false]
 * @property {Function} execute - (args, ctx) => Promise<any>
 */

/**
 * Tool execution context
 * @typedef {object} ToolContext
 * @property {string} agentId
 * @property {string} runId
 * @property {object} canUse - Capability gate
 * @property {Function} consent - Consent checker
 * @property {Function} beforeToolExecute - Pre-tool hook
 * @property {number} timeout - Per-tool timeout ms
 * @property {AbortSignal} signal - Abort signal
 * @property {object} workspace - Workspace API
 * @property {object} emit - Event emitter
 */

/**
 * Tool result
 * @typedef {object} ToolResult
 * @property {string} toolCallId
 * @property {any} result
 * @property {boolean} isError
 * @property {string} [parkedFile] - Path if output parked
 */

/**
 * Output clamp configuration
 * @typedef {object} ClampConfig
 * @property {number} perResultPercent - % of context window per result (default 15%)
 * @property {number} perTurnPercent - % of context window per turn (default 30%)
 * @property {number} perResultFloor - Floor chars per result (default 8000)
 * @property {number} perTurnFloor - Floor chars per turn (default 16000)
 */

/**
 * Create tool registry
 * @param {object} [options]
 * @param {ClampConfig} [options.clamp]
 * @returns {object}
 */
export function makeRegistry(options = {}) {
  const tools = new Map();
  const families = new Map();
  const clamp = {
    perResultPercent: 0.15,
    perTurnPercent: 0.30,
    perResultFloor: 8000,
    perTurnFloor: 16000,
    ...options.clamp
  };
  
  /**
   * Register a tool
   * @param {ToolDef} tool
   * @returns {void}
   */
  function register(tool) {
    if (tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }
    tools.set(tool.name, tool);
    
    const family = tool.family || 'general';
    if (!families.has(family)) families.set(family, []);
    families.get(family).push(tool.name);
  }
  
  /**
   * Get a tool by name
   * @param {string} name
   * @returns {ToolDef|undefined}
   */
  function get(name) {
    return tools.get(name);
  }
  
  /**
   * List all tools
   * @returns {Array<ToolDef>}
   */
  function list() {
    return Array.from(tools.values());
  }
  
  /**
   * Get wire format for provider (filters deferred)
   * @param {string[]} [enabledFamilies]
   * @returns {Array<object>}
   */
  function wireFormat(enabledFamilies = []) {
    const result = [];
    for (const tool of tools.values()) {
      if (tool.deferred && !enabledFamilies.includes(tool.family)) continue;
      result.push({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema
      });
    }
    return result;
  }
  
  /**
   * Dispatch a tool call
   * @param {object} toolCall - { id, name, arguments }
   * @param {ToolContext} ctx
   * @returns {Promise<ToolResult>}
   */
  async function dispatch(toolCall, ctx) {
    const { id, name, arguments: args } = toolCall;
    const tool = tools.get(name);
    
    if (!tool) {
      return {
        toolCallId: id,
        result: { error: `Unknown tool: ${name}` },
        isError: true
      };
    }
    
    // Capability gate
    if (tool.capability && ctx.canUse && !ctx.canUse(tool.capability, tool.scope || 'execute')) {
      return {
        toolCallId: id,
        result: { error: `Capability denied: ${tool.capability}:${tool.scope || 'execute'}` },
        isError: true
      };
    }
    
    // Schema validation
    const validation = validateSchema(args, tool.inputSchema);
    if (!validation.valid) {
      return {
        toolCallId: id,
        result: { error: `Invalid arguments: ${validation.errors.join(', ')}` },
        isError: true
      };
    }
    
    // Consent gate
    if (tool.requiresConsent !== false && ctx.consent) {
      const dangerKey = tool.consentKey || tool.capability || tool.name;
      const scope = tool.scope || 'execute';
      const granted = await ctx.consent(dangerKey, scope, args);
      if (!granted) {
        return {
          toolCallId: id,
          result: { error: `Consent denied: ${dangerKey}:${scope}` },
          isError: true
        };
      }
    }
    
    // Pre-tool hook
    if (ctx.beforeToolExecute) {
      await ctx.beforeToolExecute(toolCall, ctx);
    }
    
    // Execute with timeout
    let result;
    let isError = false;
    let parkedFile = null;
    
    try {
      const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Tool timeout')), ctx.timeout || 120000)
      );
      
      const execPromise = tool.execute(args, ctx);
      result = await Promise.race([execPromise, timeoutPromise]);
    } catch (e) {
      result = { error: e.message };
      isError = true;
    }
    
    // Output clamp and parking
    if (!isError && result !== undefined) {
      const clamped = await clampOutput(result, clamp, ctx);
      if (clamped.parked) {
        parkedFile = clamped.parked;
        result = clamped.summary;
      } else {
        result = clamped.value;
      }
    }
    
    // Stored-text scrub (for loop.list, team.subagents, etc.)
    if (tool.scrubOutput) {
      result = tool.scrubOutput(result, ctx);
    }
    
    // Emit tool result event
    ctx.emit?.(UBUS_EVENTS['agent.tool_result'], {
      toolCallId: id,
      toolName: name,
      result,
      isError,
      parkedFile
    });
    
    return { toolCallId: id, result, isError, parkedFile };
  }
  
  /**
   * Register a tool family
   * @param {string} familyName
   * @param {Array<ToolDef>} toolDefs
   */
  function registerFamily(familyName, toolDefs) {
    for (const tool of toolDefs) {
      register({ ...tool, family: familyName });
    }
  }
  
  return { register, get, list, wireFormat, dispatch, registerFamily, get families() { return Array.from(families.keys()); } };
}

/**
 * Clamp output to budgets
 * @param {any} value
 * @param {ClampConfig} clamp
 * @param {ToolContext} ctx
 * @returns {Promise<{ value: any, parked: string|null, summary: string }>}
 */
async function clampOutput(value, clamp, ctx) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const chars = text.length;
  
  // Estimate context window (default 128k)
  const contextWindow = ctx.contextWindow || 131072;
  const perResultBudget = Math.max(Math.floor(contextWindow * clamp.perResultPercent), clamp.perResultFloor);
  const perTurnBudget = Math.max(Math.floor(contextWindow * clamp.perTurnPercent), clamp.perTurnFloor);
  
  // Track per-turn usage in context
  ctx._turnOutputChars = (ctx._turnOutputChars || 0) + chars;
  
  if (chars <= perResultBudget && ctx._turnOutputChars <= perTurnBudget) {
    return { value: text, parked: null, summary: text };
  }
  
  // Park full output
  const parkedPath = await parkOutput(text, ctx);
  
  // Head + tail clamp
  const head = text.slice(0, Math.floor(perResultBudget / 2));
  const tail = text.slice(-Math.floor(perResultBudget / 2));
  const summary = `${head}\n\n... [${chars - perResultBudget} chars parked to ${parkedPath}] ...\n\n${tail}`;
  
  return { value: summary, parked: parkedPath, summary };
}

/**
 * Park output to workspace
 * @param {string} text
 * @param {ToolContext} ctx
 * @returns {Promise<string>}
 */
async function parkOutput(text, ctx) {
  const filename = `tool-output-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`;
  const filepath = ctx.workspace?.path ? `${ctx.workspace.path}/.parked/${filename}` : `/tmp/${filename}`;
  
  if (ctx.workspace?.write) {
    await ctx.workspace.write(filepath, text);
  } else {
    const { writeText } = await import('../../persistence.js');
    await writeText(filepath, text);
  }
  
  return filepath;
}

export default { makeRegistry };

export { registerBuiltinFamilies, registerMCPTools } from './builtin/index.js';
