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
- Implement a **Username + SHA-256 Hashed Password** login screen backed by a `Users_RBAC` tab (format password/hash column as `@` text). On login, issue a random **session token** stored in `CacheService.getScriptCache()` and save only `{ email, token }` in `sessionStorage` (never plaintext passwords). Re-verify role permissions server-side on **every** `google.script.run` endpoint.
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
- **Cache + Immediate Invalidation:** Cache reference tabs (`Config`, `Clients`, `Vendors`, `Users`) in `CacheService.getScriptCache()` (120s TTL) and call `invalidateAppCache_()` inside **every** write endpoint.
- **LockService Writes:** Wrap every mutating endpoint in `LockService.getScriptLock().waitLock(15000)` with `try/finally releaseLock()`.
- **Decoupled Async PDFs & Fast Batch Entry:** Return saved row objects directly from simple single-row save/edit endpoints to patch client `DB` memory in ~0.4s without reloading all tabs. For repetitive forms, add **"Save & Add Another"** (with an inline `"✓ N saved this session"` counter) and Excel-style `Enter`-key vertical cell navigation inside tabular modals.
- **Flaky-Network Guards:** Wrap `google.script.run` in a client timeout (25s standard / 45s PDF/upload/bootstrap), attach a client `requestId` to batch/create mutations checked via `CacheService` (10-minute idempotency TTL), and auto-save large form drafts in user-scoped `localStorage` (24h TTL).
- **Non-Destructive Federated External Sheets:** When reading from an externally synced workbook (e.g., `assets`), **never** write ERP edits back into the synced tab — write edits/stock deltas to `overrides` and new ERP-created items to `erp_additions`, merged at read time.

## 4. Prevent Duplicate PDFs in Google Drive
- Before calling `folder.createFile(blob)` on any PDF generation/regeneration:
  1. Extract the file ID from the row's existing `PDF_URL` (`/\/d\/([a-zA-Z0-9_-]+)/`) and call `DriveApp.getFileById(id).setTrashed(true)` inside `try/catch`.
  2. Iterate `folder.getFilesByName(fileName)` and trash every matching file inside `try/catch`.
- Write the new `pdfFile.getUrl()` back to the row under `LockService` and invalidate cache.

## 5. `clasp` Deployment Workflow
- **First deployment:** After `clasp create --parentId <SHEET_ID>` and `clasp push --force`, `clasp deploy` cannot trigger Google's one-time OAuth consent for `USER_DEPLOYING` Web Apps (causing a Google Drive *"You need access"* screen). Have the owner authorize once via **Apps Script Editor → Deploy → New deployment → Web app**.
- **Subsequent updates (preserve URL):** List deployments (`npx @google/clasp deployments`) and redeploy in-place:
  ```bash
  npx @google/clasp push --force && npx @google/clasp deploy -i <EXISTING_DEPLOYMENT_ID> -d "Release notes"
  ```
- **Mandatory 4-Point Pre-Deploy QA Gate:** Before pushing, run a single Node script that validates:
  1. `new Function(...)` syntax on all `.gs` files and inline `<script>` blocks *(never `node -c` on `.gs` under Node v26+)*.
  2. **100% client `api*` → server function parity** (`missingRpc: []`).
  3. **100% internal server helper `*_(` parity** across all `.gs` files (`missingHelpers: []`) — prevents runtime `ReferenceError` on misspelled helpers.
  4. **Zero forbidden GAS calls** (`window.confirm`, `window.prompt`, `window.open`) and zero unescaped data strings in `onclick="..."`.
