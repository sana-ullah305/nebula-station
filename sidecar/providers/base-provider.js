/**
 * @fileoverview Base LLM Provider — Abstract interface all adapters extend
 * @license MIT
 */

/**
 * Base LLM Provider interface
 */
export class LLMProvider {
  async *stream(messages, tools, options) {
    throw new Error('Not implemented');
  }

  async getModels() {
    throw new Error('Not implemented');
  }

  async healthCheck() {
    throw new Error('Not implemented');
  }
}

export default { LLMProvider };
