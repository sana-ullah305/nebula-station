/**
 * @fileoverview Cron Driver — 30s tick, pure cron math
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { atomicRead, atomicWrite } from './persistence.js';
import { join } from 'path';

/**
 * Cron job definition
 * @typedef {object} CronJob
 * @property {string} id
 * @property {string} name
 * @property {string} schedule - Cron expression
 * @property {string} agentId
 * @property {string} task
 * @property {boolean} enabled
 * @property {string} timezone
 * @property {number} [maxRuns]
 * @property {number} [runCount]
 * @property {string} [misfirePolicy] - 'skip'|'run_once'|'run_immediately'
 */

/**
 * Create cron driver
 * @param {object} options
 * @param {string} options.workspacesRoot
 * @param {Function} options.dispatchRun - (agentId, task) => Promise<void>
 * @param {UBus} [options.bus]
 * @returns {object}
 */
export function createCronDriver(options) {
  const { workspacesRoot, dispatchRun, bus } = options;
  const emit = bus?.emitValidated?.bind(bus) || (() => {});
  const jobsPath = join(workspacesRoot, 'cron.jobs.json');
  
  let jobs = [];
  let timer = null;
  let running = false;
  
  /**
   * Load jobs
   */
  async function load() {
    try {
      const data = await atomicRead(jobsPath, { jobs: [] });
      jobs = data.jobs || [];
    } catch {
      jobs = [];
    }
  }
  
  /**
   * Save jobs
   */
  async function save() {
    await atomicWrite(jobsPath, { jobs });
  }
  
  /**
   * Add job
   * @param {Omit<CronJob, 'id'|'runCount'>} job
   * @returns {CronJob}
   */
  async function addJob(job) {
    const newJob = { ...job, id: `cron-${Date.now()}`, runCount: 0 };
    jobs.push(newJob);
    await save();
    return newJob;
  }
  
  /**
   * Remove job
   * @param {string} id
   */
  async function removeJob(id) {
    jobs = jobs.filter(j => j.id !== id);
    await save();
  }
  
  /**
   * Get next run time (pure function)
   * @param {string} cronExpr
   * @param {number} from
   * @param {string} timezone
   * @returns {number}
   */
  function nextRun(cronExpr, from, timezone = 'UTC') {
    // Simplified - real implementation would use cron-parser
    // This is a stub that returns next minute
    return from + 60000;
  }
  
  /**
   * Tick - check and run due jobs
   */
  async function tick() {
    if (running) return;
    running = true;
    
    const now = Date.now();
    
    for (const job of jobs) {
      if (!job.enabled) continue;
      if (job.maxRuns && job.runCount >= job.maxRuns) continue;
      
      const next = nextRun(job.schedule, job.lastRun || 0, job.timezone);
      if (next <= now) {
        // Job is due
        emit(UBUS_EVENTS['cron.job.start'], { jobId: job.id, agentId: job.agentId, timestamp: now });
        
        try {
          await dispatchRun(job.agentId, job.task);
          job.runCount++;
          job.lastRun = now;
          await save();
          emit(UBUS_EVENTS['cron.job.end'], { jobId: job.id, success: true });
        } catch (e) {
          emit(UBUS_EVENTS['cron.job.end'], { jobId: job.id, success: false, error: e.message });
          
          // Handle misfire policy
          if (job.misfirePolicy === 'run_immediately') {
            // Will run on next tick
          } else if (job.misfirePolicy === 'skip') {
            job.lastRun = now;
            await save();
          }
        }
      }
    }
    
    running = false;
  }
  
  /**
   * Start driver (30s tick)
   */
  function start() {
    if (timer) return;
    timer = setInterval(tick, 30000);
    // Initial tick
    tick();
    console.log('[Cron] Driver started (30s tick)');
  }
  
  /**
   * Stop driver
   */
  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
      console.log('[Cron] Driver stopped');
    }
  }
  
  return { load, save, addJob, removeJob, tick, start, stop, nextRun, jobs: () => jobs };
}

export default { createCronDriver };
