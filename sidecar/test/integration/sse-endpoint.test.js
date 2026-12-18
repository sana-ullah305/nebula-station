/**
 * @fileoverview Sidecar SSE Endpoint Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createServer } from 'http';
import { createUBus, UBUS_EVENTS } from '../../ubus.js';
import { tmpdir } from 'os';
import { join } from 'path';

function collectSSEEvents(response, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const events = [];
    let done = false;
    let timer = null;
    
    timer = setTimeout(() => {
      if (!done) {
        done = true;
        reader.cancel().catch(() => {});
        resolve(events);
      }
    }, timeoutMs);
    
    function readChunk() {
      if (done) return;
      reader.read().then(({ done: chunkDone, value }) => {
        if (done || chunkDone) {
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve(events);
          }
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const data = line.slice(6);
              events.push(JSON.parse(data));
            } catch {
              // Skip invalid lines
            }
          }
        }
        
        readChunk();
      }).catch((err) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          reject(err);
        }
      });
    }
    
    readChunk();
  });
}

describe('Sidecar SSE Endpoint Integration', () => {
  let server;
  let baseUrl;
  let testWorkspacesRoot;
  let bus;

  before(async () => {
    testWorkspacesRoot = join(tmpdir(), 'nebula-test-integration-sse');
    bus = createUBus();
    
    server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://localhost:8787');
      
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      
      if (url.pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive'
        });
        
        res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: Date.now() })}\n\n`);
        
        // Listen for specific event types and forward to SSE
        const forwardEvent = (event) => {
          try {
            res.write(`data: ${JSON.stringify(event)}\n\n`);
          } catch {
            // Connection might be closed
          }
        };
        
        bus.on(UBUS_EVENTS['agent.run.start'], forwardEvent);
        bus.on(UBUS_EVENTS['agent.run.end'], forwardEvent);
        bus.on(UBUS_EVENTS['agent.tool_call'], forwardEvent);
        bus.on(UBUS_EVENTS['agent.tool_result'], forwardEvent);
        bus.on(UBUS_EVENTS['system.error'], forwardEvent);
        
        req.on('close', () => {
          bus.off(UBUS_EVENTS['agent.run.start'], forwardEvent);
          bus.off(UBUS_EVENTS['agent.run.end'], forwardEvent);
          bus.off(UBUS_EVENTS['agent.tool_call'], forwardEvent);
          bus.off(UBUS_EVENTS['agent.tool_result'], forwardEvent);
          bus.off(UBUS_EVENTS['system.error'], forwardEvent);
        });
        return;
      }
      
      res.writeHead(404);
      res.end();
    });
    
    await new Promise((resolve) => {
      server.listen(0, () => resolve());
    });
    
    const address = server.address();
    baseUrl = `http://localhost:${address.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('should establish SSE connection and send connected event', async () => {
    const response = await fetch(`${baseUrl}/api/events`, {
      headers: { 'Accept': 'text/event-stream' }
    });
    
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.headers.get('content-type'), 'text/event-stream');
    
    const events = await collectSSEEvents(response, 3000);
    
    assert.ok(events.length > 0);
    assert.strictEqual(events[0].type, 'connected');
    assert.ok(events[0].timestamp);
  });

  it('should broadcast bus events on new SSE connection', async () => {
    const response = await fetch(`${baseUrl}/api/events`, {
      headers: { 'Accept': 'text/event-stream' }
    });
    
    // Wait for connected event
    const initialEvents = await collectSSEEvents(response, 3000);
    assert.ok(initialEvents.find(e => e.type === 'connected'), 'Should receive connected event');
    
    // Now open a new connection and emit event
    const response2 = await fetch(`${baseUrl}/api/events`, {
      headers: { 'Accept': 'text/event-stream' }
    });
    
    // Emit after connection is established
    setTimeout(() => {
      bus.emitValidated(UBUS_EVENTS['agent.run.start'], { agentId: 'test-agent', runId: 'test-run' });
    }, 500);
    
    const events = await collectSSEEvents(response2, 3000);
    
    const runStart = events.find(e => e.type === 'agent.run.start');
    assert.ok(runStart, 'Should receive agent.run.start event');
    assert.strictEqual(runStart.payload.agentId, 'test-agent');
    assert.strictEqual(runStart.payload.runId, 'test-run');
  });
});
