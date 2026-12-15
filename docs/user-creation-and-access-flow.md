# User Creation & Shop Access Flow

This document describes how Vikretha handles account creation, login authorization, staff status tracking, and shop access modes on the **Firebase Spark (Free) Tier**.

---

## Architecture: Two-Layer Access Check

Vikretha separates **authentication** from **shop authorization**:

1. **Firebase Authentication (Identity):** Verifies email and password.
2. **Firestore `shops/{shopId}/config/main` (Authorization):** Checks whether the user's normalized email is listed in `authorized_emails` and determines their role in `staff_roles`.

Every sign-in and account creation passes through a pre-shell authorization gate in `app.js` (`onAuthStateChanged`) **before** the app shell or any shop routes are mounted.

---

## Access Flows

### Flow A: First-Time Shop Setup (Owner Bootstrap)
1. When `shops/{shopId}/config/main` does not exist yet, the first user who signs up via **Create an account** (`modules/auth.js`) triggers `bootstrapShopConfig()`.
2. `config/main` is created with:
   - `authorized_emails: [ownerEmail]`
   - `staff_roles: { [ownerEmail]: "owner" }`
   - `accessMode: "invite_only"` (default)
3. `app.js` waits briefly if needed for bootstrap to complete, verifies authorization, records the owner's `staff_profiles` entry, and mounts the full app.

---

### Flow B: Standard Staff Onboarding (Invite-First)
1. **Owner** opens **Settings → Staff Access** (`modules/settings.js`), enters the staff member's email, selects a role (`Cashier` or `Admin`), and clicks **Add**.
   - Email is normalized to lowercase and added to `config/main.authorized_emails` and `config/main.staff_roles`.
   - Because the staff member has not signed in yet, their status badge displays **`Pending Sign-in`**.
2. **Staff Member** opens Vikretha and creates an account (or signs in) using that email.
3. `app.js` verifies the email is in `authorized_emails`, upserts `shops/{shopId}/staff_profiles/{email}` with `status: "active"` and `lastLoginAt`, and mounts the app.
4. In Settings, the staff member's badge automatically updates to **`Active`**.

---

### Flow C: Uninvited Users (Configurable via Shop Access Mode)

Owners can choose between two access modes in **Settings → Shop Access Mode**:

#### 1. Strict Invite-Only (`invite_only` — Default & Recommended)
- If an uninvited user signs in or creates an account, `app.js` blocks them **before** mounting the app shell.
- They see the **Access Required** screen displaying:
  - Their signed-in email
  - Message: *"Please check with owner/supervisor to grant permission to your email."*
  - **Sign Out** button only (no request button).

#### 2. Allow Access Requests (`request_access`)
- If enabled by the owner in Settings, uninvited users see the **Access Required** screen with a **Request Access** button.
- Clicking **Request Access** creates a single document at `shops/{shopId}/access_requests/{email}` (`{ email, uid, requestedAt }`).
- In **Settings → Pending Access Requests**, the owner sees the request with:
  - Role selector (`Cashier` / `Admin`)
  - **Approve** button (adds email to `config/main`, assigns role, deletes the request doc)
  - **Dismiss** button (deletes the request doc)

---

### Flow D: Users Added Manually in Firebase Console Authentication
- Adding a user in **Firebase Console → Authentication** creates their login credentials, but does not add them to `config/main`.
- **When `invite_only` is active:** When that user signs in, they see *"Please check with owner/supervisor to grant permission to your email."* Once the owner adds their email in Settings, they can sign in immediately and their status becomes **`Active`**.
- **When `request_access` is active:** When that user signs in, they can click **Request Access** and appear directly under **Pending Access Requests** in Settings for 1-click approval.

---

## Firestore Data Model & Security Rules

| Path | Purpose | Who Can Read | Who Can Write |
| :--- | :--- | :--- | :--- |
| `shops/{shopId}/config/main` | `authorized_emails`, `staff_roles`, `accessMode`, shop settings | Any authenticated user | `owner` only (or first-time bootstrap) |
| `shops/{shopId}/staff_profiles/{email}` | Tracks `{ uid, email, status: 'active', lastLoginAt }` | `owner`, `admin`, or the user themselves | Authorized user (own doc only); `owner` can delete |
| `shops/{shopId}/access_requests/{email}` | Stores pending access requests when `accessMode == 'request_access'` | `owner` or the requesting user | Authenticated user (own doc only, when `accessMode == 'request_access'`); `owner` can delete |

---

## Files Updated
- `firestore.rules` — Added `staff_profiles` and `access_requests` rules.
- `app.js` — Added pre-shell authorization gate, `Access Required` screen, `staff_profiles` sync, and route/hashchange protection.
- `modules/auth.js` — Normalized emails to lowercase and set default `accessMode: 'invite_only'` on bootstrap.
- `modules/settings.js` — Added **Shop Access Mode** toggle, `Active` / `Pending Sign-in` badges, **Pending Access Requests** approval UI, and fixed `cashier` role naming.
- `styles/main.css` — Added styles for role badges, status badges, access mode cards, and request actions.
