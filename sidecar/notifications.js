/**
 * @fileoverview Notifications Store — persistent queue of system + channel notifications
 * @license MIT
 *
 * Every notification represents real application state produced by the sidecar
 * (approval requests, task events, system errors, channel messages). Notifications
 * are persisted to WORKSPACES/notifications.json and survive restarts; no simulated
 * or fake notifications are ever stored.
 *
 * Emits notification.created / notification.dismissed on the shared U.bus so the
 * frontend (via SSE) can surface them in the Notifications Center panel.
 */

import { atomicRead, atomicWrite } from './persistence.js';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { UBUS_EVENTS } from './ubus.js';

/**
 * Notification type
 * @readonly
 * @enum {string}
 */
export const NOTIFICATION_TYPE = {
  SYSTEM: 'system',       // system errors, shutdowns, health warnings
  APPROVAL: 'approval',   // approval.pending / approved / rejected
  TASK: 'task',           // task started, completed, failed
  CHANNEL: 'channel'      // channel.message.in / channel.message.out
};

const VALID_TYPES = new Set(Object.values(NOTIFICATION_TYPE));

/**
 * Notification record
 * @typedef {object} Notification
 * @property {string} id
 * @property {'system'|'approval'|'task'|'channel'} type
 * @property {string} title
 * @property {string} body
 * @property {string|null} sourceId - related approval/task/conversation id
 * @property {boolean} read
 * @property {boolean} dismissed
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * Create notifications store
 * @param {object} options
 * @param {string} options.workspacesRoot
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createNotificationsStore({ workspacesRoot, bus } = {}) {
  const path = join(workspacesRoot, 'notifications.json');
  const emit = bus?.emitValidated?.bind(bus) || (() => {});

  let store = { notifications: [] };

  async function load() {
    try {
      store = await atomicRead(path, { notifications: [] });
    } catch {
      store = { notifications: [] };
    }
  }

  async function save() {
    await atomicWrite(path, store);
  }

  /**
   * Deep copy so callers cannot mutate store state.
   * @param {Notification} n
   * @returns {Notification}
   */
  function copy(n) {
    return {
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      sourceId: n.sourceId,
      read: n.read,
      dismissed: n.dismissed,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt
    };
  }

  /**
   * Create a new notification.
   * @param {object} params
   * @param {'system'|'approval'|'task'|'channel'} params.type
   * @param {string} params.title
   * @param {string} params.body
   * @param {string|null} [params.sourceId]
   * @returns {Promise<Notification>}
   */
  async function create({ type, title, body, sourceId = null } = {}) {
    if (!VALID_TYPES.has(type)) {
      throw new Error(`invalid type "${type}". Must be one of ${[...VALID_TYPES].join(', ')}`);
    }
    if (!title || typeof title !== 'string') {
      throw new Error('title is required');
    }
    if (!body || typeof body !== 'string') {
      throw new Error('body is required');
    }

    const now = Date.now();
    const id = randomUUID();
    const notification = {
      id,
      type,
      title,
      body,
      sourceId,
      read: false,
      dismissed: false,
      createdAt: now,
      updatedAt: now
    };

    store.notifications.push(notification);
    await save();

    const out = copy(notification);
    emit(UBUS_EVENTS['notification.created'], { notification: out });
    return out;
  }

  /**
   * List notifications, optionally filtered.
   * @param {object} [filters] - { unread (boolean), type, limit }
   * @returns {Notification[]} lightweight copies, newest first, dismissed excluded
   */
  function list(filters = {}) {
    let results = store.notifications
      .map(copy)
      .filter((n) => !n.dismissed);

    if (filters.unread === true) {
      results = results.filter((n) => !n.read);
    }
    if (filters.type) {
      results = results.filter((n) => n.type === filters.type);
    }
    if (Number.isFinite(Number(filters.limit)) && Number(filters.limit) > 0) {
      results = results.slice(0, Number(filters.limit));
    }

    results.sort((a, b) => b.createdAt - a.createdAt);
    return results;
  }

  /**
   * Get a single notification by id.
   * @param {string} id
   * @returns {Notification|null}
   */
  function get(id) {
    const n = store.notifications.find((x) => x.id === id);
    return n ? copy(n) : null;
  }

  /**
   * Mark a notification as read.
   * @param {string} id
   * @returns {Promise<Notification|null>}
   */
  async function markRead(id) {
    const n = store.notifications.find((x) => x.id === id);
    if (!n) return null;
    n.read = true;
    n.updatedAt = Date.now();
    await save();
    return copy(n);
  }

  /**
   * Dismiss a notification (soft-delete: excluded from list()).
   * @param {string} id
   * @returns {Promise<Notification|null>}
   */
  async function dismiss(id) {
    const n = store.notifications.find((x) => x.id === id);
    if (!n) return null;
    n.dismissed = true;
    n.updatedAt = Date.now();
    await save();

    const out = copy(n);
    emit(UBUS_EVENTS['notification.dismissed'], { notification: out });
    return out;
  }

  /** Count of unread, non-dismissed notifications (introspection). */
  function unreadCount() {
    return store.notifications.filter((n) => !n.dismissed && !n.read).length;
  }

  return { load, create, list, get, markRead, dismiss, unreadCount };
}
