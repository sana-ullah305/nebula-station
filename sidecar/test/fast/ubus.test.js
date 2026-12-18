/**
 * @fileoverview U.bus tests
 * @license MIT
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createUBus, UBUS_EVENTS, createEvent, validateEvent, registerValidator } from '../../ubus.js';

describe('U.bus', () => {
  let bus;
  
  before(() => {
    bus = createUBus();
  });
  
  after(() => {
    bus.close();
  });
  
  it('should emit and receive events', async () => {
    let received = null;
    bus.on('test.event', (e) => { received = e; });
    
    bus.emitValidated('test.event', { foo: 'bar' });
    
    // Wait for event
    await new Promise(r => setTimeout(r, 10));
    assert.deepStrictEqual(received.payload, { foo: 'bar' });
  });
  
  it('should validate events with custom validators', () => {
    registerValidator('validated.event', (payload) => payload.required === true);
    
    assert.doesNotThrow(() => createEvent('validated.event', { required: true }));
    assert.throws(() => createEvent('validated.event', { required: false }));
  });
  
  it('should track history', () => {
    const initialLength = bus.history.length;
    bus.emitValidated('history.test', { n: 1 });
    bus.emitValidated('history.test', { n: 2 });
    
    assert.strictEqual(bus.history.length, initialLength + 2);
    const events = bus.getEventsByType('history.test');
    assert.strictEqual(events.length, 2);
  });
  
  it('should have all required event types', () => {
    const required = [
      'agent.run.start',
      'agent.reasoning',
      'agent.token.delta',
      'agent.token.usage',
      'agent.tool_call',
      'agent.tool_result',
      'agent.run.end',
      'agent.compact',
      'agent.waiting',
      'agent.cost',
      'cost.estimate'
    ];
    
    for (const evt of required) {
      assert.ok(UBUS_EVENTS[evt], `Missing event type: ${evt}`);
    }
  });
});
