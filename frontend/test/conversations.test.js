/**
 * @fileoverview Unit tests for NEBULA STATION Conversations UI.
 * @license MIT
 * Copyright (c) 2026 NEBULA STATION
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { bus } from '../app/bus.js';

// --- minimal DOM mock so ConversationManager can construct its panel ---

function createMockDocument() {
  const container = makeEl('ui');
  const panel = makeEl('conversations-panel');
  const listView = makeEl('conversations-list-view');
  const activeView = makeEl('conversations-active');
  const listEl = makeEl('conversations-list');
  const emptyEl = makeEl('conversations-empty');
  const countEl = makeEl('conversations-count');
  const msgEl = makeEl('conversations-msg');
  const messagesEl = makeEl('conversations-messages');
  const formEl = makeEl('conversations-form');
  const inputEl = makeEl('conversations-input');
  inputEl.value = '';
  const sendEl = makeEl('conversations-send');
  const addEl = makeEl('conversations-add');
  const refreshEl = makeEl('conversations-refresh');
  const backEl = makeEl('conversations-back');
  const titleEl = makeEl('conversations-active-title');
  const delegationEl = makeEl('conversations-delegation');

  const selectorMap = {
    '#conversations-panel': panel, '#conversations-list-view': listView, '#conversations-active': activeView,
    '#conversations-list': listEl, '#conversations-empty': emptyEl, '#conversations-count': countEl,
    '#conversations-msg': msgEl, '#conversations-messages': messagesEl,
    '#conversations-active-title': titleEl, '#conversations-delegation': delegationEl,
    '#conversations-add': addEl, '#conversations-refresh': refreshEl, '#conversations-back': backEl,
    '#conversations-form': formEl, '#conversations-input': inputEl, '#conversations-send': sendEl
  };

  function makeEl(id) {
    const el = {
      id, _children: [], _html: '', _style: {}, _attrs: {}, _listeners: new Map(),
      _value: '', tagName: 'DIV', className: '', style: {}, textContent: '',
      value: '', dataset: {}, disabled: false,
      classList: { add() {}, remove() {}, contains() { return false; } },
      appendChild(child) { this._children.push(child); return child; },
      querySelector(sel) { return selectorMap[sel] || null; },
      querySelectorAll() { return []; },
      addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, new Set());
        this._listeners.get(type).add(fn);
      },
      setAttribute() {},
      removeAttribute() {},
      reset() {},
      scrollIntoView() {}
    };
    el.style = el;
    el.style.display = el.style.display || '';
    Object.defineProperty(el, 'innerHTML', {
      get() { return el._html; },
      set(v) { el._html = v; el._children = []; },
      configurable: true
    });
    return el;
  }

  const doc = {
    getElementById(id) {
      const byId = new Map([
        ['ui', container], ['conversations-panel', panel], ['conversations-list', listEl],
        ['conversations-empty', emptyEl], ['conversations-count', countEl], ['conversations-msg', msgEl],
        ['conversations-messages', messagesEl], ['conversations-form', formEl],
        ['conversations-input', inputEl], ['conversations-send', sendEl],
        ['conversations-add', addEl], ['conversations-refresh', refreshEl], ['conversations-back', backEl],
        ['conversations-list-view', listView], ['conversations-active', activeView],
        ['conversations-active-title', titleEl], ['conversations-delegation', delegationEl]
      ]);
      return byId.get(id) || null;
    },
    createElement() { return makeEl('el'); },
    body: makeEl('body')
  };
  return { doc, container, panel, listEl, emptyEl, countEl, msgEl, messagesEl, formEl, inputEl, sendEl, addEl, activeView, listView, titleEl, delegationEl, selectorMap };
}

function messageRow(id, text, actor, kind = 'user', timestamp = Date.now()) {
  return { id, kind, content: { text, actor }, timestamp };
}

describe('ConversationManager exports', () => {
  it('exports ConversationManager and conversation types', async () => {
    const mod = await import('../app/conversations.js');
    assert.ok(mod.ConversationManager);
    assert.ok(Array.isArray(mod.CONVERSATION_TYPES));
    assert.ok(mod.CONVERSATION_TYPES.includes('agent'));
    assert.ok(mod.CONVERSATION_TYPES.includes('task'));
    assert.ok(mod.CONVERSATION_TYPES.includes('delegation'));
  });
});

describe('ConversationManager', () => {
  let realDocument, realFetch, realPrompt;
  let dom, fetchCalls, fetchHandlers;
  let opened, sent, created, delegationStarted;

  beforeEach(() => {
    realDocument = globalThis.document;
    realFetch = globalThis.fetch;
    realPrompt = globalThis.prompt;
    dom = createMockDocument();
    globalThis.document = dom.doc;

    opened = null; sent = null; created = null; delegationStarted = null;
    bus.on('conversation.opened', (e) => { opened = e; });
    bus.on('message.sent', (e) => { sent = e; });
    bus.on('conversation.created', (e) => { created = e; });
    bus.on('delegation.started', (e) => { delegationStarted = e; });

    fetchCalls = [];
    fetchHandlers = new Map();
    globalThis.fetch = async (url, opts) => {
      opts = opts || {};
      fetchCalls.push({ url: String(url), opts });
      const handler = fetchHandlers.get(String(url));
      if (handler) return handler(opts);
      const u = String(url);
      if (u.includes('/api/conversations')) {
        const isMessages = /\/messages$/.test(u);
        if (opts.method === 'POST' && isMessages) {
          return new Response(JSON.stringify({
            conversation: { id: 'conv-1', type: 'agent', title: 'Agent chat', agentId: 'agent-ultrod', messageCount: 1, updatedAt: Date.now() },
            message: { id: 'msg-1', kind: 'user', content: { text: 'hi', actor: 'owner' }, timestamp: Date.now() }
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (opts.method === 'POST') {
          return new Response(JSON.stringify({
            conversation: { id: 'conv-new', type: 'agent', title: 'My thread', agentId: null, messageCount: 0, updatedAt: Date.now() }
          }), { status: 201, headers: { 'Content-Type': 'application/json' } });
        }
        if (/\/api\/conversations\/[^/]+$/.test(u) && !isMessages) {
          return new Response(JSON.stringify({
            conversation: { id: 'conv-1', type: 'agent', title: 'Agent chat', agentId: 'agent-ultrod', messageCount: 1, participants: [], updatedAt: Date.now() },
            messages: [messageRow('msg-0', 'hello there', 'agent-ultrod')]
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ conversations: [] }), {
          status: 200, headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ error: 'not handled' }), { status: 404 });
    };
  });

  afterEach(() => {
    globalThis.document = realDocument;
    globalThis.fetch = realFetch;
    globalThis.prompt = realPrompt;
    bus.removeAllListeners();
  });

  const importManager = async () => {
    const mod = await import('../app/conversations.js');
    return new mod.ConversationManager({ containerId: 'ui' });
  };

  it('constructs and appends panel to container', async () => {
    const mgr = await importManager();
    assert.ok(mgr.el);
    assert.strictEqual(mgr.el.id, 'conversations-panel');
    assert.ok(mgr.container);
    assert.strictEqual(mgr.conversations.length, 0);
    assert.strictEqual(mgr.activeId, null);
  });

  it('toggle shows and hides the panel', async () => {
    const mgr = await importManager();
    mgr.el.style.display = 'none';
    mgr.toggle();
    assert.strictEqual(mgr.el.style.display, 'block');
    mgr.toggle();
    assert.strictEqual(mgr.el.style.display, 'none');
  });

  it('fetchConversations renders the conversation list', async () => {
    fetchHandlers.set('http://localhost:8787/api/conversations?', () => new Response(JSON.stringify({
      conversations: [
        { id: 'c1', type: 'agent', title: 'Agent chat', agentId: 'agent-ultrod', messageCount: 2, updatedAt: Date.now() },
        { id: 'c2', type: 'delegation', title: 'ULTROD → NOVA', participants: ['agent-ultrod', 'agent-nova'], messageCount: 5, updatedAt: Date.now() }
      ]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const mgr = await importManager();
    await mgr.fetchConversations();
    assert.strictEqual(mgr.conversations.length, 2);
    assert.strictEqual(dom.listEl._children.length, 2);
    assert.strictEqual(dom.countEl.textContent, '2 conversations');
  });

  it('openConversation loads messages, shows active view and emits conversation.opened', async () => {
    fetchHandlers.set('http://localhost:8787/api/conversations?', () => new Response(JSON.stringify({
      conversations: [{ id: 'conv-1', type: 'agent', title: 'Agent chat', agentId: 'agent-ultrod', messageCount: 1, updatedAt: Date.now() }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const mgr = await importManager();
    await mgr.fetchConversations();
    await mgr.openConversation('conv-1');
    assert.strictEqual(mgr.activeId, 'conv-1');
    assert.strictEqual(mgr.messages.length, 1);
    assert.strictEqual(mgr.messages[0].content.text, 'hello there');
    assert.strictEqual(dom.activeView.style.display, 'flex');
    assert.strictEqual(dom.listView.style.display, 'none');
    assert.ok(opened);
    assert.strictEqual(opened.detail.conversation.id, 'conv-1');
  });

  it('sendMessage posts the message and emits message.sent', async () => {
    const mgr = await importManager();
    mgr.activeId = 'conv-1';
    await mgr.sendMessage('hello world');
    const call = fetchCalls.find((c) => c.url.includes('/messages'));
    assert.ok(call);
    assert.strictEqual(call.opts.method, 'POST');
    const body = JSON.parse(call.opts.body);
    assert.strictEqual(body.text, 'hello world');
    assert.strictEqual(body.actor, 'owner');
    assert.ok(sent);
    // The stored message is the server's echo of what was sent.
    assert.ok(sent.detail.message.id);
    assert.strictEqual(mgr.messages.length, 1);
    assert.strictEqual(mgr.messages[0].id, 'msg-1');
  });

  it('the SSE echo of a sent message is deduplicated', async () => {
    const mgr = await importManager();
    mgr.activeId = 'conv-1';
    await mgr.sendMessage('dedupe me');
    assert.strictEqual(mgr.messages.length, 1);
    // Echo arrives via SSE (shared bus) for the same message id.
    bus.emit('message.sent', {
      conversation: { id: 'conv-1', type: 'agent', title: 'Agent chat' },
      message: messageRow('msg-1', 'dedupe me', 'owner')
    });
    assert.strictEqual(mgr.messages.length, 1);
  });

  it('incoming message on a non-active conversation marks unread and refreshes the list', async () => {
    fetchHandlers.set('http://localhost:8787/api/conversations?', () => new Response(JSON.stringify({
      conversations: [{ id: 'c1', type: 'task', title: 'Task chat', taskId: 'task-1', messageCount: 0, updatedAt: Date.now() }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const mgr = await importManager();
    assert.strictEqual(mgr._unread.get('c1') || 0, 0);

    bus.emit('message.sent', {
      conversation: { id: 'c1', type: 'task', title: 'Task chat', messageCount: 1, updatedAt: Date.now() },
      message: messageRow('msg-2', 'incoming', 'agent-nova')
    });
    assert.strictEqual(mgr._unread.get('c1'), 1);
    assert.strictEqual(mgr.conversations.find((c) => c.id === 'c1').messageCount, 1);
  });

  it('conversation.created inserts a new conversation into the list', async () => {
    const mgr = await importManager();
    bus.emit('conversation.created', {
      conversation: { id: 'c9', type: 'delegation', title: 'Delegation thread', participants: ['agent-ultrod', 'agent-forge'], messageCount: 0, updatedAt: Date.now() }
    });
    assert.strictEqual(mgr.conversations.length, 1);
    assert.strictEqual(dom.listEl._children.length, 1);
    assert.ok(created);
    assert.strictEqual(created.detail.conversation.id, 'c9');
  });

  it('create conversation via UI (prompt + fetch) emits conversation.created', async () => {
    const prompts = ['My thread', 'agent'];
    globalThis.prompt = () => prompts.shift();
    const mgr = await importManager();
    // Simulate clicking the + Conversation button.
    const clicks = dom.addEl._listeners.get('click');
    assert.ok(clicks);
    for (const fn of clicks) fn({ preventDefault() {} });
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(created);
    assert.strictEqual(created.detail.conversation.id, 'conv-new');
    assert.strictEqual(created.detail.conversation.title, 'My thread');
  });

  it('delegation.started notifies and re-renders', async () => {
    const mgr = await importManager();
    bus.emit('delegation.started', {
      conversation: { id: 'conv-1', type: 'delegation', title: 'Chain', participants: ['agent-ultrod', 'agent-nova'] },
      delegation: { from: 'agent-ultrod', to: 'agent-nova', at: Date.now() }
    });
    assert.ok(delegationStarted);
    assert.strictEqual(delegationStarted.detail.delegation.from, 'agent-ultrod');
    assert.strictEqual(delegationStarted.detail.delegation.to, 'agent-nova');
  });
});
