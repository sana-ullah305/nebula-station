/*
 * NEBULA STATION — app/events.js
 * SSE listener: connects to http://localhost:8787/api/events, parses the
 * NDJSON event stream and dispatches each event onto U.bus.
 *
 * The sidecar writes `data: {json}\n\n` for every U.bus event, plus an
 * initial `connected` event. This module is the only place that touches
 * EventSource; everything else reacts to U.bus.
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

const DEFAULT_URL = 'http://localhost:8787/api/events';
const RECONNECT_MS = 3000;

/**
 * Parse a single NDJSON / SSE data line into an event object.
 * Accepts raw JSON or an SSE `data: {json}` line.
 * @param {string} line
 * @returns {object|null}
 */
export function parseNDJSONLine(line) {
  if (line === null || line === undefined) return null;
  let text = String(line).trim();
  if (!text) return null;
  if (text.startsWith('data: ')) text = text.slice(6);
  else if (text.startsWith('data:')) text = text.slice(5);
  text = text.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

/**
 * Dispatch a parsed sidecar event onto U.bus.
 * Emits both the event type and a normalized `sse.*` alias for the
 * connection lifecycle.
 * @param {import('./bus.js').UBus} bus
 * @param {object} event
 */
export function dispatchEvent(bus, event) {
  if (!event || typeof event !== 'object' || !event.type) return;
  const payload = event.payload || event.data || {};
  bus.emit(event.type, payload);

  // Connection lifecycle aliases so the UI can react without knowing the
  // sidecar's internal event names.
  if (event.type === 'connected') bus.emit('sse.connected', payload);
  if (event.type === 'disconnected') bus.emit('sse.disconnected', payload);
}

/**
 * Open an SSE stream to the sidecar and dispatch events onto `bus`.
 * Auto-reconnects on error unless close() is called.
 * @param {string} [url]
 * @param {import('./bus.js').UBus} bus
 * @param {object} [opts]  onConnect, onDisconnect, onError
 * @returns {{close: Function, isConnected: Function}}
 */
export function connect(url = DEFAULT_URL, bus, opts = {}) {
  const { onConnect, onDisconnect, onError } = opts;
  let es = null;
  let closed = false;
  let connected = false;

  function open() {
    if (closed) return;
    try {
      es = new EventSource(url);
    } catch (e) {
      if (onError) onError(e);
      if (!closed) setTimeout(open, RECONNECT_MS);
      return;
    }

    es.onopen = () => {
      connected = true;
      if (onConnect) onConnect();
    };

    es.onerror = (err) => {
      connected = false;
      try { es.close(); } catch (_) {}
      es = null;
      if (onDisconnect) onDisconnect();
      if (onError) onError(err);
      if (!closed) setTimeout(open, RECONNECT_MS);
    };

    es.onmessage = (evt) => {
      const event = parseNDJSONLine(evt.data);
      if (event) {
        dispatchEvent(bus, event);
        if (event.type === 'connected') connected = true;
      }
    };
  }

  open();

  return {
    close() {
      closed = true;
      connected = false;
      if (es) {
        try { es.close(); } catch (_) {}
        es = null;
      }
    },
    isConnected() {
      return connected;
    },
  };
}
