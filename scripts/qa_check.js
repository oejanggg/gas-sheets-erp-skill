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

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage']);
const SKIP_JS_RE = /(?:^|\/)(?:qa_check\.js|.*\.(?:config|test|spec|min)\.js)$/;

function walkFiles(dir, baseDir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walkFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      out.push({ full, rel });
    }
  }
  return out;
}

function stripComments(src) {
  return src.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (m, str) => (str ? str : ' ')
  );
}

function stripCommentsAndStrings(src) {
  return src.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    ' '
  );
}

function neutralizeGasScriptlets(js) {
  return js
    .replace(/<\?!?=[\s\S]*?\?>/g, 'null')
    .replace(/<\?[\s\S]*?\?>/g, ' ');
}

const allFiles = walkFiles(targetDir, targetDir).sort((a, b) => a.rel.localeCompare(b.rel));
const serverFiles = allFiles.filter(
  (f) => f.rel.endsWith('.gs') || (f.rel.endsWith('.js') && !SKIP_JS_RE.test(f.rel))
);
const htmlFiles = allFiles.filter((f) => f.rel.endsWith('.html'));

if (!serverFiles.length) {
  console.error('No .gs or .js server files found in:', targetDir);
  process.exit(1);
}

let hasErrors = false;
const allServerFns = new Set();
const allServerSources = [];

// 1. Syntax check all .gs/.js server files & collect declared server functions
for (const { full, rel } of serverFiles) {
  const src = fs.readFileSync(full, 'utf8');
  allServerSources.push({ rel, src });
  try {
    new vm.Script(src, { filename: rel });
  } catch (err) {
    console.error(`[SYNTAX ERROR] ${rel}: ${err.message}`);
    hasErrors = true;
  }
  const noComments = stripComments(src);
  for (const m of noComments.matchAll(/\bfunction\s+([A-Za-z0-9_$]+)\s*\(/g)) {
    allServerFns.add(m[1]);
  }
  for (const m of noComments.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)\s*=>|[A-Za-z0-9_$]+\s*=>|function\b)/g
  )) {
    allServerFns.add(m[1]);
  }
}

// 2. Syntax check inline <script> blocks in .html files & collect client RPC calls
const clientRpcCalls = new Set();
const forbiddenCalls = [];
const unescapedOnclicks = [];

for (const { full, rel } of htmlFiles) {
  const raw = fs.readFileSync(full, 'utf8');
  const scriptMatches = [...raw.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const sm of scriptMatches) {
    const js = sm[1];
    if (!js.trim()) continue;
    const parsableJs = neutralizeGasScriptlets(js);
    try {
      new vm.Script(parsableJs, { filename: `${rel}#script` });
    } catch (err) {
      console.error(`[SYNTAX ERROR] ${rel} <script>: ${err.message}`);
      hasErrors = true;
    }
    const noComments = stripComments(parsableJs);
    for (const m of noComments.matchAll(/\.\s*(api[A-Za-z0-9_]+)\s*\(/g)) clientRpcCalls.add(m[1]);
    for (const m of noComments.matchAll(/['"](api[A-Za-z0-9_]+)['"]/g)) clientRpcCalls.add(m[1]);

    const codeOnly = stripCommentsAndStrings(parsableJs);
    for (const m of codeOnly.matchAll(/(?<![.\w$])(?:window\.)?(confirm|prompt|open)\s*\(/g)) {
      const before = codeOnly.slice(Math.max(0, m.index - 12), m.index);
      const after = codeOnly.slice(m.index + m[0].length, m.index + m[0].length + 60);
      if (/\bfunction\s+$/.test(before) || /^[^)]*\)\s*\{/.test(after)) continue;
      forbiddenCalls.push(`${rel}: ${m[0].trim()}`);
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
      unescapedOnclicks.push(`${rel}:${idx + 1} (${nonInt.join(', ')})`);
    }
  });
}

// 3. Check 100% client api* -> server function parity
const missingRpc = [...clientRpcCalls].filter((fn) => !allServerFns.has(fn)).sort();
if (missingRpc.length) {
  console.error('[MISSING SERVER RPC]', missingRpc.join(', '));
  hasErrors = true;
}

// 4. Check 100% internal server helper *_() parity across all server files
const calledHelpers = new Set();
for (const { src } of allServerSources) {
  const codeOnly = stripCommentsAndStrings(src);
  for (const m of codeOnly.matchAll(/(?<![.\w$])([A-Za-z0-9_$]+_)\s*\(/g)) {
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
console.log(`Files checked  : ${serverFiles.length} server (.gs/.js), ${htmlFiles.length} .html`);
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
