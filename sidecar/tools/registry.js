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

// Register built-in tool families
export async function registerBuiltinFamilies(registry, dependencies = {}) {
  const { workspace, fs, web, browser, computer, desktop, notebook, recall, skills, image, voice, connectors, code, todo, deliverable } = dependencies;
  
  // FS Family (cabinet)
  registry.registerFamily('fs', [
    {
      name: 'fs.read',
      description: 'Read a file',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      capability: 'cabinet',
      scope: 'read',
      execute: async (args, ctx) => fs?.read?.(args.path, ctx) ?? `Read ${args.path}`
    },
    {
      name: 'fs.write',
      description: 'Write a file',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      capability: 'cabinet',
      scope: 'write',
      requiresConsent: true,
      execute: async (args, ctx) => fs?.write?.(args.path, args.content, ctx) ?? `Wrote ${args.path}`
    },
    {
      name: 'fs.list',
      description: 'List directory',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      capability: 'cabinet',
      scope: 'read',
      execute: async (args, ctx) => fs?.list?.(args.path, ctx) ?? `Listed ${args.path}`
    },
    {
      name: 'fs.search',
      description: 'Search files',
      inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] },
      capability: 'cabinet',
      scope: 'read',
      execute: async (args, ctx) => fs?.search?.(args.pattern, args.path, ctx) ?? `Searched ${args.pattern}`
    },
    {
      name: 'fs.append',
      description: 'Append to file',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      capability: 'cabinet',
      scope: 'write',
      requiresConsent: true,
      execute: async (args, ctx) => fs?.append?.(args.path, args.content, ctx) ?? `Appended ${args.path}`
    },
    {
      name: 'fs.edit',
      description: 'Edit file (string replace)',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, oldText: { type: 'string' }, newText: { type: 'string' } }, required: ['path', 'oldText', 'newText'] },
      capability: 'cabinet',
      scope: 'write',
      requiresConsent: true,
      execute: async (args, ctx) => fs?.edit?.(args.path, args.oldText, args.newText, ctx) ?? `Edited ${args.path}`
    },
    {
      name: 'fs.patch',
      description: 'Apply unified diff patch',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, patch: { type: 'string' } }, required: ['path', 'patch'] },
      capability: 'cabinet',
      scope: 'write',
      requiresConsent: true,
      execute: async (args, ctx) => fs?.patch?.(args.path, args.patch, ctx) ?? `Patched ${args.path}`
    }
  ]);
  
  // Web Family (dish:web)
  registry.registerFamily('web', [
    {
      name: 'web_search',
      description: 'Search the web',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, count: { type: 'number' } }, required: ['query'] },
      capability: 'dish:web',
      scope: 'execute',
      network: true,
      execute: async (args, ctx) => web?.search?.(args.query, args.count, ctx) ?? `Searched: ${args.query}`
    },
    {
      name: 'web_fetch',
      description: 'Fetch a web page',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      capability: 'dish:web',
      scope: 'read',
      network: true,
      execute: async (args, ctx) => web?.fetch?.(args.url, ctx) ?? `Fetched ${args.url}`
    },
    {
      name: 'web_request',
      description: 'Make HTTP request',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, method: { type: 'string' }, headers: { type: 'object' }, body: { type: 'string' } }, required: ['url'] },
      capability: 'dish:web',
      scope: 'execute',
      network: true,
      requiresConsent: true,
      execute: async (args, ctx) => web?.request?.(args, ctx) ?? `Requested ${args.url}`
    }
  ]);
  
  // Browser Family (deferred by default)
  registry.registerFamily('browser', [
    {
      name: 'browser.navigate',
      description: 'Navigate to URL',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      capability: 'dish:web',
      scope: 'execute',
      network: true,
      deferred: true,
      execute: async (args, ctx) => browser?.navigate?.(args.url, ctx) ?? `Navigated to ${args.url}`
    },
    {
      name: 'browser.snapshot',
      description: 'Take page snapshot',
      inputSchema: { type: 'object', properties: { selector: { type: 'string' } } },
      capability: 'dish:web',
      scope: 'read',
      deferred: true,
      execute: async (args, ctx) => browser?.snapshot?.(args.selector, ctx) ?? `Snapshot`
    }
  ]);
  
  // Computer Family (compute)
  registry.registerFamily('computer', [
    {
      name: 'computer.screenshot',
      description: 'Take screenshot',
      inputSchema: { type: 'object', properties: { display: { type: 'number' } } },
      capability: 'compute',
      scope: 'execute',
      execute: async (args, ctx) => computer?.screenshot?.(args.display, ctx) ?? `Screenshot`
    },
    {
      name: 'computer.click',
      description: 'Click at coordinates',
      inputSchema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
      capability: 'compute',
      scope: 'execute',
      requiresConsent: true,
      execute: async (args, ctx) => computer?.click?.(args.x, args.y, ctx) ?? `Clicked ${args.x},${args.y}`
    }
  ]);
  
  // Desktop Family (physical-input)
  registry.registerFamily('desktop', [
    {
      name: 'desktop.window_list',
      description: 'List windows',
      inputSchema: { type: 'object', properties: {} },
      capability: 'physical-input',
      scope: 'read',
      execute: async (args, ctx) => desktop?.windowList?.(ctx) ?? `Window list`
    }
  ]);
  
  // Notebook Family (memory)
  registry.registerFamily('notebook', [
    {
      name: 'notebook.write',
      description: 'Write memory record',
      inputSchema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' }, scope: { type: 'string' } }, required: ['title', 'body'] },
      capability: 'memory',
      scope: 'write',
      execute: async (args, ctx) => notebook?.write?.(args, ctx) ?? `Notebook write`
    },
    {
      name: 'notebook.read',
      description: 'Read memory record',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      capability: 'memory',
      scope: 'read',
      execute: async (args, ctx) => notebook?.read?.(args.id, ctx) ?? `Notebook read`
    },
    {
      name: 'notebook.feedback',
      description: 'Add feedback to record',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, feedback: { type: 'string' } }, required: ['id', 'feedback'] },
      capability: 'memory',
      scope: 'write',
      execute: async (args, ctx) => notebook?.feedback?.(args.id, args.feedback, ctx) ?? `Feedback`
    }
  ]);
  
  // Recall Family (memory)
  registry.registerFamily('recall', [
    {
      name: 'recall_conversation',
      description: 'Recall past conversation',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, streamId: { type: 'string' } }, required: ['query'] },
      capability: 'memory',
      scope: 'read',
      execute: async (args, ctx) => recall?.search?.(args.query, args.streamId, ctx) ?? `Recall: ${args.query}`
    }
  ]);
  
  // Skills Family (memory)
  registry.registerFamily('skills', [
    {
      name: 'skill.write',
      description: 'Save a skill',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, steps: { type: 'array' } }, required: ['name', 'steps'] },
      capability: 'memory',
      scope: 'write',
      execute: async (args, ctx) => skills?.write?.(args, ctx) ?? `Skill saved`
    },
    {
      name: 'skill.list',
      description: 'List skills',
      inputSchema: { type: 'object', properties: {} },
      capability: 'memory',
      scope: 'read',
      execute: async (args, ctx) => skills?.list?.(ctx) ?? `Skills listed`
    }
  ]);
  
  // Image Family (studio)
  registry.registerFamily('image', [
    {
      name: 'image_generate',
      description: 'Generate image',
      inputSchema: { type: 'object', properties: { prompt: { type: 'string' }, model: { type: 'string' } }, required: ['prompt'] },
      capability: 'studio',
      scope: 'execute',
      network: true,
      requiresConsent: true,
      execute: async (args, ctx) => image?.generate?.(args.prompt, args.model, ctx) ?? `Generated image`
    },
    {
      name: 'image_analyze',
      description: 'Analyze image',
      inputSchema: { type: 'object', properties: { image: { type: 'string' }, prompt: { type: 'string' } }, required: ['image', 'prompt'] },
      capability: 'studio',
      scope: 'execute',
      network: true,
      execute: async (args, ctx) => image?.analyze?.(args.image, args.prompt, ctx) ?? `Analyzed image`
    }
  ]);
  
  // Voice Family (studio)
  registry.registerFamily('voice', [
    {
      name: 'voice_generate',
      description: 'Generate speech',
      inputSchema: { type: 'object', properties: { text: { type: 'string' }, voice: { type: 'string' } }, required: ['text'] },
      capability: 'studio',
      scope: 'execute',
      network: true,
      execute: async (args, ctx) => voice?.generate?.(args.text, args.voice, ctx) ?? `Generated speech`
    }
  ]);
  
  // Connectors Family (dish:web)
  registry.registerFamily('connectors', [
    {
      name: 'connectors.list',
      description: 'List connectors',
      inputSchema: { type: 'object', properties: {} },
      capability: 'dish:web',
      scope: 'read',
      execute: async (args, ctx) => connectors?.list?.(ctx) ?? `Connectors listed`
    },
    {
      name: 'keys.save',
      description: 'Save connector key',
      inputSchema: { type: 'object', properties: { connector: { type: 'string' }, key: { type: 'string' } }, required: ['connector', 'key'] },
      capability: 'dish:web',
      scope: 'write',
      requiresConsent: true,
      execute: async (args, ctx) => connectors?.saveKey?.(args.connector, args.key, ctx) ?? `Key saved`
    }
  ]);
  
  // Code Family (compute:code)
  registry.registerFamily('code', [
    {
      name: 'code.run',
      description: 'Run code in sandbox',
      inputSchema: { type: 'object', properties: { language: { type: 'string' }, code: { type: 'string' } }, required: ['language', 'code'] },
      capability: 'compute:code',
      scope: 'execute',
      execute: async (args, ctx) => code?.run?.(args.language, args.code, ctx) ?? `Code run`
    }
  ]);
  
  // Todo Family (compute:taskplan)
  registry.registerFamily('todo', [
    {
      name: 'todo',
      description: 'Manage todo list',
      inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'update', 'complete', 'list', 'remove'] }, id: { type: 'string' }, title: { type: 'string' }, status: { type: 'string' } }, required: ['action'] },
      capability: 'compute:taskplan',
      scope: 'execute',
      execute: async (args, ctx) => todo?.manage?.(args, ctx) ?? `Todo ${args.action}`
    }
  ]);
  
  // Deliverable Family (compute:deliverable)
  registry.registerFamily('deliverable', [
    {
      name: 'deliverable_note',
      description: 'Create deliverable note',
      inputSchema: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' }, type: { type: 'string' } }, required: ['title', 'content'] },
      capability: 'compute:deliverable',
      scope: 'write',
      execute: async (args, ctx) => deliverable?.note?.(args, ctx) ?? `Deliverable created`
    }
  ]);
  
  // Tool search (always available)
  registry.register({
    name: 'tool.search',
    description: 'Search available tools',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    capability: 'computer',
    scope: 'read',
    execute: async (args, ctx) => {
      const allTools = registry.list();
      const matches = allTools.filter(t => 
        t.name.includes(args.query) || t.description.includes(args.query)
      );
      return matches.map(t => ({ name: t.name, description: t.description, capability: t.capability }));
    }
  });
}

