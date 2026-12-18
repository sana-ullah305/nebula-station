/**
 * @fileoverview Codex Adapter — OpenAI Codex CLI subprocess adapter
 * @license MIT
 */

import { LLMProvider } from './base-provider.js';
import { spawn } from 'child_process';

export class CodexProvider extends LLMProvider {
  constructor(options = {}) {
    super();
    this.key = options.key || '';
    this.baseUrl = options.baseUrl || 'https://api.openai.com';
    this.modelId = options.modelId || 'codex';
    this.reasoningEffort = options.reasoningEffort;
    this.fetch = options.fetch || globalThis.fetch;
    this.bus = options.bus;
    this.rateLimiter = options.rateLimiter || null;
    this.usageTracker = options.usageTracker || null;
    this.cliPath = options.cliPath || 'codex';
    this.spawn = options.spawn || spawn;
  }

  async * stream(messages, tools = [], options = {}) {
    const { signal, modelId = this.modelId } = options;

    // Build prompt from messages
    const prompt = messages.map(m => {
      if (m.role === 'system') return `System: ${m.content}`;
      if (m.role === 'user') return `User: ${m.content}`;
      if (m.role === 'assistant') return `Assistant: ${m.content}`;
      return '';
    }).join('\n\n');

    // Build arguments for codex CLI
    const args = [
      'exec',
      '--model', modelId,
      '--output-format', 'json',
      '--json',
      prompt
    ];

    if (this.reasoningEffort) {
      args.push('--reasoning-effort', this.reasoningEffort);
    }

    if (this.rateLimiter) await this.rateLimiter.acquire(4096, signal);

    const child = this.spawn(this.cliPath, args, {
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    const abortHandler = () => {
      child.kill('SIGTERM');
    };

    if (signal) signal.addEventListener('abort', abortHandler, { once: true });

    const { code, stdout: out, stderr: err } = await new Promise((resolve) => {
      child.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', (c) => {
        if (signal) signal.removeEventListener('abort', abortHandler);
        resolve({ code: c, stdout, stderr });
      });

      child.on('error', (error) => {
        if (signal) signal.removeEventListener('abort', abortHandler);
        resolve({ code: -1, stdout, stderr: error.message });
      });
    });

    if (signal?.aborted) {
      return;
    }

    if (code !== 0) {
      yield { type: 'error', error: new Error(`Codex CLI failed with code ${code}: ${err}`) };
      return;
    }

    try {
      const result = JSON.parse(out);
      
      if (result.text) {
        const chunks = result.text.match(/.{1,100}/g) || [result.text];
        for (const chunk of chunks) {
          if (signal?.aborted) break;
          yield { type: 'text', text: chunk };
          if (this.bus) this.bus.emitValidated('agent.token.delta', { text: chunk });
        }
      }

      if (result.tool_calls) {
        for (const tc of result.tool_calls) {
          yield {
            type: 'tool_call',
            id: tc.id || `call_${Date.now()}`,
            name: tc.name,
            arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments)
          };
        }
      }

      if (result.usage) {
        const usage = result.usage;
        const cost = estimateCost(this.modelId, usage);
        yield { type: 'usage', inputTokens: usage.input_tokens || 0, outputTokens: usage.output_tokens || 0, totalTokens: usage.total_tokens || 0, model: this.modelId, costUsd: cost, pricing: 'codex' };
        if (this.bus) this.bus.emitValidated('agent.token.usage', { model: this.modelId, inputTokens: usage.input_tokens || 0, outputTokens: usage.output_tokens || 0, costUsd: cost });
      } else {
        yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'codex' };
      }
    } catch (e) {
      // Not JSON, yield as text
      if (out) {
        yield { type: 'text', text: out };
        if (this.bus) this.bus.emitValidated('agent.token.delta', { text: out });
      }
      yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'codex' };
    }
  }

  async getModels() {
    return {
      data: [
        { id: 'codex', display_name: 'Codex' },
        { id: 'codex-mini', display_name: 'Codex Mini' }
      ]
    };
  }

  async healthCheck() {
    try {
      return new Promise((resolve) => {
        const child = spawn(this.cliPath, ['--version']);
        child.on('close', (code) => resolve(code === 0));
        child.on('error', () => resolve(false));
      });
    } catch {
      return false;
    }
  }
}

function estimateCost(model, usage) {
  const pricing = {
    'codex': { input: 5, output: 15 },
    'codex-mini': { input: 0.50, output: 1.50 }
  };
  const mp = pricing[model] || { input: 1, output: 2 };
  return ((usage.input_tokens || 0) / 1_000_000) * mp.input + ((usage.output_tokens || 0) / 1_000_000) * mp.output;
}

export default CodexProvider;
