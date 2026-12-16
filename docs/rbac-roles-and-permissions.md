# Vikretha RBAC — Roles, Permissions & Sensitive Data Gating

Vikretha implements **Role-Based Access Control (RBAC)** with **Role Presets + Per-User Permission Overrides**, designed to work on **100% Firebase Spark (Free) Tier** (client-side enforcement + Firestore Security Rules, with no Cloud Functions).

This model supports both:
- **Small shops:** Assign one all-rounder staff member **`Admin / Manager`** and toggle individual permissions (such as `cost_price.view`) on or off.
- **Commercial shops:** Assign specialized presets (`Cashier`, `Inventory Manager`, `Accountant`, `Admin / Manager`) and customize per-user exceptions when needed.

---

## 1. Role Presets

| Role Key | Display Name | Default Landing Route | Intended Scope |
| :--- | :--- | :--- | :--- |
| `owner` | **Owner** | `#/dashboard` | Full shop control: all modules, profit/cost data, staff/roles, sale amendments, and settings. |
| `admin` | **Admin / Manager** | `#/dashboard` | All-in-one operational preset: Billing, Inventory, Batches, Reports, Exports, Customers, and read-only Settings. |
| `inventory_manager` | **Inventory Manager** | `#/inventory` | Stock, item catalog, and purchase batches (`#/reports/batches`). No POS billing or sales reports. |
| `cashier` | **Cashier** | `#/billing` | Front-desk POS billing and receipt generation (`#/receipt/:id`). Legacy `'member'` maps here. |
| `accountant` | **Accountant** | `#/dashboard` | Read-only financial access: Dashboard, Sales Reports, Inventory view, and Excel exports. |

---

## 2. Permission Matrix (`resource.action`)

Sensitive permissions (**bolded**) are **disabled by default** for all non-owner roles.

| Category | Permission Key | Description | `owner` | `admin` | `inventory_manager` | `cashier` | `accountant` |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **Sensitive Data** | **`cost_price.view`** | View purchase costs, margins %, batch costs, COGS & profit | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Sensitive Data** | **`exports.include_pii`** | Include customer phone numbers in Excel exports | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Sensitive Data** | **`customers.view`** | View customer directory, history & billing phone autocomplete | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Dashboard & Reports** | `dashboard.view` | View Dashboard revenue KPIs & trend charts | ✅ | ✅ | ❌ | ❌ | ✅ |
| **Dashboard & Reports** | `reports.view` | View store-wide Sales Reports & receipts | ✅ | ✅ | ❌ | ❌ | ✅ |
| **Dashboard & Reports** | `exports.run` | Export Sales & Inventory to Excel | ✅ | ✅ | ❌ | ❌ | ✅ |
| **Billing & Sales** | `billing.create` | Create sales in POS & generate receipts | ✅ | ✅ | ❌ | ✅ | ❌ |
| **Billing & Sales** | **`sales.amend`** | Edit submitted bills (with audit trail) | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Inventory & Batches** | `inventory.view` | View Inventory screen (read-only if edit disabled) | ✅ | ✅ | ✅ | ❌ | ✅ |
| **Inventory & Batches** | `inventory.edit` | Add/edit items, prices & stock; save ad-hoc items | ✅ | ✅ | ✅ | ❌ | ❌ |
| **Inventory & Batches** | `inventory.delete` | Delete items from inventory | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Inventory & Batches** | `batches.manage` | Create/tag purchase batches & view Batches tab | ✅ | ✅ | ✅ | ❌ | ❌ |
| **Administration** | `settings.view` | View Settings & read-only Staff Roster | ✅ | ✅ | ❌ | ❌ | ❌ |

---

## 3. Sensitive Data Gating (`cost_price.view` & `exports.include_pii`)

When `cost_price.view` is disabled:
- **Dashboard (`modules/dashboard.js`):** Hides Today's Profit & Margin %, Month's Profit & Margin %, Today's Batch Cost KPI card, Batch Earned/Projected Profit, and Monthly Report Gross Profit box.
- **Inventory (`modules/inventory.js`):** Hides inline `Cost: ₹X (Y%)` badges, Purchase Cost input & Purchase GST toggle, Margin preview badge, WAC Restock Assistant, and New Batch cost/profit summaries. Existing stored `purchase_price` values are preserved when editing selling price or stock.
- **Reports (`modules/reports.js`):** Hides `Cost`, `Profit`, `Total COGS`, and `Gross Profit` in the Sale Detail slide-over; hides batch cost/profit KPIs, `Unit Cost`, and `Earned Profit` in the Batches tab and `+ Tag Items` modal.
- **Excel Exports (`modules/export.js`, `modules/reports.js`):** Omits `COGS`, `Gross Profit`, and `Margin %` columns from Sales exports and `Purchase Cost` from Inventory exports.
- **Background COGS:** `modules/billing.js` still computes FIFO/COGS and records profit fields on checkout so Owner reports remain accurate.

When `exports.include_pii` is disabled:
- **Excel Exports (`modules/export.js`, `modules/reports.js`):** Omits the `Phone` column from Sales exports.

---

## 4. Permission Resolution & Firestore Schema

Stored in `shops/{shopId}/config/main`:

```json
{
  "authorized_emails": ["owner@shop.com", "manager@shop.com"],
  "staff_roles": {
    "owner@shop.com": "owner",
    "manager@shop.com": "admin"
  },
  "role_permissions": {
    "admin": {
      "cost_price.view": true
    }
  },
  "user_permissions": {
    "manager@shop.com": {
      "exports.include_pii": true
    }
  }
}
```

**Resolution precedence for `(email, perm)`:**
1. If `role === 'owner'` → always `true`
2. `user_permissions[email][perm]` (if boolean)
3. `role_permissions[role][perm]` (if boolean)
4. `ROLE_DEFAULTS[role][perm]`

> **Note:** Email keys contain `.`, so client updates use Firestore `FieldPath('user_permissions', email)` and `FieldPath('staff_roles', email)` instead of dot-notation strings.

---

## 5. Security & Route Enforcement

- **Firestore Security Rules (`firestore.rules`):**
  - `hasPermission(shopId, perm, defAdmin, defInvMgr, defCashier, defAccountant)` mirrors `lib/rbac.js` defaults and evaluates `user_permissions` and `role_permissions` on the server.
  - `config/main` writes remain **`owner`-only** to prevent staff privilege escalation.
  - Cashier stock updates during checkout protect `purchase_price`, `price`, `name`, and `unit` from modification.
- **Navigation & Routing (`app.js`):**
  - Sidebar and mobile bottom nav render only authorized routes.
  - Unauthorized direct hash navigation redirects to `getDefaultRoute(rbac)`.

---

## 6. Settings UI (`modules/settings.js`)

Settings are organized into tabs (`#/settings/<tab>`):
- **Owner:**
  1. **Shop & Tax** (`shop`): Shop Identity, GST Defaults
  2. **Branding & Theme** (`branding`): Theme Palette, Receipt Branding, Login Screen
  3. **Staff & Access** (`staff`): Shop Access Mode, Staff list, Add Staff, inline role switcher, per-user **Perms** override modal (`Default` / `Allow` / `Deny`), and Pending Access Requests (with live count badge)
  4. **Roles & Permissions** (`roles`): Role preset toggles & Reset to Defaults
- **Non-Owner with `settings.view`:**
  1. **My Permissions** (`permissions`): Active role and allowed/restricted capabilities
  2. **Staff Roster** (`roster`): Read-only staff directory
