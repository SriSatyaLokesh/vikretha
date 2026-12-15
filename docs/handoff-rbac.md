# Session Handoff — `feat/rbac-roles-permissions`

## Branch & Environment
- **Branch:** `feat/rbac-roles-permissions` (created from `upstream/main` — `https://github.com/SriSatyaLokesh/vikretha.git`)
- **Dev Server:** Port `3000` was already running (`http://localhost:3000`).
- **Firebase Plan Constraint:** Must stay **100% Firebase Spark (Free) Tier** compatible (no Cloud Functions; client-side + Firestore Security Rules only).

---

## Completed in This Session (Scenarios 3 & 4)
Implemented and visually verified in browser (both `invite_only` and `request_access` modes):

1. **Firestore Rules (`firestore.rules`):**
   - Added `shops/{shopId}/staff_profiles/{emailKey}` to track active user logins (`uid`, `email`, `status: 'active'`, `lastLoginAt`) without granting non-owners write access to `config/main`.
   - Added `shops/{shopId}/access_requests/{emailKey}` (writable only when `config/main.accessMode == 'request_access'`, readable/deletable by `owner`).
   - *Reminder:* Deploy updated rules with `npm run deploy-rules` or Firebase Console if not yet published to production.
2. **Pre-Shell Auth Gate (`app.js`):**
   - `onAuthStateChanged` checks `config/main.authorized_emails` **before** mounting the app shell (with a 700ms retry for first-time owner bootstrap).
   - `hashchange` and `handleRoute` block unauthorized users from accessing protected routes.
   - Unauthorized users see the **Access Required** screen:
     - `invite_only` (default): *"Please check with owner/supervisor to grant permission to your email."* + Sign Out button.
     - `request_access`: **Request Access** button + Sign Out button.
3. **Auth Normalization (`modules/auth.js`):**
   - Normalized emails to lowercase on sign-in, account creation, and `bootstrapShopConfig` (sets default `accessMode: 'invite_only'`).
4. **Settings UI & Styles (`modules/settings.js`, `styles/main.css`):**
   - Added **Shop Access Mode** card for `owner` (`Strict Invite-Only` vs `Allow Access Requests`).
   - Added `Active` / `Pending Sign-in` badges to Staff Access list.
   - Added **Pending Access Requests** section with Role selector (`Cashier` / `Admin`), **Approve**, and **Dismiss**.
   - Fixed `'member'` → `'cashier'` role dropdown/fallback mismatch.
5. **Documentation:**
   - Added `docs/user-creation-and-access-flow.md`.

### Current Working Tree (Uncommitted)
- Modified: `app.js`, `firestore.rules`, `modules/auth.js`, `modules/settings.js`, `styles/main.css`
- Added: `docs/user-creation-and-access-flow.md`, `docs/handoff-rbac.md`

---

## Remaining Work for Next Session (Scenarios 1, 2, 5)

1. **Scenario 5 — Scalable Roles & Permissions (RBAC):**
   - Define role presets (e.g., `owner`, `admin`/`manager`, `inventory_manager`, `cashier`, optional `accountant`) and a granular permission matrix.
   - Enforce permissions across navigation, routes, UI actions, and `firestore.rules` (including who can manage staff in Settings).
2. **Scenario 1 — Purchase Price & Profit Visibility:**
   - Add `cost_price.view` permission (enabled for `owner`, configurable per-role and/or per-email override by Owner for selected admins).
   - Gate all `purchase_price`, cost margin, batch cost, dashboard profit, report profit, and CSV export fields behind `cost_price.view` while keeping free-tier client-side COGS/FIFO batch profit working.
3. **Scenario 2 — Owner Recovery:**
   - Provide a manual recovery path if the owner forgets their password AND loses access to their email (e.g., `scripts/recover-owner.js` via `firebase-admin` and/or co-owner support in Settings).

---

## Recommended Next Steps
1. Review and commit the completed Scenarios 3 & 4 changes on `feat/rbac-roles-permissions`.
2. Finalize the RBAC role & permission matrix with the user, then implement Scenarios 1, 5, and 2.
