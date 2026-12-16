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

const REGEX_PREV_KEYWORDS = new Set([
  'return', 'case', 'throw', 'in', 'of', 'typeof', 'void', 'delete',
  'new', 'else', 'do', 'yield', 'await'
]);

function stripJs(src, stripStrings) {
  let out = '';
  let i = 0;
  const n = src.length;
  let lastToken = '';
  const tplBraceStack = [];

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // Resume template literal after closing '}' of ${...}
    if (ch === '}' && tplBraceStack.length && tplBraceStack[tplBraceStack.length - 1] === 0) {
      tplBraceStack.pop();
      out += stripStrings ? ' ' : '}';
      i++;
      while (i < n) {
        if (src[i] === '\\') {
          out += stripStrings ? ' ' : src.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          tplBraceStack.push(0);
          out += stripStrings ? ' ' : '${';
          lastToken = '{';
          i += 2;
          break;
        }
        if (src[i] === '`') {
          out += stripStrings ? ' ' : '`';
          lastToken = '`';
          i++;
          break;
        }
        out += src[i] === '\n' ? '\n' : (stripStrings ? ' ' : src[i]);
        i++;
      }
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i++;
      out += ' ';
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      out += ' ';
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let buf = ch;
      i++;
      while (i < n) {
        if (src[i] === '\\') {
          buf += src.slice(i, i + 2);
          i += 2;
          continue;
        }
        buf += src[i];
        if (src[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      out += stripStrings ? ' ' : buf;
      lastToken = quote;
      continue;
    }

    // Template literal (preserve ${...} expressions as live code)
    if (ch === '`') {
      out += stripStrings ? ' ' : '`';
      i++;
      while (i < n) {
        if (src[i] === '\\') {
          out += stripStrings ? ' ' : src.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          tplBraceStack.push(0);
          out += stripStrings ? ' ' : '${';
          lastToken = '{';
          i += 2;
          break;
        }
        if (src[i] === '`') {
          out += stripStrings ? ' ' : '`';
          lastToken = '`';
          i++;
          break;
        }
        out += src[i] === '\n' ? '\n' : (stripStrings ? ' ' : src[i]);
        i++;
      }
      continue;
    }

    // Regex literal vs division operator
    if (ch === '/') {
      const canBeRegex =
        lastToken === '' ||
        '([,=:!&|?{};~+-*%^<>'.includes(lastToken) ||
        REGEX_PREV_KEYWORDS.has(lastToken);
      if (canBeRegex) {
        let buf = '/';
        let inClass = false;
        i++;
        while (i < n) {
          if (src[i] === '\\') {
            buf += src.slice(i, i + 2);
            i += 2;
            continue;
          }
          if (src[i] === '[') inClass = true;
          else if (src[i] === ']') inClass = false;
          else if (src[i] === '/' && !inClass) {
            buf += '/';
            i++;
            while (i < n && /[a-z]/i.test(src[i])) {
              buf += src[i++];
            }
            break;
          } else if (src[i] === '\n') {
            break;
          }
          buf += src[i++];
        }
        out += stripStrings ? ' ' : buf;
        lastToken = '/';
        continue;
      }
    }

    // Track brace nesting inside template literal ${...}
    if (ch === '{' && tplBraceStack.length) tplBraceStack[tplBraceStack.length - 1]++;
    else if (ch === '}' && tplBraceStack.length) tplBraceStack[tplBraceStack.length - 1]--;

    // Identifier token tracking (for keyword detection before regex literals)
    if (/[A-Za-z_$]/.test(ch)) {
      let start = i;
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) i++;
      const word = src.slice(start, i);
      out += word;
      lastToken = word;
      continue;
    }

    out += ch;
    if (!/\s/.test(ch)) lastToken = ch;
    i++;
  }
  return out;
}

function stripComments(src) {
  return stripJs(src, false);
}

function stripCommentsAndStrings(src) {
  return stripJs(src, true);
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
