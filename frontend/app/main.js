/*
 * NEBULA STATION — app/main.js
 * Frontend entry point. Initialises U.bus, the WorldModel, the procedural
 * station bake, the Canvas 2D + WebGL CRT renderer, agents, conveyors and
 * UI, then connects the SSE sidecar stream.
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

import { bus } from './bus.js';
import { createDefaultWorldModel } from './worldmodel.js';
import { StationBake } from './stationbake.js';
import { createWorld } from './world.js';
import { Agents } from './agents.js';
import { Conveyors } from './conveyors.js';
import { UI } from './ui.js';
import { ProviderManager } from './providers.js';
import { MemoryExplorer } from './memory.js';
import { DeliverableManager } from './deliverables.js';
import { AgentManager } from './agent-management.js';
import { ConversationManager } from './conversations.js';
import { TaskManager } from './tasks.js';
import { DepartmentManager } from './departments.js';
import { ApprovalQueue } from './approvals.js';
import { NotificationsCenter } from './notifications.js';
import { SettingsManager } from './settings.js';
import { CommandCenter } from './command-center.js';
import { connect } from './events.js';

const SSE_URL = 'http://localhost:8787/api/events';

/** Bootstrap the NEBULA STATION frontend. */
async function main() {
  const display = document.getElementById('station');
  if (!display) throw new Error('main: #station canvas not found');

  // Offscreen Canvas 2D buffer; the WebGL CRT presents it.
  const buffer = document.createElement('canvas');

  // 1. World model (rooms, objects, doors, agents, capabilities).
  const model = createDefaultWorldModel();

  // 2. Procedural station bake: model -> spatial layout.
  const bake = new StationBake(model);
  const layout = bake.bake();

  // 3. Renderer: Canvas 2D + WebGL CRT warp.
  const world = createWorld({
    displayCanvas: display,
    bufferCanvas: buffer,
    layout,
    reducedMotion: false, // honoured via prefers-reduced-motion inside World
  });

  // 4. UI overlay.
  const ui = new UI({});
  ui.setAgentCount(model.agents.size);
  ui.setSse(false);
  ui.setStatus('idle');

  // 4b. Provider management panel (add/edit/test providers, model catalog, health).
  const providers = new ProviderManager({});

  // 4c. Memory Explorer panel (browse, search, filter memories by agent/scope).
  const memory = new MemoryExplorer({});

  // 4d. OUTBOX panel (browse business deliverables: listing, proposal, code, design).
  const outbox = new DeliverableManager({});

  // 4e. Agent Management panel (list, create, configure, inspect, delete agents).
  const agentManagement = new AgentManager({});

  // 4f. Conversations panel (per-agent, per-task, delegation threads; real-time chat).
  const conversations = new ConversationManager({});

  // 4g. Task Management panel (queue, history, drill-down with transcript).
  const tasks = new TaskManager({});

  // 4h. Department Management panel (edit station map, place objects, grants update).
  const departments = new DepartmentManager({ model });

  // 4i. Approvals Queue panel (pending consent cards, history, grant policies).
  const approvals = new ApprovalQueue({});

  // 4j. Notifications Center panel (system + channel notifications, dismissible).
  const notifications = new NotificationsCenter({});

  // 4k. System Settings panel (security, autonomy, backup/restore).
  const settings = new SettingsManager({});

  // 4l. Command Center dashboard (home view) — unified view aggregating live
  // sidecar state: agents, costs, revenue, tasks, health. Opens by default as
  // the home view; the topbar button toggles it.
  const commandCenter = new CommandCenter({});

  // Reflect provider changes in the topbar status briefly.
  bus.on('provider.notify', (e) => { if (e.detail?.kind === 'ok') ui.notify(`provider: ${e.detail.message}`); });

  // Topbar nav: open/close the Memory Explorer panel.
  const navMemory = document.getElementById('nav-memory');
  if (navMemory) {
    navMemory.addEventListener('click', () => { memory.toggle(); });
    bus.on('memory.list.changed', () => {
      // brief status flash when a search completes
    });
    bus.on('memory.written', (e) => { ui.notify(`memory written: ${e.detail.memory?.title || '(untitled)'}`); });
    bus.on('memory.error', (e) => { ui.setStatus('error'); ui.notify(`memory: ${e.detail.error || 'error'}`); });
  }

  // Topbar nav: open/close the OUTBOX deliverables panel.
  const navOutbox = document.getElementById('nav-outbox');
  if (navOutbox) {
    navOutbox.addEventListener('click', () => { outbox.toggle(); });
    bus.on('deliverable.list.fetched', (e) => {
      // brief status flash when a search completes
    });
    bus.on('deliverable.viewed', (e) => { ui.notify(`outbox: ${e.detail.deliverable?.title || '(untitled)'}`); });
    bus.on('deliverable.error', (e) => { ui.setStatus('error'); ui.notify(`outbox: ${e.detail.error || 'error'}`); });
   }

   // Topbar nav: open/close the Agent Management panel.
   const navAgents = document.getElementById('nav-agents');
   if (navAgents) {
    navAgents.addEventListener('click', () => { agentManagement.toggle(); });
    bus.on('agent.created', (e) => { ui.notify(`agent created: ${e.detail.agent?.name}`); });
    bus.on('agent.updated', (e) => { ui.notify(`agent configured: ${e.detail.agent?.name}`); });
    bus.on('agent.deleted', (e) => { ui.notify(`agent deleted: ${e.detail.agent?.name}`); });
    bus.on('agent.selected', (e) => { if (e.detail.agent) ui.notify(`agent: ${e.detail.agent.name}`); });
    bus.on('profile.saved', (e) => { ui.notify(`profile saved: ${e.detail.agent?.name}`); });
    bus.on('profile.error', (e) => { ui.setStatus('error'); ui.notify(`profile: ${e.detail.error || 'error'}`); });
   }

   // Topbar nav: open/close the Conversations panel.
   const navConversations = document.getElementById('nav-conversations');
   if (navConversations) {
    navConversations.addEventListener('click', () => { conversations.toggle(); });
    bus.on('message.sent', (e) => { ui.notify(`message sent: ${e.detail.message?.content?.text || ''}`); });
    bus.on('delegation.started', (e) => {
    const d = e.detail.delegation || {};
    ui.notify(`delegation: ${d.from} → ${d.to}`);
    });
   }

   // Topbar nav: open/close the Task Management panel.
   const navTasks = document.getElementById('nav-tasks');
   if (navTasks) {
   navTasks.addEventListener('click', () => { tasks.toggle(); });
   bus.on('task.selected', (e) => { if (e.detail.task) ui.notify(`task: ${e.detail.task.workflowName || e.detail.task.id}`); });
   bus.on('task.error', (e) => { ui.setStatus('error'); ui.notify(`task: ${e.detail.error || 'error'}`); });
   }

   // Topbar nav: open/close the Department Management panel.
   const navDepartments = document.getElementById('nav-departments');
   if (navDepartments) {
   navDepartments.addEventListener('click', () => { departments.toggle(); });
   bus.on('department.selected', (e) => { if (e.detail.department) ui.notify(`department: ${e.detail.department.name}`); });
   bus.on('object.placed', (e) => { ui.notify(`object placed: ${e.detail.objectType} in ${e.detail.department?.name || e.detail.departmentId}`); });
   bus.on('grant.updated', (e) => { ui.notify(`grant ${e.detail.action}: ${e.detail.objectType} in ${e.detail.department?.name || e.detail.departmentId}`); });
   }

   // Topbar nav: open/close the Approvals Queue panel.
   const navApprovals = document.getElementById('nav-approvals');
   if (navApprovals) {
   navApprovals.addEventListener('click', () => { approvals.toggle(); });
   bus.on('approval.pending', (e) => { if (e.detail?.approval) ui.notify(`approval pending: ${e.detail.approval.capability}:${e.detail.approval.scope}`); });
   bus.on('approval.approved', (e) => { ui.notify(`approval approved: ${e.detail?.approval?.capability}:${e.detail?.approval?.scope}`); });
   bus.on('approval.rejected', (e) => { ui.notify(`approval rejected: ${e.detail?.approval?.capability}:${e.detail?.approval?.scope}`); });
   bus.on('grant.updated', (e) => { ui.notify(`grant ${e.detail.action}: ${e.detail.capability}:${e.detail.scope}`); });
   }

   // Topbar nav: open/close the Notifications Center panel.
   const navNotifications = document.getElementById('nav-notifications');
   if (navNotifications) {
   navNotifications.addEventListener('click', () => { notifications.toggle(); });
   bus.on('notification.created', (e) => {
    const n = e.detail?.notification;
    if (n) ui.notify(`notification: ${n.title}`);
   });
   bus.on('notification.dismissed', (e) => {
    const n = e.detail?.notification;
    if (n) ui.notify(`dismissed: ${n.title}`);
   });
  }

  // Topbar nav: open/close the System Settings panel.
  const navSettings = document.getElementById('nav-settings');
  if (navSettings) {
   navSettings.addEventListener('click', () => { settings.toggle(); });
   bus.on('settings.error', (e) => { ui.setStatus('error'); ui.notify(`settings: ${e.detail.error || 'error'}`); });
   bus.on('backup.started', () => { ui.notify('backup started'); });
   bus.on('backup.completed', () => { ui.notify('backup completed'); });
   bus.on('restore.started', () => { ui.notify('restore started'); });
   bus.on('restore.completed', () => { ui.notify('restore completed'); });
  }

  // Topbar nav: open/close the Provider Management panel.
  const navProviders = document.getElementById('nav-providers');
  if (navProviders) {
   navProviders.addEventListener('click', () => { providers.toggle(); });
  }

  // Topbar nav: open/close the Command Center dashboard (home view).
  const navCommandCenter = document.getElementById('nav-command-center');
  if (navCommandCenter) {
   navCommandCenter.addEventListener('click', () => { commandCenter.toggle(); });
   bus.on('command-center.refreshed', () => {
     // keep the topbar status in sync with the board's health
   });
   bus.on('command-center.error', (e) => { ui.notify(`command center: ${e.detail.error || 'error'}`); });
  }

 // 5. Agents (animation driven by runtime events).
  const agents = new Agents({ bus, world, model, ui });
  agents.assignDesks();

  // 6. Conveyors (work items source -> belt -> bay).
  const conveyors = new Conveyors({ bus, world, model, ui });
  conveyors.rebuild(layout);

  // 7. Wire U.bus listeners (SSE -> station animation).
  bus.on('sse.connected', () => ui.setSse(true));
  bus.on('sse.disconnected', () => ui.setSse(false));

  // Reflect agent roster changes in the UI.
  bus.on('agent.run.start', () => ui.setAgentCount(model.agents.size));
  bus.on('agent.run.end', () => ui.setAgentCount(model.agents.size));

  // Station-wide status flashes.
  bus.on('system.error', (e) => { ui.setStatus('error'); ui.notify('system error'); });
  bus.on('system.shutdown', () => { ui.setStatus('offline'); });

  // 8. Connect SSE sidecar stream.
  const sse = connect(SSE_URL, bus, {
    onConnect: () => { ui.setStatus('online'); },
    onDisconnect: () => { ui.setStatus('offline'); ui.notify('SSE disconnected'); },
    onError: (err) => { console.warn('[NEBULA STATION] SSE error:', err); },
  });

  // Expose for console debugging.
  window.__NEBULA__ = { bus, model, world, agents, conveyors, ui, sse, layout, providers, memory, outbox, agentManagement, conversations, tasks, departments, approvals, notifications, settings, commandCenter };

  // 9. Start render loop.
  world.start();

  console.log('[NEBULA STATION] Frontend online —', model.agents.size, 'agents,', layout.rooms.length, 'rooms');
}

main().catch((err) => {
  console.error('[NEBULA STATION] Failed to boot:', err);
  const uiEl = document.getElementById('ui');
  if (uiEl) uiEl.innerHTML = '<div style="color:#ef4444;padding:12px;font-family:monospace">Failed to boot: ' + err.message + '</div>';
});
