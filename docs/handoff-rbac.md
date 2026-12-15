# Session Handoff — `feat/rbac-roles-permissions`

## Branch & Environment
- **Branch:** `feat/rbac-roles-permissions` (created from `upstream/main` — `https://github.com/SriSatyaLokesh/vikretha.git`)
- **Dev Server:** Port `3000` (`http://localhost:3000`).
- **Firebase Plan Constraint:** Must stay **100% Firebase Spark (Free) Tier** compatible (no Cloud Functions; client-side + Firestore Security Rules only).

---

## Completed Across Sessions

### Session 1 (Scenarios 3 & 4)
1. **Firestore Rules (`firestore.rules`):** `staff_profiles/{emailKey}` and `access_requests/{emailKey}` collections.
2. **Pre-Shell Auth Gate (`app.js`):** Checks `config/main.authorized_emails` before mounting app shell; renders **Access Required** screen (`invite_only` vs `request_access`).
3. **Auth Normalization (`modules/auth.js`):** Lowercase email normalization + `accessMode: 'invite_only'` default on bootstrap.
4. **Documentation:** `docs/user-creation-and-access-flow.md`.

### Session 2 (Scenarios 5 & 1 + Segregated Settings UI)
1. **Central RBAC Engine (`lib/rbac.js` + `sw.js`):**
   - **5 Roles:** `owner`, `admin` (all-rounder preset for small shops/managers), `inventory_manager`, `cashier`, `accountant` (maps legacy `'member'` → `'cashier'`).
   - **13 Permissions (`resource.action`):** `dashboard.view`, `reports.view`, `exports.run`, `cost_price.view`, `exports.include_pii`, `customers.view`, `billing.create`, `sales.amend`, `inventory.view`, `inventory.edit`, `inventory.delete`, `batches.manage`, `settings.view`.
   - **Precedence:** `owner` → `user_permissions[email]` → `role_permissions[role]` → `ROLE_DEFAULTS[role]`.
   - **Sensitive Data Disabled by Default:** `cost_price.view`, `exports.include_pii`, and `sales.amend` are `false` by default for all non-owner roles.
   - `getCurrentRBAC()` caches the resolved permissions in memory per session (`app.js` populates it on sign-in).
2. **Firestore Security Rules (`firestore.rules`):**
   - Added `hasPermission(...)` evaluating `user_permissions` and `role_permissions` alongside `staff_roles`.
   - Enforced `inventory.edit`, `inventory.delete`, `batches.manage`, `billing.create`, `reports.view`, `sales.amend`, `customers.view`, and `settings.view`.
   - Kept `config/main` writes `owner`-only (prevents privilege escalation) and protected `purchase_price` during cashier checkout updates.
3. **Route, Navigation & Module Gating:**
   - `app.js`: Role-filtered sidebar & mobile bottom nav, role badge in sidebar footer, `canAccessRoute` route guard, and `getDefaultRoute` landing redirect (`cashier` → `#/billing`, `inventory_manager` → `#/inventory`, etc.).
   - `modules/dashboard.js`: Gates Today/Month profit & margin, Today's Batch Cost card, Monthly Report Gross Profit box behind `cost_price.view`; gates Export menu (`exports.run`) and New Sale CTA (`billing.create`).
   - `modules/export.js` & `modules/reports.js`: Gates Excel exports (`exports.run`), omits `COGS` / `Gross Profit` / `Margin %` / `Purchase Cost` when `!cost_price.view`, omits `Phone` when `!exports.include_pii`, hides Cost/Profit in Sale Detail & Batches tab (and `+ Tag Items`), gates Sales/Customers/Batches tabs, and gates bill editing (`sales.amend`).
   - `modules/inventory.js`: Gates Add/Edit (`inventory.edit`), Delete (`inventory.delete`), New Batch/tagging (`batches.manage`), and hides purchase cost, margin previews, WAC Restock Assistant, and batch cost/profit summaries when `!cost_price.view` (preserving existing `purchase_price` on edits).
   - `modules/billing.js` & `modules/receipt.js`: Gates customer phonebook autocomplete & history links (`customers.view`), gates ad-hoc save-to-inventory (`inventory.edit`), and uses `getDefaultRoute` for receipt back links.
4. **Segregated Settings UI (`modules/settings.js`, `styles/main.css`):**
   - **Owner Tabs (`#/settings/<tab>`):**
     - `shop` (**Shop & Tax**): Shop Identity + GST Defaults
     - `branding` (**Branding & Theme**): Theme + Receipt Branding + Login Screen
     - `staff` (**Staff & Access**): Shop Access Mode + Staff Access (inline role switcher, per-user `Perms` override modal using `FieldPath` for dot-safe email keys, pending request count badge)
     - `roles` (**Roles & Permissions**): Per-role permission defaults editor + reset to defaults
   - **Non-Owner (`settings.view`) Tabs:** `My Permissions` + `Staff Roster` (read-only).

### Verification Status
- `node --check` passed on all modified/added JS files (`lib/rbac.js`, `app.js`, `sw.js`, `modules/dashboard.js`, `modules/export.js`, `modules/inventory.js`, `modules/reports.js`, `modules/billing.js`, `modules/receipt.js`, `modules/settings.js`).
- Node unit assertion script passed for `lib/rbac.js` (`ALL RBAC UNIT ASSERTIONS PASSED`).
- **Not yet run:** Live browser end-to-end verification of RBAC roles/UI and deploying updated `firestore.rules` to Firebase.

### Current Working Tree (Uncommitted)
- **Modified:** `app.js`, `firestore.rules`, `lib/firebase-init.js`, `modules/billing.js`, `modules/dashboard.js`, `modules/export.js`, `modules/inventory.js`, `modules/receipt.js`, `modules/reports.js`, `modules/settings.js`, `styles/main.css`, `sw.js`
- **Untracked:** `lib/rbac.js`, `docs/user-creation-and-access-flow.md`, `docs/handoff-rbac.md`

---

## Remaining Work for Next Session

1. **Scenario 2 — Owner Recovery:**
   - Provide a manual recovery path if the owner forgets their password AND loses access to their email (e.g., `scripts/recover-owner.js` via `firebase-admin` and/or co-owner support in Settings).
2. **Optional: Deduplicate Remaining `config/main` Reads:**
   - Discussed (not implemented): `getCurrentRBAC()` is already cached in memory, while `app.js` startup (3 reads), `inventory.js` (1 read), `receipt.js` (1 read), and `settings.js` (3 reads) still call `getDoc(config/main)`. Option 1 (shared in-memory session cache in `lib/firebase-init.js`) is recommended if read reduction is desired.
3. **Deploy Rules & Verify in Browser:**
   - Publish `firestore.rules` (`npm run deploy-rules` or Firebase Console).
   - Test all roles (`owner`, `admin`, `inventory_manager`, `cashier`, `accountant`) + `cost_price.view` / `exports.include_pii` overrides in the browser, then commit `feat/rbac-roles-permissions`.
