# gas-sheets-erp-skill

Production-tested AI Agent Skill for building, hardening, and deploying **Google Sheets + Google Apps Script (GAS) Web Apps & Internal ERPs** using `clasp`.

## What's Inside
- **Personal Gmail (`@gmail.com`) RBAC & Session Resilience:** SHA-256 hashed credentials, `CacheService` 6h session tokens, and graceful in-modal re-authentication without losing unsaved form state.
- **GAS Iframe Sandbox UI Patterns:** Safe HTML/Tailwind modals (zero `window.confirm/prompt/open`), `escJs` hardening, sticky `.data-table` headers, direct base64 A5/A4 PDF streaming via PDF.js `<canvas>`, and clipboard fallbacks.
- **Performance, Concurrency & Reliability:** Single batched bootstrap, `LockService` writes, `CacheService` invalidation, local `DB` patching, client RPC timeouts, `requestId` idempotency, user-scoped `localStorage` draft recovery, and non-destructive federated external sheet patterns (`assets` + `overrides` + `erp_additions`).
- **Drive PDF Deduplication:** Safe trash-before-recreate workflow.
- **4-Point Pre-Deploy QA Gate:** Automated syntax, client-to-server RPC parity, internal server helper parity, and sandbox/XSS checks before every `clasp deploy`.

## Installation

### Antigravity / Claude Code / Codex / OpenCode
Copy `SKILL.md` into your global or project skills folder:
```bash
mkdir -p ~/.gemini/config/skills/gas-sheets-erp-skill
cp SKILL.md ~/.gemini/config/skills/gas-sheets-erp-skill/SKILL.md
```
Or for Claude Code:
```bash
mkdir -p ~/.claude/skills/gas-sheets-erp-skill
cp SKILL.md ~/.claude/skills/gas-sheets-erp-skill/SKILL.md
```

## Security Verification
This skill contains **zero** credentials, API keys, spreadsheet IDs, or executable scripts, and is verified against [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector).
