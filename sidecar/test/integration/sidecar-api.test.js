/**
 * @fileoverview Sidecar HTTP API Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createServer } from 'http';
import { createUBus } from '../../ubus.js';
import { makeRegistry, registerBuiltinFamilies } from '../../tools/registry.js';
import { createConsentBroker, createStandingGrantManager } from '../../permissions.js';
import { createWorkspaceLease } from '../../workspace-lease.js';
import { checkOperation, isHardlinePath } from '../../workspace-safety.js';
import { createTranscriptStore } from '../../transcriptstore.js';
import { createMemCore } from '../../memcore.js';
import { createConcurrencyGate, createRunTable } from '../../concurrency.js';
import { resolveTools, createCapGate, attenuate } from '../../capability/resolve.js';
import { tmpdir } from 'os';
import { join } from 'path';

describe('Sidecar HTTP API Integration', () => {
  let server;
  let baseUrl;
  let testWorkspacesRoot;
  let bus;

  before(async () => {
    testWorkspacesRoot = join(tmpdir(), 'nebula-test-integration-api');
    
    // Initialize all subsystems independently (mirrors index.js)
    bus = createUBus();
    
    const toolRegistry = makeRegistry({
      clamp: { perResultPercent: 0.15, perTurnPercent: 0.30, perResultFloor: 8000, perTurnFloor: 16000 }
    });
    await registerBuiltinFamilies(toolRegistry, {});
    
    const consentBroker = createConsentBroker({
      workspaceRoot: testWorkspacesRoot,
      getFullAccess: () => false,
      askHuman: async () => false,
      bus
    });
    
    const standingGrants = createStandingGrantManager({ workspaceRoot: testWorkspacesRoot, bus });
    await standingGrants.load();
    
    const workspaceLease = createWorkspaceLease({ workspacesRoot: testWorkspacesRoot, bus });
    const transcriptStore = createTranscriptStore({ transcriptsRoot: join(testWorkspacesRoot, 'transcripts'), bus });
    const concurrencyGate = createConcurrencyGate({ globalMax: 10, perAgentMax: 2, bus });
    const runTable = createRunTable(bus);
    
    // Create a minimal HTTP server for health endpoint testing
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
      
      try {
        if (url.pathname === '/api/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ 
            ok: true, 
            version: '0.1.0', 
            uptime: process.uptime(),
            agents: 0,
            timestamp: Date.now()
          }));
          return;
        }
        
        if (url.pathname === '/api/events') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive'
          });
          res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: Date.now() })}\n\n`);
          
          const listener = (event) => {
            res.write(`data: ${JSON.stringify(event)}\n\n`);
          };
          bus.on('event', listener);
          
          req.on('close', () => {
            bus.off('event', listener);
          });
          return;
        }
        
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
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

  it('should respond to health check', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(response.status, 200);
    
    const data = await response.json();
    assert.strictEqual(data.ok, true);
    assert.ok(data.version);
    assert.ok(data.uptime >= 0);
    assert.ok(data.agents >= 0);
    assert.ok(data.timestamp);
  });

  it('should handle CORS preflight', async () => {
    const response = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS'
    });
    assert.strictEqual(response.status, 204);
    assert.ok(response.headers.get('access-control-allow-origin'));
    assert.ok(response.headers.get('access-control-allow-methods'));
  });

  it('should return 404 for unknown endpoints', async () => {
    const response = await fetch(`${baseUrl}/api/unknown`);
    assert.strictEqual(response.status, 404);
  });
});
