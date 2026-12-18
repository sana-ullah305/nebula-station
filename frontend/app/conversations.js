/*
 * NEBULA STATION — app/conversations.js
 * Conversations UI: per-agent, per-task and delegation threads with a
 * real-time chat view. Messages are real application state sent through the
 * sidecar API (POST /api/conversations/:id/messages); new messages arrive
 * on the shared U.bus via the SSE sidecar stream (message.sent,
 * conversation.created, delegation.started).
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
 * all copies or substantial portions of the Software.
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

const API_BASE = 'http://localhost:8787';

/** Conversation types supported by the sidecar conversation API (T039). */
export const CONVERSATION_TYPES = ['agent', 'task', 'delegation'];

const TYPE_LABELS = {
  agent: 'Agent',
  task: 'Task',
  delegation: 'Delegation'
};

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatTime(timestamp) {
  if (!timestamp) return '';
  return new Date(Number(timestamp)).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  });
}

/**
 * ConversationManager — owns the Conversations panel.
 *
 * Lists conversations (agent / task / delegation threads), opens a thread
 * to show its messages, and provides a message input to send messages. Every
 * message is persisted by the sidecar; incoming messages arrive in real time
 * over the SSE sidecar stream and are dispatched onto U.bus as message.sent,
 * conversation.created and delegation.started, which this panel subscribes to.
 */
export class ConversationManager {
  constructor({ containerId = 'ui', apiBase = API_BASE } = {}) {
    this.apiBase = apiBase;
    this.container = document.getElementById(containerId);
    this.conversations = [];
    this.activeId = null;
    this.messages = [];
    this._cursor = null;
    this._sending = false;
    this._lastSentId = null;   // dedupe the SSE echo of our own sent message
    this._unread = new Map();  // conversationId -> unread count

    this.el = this._createPanel();
    if (this.container) this.container.appendChild(this.el);

    this._bind();
    this._wireBus();
    this.fetchConversations(); // best effort; failures are surfaced in-panel
  }

  /* ---------------------------------------------------------------- public */

  /** Show/hide the panel. Refreshes the list when shown. */
  toggle() {
    const hidden = this.el.style.display === 'none';
    this.el.style.display = hidden ? 'block' : 'none';
    if (hidden) {
      this.activeId = null;
      this.messages = [];
      this._render();
    }
    return this;
  }

  /** Return the conversation record with the given id, or undefined. */
  getConversation(id) {
    return this.conversations.find((c) => c.id === id);
  }

  /** Fetch conversations from the sidecar and render the list view. */
  async fetchConversations() {
    const params = new URLSearchParams();
    try {
      const res = await fetch(`${this.apiBase}/api/conversations?${params}`);
      if (!res.ok) throw new Error(`Conversation list failed (${res.status})`);
      const data = await res.json();
      this.conversations = Array.isArray(data.conversations) ? data.conversations : [];
      this._render();
      this._notify(`Loaded ${this.conversations.length} conversation${this.conversations.length === 1 ? '' : 's'}`, 'ok');
    } catch (e) {
      this._notify(`Sidecar unreachable at ${this.apiBase}`, 'bad');
      console.warn('[NEBULA STATION] ConversationManager: failed to list conversations', e);
    }
  }

  /** Open a conversation: fetch its messages and show the active view. */
  async openConversation(id) {
    const conversation = this.getConversation(id);
    if (!conversation) return;
    this.activeId = id;
    this._unread.delete(id);
    try {
      const res = await fetch(`${this.apiBase}/api/conversations/${id}?limit=100`);
      if (!res.ok) throw new Error(`Conversation failed (${res.status})`);
      const data = await res.json();
      this.messages = Array.isArray(data.messages) ? data.messages : [];
      this._cursor = null;
    } catch (e) {
      this.messages = [];
      this._notify(`Failed to load conversation messages`, 'bad');
      console.warn('[NEBULA STATION] ConversationManager: failed to load conversation', e);
    }
    this._render();
    bus.emit('conversation.opened', { conversation });
  }

  /** Send a message in the active conversation (POST /api/conversations/:id/messages). */
  async sendMessage(text, { kind = 'user', actor = 'owner', delegation } = {}) {
    if (!this.activeId) throw new Error('No conversation open');
    if (!String(text).trim()) throw new Error('Message text is required');
    if (this._sending) return;

    const body = {
      actor,
      text: String(text).trim(),
      kind,
      ...(delegation ? { delegation } : {})
    };

    this._sending = true;
    this._setInputDisabled(true);
    try {
      const res = await fetch(`${this.apiBase}/api/conversations/${this.activeId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(`Send failed (${res.status})`);
      const data = await res.json();
      if (data.message && data.message.id) {
        // Remember our own message so the SSE echo can be deduplicated.
        this._lastSentId = data.message.id;
        this._applyMessage(data.message, data.conversation);
      }
      bus.emit('message.sent', { conversation: data.conversation, message: data.message });
    } catch (e) {
      this._notify(`Send failed: ${e.message}`, 'bad');
      console.warn('[NEBULA STATION] ConversationManager: failed to send message', e);
    } finally {
      this._sending = false;
      this._setInputDisabled(false);
    }
  }

  /* ---------------------------------------------------------------- bus wiring (real time) */

  _wireBus() {
    // A message was sent (by any client via the sidecar). SSE delivers it here.
    bus.on('message.sent', (e) => this._onMessageSent(e.detail));
    // A new conversation appeared (e.g. a delegation thread was created elsewhere).
    bus.on('conversation.created', (e) => this._onConversationCreated(e.detail));
    // A delegation hop happened inside a thread.
    bus.on('delegation.started', (e) => this._onDelegationStarted(e.detail));
  }

  _onMessageSent({ conversation, message }) {
    if (!conversation || !message) return;
    // Dedupe the echo of a message we just sent ourselves.
    if (message.id && message.id === this._lastSentId) {
      this._lastSentId = null;
      return;
    }
    const known = this.messages.find((m) => m.id === message.id);
    if (known) return;

    if (this.activeId && conversation.id === this.activeId) {
      this.messages.push(message);
      this._renderActiveMessages();
      this._notify(`New message in ${escapeHtml(conversation.title || '(untitled)')}`, 'ok');
    } else {
      // Conversation is not active: mark unread and refresh the list.
      this._unread.set(conversation.id, (this._unread.get(conversation.id) || 0) + 1);
      const knownConv = this.conversations.find((c) => c.id === conversation.id);
      if (knownConv) {
        knownConv.messageCount += 1;
        knownConv.updatedAt = conversation.updatedAt || Date.now();
      } else {
        this.conversations.unshift(conversation);
      }
      this.conversations.sort((a, b) => b.updatedAt - a.updatedAt);
      this._renderList();
    }
  }

  _onConversationCreated({ conversation }) {
    if (!conversation) return;
    const exists = this.conversations.find((c) => c.id === conversation.id);
    if (exists) return;
    this.conversations.unshift(conversation);
    this._renderList();
    this._notify(`New conversation: ${escapeHtml(conversation.title || '(untitled)')}`, 'ok');
  }

  _onDelegationStarted({ conversation, delegation }) {
    if (!conversation || !delegation) return;
    if (this.activeId === conversation.id) this._renderActiveMessages();
    else this._renderList();
    this._notify(`Delegation: ${escapeHtml(delegation.from)} → ${escapeHtml(delegation.to)}`, 'ok');
  }

  /* ---------------------------------------------------------------- rendering */

  _render() {
    if (this.activeId) this._renderActive();
    else this._renderList();
  }

  _renderList() {
    const list = this.el.querySelector('#conversations-list');
    const empty = this.el.querySelector('#conversations-empty');
    const count = this.el.querySelector('#conversations-count');
    if (!list) return;
    list.innerHTML = '';
    empty.style.display = 'none';

    const filtered = this.conversations.slice();
    count.textContent = `${filtered.length} conversation${filtered.length === 1 ? '' : 's'}`;

    for (const conversation of filtered) {
      const row = document.createElement('div');
      row.className = 'conv-row';
      row.dataset.id = conversation.id;
      if (this.activeId === conversation.id) row.classList.add('active');
      const unread = this._unread.get(conversation.id) || 0;
      const participants = Array.isArray(conversation.participants) ? conversation.participants : [];
      const who =
        conversation.agentId
          ? `with ${escapeHtml(conversation.agentId)}`
          : participants.length
            ? participants.join(', ')
            : '—';
      row.innerHTML = `
        <div class="conv-info">
          <div class="conv-title">${escapeHtml(conversation.title || '(untitled)')}</div>
          <div class="conv-meta">
            <span class="type-badge type-${escapeHtml(conversation.type || 'agent')}">${escapeHtml(TYPE_LABELS[conversation.type || 'agent'] || 'Agent')}</span>
            <span class="conv-with">${escapeHtml(who)}</span>
            <span class="conv-count">${conversation.messageCount || 0} message${conversation.messageCount === 1 ? '' : 's'}</span>
          </div>
        </div>
        <div class="conv-actions">
          ${unread ? `<span class="unread">${unread}</span>` : ''}
        </div>
      `;
      row.addEventListener('click', () => this.openConversation(conversation.id));
      list.appendChild(row);
    }

    if (filtered.length === 0) empty.style.display = 'block';
  }

  _renderActive() {
    const listView = this.el.querySelector('#conversations-list-view');
    const activeView = this.el.querySelector('#conversations-active');
    const titleEl = this.el.querySelector('#conversations-active-title');
    const conversation = this.getConversation(this.activeId);
    if (!conversation || !listView || !activeView) return;

    listView.style.display = 'none';
    activeView.style.display = 'flex';
    if (titleEl) titleEl.textContent = escapeHtml(conversation.title || '(untitled)');

    const delegationBanner = this.el.querySelector('#conversations-delegation');
    if (delegationBanner) {
      if (conversation.type === 'delegation' && Array.isArray(conversation.participants) && conversation.participants.length) {
        delegationBanner.style.display = 'block';
        delegationBanner.innerHTML = `Chain: ${conversation.participants.map((p) => escapeHtml(p)).join(' &#8594; ')}`;
      } else {
        delegationBanner.style.display = 'none';
      }
    }

    this._renderActiveMessages();
  }

  _renderActiveMessages() {
    const messagesEl = this.el.querySelector('#conversations-messages');
    if (!messagesEl) return;
    messagesEl.innerHTML = '';
    for (const message of this.messages) {
      messagesEl.appendChild(this._messageRow(message));
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  _messageRow(message) {
    const row = document.createElement('div');
    row.className = 'message-row';
    const content = message.content || {};
    const actor = content.actor || '(unknown)';
    const text = content.text !== undefined ? content.text : '';
    const delegation = content.delegation;
    const time = formatTime(message.timestamp);
    const isOwn = message.id && message.id === this._lastSentId;

    row.innerHTML = `
      <div class="message-from">${escapeHtml(actor)}${isOwn ? ' <span class="message-own">(you)</span>' : ''}</div>
      <div class="message-text">${escapeHtml(text)}</div>
      <div class="message-meta"><span class="message-time">${escapeHtml(time)}</span><span class="message-kind">[${escapeHtml(message.kind || 'user')}]</span></div>
    `;
    if (delegation) {
      const hop = document.createElement('div');
      hop.className = 'delegation-hop';
      hop.textContent = `delegated: ${escapeHtml(delegation.from)} &#8594; ${escapeHtml(delegation.to)}`;
      row.appendChild(hop);
    }
    return row;
  }

  _applyMessage(message, conversation) {
    if (!message) return;
    const known = this.messages.find((m) => m.id === message.id);
    if (known) return;
    this.messages.push(message);
    const conv = conversation || this.getConversation(this.activeId);
    if (conv) {
      conv.messageCount = (conv.messageCount || 0) + 1;
      conv.updatedAt = Date.now();
    }
    if (this.activeId && conv && conv.id === this.activeId) {
      this._renderActiveMessages();
    } else {
      this._unread.set(this.activeId || conv?.id, (this._unread.get(this.activeId || conv?.id) || 0) + 1);
      this._renderList();
    }
  }

  /* ---------------------------------------------------------------- elements */

  _createPanel() {
    const panel = document.createElement('div');
    panel.id = 'conversations-panel';
    panel.className = 'panel conversations-panel';
    panel.setAttribute('pointer-events', 'auto');
    panel.innerHTML = `
      <div class="panel-header">
        <div class="panel-title">Conversations</div>
        <div class="panel-actions">
          <button id="conversations-refresh" class="btn btn-sm" title="Refresh list">&#8634;</button>
          <button id="conversations-add" class="btn btn-primary">+ Conversation</button>
        </div>
      </div>
      <div id="conversations-msg" class="msg"></div>
      <div id="conversations-list-view">
        <div id="conversations-count" class="count"></div>
        <div id="conversations-empty" class="empty" style="display:none">No conversations yet. Create an agent, task or delegation thread.</div>
        <div id="conversations-list" class="conversation-list"></div>
      </div>
      <div id="conversations-active" style="display:none;flex-direction:column;height:100%">
        <div class="panel-header">
          <div class="panel-title" id="conversations-active-title"></div>
          <div class="panel-actions">
            <button id="conversations-back" class="btn btn-ghost">&#8594; List</button>
          </div>
        </div>
        <div id="conversations-delegation" class="delegation-banner" style="display:none"></div>
        <div id="conversations-messages" class="message-list"></div>
        <form id="conversations-form" class="message-form">
          <input id="conversations-input" type="text" placeholder="Send a message&#8230;">
          <button type="submit" id="conversations-send" class="btn btn-primary btn-sm">Send</button>
        </form>
      </div>
    `;
    return panel;
  }

  _bind() {
    const refresh = this.el.querySelector('#conversations-refresh');
    const add = this.el.querySelector('#conversations-add');
    const back = this.el.querySelector('#conversations-back');
    const form = this.el.querySelector('#conversations-form');

    if (refresh) refresh.addEventListener('click', () => this.fetchConversations());
    if (back) back.addEventListener('click', () => { this.activeId = null; this.messages = []; this._render(); });

    if (add) {
      add.addEventListener('click', async () => {
        const title = prompt('Conversation title:');
        if (!title) return;
        const type = prompt('Type (agent, task, delegation):', 'agent');
        if (!type || !CONVERSATION_TYPES.includes(type)) {
          this._notify('Invalid type', 'bad');
          return;
        }
        try {
          const res = await fetch(`${this.apiBase}/api/conversations`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type, title })
          });
          if (!res.ok) throw new Error(`Create failed (${res.status})`);
          const data = await res.json();
          bus.emit('conversation.created', { conversation: data.conversation });
          await this.fetchConversations();
        } catch (e) {
          this._notify(`Create failed: ${e.message}`, 'bad');
          console.warn('[NEBULA STATION] ConversationManager: failed to create conversation', e);
        }
      });
    }

    if (form) {
      form.addEventListener('submit', async (evt) => {
        evt.preventDefault();
        const input = this.el.querySelector('#conversations-input');
        const text = input ? input.value : '';
        if (!text.trim()) return;
        try {
          await this.sendMessage(text);
          if (input) input.value = '';
        } catch (e) {
          this._notify(e.message || 'Send failed', 'bad');
        }
      });
    }
  }

  _setInputDisabled(disabled) {
    const input = this.el.querySelector('#conversations-input');
    const send = this.el.querySelector('#conversations-send');
    if (input) input.disabled = disabled;
    if (send) send.disabled = disabled;
  }

  _notify(message, kind = 'ok') {
    const el = this.el.querySelector('#conversations-msg');
    if (!el) return;
    el.textContent = message;
    el.className = `msg ${kind === 'bad' ? 'bad' : 'ok'}`;
    el.style.display = 'block';
    setTimeout(() => { el.style.display = 'none'; }, 2500);
  }
}
