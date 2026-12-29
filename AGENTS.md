# AGENTS.md — SHINY CLEAN Strict Engineering Rules

Read this file and `PROJECT_PROGRESS.md` before making any changes.

## Hard Constraints (Non-Negotiable)
1. **Language & Direction**: The UI is Arabic RTL (`lang="ar" dir="rtl"`). Code, identifiers, and API fields are English.
2. **Zero External Runtime Frameworks/Libraries**:
   - Frontend: Pure HTML, CSS, and vanilla JavaScript under `public/`.
   - Backend: Node.js built-in modules only (`node:http`, `node:sqlite`, `node:crypto`, `node:fs`, `node:path`, `node:url`).
   - Do NOT introduce React, Express, ORMs, or third-party runtime packages.
3. **Integer Money Arithmetic**:
   - Store and calculate all monetary values as integer **dirhams/millimes** where `1 LYD/Dinar = 1000`.
   - Never use floating-point arithmetic for prices, balances, deposits, discounts, or treasury math.
   - All financial calculations live in `src/core/rules.mjs`.
4. **Isolated Database Layer & Atomic Transactions**:
   - All SQLite queries live in `src/db/database.mjs` using parameterized statements (`?`).
   - Multi-step writes (invoice + payment + wallet + credit + treasury + audit log) must run inside a single SQLite transaction.
   - Closed treasury days are immutable; corrections require a new adjusting entry.
5. **Server-Side RBAC & Security**:
   - Enforce all permissions (`manager` vs `receptionist`) on the server in `server.mjs`, never only in the UI.
   - Hash PINs/passwords using `crypto.scrypt` with per-user random salts.
   - Keep session Bearer tokens in browser JS memory only (never `localStorage`/`sessionStorage`).
   - Escape all dynamic user text before DOM insertion (`escapeHtml` / `textContent`).
   - Restrict backup/restore file paths strictly inside `BACKUP_DIR`.
6. **Tests Must Not Be Weakened**:
   - Run `npm test` after every change. Never alter existing assertions to hide a bug.
7. **Update Progress File**:
   - Keep `PROJECT_PROGRESS.md` accurate after each completed or started task so any AI model can resume seamlessly.

## Key Commands
- Start server (dev/prod): `npm run dev` or `npm start` (port `3000`, bound to `0.0.0.0`)
- Run unit tests: `npm test`
- Syntax check / build verification: `npm run build`
