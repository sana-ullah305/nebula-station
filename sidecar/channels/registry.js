/**
 * @fileoverview Channel Registry — 5 platforms (Telegram, Discord, Slack, Matrix, Signal)
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from '../ubus.js';

/**
 * Channel adapter interface
 * @interface
 */
export class ChannelAdapter {
  /** @param {object} config */
  constructor(config) {}
  
  /** @returns {Promise<void>} */
  async connect() { throw new Error('Not implemented'); }
  
  /** @returns {Promise<void>} */
  async disconnect() { throw new Error('Not implemented'); }
  
  /** @param {string} chatId @param {string} text */
  async sendMessage(chatId, text) { throw new Error('Not implemented'); }
  
  /** @returns {AsyncGenerator<object>} */
  async *receiveMessages() { throw new Error('Not implemented'); }
}

/**
 * Create channel registry
 * @param {UBus} [bus]
 * @returns {object}
 */
export function createChannelRegistry(bus) {
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const adapters = new Map(); // channelId -> ChannelAdapter
  const connections = new Map(); // platform -> adapter
  
  /**
   * Register adapter
   * @param {string} platform
   * @param {ChannelAdapter} adapter
   */
  function register(platform, adapter) {
    connections.set(platform, adapter);
  }
  
  /**
   * Get adapter
   * @param {string} platform
   * @returns {ChannelAdapter|undefined}
   */
  function get(platform) {
    return connections.get(platform);
  }
  
  /**
   * List platforms
   * @returns {string[]}
   */
  function list() {
    return Array.from(connections.keys());
  }
  
  /**
   * Connect platform
   * @param {string} platform
   * @param {object} config
   */
  async function connect(platform, config) {
    const AdapterClass = getAdapterClass(platform);
    if (!AdapterClass) throw new Error(`Unknown platform: ${platform}`);
    
    const adapter = new AdapterClass(config);
    await adapter.connect();
    adapters.set(`${platform}:${config.id || 'default'}`, adapter);
    
    emit(UBUS_EVENTS['mcp.connect'], { platform, config });
    return adapter;
  }
  
  /**
   * Disconnect
   * @param {string} platform
   * @param {string} id
   */
  async function disconnect(platform, id = 'default') {
    const key = `${platform}:${id}`;
    const adapter = adapters.get(key);
    if (adapter) {
      await adapter.disconnect();
      adapters.delete(key);
      emit(UBUS_EVENTS['mcp.disconnect'], { platform, id });
    }
  }
  
  /**
   * Send message
   * @param {string} platform
   * @param {string} chatId
   * @param {string} text
   */
  async function send(platform, chatId, text) {
    const adapter = get(platform);
    if (!adapter) throw new Error(`Platform not connected: ${platform}`);
    await adapter.sendMessage(chatId, text);
    emit(UBUS_EVENTS['channel.message.out'], { platform, chatId, text });
  }
  
  /**
   * Start listening on all connected adapters
   * @param {Function} onMessage - (platform, chatId, message) => void
   */
  async function startListening(onMessage) {
    for (const [key, adapter] of adapters) {
      const platform = key.split(':')[0];
      (async () => {
        for await (const msg of adapter.receiveMessages()) {
          emit(UBUS_EVENTS['channel.message.in'], { platform, ...msg });
          await onMessage(platform, msg.chatId, msg);
        }
      })();
    }
  }
  
  return { register, get, list, connect, disconnect, send, startListening };
}

/**
 * Get adapter class for platform (stub)
 * @param {string} platform
 * @returns {ChannelAdapter|null}
 */
function getAdapterClass(platform) {
  // Stub implementations
  const adapters = {
    telegram: class extends ChannelAdapter {
      async connect() { console.log('[Telegram] Connected (stub)'); }
      async disconnect() {}
      async sendMessage(chatId, text) { console.log(`[Telegram] -> ${chatId}: ${text}`); }
      async *receiveMessages() { yield { chatId: 'test', text: 'test' }; }
    },
    discord: class extends ChannelAdapter {
      async connect() { console.log('[Discord] Connected (stub)'); }
      async disconnect() {}
      async sendMessage(chatId, text) { console.log(`[Discord] -> ${chatId}: ${text}`); }
      async *receiveMessages() {}
    },
    slack: class extends ChannelAdapter {
      async connect() { console.log('[Slack] Connected (stub)'); }
      async disconnect() {}
      async sendMessage(chatId, text) { console.log(`[Slack] -> ${chatId}: ${text}`); }
      async *receiveMessages() {}
    },
    matrix: class extends ChannelAdapter {
      async connect() { console.log('[Matrix] Connected (stub)'); }
      async disconnect() {}
      async sendMessage(chatId, text) { console.log(`[Matrix] -> ${chatId}: ${text}`); }
      async *receiveMessages() {}
    },
    signal: class extends ChannelAdapter {
      async connect() { console.log('[Signal] Connected (stub)'); }
      async disconnect() {}
      async sendMessage(chatId, text) { console.log(`[Signal] -> ${chatId}: ${text}`); }
      async *receiveMessages() {}
    }
  };
  
  return adapters[platform] || null;
}

export default { createChannelRegistry, ChannelAdapter };
