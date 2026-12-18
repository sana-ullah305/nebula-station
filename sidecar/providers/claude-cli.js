/**
 * @fileoverview Claude CLI Adapter — Anthropic CLI subprocess adapter
 * @license MIT
 */

import { LLMProvider } from './base-provider.js';
import { spawn } from 'child_process';

export class ClaudeCLIProvider extends LLMProvider {
  constructor(options = {}) {
    super();
    this.key = options.key || '';
    this.baseUrl = options.baseUrl || 'https://api.anthropic.com';
    this.modelId = options.modelId || 'claude';
    this.reasoningEffort = options.reasoningEffort;
    this.fetch = options.fetch || globalThis.fetch;
    this.bus = options.bus;
    this.rateLimiter = options.rateLimiter || null;
    this.usageTracker = options.usageTracker || null;
    this.cliPath = options.cliPath || 'claude';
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

    // Build arguments for claude CLI
    const args = [
      '--print',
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
      yield { type: 'error', error: new Error(`Claude CLI failed with code ${code}: ${err}`) };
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

      if (result.usage) {
        yield { type: 'usage', inputTokens: result.usage.input_tokens || 0, outputTokens: result.usage.output_tokens || 0, totalTokens: result.usage.total_tokens || 0, model: this.modelId, costUsd: 0, pricing: 'claude-cli' };
        if (this.bus) this.bus.emitValidated('agent.token.usage', { model: this.modelId, inputTokens: result.usage.input_tokens || 0, outputTokens: result.usage.output_tokens || 0, costUsd: 0 });
      } else {
        yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'claude-cli' };
      }
    } catch (e) {
      if (out) {
        yield { type: 'text', text: out };
        if (this.bus) this.bus.emitValidated('agent.token.delta', { text: out });
      }
      yield { type: 'usage', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: this.modelId, costUsd: 0, pricing: 'claude-cli' };
    }
  }

  async getModels() {
    return {
      data: [
        { id: 'claude', display_name: 'Claude' },
        { id: 'claude-3-5-sonnet', display_name: 'Claude 3.5 Sonnet' }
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

export default ClaudeCLIProvider;
