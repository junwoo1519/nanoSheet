import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const CORE_ENTRY = path.join(DIST_DIR, 'index.js');
const PLUGINS_DIR = path.join(DIST_DIR, 'plugins');

const CORE_LIMIT_BYTES = 20 * 1024; // 20 KB gzip
const PLUGIN_LIMIT_BYTES = 10 * 1024; // 10 KB gzip

/**
 * Recursively find all `index.js` files inside a directory.
 * @param {string} dir
 * @returns {string[]}
 */
function findPluginEntries(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }

  /** @type {string[]} */
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findPluginEntries(fullPath));
    } else if (entry.isFile() && entry.name === 'index.js') {
      results.push(fullPath);
    }
  }

  return results;
}

/**
 * Format byte count in KB with 2 decimal places.
 * @param {number} bytes
 * @returns {string}
 */
function formatKB(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

/**
 * Check a single bundle file against its gzip size budget.
 * @param {string} filePath
 * @param {number} limitBytes
 * @returns {boolean}
 */
function checkBundle(filePath, limitBytes) {
  const relPath = path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');

  if (!fs.existsSync(filePath)) {
    console.error(`[FAIL] Missing expected bundle: ${relPath}`);
    return false;
  }

  const content = fs.readFileSync(filePath);
  const rawBytes = content.length;
  const gzipBytes = gzipSync(content, { level: 9 }).length;
  const passed = gzipBytes <= limitBytes;
  const status = passed ? 'PASS' : 'FAIL';

  console.log(
    `[${status}] ${relPath} — raw: ${formatKB(rawBytes)} (${rawBytes} B) | gzip: ${formatKB(gzipBytes)} (${gzipBytes} B) / limit: ${formatKB(limitBytes)}`
  );

  return passed;
}

let allPassed = true;

console.log('Checking bundle size budgets...');
if (!checkBundle(CORE_ENTRY, CORE_LIMIT_BYTES)) {
  allPassed = false;
}

const pluginEntries = findPluginEntries(PLUGINS_DIR);
for (const pluginEntry of pluginEntries) {
  if (!checkBundle(pluginEntry, PLUGIN_LIMIT_BYTES)) {
    allPassed = false;
  }
}

if (!allPassed) {
  console.error('\nBundle size budget check FAILED.');
  process.exit(1);
}

console.log('\nAll bundle size budgets PASSED.');
