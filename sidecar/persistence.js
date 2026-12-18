/**
 * @fileoverview Atomic JSON Persistence — fsync-before-rename, .bak recovery
 * @license MIT
 */

import { promises as fs } from 'fs';
import { join, dirname } from 'path';
import { randomBytes } from 'crypto';

/**
 * Write JSON atomically with fsync-before-rename and .bak backup
 * @param {string} filePath
 * @param {any} data
 * @param {object} [options]
 * @param {boolean} [options.createBackup=true]
 * @param {string} [options.encoding='utf8']
 * @param {boolean} [options.append=false]
 * @returns {Promise<void>}
 */
export async function atomicWrite(filePath, data, options = {}) {
  const { createBackup = true, encoding = 'utf8', append = false } = options;
  const dir = dirname(filePath);
  const tmpPath = `${filePath}.tmp.${randomBytes(8).toString('hex')}`;
  const bakPath = `${filePath}.bak`;
  
  // Ensure directory exists
  await fs.mkdir(dir, { recursive: true });
  
  // Handle append mode
  let content;
  if (append) {
    try {
      const existing = await fs.readFile(filePath, encoding);
      content = existing + (typeof data === 'string' ? data : JSON.stringify(data) + '\n');
    } catch {
      content = typeof data === 'string' ? data : JSON.stringify(data) + '\n';
    }
  } else {
    content = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  }
  
  // Write to temp file
  const fd = await fs.open(tmpPath, 'w');
  try {
    await fd.writeFile(content, encoding);
    await fd.sync(); // fsync before rename
    await fd.close();
  } catch (e) {
    await fd.close().catch(() => {});
    await fs.unlink(tmpPath).catch(() => {});
    throw e;
  }
  
  // Create backup of current file if it exists
  if (createBackup && !append) {
    try {
      await fs.copyFile(filePath, bakPath);
    } catch (e) {
      if (e.code !== 'ENOENT') {
        // If backup fails, clean up temp and throw
        await fs.unlink(tmpPath).catch(() => {});
        throw e;
      }
    }
  }
  
  // Atomic rename
  await fs.rename(tmpPath, filePath);
}

/**
 * Read JSON with .bak fallback recovery
 * @param {string} filePath
 * @param {any} [defaultValue]
 * @returns {Promise<any>}
 */
export async function atomicRead(filePath, defaultValue = undefined) {
  try {
    const content = await fs.readFile(filePath, 'utf8');
    return JSON.parse(content);
  } catch (e) {
    if (e.code === 'ENOENT') {
      if (defaultValue !== undefined) return defaultValue;
      throw e;
    }
    
    // Try backup
    const bakPath = `${filePath}.bak`;
    try {
      const content = await fs.readFile(bakPath, 'utf8');
      return JSON.parse(content);
    } catch (bakError) {
      if (defaultValue !== undefined) return defaultValue;
      throw e; // Throw original error
    }
  }
}

/**
 * Check if file exists
 * @param {string} filePath
 * @returns {Promise<boolean>}
 */
export async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove file atomically (with backup)
 * @param {string} filePath
 * @returns {Promise<void>}
 */
export async function atomicRemove(filePath) {
  const bakPath = `${filePath}.bak`;
  await fs.unlink(filePath).catch(() => {});
  await fs.unlink(bakPath).catch(() => {});
}

/**
 * List files in directory
 * @param {string} dirPath
 * @returns {Promise<string[]>}
 */
export async function listFiles(dirPath) {
  try {
    return await fs.readdir(dirPath);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

/**
 * Ensure directory exists
 * @param {string} dirPath
 * @returns {Promise<void>}
 */
export async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

/**
 * Read file as text
 * @param {string} filePath
 * @returns {Promise<string>}
 */
export async function readText(filePath) {
  return fs.readFile(filePath, 'utf8');
}

/**
 * Write file as text atomically
 * @param {string} filePath
 * @param {string} content
 * @returns {Promise<void>}
 */
export async function writeText(filePath, content) {
  await atomicWrite(filePath, content, { createBackup: false });
}

export default { atomicWrite, atomicRead, exists, atomicRemove, listFiles, ensureDir, readText, writeText };
