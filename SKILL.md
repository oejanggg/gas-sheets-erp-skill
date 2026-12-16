---
name: gas-sheets-erp-skill
description: >-
  Production patterns and QA checklist for building and deploying Google Sheets +
  Google Apps Script (GAS) Web Apps / internal ERPs with clasp. Use when creating,
  refactoring, debugging, or deploying GAS Web Apps, handling personal Gmail RBAC,
  PDF export to Drive, or fixing GAS iframe sandbox issues.
---

# Google Sheets + Google Apps Script ERP Production Guide

## 1. Authentication on Personal Gmail (`@gmail.com`)
- `Session.getActiveUser().getEmail()` returns blank for non-owners when a Web App is deployed under a personal `@gmail.com` account with `Execute as: Me` / `Access: Anyone`.
- Implement a **Username + Password** login screen backed by a users tab (e.g., `Users_RBAC`, formatting the hash column as `@` plain text):
  - **Password hashing:** Never store plaintext or unsalted SHA-256 hashes. Generate a **per-user random salt** (`Utilities.getUuid()`) and derive the hash with **iterated HMAC-SHA256** (stored as `v2:<salt>:<hex_hash>`), verifying with a constant-time comparison. Because `Utilities.computeHmacSha256Signature` crosses the Apps Script Java bridge per call, benchmark your iteration count in Apps Script to target ~200–500ms per login (typically 1,000–5,000 rounds via `Utilities`, or 10,000+ rounds if using a pure-JS PBKDF2-SHA256 implementation).
  - **Failed-login rate limiting:** Track consecutive failed attempts per username in `CacheService.getScriptCache()` (e.g., lock out login attempts for 15 minutes after 5 consecutive failures) and clear the counter on successful login.
  - **Session tokens:** On login, issue a random session token stored in `CacheService.getScriptCache()` and save only `{ email, token }` in `sessionStorage` (never passwords). Re-verify role permissions server-side on **every** `google.script.run` endpoint.
- Because `CacheService` has a hard 6-hour TTL, detect `"Session expired"` errors in `runServer()` and open a **graceful quick re-auth sub-modal** on top of the current view so users re-authenticate without losing open modal/form state.

## 2. GAS Iframe Sandbox Rules (Frontend)
- **Never use `window.confirm()`, `window.prompt()`, or `window.open()`** inside GAS Web Apps — GAS's sandboxed iframe frequently blocks native dialogs and popups silently.
- Use custom HTML/Tailwind modals for delete confirmations and form inputs, and wrap all dynamic string IDs in `onclick="..."` with `escJs(...)`.
- Render all Drive/PDF links as real `<a href="${url}" target="_blank" rel="noopener noreferrer">` elements, or preview in-app via PDF.js `<canvas>` (PDFs), `<img>` (images), and Drive `/preview` iframe (`.xlsx`/`.docx`).
- **Sticky Table Headers & Modal Footers:** `overflow-x: auto` without a `max-height` breaks `position: sticky`. Wrap `.data-table` in `overflow: auto; max-height: 70vh` with `border-collapse: separate; border-spacing: 0;` and `thead th { position: sticky; top: 0; z-index: 15; }`.
- **Direct Base64 PDF Streaming (Printable Slips):** For high-frequency prints (e.g., A5 Landscape `@page { size: 210mm 148mm; }`), stream `Utilities.newBlob(html, 'text/html').getAs('application/pdf')` as base64 directly into a PDF.js `<canvas>` modal with a Download/Print link — avoids Drive clutter and cuts latency to ~1.5–2.5s.
- **Clipboard Fallback:** Inside GAS iframes, fall back from `navigator.clipboard.writeText()` to a hidden `textarea` + `document.execCommand('copy')`, and finally a pre-selected `<textarea>` sub-modal for iOS Safari.

## 3. Speed & Concurrency
- **Single Batched Bootstrap:** Consolidate initial reads into one `getAppBootstrapData()` call using bulk `getDataRange().getValues()` (zero cell-by-cell `getRange()` loops).
- **Cache + Immediate Invalidation:** Cache reference tabs (e.g., `Config`, `Clients`, `Vendors`, `Users`) in `CacheService.getScriptCache()` (120s TTL) and call `invalidateAppCache_()` inside **every** write endpoint.
- **LockService Writes:** Wrap every mutating endpoint in `LockService.getScriptLock().waitLock(15000)` with `try/finally releaseLock()`.
- **Decoupled Async PDFs & Fast Batch Entry:** Return saved row objects directly from simple single-row save/edit endpoints to patch client `DB` memory in ~0.4s without reloading all tabs. For repetitive forms, add **"Save & Add Another"** (with an inline `"✓ N saved this session"` counter) and Excel-style `Enter`-key vertical cell navigation inside tabular modals.
- **Flaky-Network Guards:** Wrap `google.script.run` in a client timeout (25s standard / 45s PDF/upload/bootstrap), attach a client `requestId` to batch/create mutations checked via `CacheService` (10-minute idempotency TTL), and auto-save large form drafts in user-scoped `localStorage` (24h TTL).
- **Non-Destructive Federated External Sheets:** When reading from an externally synced workbook, **never** write app edits back into the externally synced tab (e.g., a read-only `assets` tab). Instead, write edits/stock deltas to a separate override tab (e.g., `overrides`) and app-created records to a separate additions tab (e.g., `erp_additions`), merging all three at read time so external syncs never overwrite app edits.

## 4. Safe PDF Replacement in Google Drive
- Always create the replacement PDF **first** so a transient Drive error never leaves a row pointing to a trashed file:
  1. Read the row's previous `PDF_URL` (if any) and extract its Drive file ID (`/\/d\/([a-zA-Z0-9_-]+)/`).
  2. Call `folder.createFile(blob)` to create the new PDF and write the new `pdfFile.getUrl()` back to the row under `LockService` (plus `invalidateAppCache_()`).
  3. **Only after** the new URL is saved, trash **only** that previous file ID via `DriveApp.getFileById(oldId).setTrashed(true)` inside `try/catch`. Never trash files by filename match.

## 5. `clasp` Deployment Workflow & QA Gate
- **First deployment:** After `clasp create --parentId <SHEET_ID>` and `clasp push --force`, `clasp deploy` cannot trigger Google's one-time OAuth consent for `USER_DEPLOYING` Web Apps (causing a Google Drive *"You need access"* screen). Have the owner authorize once via **Apps Script Editor → Deploy → New deployment → Web app**.
- **Subsequent updates (preserve URL):** List deployments (`clasp deployments`) and redeploy in-place:
  ```bash
  clasp push --force && clasp deploy -i <EXISTING_DEPLOYMENT_ID> -d "Release notes"
  ```
- **Mandatory 4-Point Pre-Deploy QA Gate:** Run the bundled [`scripts/qa_check.js`](./scripts/qa_check.js) against your GAS project directory before every push:
  ```bash
  node scripts/qa_check.js /path/to/gas-project
  ```
  It verifies:
  1. `vm.Script` syntax check on all `.gs`/`.js` server files (including `src/` subfolders) and inline `<script>` blocks with GAS `<?= ... ?>` scriptlets neutralized *(never `node -c` on `.gs` under Node v26+)*.
  2. **100% client `api*` → server function parity** (`missingRpc: []`).
  3. **100% internal server helper `*_(` parity** across all server files (`missingHelpers: []`, supporting both `function` and arrow-function helpers while ignoring comments) — prevents runtime `ReferenceError` on misspelled helpers.
  4. **Zero forbidden GAS calls** (bare or `window.` `confirm`/`prompt`/`open`, without flagging object methods like `modal.open()`) and warns on unescaped data variables in `onclick="..."`.
