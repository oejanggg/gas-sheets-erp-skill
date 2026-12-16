# gas-sheets-erp-skill

[![SkillSpector Security Scan](https://github.com/oejanggg/gas-sheets-erp-skill/actions/workflows/skillspector.yml/badge.svg)](https://github.com/oejanggg/gas-sheets-erp-skill/actions/workflows/skillspector.yml)

AI Agent Skill and pre-deploy QA script for building, hardening, and deploying **Google Sheets + Google Apps Script (GAS) Web Apps & internal ERPs** with `clasp`.

> **Origin:** Distilled from building and operating a zero-cost internal ERP (quotations, projects, logistics, federated inventory, AR/AP, and payroll) for a 40+ person industrial workshop on Google Workspace.

## What's Inside
- **`SKILL.md`** — Production patterns for:
  - **Personal Gmail (`@gmail.com`) Auth & RBAC:** Per-user salted iterated HMAC-SHA256 password hashing, failed-login rate limiting, 6h `CacheService` session tokens, and graceful in-modal re-authentication without losing unsaved form state.
  - **GAS Iframe Sandbox UI Patterns:** Safe HTML/Tailwind modals (zero `window.confirm/prompt/open`), `escJs` hardening, sticky `.data-table` headers, direct base64 A5/A4 PDF streaming via PDF.js `<canvas>`, and clipboard fallbacks.
  - **Performance, Concurrency & Reliability:** Single batched bootstrap, `LockService` writes, `CacheService` invalidation, instant local `DB` patching, client RPC timeouts, `requestId` idempotency, user-scoped `localStorage` draft recovery, and non-destructive federated external sheet patterns (e.g., `assets` + `overrides` + `erp_additions`).
  - **Safe Drive PDF Replacement:** Create the new PDF and save its URL first, then trash only the previous file ID recorded on that row.
- **`scripts/qa_check.js`** — Zero-dependency Node.js pre-deploy QA gate validating `.gs` + inline `<script>` syntax, 100% client `api*` → server RPC parity, 100% internal server helper `*_(` parity, and zero forbidden GAS iframe calls.

## Installation

### Antigravity / Gemini CLI
```bash
mkdir -p ~/.gemini/config/skills/gas-sheets-erp-skill/scripts
cp SKILL.md ~/.gemini/config/skills/gas-sheets-erp-skill/SKILL.md
cp scripts/qa_check.js ~/.gemini/config/skills/gas-sheets-erp-skill/scripts/qa_check.js
```

### Claude Code
```bash
mkdir -p ~/.claude/skills/gas-sheets-erp-skill/scripts
cp SKILL.md ~/.claude/skills/gas-sheets-erp-skill/SKILL.md
cp scripts/qa_check.js ~/.claude/skills/gas-sheets-erp-skill/scripts/qa_check.js
```

### Running the Pre-Deploy QA Script
```bash
node scripts/qa_check.js /path/to/your-gas-project
```

## Security Scanning
Every push and pull request is scanned with [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) static analysis (`--no-llm --fail-on-findings`) via GitHub Actions (`.github/workflows/skillspector.yml`). This repository contains no credentials, API keys, spreadsheet IDs, or private business data; the only executable file is the read-only local static checker `scripts/qa_check.js`.
