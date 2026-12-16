#!/usr/bin/env node
/**
 * 4-Point Pre-Deploy QA Gate for Google Apps Script (GAS) Web Apps.
 * Usage: node scripts/qa_check.js [target-dir]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const targetDir = path.resolve(process.argv[2] || '.');
if (!fs.existsSync(targetDir)) {
  console.error('Target directory not found:', targetDir);
  process.exit(1);
}

const files = fs.readdirSync(targetDir);
const gsFiles = files.filter((f) => f.endsWith('.gs')).sort();
const htmlFiles = files.filter((f) => f.endsWith('.html')).sort();

if (!gsFiles.length) {
  console.error('No .gs files found in:', targetDir);
  process.exit(1);
}

let hasErrors = false;
const allServerFns = new Set();
const allGsSources = [];

// 1. Syntax check all .gs files & collect declared server functions
for (const file of gsFiles) {
  const src = fs.readFileSync(path.join(targetDir, file), 'utf8');
  allGsSources.push({ file, src });
  try {
    new vm.Script(src, { filename: file });
  } catch (err) {
    console.error(`[SYNTAX ERROR] ${file}: ${err.message}`);
    hasErrors = true;
  }
  for (const m of src.matchAll(/\bfunction\s+([A-Za-z0-9_]+)\s*\(/g)) {
    allServerFns.add(m[1]);
  }
}

// 2. Syntax check inline <script> blocks in .html files & collect client RPC calls
const clientRpcCalls = new Set();
const forbiddenCalls = [];
const unescapedOnclicks = [];

for (const file of htmlFiles) {
  const raw = fs.readFileSync(path.join(targetDir, file), 'utf8');
  const scriptMatches = [...raw.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const sm of scriptMatches) {
    const js = sm[1];
    if (!js.trim()) continue;
    try {
      new vm.Script(js, { filename: `${file}#script` });
    } catch (err) {
      console.error(`[SYNTAX ERROR] ${file} <script>: ${err.message}`);
      hasErrors = true;
    }
    for (const m of js.matchAll(/\.\s*(api[A-Za-z0-9_]+)\s*\(/g)) clientRpcCalls.add(m[1]);
    for (const m of js.matchAll(/['"](api[A-Za-z0-9_]+)['"]/g)) clientRpcCalls.add(m[1]);
    for (const m of js.matchAll(/\b(?:window\.)?(confirm|prompt|open)\s*\(/g)) {
      forbiddenCalls.push(`${file}: ${m[0]}`);
    }
  }

  // Warn on unescaped string concatenation inside onclick="..."
  const lines = raw.split('\n');
  lines.forEach((line, idx) => {
    if (!line.includes('onclick=') || line.includes('escJs')) return;
    const m = line.match(/onclick="([^"]+)"/);
    if (!m) return;
    const vars = [...m[1].matchAll(/\+\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\+/g)].map((x) => x[1]);
    const nonInt = vars.filter((v) => !/^(idx|i|k|page|totalPages|nextPage|prevPage|d|u|v)$/.test(v));
    if (nonInt.length) {
      unescapedOnclicks.push(`${file}:${idx + 1} (${nonInt.join(', ')})`);
    }
  });
}

// 3. Check 100% client api* -> server function parity
const missingRpc = [...clientRpcCalls].filter((fn) => !allServerFns.has(fn)).sort();
if (missingRpc.length) {
  console.error('[MISSING SERVER RPC]', missingRpc.join(', '));
  hasErrors = true;
}

// 4. Check 100% internal server helper *_() parity across all .gs files
const calledHelpers = new Set();
for (const { src } of allGsSources) {
  for (const m of src.matchAll(/\b([A-Za-z0-9_]+_)\s*\(/g)) {
    calledHelpers.add(m[1]);
  }
}
const missingHelpers = [...calledHelpers].filter((fn) => !allServerFns.has(fn)).sort();
if (missingHelpers.length) {
  console.error('[MISSING SERVER HELPER]', missingHelpers.join(', '));
  hasErrors = true;
}

if (forbiddenCalls.length) {
  console.error('[FORBIDDEN GAS IFRAME CALLS]', forbiddenCalls.join('; '));
  hasErrors = true;
}

console.log('=== GAS QA CHECK SUMMARY ===');
console.log(`Files checked  : ${gsFiles.length} .gs, ${htmlFiles.length} .html`);
console.log(`Server helpers : ${calledHelpers.size} checked, ${missingHelpers.length} missing`);
console.log(`Client RPCs    : ${clientRpcCalls.size} checked, ${missingRpc.length} missing`);
console.log(`Forbidden calls: ${forbiddenCalls.length}`);
if (unescapedOnclicks.length) {
  console.warn(`[WARN] Potential unescaped onclick vars (${unescapedOnclicks.length}):`);
  unescapedOnclicks.slice(0, 10).forEach((w) => console.warn('  -', w));
}

if (hasErrors) {
  console.error('QA GATE FAILED.');
  process.exit(1);
}
console.log('QA GATE PASSED.');
