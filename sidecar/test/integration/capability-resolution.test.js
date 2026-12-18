/**
 * @fileoverview Capability Resolution from Station Layout Integration Tests
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import { CAP_REGISTRY, getGrantsForObject } from '../../capability/registry.js';
import { resolveTools, canUse, createCapGate, attenuate } from '../../capability/resolve.js';

describe('Capability Resolution from Station Layout Integration', () => {
  const allTools = [
    'fs.read', 'fs.write', 'fs.list', 'fs.search',
    'web_search', 'web_fetch', 'web_request',
    'notebook.write', 'notebook.read', 'recall_conversation',
    'team.dispatch', 'team.spawn', 'team.summon', 'team.subagents',
    'team.steer', 'routine.list', 'session.list', 'task.list', 'loop.list', 'station.status', 'station.map', 'station.plan', 'station.build',
    'code.run', 'todo', 'deliverable_note',
    'image_generate', 'image_analyze',
    'quest.update', 'tool.search', 'station.inspect', 'manual.read', 'station.show', 'routine.notepad',
    'shell.exec', 'shell.bg.write', 'shell.bg.read', 'terminal.list', 'verify.run',
    'connectors.list', 'keys.save', 'browser.navigate', 'browser.snapshot',
    'computer.screenshot', 'computer.click',
    'desktop.window_list',
    'skill.write', 'skill.list',
    'voice_generate', 'resolve_image', 'resolve_audio',
    'spotify_search', 'spotify_now_playing', 'spotify_playlists', 'spotify_play', 'spotify_pause', 'spotify_next', 'spotify_prev', 'spotify_queue',
    'apps.list', 'apps.launch'
  ];

  before(() => {
    // Reset any global state if needed
  });

  it('should have all required object types in registry', () => {
    const required = ['computer', 'notebook', 'cabinet', 'dish', 'workbench', 'orchestrator', 'builder', 'stationreader', 'studio', 'jukebox'];
    for (const obj of required) {
      assert.ok(obj in CAP_REGISTRY, `Missing object type: ${obj}`);
    }
  });

  it('should resolve tools from station layout with computer', () => {
    const station = {
      rooms: [
        { id: 'room-1', name: 'Office', objects: ['computer', 'cabinet', 'notebook'] },
        { id: 'room-2', name: 'Lab', objects: ['workbench'] }
      ],
      agentPositions: { 'agent-1': 'room-1' }
    };
    
    const resolved = resolveTools('agent-1', station, { CAP_REGISTRY }, { allTools });
    
    assert.ok(resolved.allowed.includes('fs.read'));
    assert.ok(resolved.allowed.includes('fs.write'));
    assert.ok(resolved.allowed.includes('notebook.write'));
    assert.ok(resolved.allowed.includes('code.run'));
    assert.strictEqual(resolved.hasCompute, true);
  });

  it('should resolve tools from station layout without computer', () => {
    const station = {
      rooms: [
        { id: 'room-1', name: 'Office', objects: ['cabinet', 'notebook'] }
      ],
      agentPositions: { 'agent-1': 'room-1' }
    };
    
    const resolved = resolveTools('agent-1', station, { CAP_REGISTRY }, { allTools });
    
    assert.ok(resolved.allowed.includes('fs.read'));
    assert.ok(resolved.allowed.includes('fs.write'));
    assert.ok(resolved.allowed.includes('notebook.write'));
    assert.ok(!resolved.allowed.includes('code.run'));
    assert.strictEqual(resolved.hasCompute, false);
  });

  it('should respect disabled caps (TOOLSETS kill-switch)', () => {
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'agent-1': 'room-1' }
    };
    
    const resolved = resolveTools('agent-1', station, { CAP_REGISTRY }, { 
      allTools, 
      disabledCaps: ['cabinet'] 
    });
    
    assert.ok(!resolved.allowed.includes('fs.read'));
    assert.ok(!resolved.allowed.includes('fs.write'));
    assert.ok(resolved.disabledByUser.includes('cabinet'));
  });

  it('should create capability gate function', () => {
    const station = {
      rooms: [{ id: 'room-1', objects: ['cabinet'] }],
      agentPositions: { 'agent-1': 'room-1' }
    };
    
    const resolved = resolveTools('agent-1', station, { CAP_REGISTRY }, { allTools });
    const canUse = createCapGate(resolved);
    
    assert.strictEqual(canUse('cabinet', 'read'), true);
    assert.strictEqual(canUse('cabinet', 'write'), true);
    assert.strictEqual(canUse('dish:web', 'execute'), false);
  });

  it('should attenuate grants for workers', () => {
    const station = {
      rooms: [{ id: 'room-1', objects: ['orchestrator', 'cabinet', 'dish'] }],
      agentPositions: { 'lead-1': 'room-1' }
    };
    
    const leadResolved = resolveTools('lead-1', station, { CAP_REGISTRY }, { allTools });
    const workerResolved = attenuate(leadResolved, ['fs.read', 'web_search']);
    
    assert.ok(workerResolved.allowed.includes('fs.read'));
    assert.ok(workerResolved.allowed.includes('web_search'));
    assert.ok(!workerResolved.allowed.includes('team.dispatch'));
    assert.ok(!workerResolved.allowed.includes('fs.write'));
  });

  it('should enforce compute gate when required', () => {
    const station = {
      rooms: [{ id: 'room-1', objects: ['cabinet'] }], // No computer
      agentPositions: { 'agent-1': 'room-1' }
    };
    
    const resolved = resolveTools('agent-1', station, { CAP_REGISTRY }, { allTools, requireCompute: true });
    
    assert.strictEqual(resolved.hasCompute, false);
    assert.strictEqual(resolved.allowed.length, 0);
  });

  it('should handle multiple agents in different rooms', () => {
    const station = {
      rooms: [
        { id: 'room-1', name: 'Office', objects: ['computer', 'cabinet'] },
        { id: 'room-2', name: 'Lab', objects: ['workbench', 'dish'] },
        { id: 'room-3', name: 'Studio', objects: ['studio', 'jukebox'] }
      ],
      agentPositions: { 
        'agent-office': 'room-1',
        'agent-lab': 'room-2',
        'agent-studio': 'room-3'
      }
    };
    
    const officeResolved = resolveTools('agent-office', station, { CAP_REGISTRY }, { allTools });
    const labResolved = resolveTools('agent-lab', station, { CAP_REGISTRY }, { allTools });
    const studioResolved = resolveTools('agent-studio', station, { CAP_REGISTRY }, { allTools });
    
    // Office has computer + cabinet
    assert.strictEqual(officeResolved.hasCompute, true);
    assert.ok(officeResolved.allowed.includes('fs.read'));
    assert.ok(officeResolved.allowed.includes('code.run'));
    
    // Lab has workbench + dish (web)
    assert.strictEqual(labResolved.hasCompute, false);
    assert.ok(labResolved.allowed.includes('web_search'));
    
    // Studio has studio + jukebox
    assert.strictEqual(studioResolved.hasCompute, false);
    assert.ok(studioResolved.allowed.includes('image_generate'));
  });

  it('should handle agent in room with orchestrator', () => {
    const station = {
      rooms: [{ id: 'room-1', objects: ['orchestrator', 'computer', 'cabinet', 'dish'] }],
      agentPositions: { 'lead-agent': 'room-1' }
    };
    
    const resolved = resolveTools('lead-agent', station, { CAP_REGISTRY }, { allTools });
    
    // Orchestrator gets team tools
    assert.ok(resolved.allowed.includes('team.dispatch'));
    assert.ok(resolved.allowed.includes('team.spawn'));
    assert.ok(resolved.allowed.includes('team.summon'));
    assert.ok(resolved.allowed.includes('routine.list'));
    assert.ok(resolved.allowed.includes('session.list'));
  });

  it('should return empty allowed for agent not in station', () => {
    const station = {
      rooms: [{ id: 'room-1', objects: ['computer', 'cabinet'] }],
      agentPositions: { 'other-agent': 'room-1' }
    };
    
    const resolved = resolveTools('missing-agent', station, { CAP_REGISTRY }, { allTools });
    
    assert.strictEqual(resolved.allowed.length, 0);
    assert.strictEqual(resolved.hasCompute, false);
  });

  it('should expand wildcard grants correctly', () => {
    const grants = getGrantsForObject('orchestrator', allTools);
    const toolNames = grants.map(g => g.tool);
    
    assert.ok(toolNames.includes('team.dispatch'));
    assert.ok(toolNames.includes('team.spawn'));
    assert.ok(toolNames.includes('team.summon'));
    assert.ok(toolNames.includes('routine.list'));
    assert.ok(toolNames.includes('session.list'));
    assert.ok(toolNames.includes('task.list'));
  });
});
