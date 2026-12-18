/**
 * @fileoverview Capability Resolution tests
 * @license MIT
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { CAP_REGISTRY, getGrantsForObject } from '../../capability/registry.js';
import { resolveTools, canUse, createCapGate, attenuate } from '../../capability/resolve.js';

describe('Capability System', () => {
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
  
  it('should have all required object types', () => {
    const required = ['computer', 'notebook', 'cabinet', 'dish', 'workbench', 'orchestrator', 'builder', 'stationreader', 'studio', 'jukebox'];
    for (const obj of required) {
      assert.ok(obj in CAP_REGISTRY, `Missing object type: ${obj}`);
    }
  });
  
  it('should expand wildcard grants', () => {
    const grants = getGrantsForObject('orchestrator', allTools);
    const toolNames = grants.map(g => g.tool);
    
    assert.ok(toolNames.includes('team.dispatch'));
    assert.ok(toolNames.includes('team.spawn'));
    assert.ok(toolNames.includes('team.summon'));
    assert.ok(toolNames.includes('routine.list')); // from routine.*
    assert.ok(toolNames.includes('session.list')); // from session.*
  });
  
  it('should resolve tools from station layout', () => {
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
  
  it('should enforce compute gate', () => {
    const station = {
      rooms: [{ id: 'room-1', objects: ['cabinet'] }], // No computer
      agentPositions: { 'agent-1': 'room-1' }
    };
    
    const resolved = resolveTools('agent-1', station, { CAP_REGISTRY }, { allTools, requireCompute: true });
    
    assert.strictEqual(resolved.hasCompute, false);
    assert.strictEqual(resolved.allowed.length, 0);
  });
});
