import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Avoid intermittent IPv6 / Happy Eyeballs 250ms ETIMEDOUT failures on high-latency links (e.g., AU -> EU/US PikaPods).
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const ENV_PATH = path.join(ROOT_DIR, '.env');
export const CACHE_DIR = path.join(ROOT_DIR, '.cache');
export const SCHEMA_PATH = path.join(CACHE_DIR, 'schema.json');
export const ACTUAL_BIN = path.join(
  ROOT_DIR,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'actual.cmd' : 'actual'
);

/**
 * Minimal .env loader (no external dependencies).
 * Does not overwrite variables already set in process.env.
 */
export function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) {
    return;
  }
  const content = fs.readFileSync(ENV_PATH, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
  if (process.env.ACTUAL_SERVER_URL) {
    process.env.ACTUAL_SERVER_URL = process.env.ACTUAL_SERVER_URL.replace(/\/+$/, '');
  }
  if (!process.env.ACTUAL_DATA_DIR) {
    process.env.ACTUAL_DATA_DIR = path.join(ROOT_DIR, 'actual-data');
  } else if (!path.isAbsolute(process.env.ACTUAL_DATA_DIR)) {
    process.env.ACTUAL_DATA_DIR = path.resolve(ROOT_DIR, process.env.ACTUAL_DATA_DIR);
  }
}

export function assertConfigured() {
  loadEnv();
  if (!fs.existsSync(ACTUAL_BIN)) {
    throw new Error(
      `Local Actual CLI not found at ${ACTUAL_BIN}. Run "npm install" first.`
    );
  }
  const required = ['ACTUAL_SERVER_URL', 'ACTUAL_PASSWORD', 'ACTUAL_SYNC_ID'];
  const missing = required.filter((key) => {
    const val = process.env[key];
    return !val || val.includes('your-');
  });
  if (missing.length > 0) {
    throw new Error(
      `Missing or placeholder environment variables: ${missing.join(', ')}.\n` +
        `Copy .env.example to .env and fill in your PikaPods / Actual Budget details.`
    );
  }
}

/**
 * Run the local @actual-app/cli binary.
 */
export function runActual(args, { stdin, inherit = false } = {}) {
  loadEnv();
  if (!fs.existsSync(ACTUAL_BIN)) {
    throw new Error(
      `Local Actual CLI not found at ${ACTUAL_BIN}. Run "npm install" first.`
    );
  }
  const childEnv = {
    ...process.env,
    NODE_OPTIONS: [
      process.env.NODE_OPTIONS,
      '--dns-result-order=ipv4first',
      '--no-network-family-autoselection',
    ]
      .filter(Boolean)
      .join(' '),
  };
  const result = spawnSync(ACTUAL_BIN, args, {
    cwd: ROOT_DIR,
    env: childEnv,
    input: stdin,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : ['pipe', 'pipe', 'pipe'],
  });

  if (result.error) {
    throw result.error;
  }
  return result;
}

/**
 * Run the local @actual-app/cli binary and parse its JSON stdout.
 */
export function runActualJson(args, { stdin } = {}) {
  const result = runActual(['--format', 'json', ...args], { stdin });
  if (result.status !== 0) {
    const msg = (result.stderr || result.stdout || '').trim();
    throw new Error(`actual ${args.join(' ')} failed (exit ${result.status}): ${msg}`);
  }
  const out = (result.stdout || '').trim();
  if (!out) return null;
  try {
    return JSON.parse(out);
  } catch {
    throw new Error(`Expected JSON from "actual ${args.join(' ')}", got:\n${out}`);
  }
}

export function formatCents(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}
