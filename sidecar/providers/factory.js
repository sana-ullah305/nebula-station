/**
 * @fileoverview Provider Factory — selects and configures LLM providers
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from '../ubus.js';

/**
 * Base LLM Provider interface
 * @interface
 */
export class LLMProvider {
  /**
   * Stream completion
   * @param {Array<object>} messages
   * @param {Array<object>} tools
   * @param {object} options
   * @returns {AsyncGenerator<object>}
   */
  async *stream(messages, tools, options) {
    throw new Error('Not implemented');
  }
  
  /**
   * Get model catalog
   * @returns {Promise<Array<object>>}
   */
  async getModels() {
    throw new Error('Not implemented');
  }
  
  /**
   * Health check
   * @returns {Promise<boolean>}
   */
  async healthCheck() {
    throw new Error('Not implemented');
  }
}

/**
 * Provider configuration
 * @typedef {object} ProviderConfig
 * @property {string} provider - Provider name
 * @property {string} [key] - API key
 * @property {string} [baseUrl] - Base URL
 * @property {string} [modelId] - Model ID
 * @property {string} [reasoningEffort] - Reasoning effort level
 * @property {Function} [fetch] - Custom fetch implementation
 * @property {Function} [clock] - Clock function
 * @property {UBus} [bus] - Event bus
 */

/**
 * Select and create provider instance
 * @param {ProviderConfig} config
 * @returns {Promise<LLMProvider>}
 */
export async function selectProvider(config) {
  const { provider, key, baseUrl, modelId, reasoningEffort, fetch: customFetch, clock, bus } = config;
  
  const fetch = customFetch || globalThis.fetch;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  
  switch (provider?.toLowerCase()) {
    case 'openrouter':
      return createOpenRouterProvider({ key, baseUrl, modelId, reasoningEffort, fetch, emit, clock });
    case 'anthropic':
      return createAnthropicProvider({ key, baseUrl, modelId, reasoningEffort, fetch, emit, clock });
    case 'openai':
    case 'openai-compatible':
      return createOpenAICompatibleProvider({ key, baseUrl, modelId, reasoningEffort, fetch, emit, clock });
    case 'gemini':
      return createGeminiProvider({ key, baseUrl, modelId, reasoningEffort, fetch, emit, clock });
    case 'codex':
      return createCodexProvider({ key, baseUrl, modelId, reasoningEffort, fetch, emit, clock });
    case 'claude-cli':
      return createClaudeCLIProvider({ key, baseUrl, modelId, reasoningEffort, fetch, emit, clock });
    case 'ollama':
      return createOllamaProvider({ key, baseUrl, modelId, reasoningEffort, fetch, emit, clock });
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

/**
 * Create OpenRouter provider
 * @param {object} opts
 * @returns {LLMProvider}
 */
function createOpenRouterProvider(opts) {
  const { key, baseUrl = 'https://openrouter.ai/api/v1', modelId, reasoningEffort, fetch, emit, clock } = opts;
  
  return {
    async *stream(messages, tools, options = {}) {
      const body = {
        model: modelId || options.model,
        messages: messages.map(m => ({
          role: m.role,
          content: m.content,
          tool_calls: m.tool_calls,
          tool_call_id: m.tool_call_id
        })),
        tools: tools.map(t => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.inputSchema || t.parameters
          }
        })),
        stream: true,
        reasoning_effort: reasoningEffort || options.reasoningEffort
      };
      
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://nebula-station.local',
          'X-Title': 'NEBULA STATION'
        },
        body: JSON.stringify(body)
      });
      
      if (!response.ok) {
        const err = await response.text();
        throw new Error(`OpenRouter error: ${response.status} ${err}`);
      }
      
      let buffer = '';
      let toolCalls = [];
      let usage = null;
      
      for await (const chunk of response.body) {
        buffer += new TextDecoder().decode(chunk);
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6);
          if (data === '[DONE]') continue;
          
          try {
            const parsed = JSON.parse(data);
            const choice = parsed.choices?.[0];
            if (!choice) continue;
            
            if (choice.delta?.content) {
              yield { type: 'text', text: choice.delta.content };
              emit(UBUS_EVENTS['agent.token.delta'], { text: choice.delta.content });
            }
            
            if (choice.delta?.tool_calls) {
              for (const tc of choice.delta.tool_calls) {
                const idx = tc.index ?? 0;
                if (!toolCalls[idx]) toolCalls[idx] = { id: '', name: '', arguments: '' };
                if (tc.id) toolCalls[idx].id = tc.id;
                if (tc.function?.name) toolCalls[idx].name = tc.function.name;
                if (tc.function?.arguments) toolCalls[idx].arguments += tc.function.arguments;
              }
            }
            
            if (choice.finish_reason === 'tool_calls' && toolCalls.length > 0) {
              for (const tc of toolCalls) {
                if (tc.name) {
                  yield { 
                    type: 'tool_call', 
                    toolCall: {
                      id: tc.id,
                      name: tc.name,
                      arguments: JSON.parse(tc.arguments || '{}')
                    }
                  };
                  emit(UBUS_EVENTS['agent.tool_call'], tc);
                }
              }
            }
            
            if (parsed.usage) {
              usage = parsed.usage;
              yield { type: 'usage', usage: parsed.usage };
              emit(UBUS_EVENTS['agent.token.usage'], parsed.usage);
            }
          } catch (e) {
            // Ignore parse errors on partial chunks
          }
        }
      }
      
      // Handle final tool calls if no finish_reason
      if (toolCalls.length > 0 && !usage) {
        for (const tc of toolCalls) {
          if (tc.name) {
            yield { 
              type: 'tool_call', 
              toolCall: {
                id: tc.id,
                name: tc.name,
                arguments: JSON.parse(tc.arguments || '{}')
              }
            };
          }
        }
      }
    },
    
    async getModels() {
      const res = await fetch(`${baseUrl}/models`, {
        headers: { 'Authorization': `Bearer ${key}` }
      });
      return res.json();
    },
    
    async healthCheck() {
      try {
        const res = await fetch(`${baseUrl}/models`, {
          headers: { 'Authorization': `Bearer ${key}` }
        });
        return res.ok;
      } catch {
        return false;
      }
    }
  };
}

/**
 * Create Anthropic provider
 * @param {object} opts
 * @returns {LLMProvider}
 */
function createAnthropicProvider(opts) {
  const { key, baseUrl = 'https://api.anthropic.com', modelId, reasoningEffort, fetch, emit, clock } = opts;
  
  return {
    async *stream(messages, tools, options = {}) {
      const body = {
        model: modelId || options.model || 'claude-3-5-sonnet-20241022',
        messages: messages.filter(m => m.role !== 'system').map(m => ({
          role: m.role,
          content: m.content
        })),
        system: messages.find(m => m.role === 'system')?.content,
        tools: tools.map(t => ({
          name: t.name,
          description: t.description,
          input_schema: t.inputSchema || t.parameters
        })),
        stream: true,
        max_tokens: options.maxTokens || 8192,
        thinking: reasoningEffort ? { type: 'enabled', budget_tokens: reasoningEffort === 'high' ? 16000 : 8000 } : undefined
      };
      
      const response = await fetch(`${baseUrl}/v1/messages`, {
        method: 'POST',
        headers: {
          'x-api-key': key,
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify(body)
      });
      
      if (!response.ok) {
        const err = await response.text();
        throw new Error(`Anthropic error: ${response.status} ${err}`);
      }
      
      let buffer = '';
      let currentToolCall = null;
      let toolCalls = [];
      let usage = null;
      
      for await (const chunk of response.body) {
        buffer += new TextDecoder().decode(chunk);
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6);
          if (!data.trim()) continue;
          
          try {
            const parsed = JSON.parse(data);
            
            if (parsed.type === 'content_block_delta') {
              if (parsed.delta.type === 'text_delta') {
                yield { type: 'text', text: parsed.delta.text };
                emit(UBUS_EVENTS['agent.token.delta'], { text: parsed.delta.text });
              } else if (parsed.delta.type === 'input_json_delta') {
                if (!currentToolCall) currentToolCall = { id: '', name: '', arguments: '' };
                currentToolCall.arguments += parsed.delta.partial_json;
              }
            } else if (parsed.type === 'content_block_start') {
              if (parsed.content_block.type === 'tool_use') {
                currentToolCall = {
                  id: parsed.content_block.id,
                  name: parsed.content_block.name,
                  arguments: ''
                };
              }
            } else if (parsed.type === 'content_block_stop') {
              if (currentToolCall && currentToolCall.name) {
                toolCalls.push(currentToolCall);
                yield { 
                  type: 'tool_call', 
                  toolCall: {
                    id: currentToolCall.id,
                    name: currentToolCall.name,
                    arguments: JSON.parse(currentToolCall.arguments || '{}')
                  }
                };
                emit(UBUS_EVENTS['agent.tool_call'], currentToolCall);
                currentToolCall = null;
              }
            } else if (parsed.type === 'message_delta') {
              if (parsed.usage) {
                usage = parsed.usage;
              }
            } else if (parsed.type === 'message_stop') {
              if (parsed.usage) {
                usage = { ...usage, ...parsed.usage };
                yield { type: 'usage', usage };
                emit(UBUS_EVENTS['agent.token.usage'], usage);
              }
            }
          } catch (e) {
            // Ignore parse errors
          }
        }
      }
    },
    
    async getModels() {
      // Anthropic doesn't have a models endpoint, return known models
      return { data: [
        { id: 'claude-3-5-sonnet-20241022' },
        { id: 'claude-3-5-haiku-20241022' },
        { id: 'claude-3-opus-20240229' }
      ]};
    },
    
    async healthCheck() {
      try {
        const res = await fetch(`${baseUrl}/v1/messages`, {
          method: 'POST',
          headers: {
            'x-api-key': key,
            'Content-Type': 'application/json',
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify({ model: 'claude-3-5-haiku-20241022', messages: [], max_tokens: 1 })
        });
        return res.ok || res.status === 400; // 400 = valid auth, bad request
      } catch {
        return false;
      }
    }
  };
}

/**
 * Create OpenAI-compatible provider (OpenAI, Grok, Kimi, etc.)
 * @param {object} opts
 * @returns {LLMProvider}
 */
function createOpenAICompatibleProvider(opts) {
  const { key, baseUrl = 'https://api.openai.com/v1', modelId, reasoningEffort, fetch, emit, clock } = opts;
  
  return {
    async *stream(messages, tools, options = {}) {
      const body = {
        model: modelId || options.model || 'gpt-4o',
        messages: messages.map(m => ({
          role: m.role,
          content: m.content,
          tool_calls: m.tool_calls,
          tool_call_id: m.tool_call_id
        })),
        tools: tools.map(t => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.inputSchema || t.parameters
          }
        })),
        stream: true,
        reasoning_effort: reasoningEffort || options.reasoningEffort
      };
      
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });
      
      if (!response.ok) {
        const err = await response.text();
        throw new Error(`OpenAI-compatible error: ${response.status} ${err}`);
      }
      
      let buffer = '';
      let toolCalls = [];
      let usage = null;
      
      for await (const chunk of response.body) {
        buffer += new TextDecoder().decode(chunk);
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6);
          if (data === '[DONE]') continue;
          
          try {
            const parsed = JSON.parse(data);
            const choice = parsed.choices?.[0];
            if (!choice) continue;
            
            if (choice.delta?.content) {
              yield { type: 'text', text: choice.delta.content };
              emit(UBUS_EVENTS['agent.token.delta'], { text: choice.delta.content });
            }
            
            if (choice.delta?.tool_calls) {
              for (const tc of choice.delta.tool_calls) {
                const idx = tc.index ?? 0;
                if (!toolCalls[idx]) toolCalls[idx] = { id: '', name: '', arguments: '' };
                if (tc.id) toolCalls[idx].id = tc.id;
                if (tc.function?.name) toolCalls[idx].name = tc.function.name;
                if (tc.function?.arguments) toolCalls[idx].arguments += tc.function.arguments;
              }
            }
            
            if (choice.finish_reason === 'tool_calls' && toolCalls.length > 0) {
              for (const tc of toolCalls) {
                if (tc.name) {
                  yield { 
                    type: 'tool_call', 
                    toolCall: {
                      id: tc.id,
                      name: tc.name,
                      arguments: JSON.parse(tc.arguments || '{}')
                    }
                  };
                  emit(UBUS_EVENTS['agent.tool_call'], tc);
                }
              }
            }
            
            if (parsed.usage) {
              usage = parsed.usage;
              yield { type: 'usage', usage: parsed.usage };
              emit(UBUS_EVENTS['agent.token.usage'], parsed.usage);
            }
          } catch (e) {
            // Ignore parse errors
          }
        }
      }
    },
    
    async getModels() {
      const res = await fetch(`${baseUrl}/models`, {
        headers: { 'Authorization': `Bearer ${key}` }
      });
      return res.json();
    },
    
    async healthCheck() {
      try {
        const res = await fetch(`${baseUrl}/models`, {
          headers: { 'Authorization': `Bearer ${key}` }
        });
        return res.ok;
      } catch {
        return false;
      }
    }
  };
}

/**
 * Create Gemini provider
 * @param {object} opts
 * @returns {LLMProvider}
 */
function createGeminiProvider(opts) {
  const { key, baseUrl = 'https://generativelanguage.googleapis.com/v1beta', modelId, reasoningEffort, fetch, emit, clock } = opts;
  
  return {
    async *stream(messages, tools, options = {}) {
      const contents = messages
        .filter(m => m.role !== 'system')
        .map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }]
        }));
      
      const systemInstruction = messages.find(m => m.role === 'system')?.content;
      
      const body = {
        contents,
        systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
        tools: tools.length > 0 ? [{ functionDeclarations: tools.map(t => ({
          name: t.name,
          description: t.description,
          parameters: t.inputSchema || t.parameters
        })) }] : undefined,
        generationConfig: {
          maxOutputTokens: options.maxTokens || 8192,
          temperature: options.temperature ?? 0.7
        },
        stream: true
      };
      
      const url = `${baseUrl}/models/${modelId || options.model || 'gemini-1.5-pro'}:streamGenerateContent?key=${key}`;
      
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      
      if (!response.ok) {
        const err = await response.text();
        throw new Error(`Gemini error: ${response.status} ${err}`);
      }
      
      let buffer = '';
      let toolCalls = [];
      
      for await (const chunk of response.body) {
        buffer += new TextDecoder().decode(chunk);
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
          if (!line.trim()) continue;
          
          try {
            const parsed = JSON.parse(line);
            const candidate = parsed.candidates?.[0];
            if (!candidate) continue;
            
            for (const part of candidate.content?.parts || []) {
              if (part.text) {
                yield { type: 'text', text: part.text };
                emit(UBUS_EVENTS['agent.token.delta'], { text: part.text });
              }
              if (part.functionCall) {
                const fc = part.functionCall;
                yield { 
                  type: 'tool_call', 
                  toolCall: {
                    id: fc.id || `call_${Date.now()}`,
                    name: fc.name,
                    arguments: fc.args || {}
                  }
                };
                emit(UBUS_EVENTS['agent.tool_call'], { id: fc.id, name: fc.name, arguments: fc.args });
              }
            }
            
            if (parsed.usageMetadata) {
              yield { type: 'usage', usage: parsed.usageMetadata };
              emit(UBUS_EVENTS['agent.token.usage'], parsed.usageMetadata);
            }
          } catch (e) {
            // Ignore parse errors
          }
        }
      }
    },
    
    async getModels() {
      const res = await fetch(`${baseUrl}/models?key=${key}`);
      return res.json();
    },
    
    async healthCheck() {
      try {
        const res = await fetch(`${baseUrl}/models?key=${key}`);
        return res.ok;
      } catch {
        return false;
      }
    }
  };
}

/**
 * Create Codex provider (ChatGPT CLI)
 * @param {object} opts
 * @returns {LLMProvider}
 */
function createCodexProvider(opts) {
  const { key, baseUrl, modelId, reasoningEffort, fetch, emit, clock } = opts;
  
  return {
    async *stream(messages, tools, options = {}) {
      // Codex uses local CLI subprocess - stub implementation
      // Real implementation would spawn `codex` CLI
      emit(UBUS_EVENTS['system.error'], { 
        source: 'codex', 
        message: 'Codex provider not fully implemented - using mock' 
      });
      
      yield { type: 'text', text: '[Codex provider stub - would execute codex CLI]' };
      yield { type: 'usage', usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
    },
    
    async getModels() {
      return { data: [{ id: 'codex' }] };
    },
    
    async healthCheck() {
      return false; // Requires CLI
    }
  };
}

/**
 * Create Claude CLI provider
 * @param {object} opts
 * @returns {LLMProvider}
 */
function createClaudeCLIProvider(opts) {
  const { key, baseUrl, modelId, reasoningEffort, fetch, emit, clock } = opts;
  
  return {
    async *stream(messages, tools, options = {}) {
      // Claude CLI uses local subprocess - stub implementation
      emit(UBUS_EVENTS['system.error'], { 
        source: 'claude-cli', 
        message: 'Claude CLI provider not fully implemented - using mock' 
      });
      
      yield { type: 'text', text: '[Claude CLI provider stub - would execute claude CLI]' };
      yield { type: 'usage', usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
    },
    
    async getModels() {
      return { data: [{ id: 'claude-cli' }] };
    },
    
    async healthCheck() {
      return false; // Requires CLI
    }
  };
}

/**
 * Create Ollama provider
 * @param {object} opts
 * @returns {LLMProvider}
 */
function createOllamaProvider(opts) {
  const { key, baseUrl = 'http://localhost:11434', modelId, reasoningEffort, fetch, emit, clock } = opts;
  
  return {
    async *stream(messages, tools, options = {}) {
      const body = {
        model: modelId || options.model || 'llama3.1',
        messages: messages.map(m => ({
          role: m.role,
          content: m.content
        })),
        tools: tools.map(t => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.inputSchema || t.parameters
          }
        })),
        stream: true,
        options: {
          num_ctx: options.maxTokens || 32768,
          temperature: options.temperature ?? 0.7
        }
      };
      
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      
      if (!response.ok) {
        const err = await response.text();
        throw new Error(`Ollama error: ${response.status} ${err}`);
      }
      
      let buffer = '';
      let toolCalls = [];
      let usage = null;
      
      for await (const chunk of response.body) {
        buffer += new TextDecoder().decode(chunk);
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
          if (!line.trim()) continue;
          
          try {
            const parsed = JSON.parse(line);
            
            if (parsed.message?.content) {
              yield { type: 'text', text: parsed.message.content };
              emit(UBUS_EVENTS['agent.token.delta'], { text: parsed.message.content });
            }
            
            if (parsed.message?.tool_calls) {
              for (const tc of parsed.message.tool_calls) {
                yield { 
                  type: 'tool_call', 
                  toolCall: {
                    id: tc.function.name, // Ollama doesn't return IDs
                    name: tc.function.name,
                    arguments: tc.function.arguments
                  }
                };
                emit(UBUS_EVENTS['agent.tool_call'], tc);
              }
            }
            
            if (parsed.done && parsed.eval_count !== undefined) {
              usage = {
                prompt_tokens: parsed.prompt_eval_count || 0,
                completion_tokens: parsed.eval_count || 0,
                total_tokens: (parsed.prompt_eval_count || 0) + (parsed.eval_count || 0)
              };
              yield { type: 'usage', usage };
              emit(UBUS_EVENTS['agent.token.usage'], usage);
            }
          } catch (e) {
            // Ignore parse errors
          }
        }
      }
    },
    
    async getModels() {
      const res = await fetch(`${baseUrl}/api/tags`);
      return res.json();
    },
    
    async healthCheck() {
      try {
        const res = await fetch(`${baseUrl}/api/tags`);
        return res.ok;
      } catch {
        return false;
      }
    }
  };
}

export default { selectProvider, LLMProvider };
