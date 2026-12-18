/**
 * @fileoverview Unit tests for NEBULA STATION events (SSE parsing/dispatch).
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { parseNDJSONLine, dispatchEvent } from '../app/events.js';
import { UBus } from '../app/bus.js';

describe('parseNDJSONLine', () => {
  it('parses a plain JSON line', () => {
    const event = parseNDJSONLine('{"type":"agent.run.start","payload":{"agentId":"a1"}}');
    assert.deepStrictEqual(event, { type: 'agent.run.start', payload: { agentId: 'a1' } });
  });

  it('parses an SSE data: line', () => {
    const event = parseNDJSONLine('data: {"type":"connected","timestamp":123}');
    assert.deepStrictEqual(event, { type: 'connected', timestamp: 123 });
  });

  it('handles data: prefix without space', () => {
    const event = parseNDJSONLine('data:{"type":"agent.run.end","payload":{}}');
    assert.strictEqual(event.type, 'agent.run.end');
  });

  it('returns null for empty or whitespace lines', () => {
    assert.strictEqual(parseNDJSONLine(''), null);
    assert.strictEqual(parseNDJSONLine('   '), null);
    assert.strictEqual(parseNDJSONLine(null), null);
  });

  it('returns null for invalid JSON', () => {
    assert.strictEqual(parseNDJSONLine('data: not-json'), null);
    assert.strictEqual(parseNDJSONLine('data: {oops'), null);
  });
});

describe('dispatchEvent', () => {
  it('emits the event type onto the bus with its payload', () => {
    const bus = new UBus();
    let received = null;
    bus.on('agent.tool_call', (e) => { received = e; });

    dispatchEvent(bus, { type: 'agent.tool_call', payload: { tool: 'web' } });

    assert.ok(received);
    assert.strictEqual(received.type, 'agent.tool_call');
    assert.deepStrictEqual(received.detail, { tool: 'web' });
    assert.ok(Number.isFinite(received.timestamp));
  });

  it('emits sse.connected for a connected event', () => {
    const bus = new UBus();
    let connected = null;
    bus.on('sse.connected', (e) => { connected = e; });

    dispatchEvent(bus, { type: 'connected', payload: { timestamp: 5 } });

    assert.ok(connected);
    assert.deepStrictEqual(connected.detail, { timestamp: 5 });
  });

  it('ignores events without a type', () => {
    const bus = new UBus();
    let calls = 0;
    bus.on('anything', () => { calls++; });
    dispatchEvent(bus, { payload: { a: 1 } });
    dispatchEvent(bus, null);
    dispatchEvent(bus, undefined);
    assert.strictEqual(calls, 0);
  });
});
