/**
 * @fileoverview Revenue Tracker — Tracks earnings per agent, team, workflow
 * @license MIT
 */

import { atomicRead, atomicWrite, ensureDir } from './persistence.js';
import { join } from 'path';
import { randomUUID } from 'crypto';

export const REVENUE_SOURCE = {
  CONTENT_SALE: 'content_sale',
  SERVICE_FEE: 'service_fee',
  SUBSCRIPTION: 'subscription',
  MARKETPLACE: 'marketplace',
  AFFILIATE: 'affiliate'
};

/**
 * Create revenue tracker
 * @param {object} options
 * @param {string} options.workspacesRoot
 */
export function createRevenueTracker(options) {
  const { workspacesRoot } = options;
  const revenuePath = join(workspacesRoot, 'revenue.library.json');

  let revenue = { transactions: [], totals: {} };

  async function load() {
    try {
      revenue = await atomicRead(revenuePath, { transactions: [], totals: {} });
    } catch {
      revenue = { transactions: [], totals: {} };
    }
  }

  async function save() {
    await ensureDir(workspacesRoot);
    await atomicWrite(revenuePath, revenue);
  }

  /**
   * Record a revenue transaction
   * @param {object} tx
   * @returns {object} recorded transaction
   */
  async function recordTransaction({ source, amount, currency = 'USD', agentId, teamId, runId, deliverableId, description, metadata = {} }) {
    const tx = {
      id: randomUUID(),
      source,
      amount: Number(amount),
      currency,
      agentId: agentId || null,
      teamId: teamId || null,
      runId: runId || null,
      deliverableId: deliverableId || null,
      description,
      metadata,
      createdAt: Date.now()
    };
    revenue.transactions.push(tx);

    // Update totals
    if (!revenue.totals[currency]) revenue.totals[currency] = 0;
    revenue.totals[currency] += tx.amount;

    if (agentId) {
      if (!revenue.totals.byAgent) revenue.totals.byAgent = {};
      if (!revenue.totals.byAgent[agentId]) revenue.totals.byAgent[agentId] = 0;
      revenue.totals.byAgent[agentId] += tx.amount;
    }

    if (teamId) {
      if (!revenue.totals.byTeam) revenue.totals.byTeam = {};
      if (!revenue.totals.byTeam[teamId]) revenue.totals.byTeam[teamId] = 0;
      revenue.totals.byTeam[teamId] += tx.amount;
    }

    await save();
    return tx;
  }

  /**
   * Get all transactions (optionally filtered)
   */
  async function listTransactions({ agentId, teamId, source, limit = 100 } = {}) {
    let txs = [...revenue.transactions].reverse();
    if (agentId) txs = txs.filter(t => t.agentId === agentId);
    if (teamId) txs = txs.filter(t => t.teamId === teamId);
    if (source) txs = txs.filter(t => t.source === source);
    return txs.slice(0, limit);
  }

  /**
   * Get revenue summary
   */
  async function getSummary() {
    const allTx = revenue.transactions;
    const bySource = {};
    for (const tx of allTx) {
      if (!bySource[tx.source]) bySource[tx.source] = { count: 0, amount: 0 };
      bySource[tx.source].count++;
      bySource[tx.source].amount += tx.amount;
    }
    return {
      totalTransactions: allTx.length,
      totalRevenue: revenue.totals,
      bySource,
      byAgent: revenue.totals.byAgent || {},
      byTeam: revenue.totals.byTeam || {}
    };
  }

  /**
   * Record revenue from a deliverable sale
   */
  async function recordDeliverableSale({ deliverableId, amount, agentId, teamId, runId, currency = 'USD' }) {
    return recordTransaction({
      source: REVENUE_SOURCE.CONTENT_SALE,
      amount,
      currency,
      agentId,
      teamId,
      runId,
      deliverableId,
      description: `Deliverable sale: ${deliverableId}`
    });
  }

  /**
   * Record revenue from a service fee
   */
  async function recordServiceFee({ amount, agentId, teamId, runId, description, currency = 'USD' }) {
    return recordTransaction({
      source: REVENUE_SOURCE.SERVICE_FEE,
      amount,
      currency,
      agentId,
      teamId,
      runId,
      description
    });
  }

  return {
    load,
    save,
    recordTransaction,
    listTransactions,
    getSummary,
    recordDeliverableSale,
    recordServiceFee,
    REVENUE_SOURCE
  };
}