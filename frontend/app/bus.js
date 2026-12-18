/*
 * NEBULA STATION — app/bus.js
 * U.bus — lightweight in-browser event bus.
 *
 * The SSE sidecar stream publishes to this bus; the world, agents,
 * conveyors and UI subscribe. Single source of truth for state transitions.
 *
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

/**
 * Minimal publish/subscribe event bus. Dependency-free so it runs in the
 * browser (no Node built-ins) and in Node test runners.
 */
export class UBus {
  constructor() {
    this._listeners = new Map();
  }

  /**
   * Subscribe to an event type.
   * @param {string} type
   * @param {Function} listener
   * @returns {UBus}
   */
  on(type, listener) {
    if (!this._listeners.has(type)) {
      this._listeners.set(type, new Set());
    }
    this._listeners.get(type).add(listener);
    return this;
  }

  /**
   * Unsubscribe a listener.
   * @param {string} type
   * @param {Function} listener
   * @returns {UBus}
   */
  off(type, listener) {
    const set = this._listeners.get(type);
    if (set) {
      set.delete(listener);
      if (set.size === 0) this._listeners.delete(type);
    }
    return this;
  }

  /**
   * Publish an event to all subscribers of `type`.
   * @param {string} type
   * @param {any} [detail]
   */
  emit(type, detail) {
    const set = this._listeners.get(type);
    if (!set) return;
    const event = { type, detail, timestamp: Date.now() };
    // Copy to allow listeners to unsubscribe during iteration safely.
    for (const listener of [...set]) {
      listener(event);
    }
  }

  /** Number of registered listener-sets (introspection). */
  size() {
    return this._listeners.size;
  }

  removeAllListeners() {
    this._listeners.clear();
  }
}

/** Shared bus instance used across all frontend modules. */
export const bus = new UBus();
