# Customers Directory & Read-Only Customer Reports — Implementation Spec

**Branch:** `feat/customers-directory-and-reports` (branched from `upstream/main`)  
**Status:** Implemented (Ready for PR)

---

## 1. Objectives

1. **Dedicated Customers Menu & Screen (`#/customers`, `#/customers/:id`)**
   - Add a **Customers** menu item in the desktop sidebar.
   - Mobile navigation rule:
     - If the user has access to **≤ 5** nav items, show all of them in the bottom bar.
     - If the user has access to **> 5** nav items (e.g. all 6: Dashboard, Sale, Inventory, Customers, Reports, Settings), keep the primary 5 (`Dashboard`, `Sale`, `Inventory`, `Reports`, `Settings`) in the bottom bar and place additional items (`Customers`) in a clickable **"More"** menu in the mobile header.
     - Desktop sidebar always shows all accessible items.
   - Dedicated `#/customers` directory (search, sort, add customer) and `#/customers/:id` detail/edit screen.

2. **Unique Customer IDs & Extended Profile Fields**
   - Phone numbers are mutable and **must not** be used as the Firestore document ID for new customers.
   - New customers use Firestore auto-generated unique IDs (`shops/{shopId}/customers/{customerId}`). Existing customer documents retain their current document IDs as unique identifiers while `phone` is editable as a field.
   - Customer schema:
     - `name` (string)
     - `phone` (string)
     - `email` (string)
     - `gstin` (string)
     - `note` (string)
     - `salesCount` (number, incremented on checkout)
     - `totalBilled` (number, incremented on checkout & adjusted on sale amendment)
     - `lastSaleAt` (Timestamp)
     - `createdAt`, `updatedAt` (Timestamp)

3. **Read-Only Customers in Reports (`#/reports/customers`)**
   - Customers tab in Reports is strictly **read-only**.
   - Shows summary KPIs (Total Customers, Total Billed, Repeat Customers, Average Spend) and per-customer metrics (**Sales Count**, **Total Billed**, **Average Bill**, **Last Sale**).
   - Clicking a customer name/row opens a **slide-over detail panel** (matching the Sale Report slide-over) with read-only customer info, stats, recent bills, and an **"Edit Customer Info"** button that routes to `#/customers/<id>`.

4. **Plug-and-Play Architecture & Keyboard UX**
   - Extract all customer data operations (normalization, lookup, upsert, save, delete, bill queries, formatting) into a shared `lib/customers.js` service module so `billing.js`, `customers.js`, `reports.js`, and `receipt.js` depend on a single clean interface.
   - Full keyboard support: `Enter` / `Space` to open rows, `Esc` to close slide-overs/menus, `Alt+C` shortcut (desktop) to jump to Customers, and logical `Tab` order in forms.

---

## 2. File Changes

| File | Purpose |
| :--- | :--- |
| `lib/customers.js` | **New.** Shared plug-and-play customer repository (CRUD, phone/GSTIN validation, `customer_phone_index` lookup with `{ customerId, name }`, checkout upsert, bill lookup, summary helpers). |
| `firestore.rules` | Add `shops/{shopId}/customer_phone_index/{phoneKey}` (`allow get` for `billing.create`/`customers.view`, `allow list: if false`) so cashiers can auto-fill names and upsert without duplicates while keeping the directory private. |
| `lib/rbac.js` | Add `customers` route access (`customers.view`) and update `getDefaultRoute()` fallback to `'customers'`. |
| `app.js` | Add `customers` nav icon, `PROTECTED_ROUTES`, `_routeTitles`, `Alt+C` shortcut, and responsive mobile "More" overflow menu when > 5 nav items are authorized. |
| `modules/customers.js` | **New.** Dedicated `#/customers` list + `#/customers/:id` edit/detail screen. |
| `modules/billing.js` | Use `lib/customers.js` to upsert customer (auto-ID for new customers), increment `salesCount` & `totalBilled`, and store `customer_id` on `sales`. |
| `modules/reports.js` | Make Customers tab read-only with Sales Count & Total Billed columns, summary bar, slide-over modal on row click, "Edit Customer Info" button → `#/customers/<id>`, and adjust `totalBilled` on `sales.amend`. |
| `modules/receipt.js` | Route customer history link to `#/customers/<id>` (resolved via `customer_id` or `customer_phone`). |
| `styles/main.css` | Styles for `#/customers`, `#/customers/:id`, mobile "More" menu, and Reports customer table/slide-over. |
| `scripts/backfill-customers.js` | **New.** One-time script to backfill `salesCount` and `totalBilled` on existing customer docs from `sales`. |

> **Deprecation Note:** `ensureAllCustomersBackfilled()` in `lib/customers.js` (and its call sites in `modules/customers.js` and `modules/reports.js`) is marked `@deprecated` / `TODO(remove-future-release)` for removal in a future release once legacy shops are migrated.
