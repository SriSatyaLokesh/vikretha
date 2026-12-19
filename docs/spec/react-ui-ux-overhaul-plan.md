# Vikretha / Sumukha — Option 1 UI/UX Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` (recommended here for cohesive code + lower token usage with strict per-task test gates and final `review` + `security-review`) or `superpowers:subagent-driven-development`. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Overhaul Vikretha's core UI from Vanilla HTML/CSS/JS to a typed, WCAG-accessible, keyboard-first React 19 + TypeScript + Vite + Tailwind CSS v4 + `shadcn/ui` PWA across all modern screen sizes (360px mobile to 2560px+ ultrawide), while preserving 100% compatibility with Firebase Auth/Firestore, offline persistence, `shop.config.js`, and free static hosting on GitHub Pages and Cloudflare Pages.

**Architecture:** Replace manual DOM template rendering in `app.js` and `modules/*.js` with a Vite-bundled React 19 SPA using hash routing (`/#/route`), CSS-variable-driven Tailwind v4 themes mapped to all 11 `THEME_PALETTES`, `shadcn/ui` (Radix/Base UI) accessible primitives, `@tanstack/react-table` data views, and `vite-plugin-pwa` offline caching. Keep `./shop.config.js` at the repo root (served in dev and copied unbundled into `dist/shop.config.js` by a small Vite plugin) and port core domain logic (`lib/costing.js`, `lib/rbac.js`, `lib/customers.js`, `lib/firebase-init.js`, Canvas 2D receipt rendering) into typed, unit-tested `src/lib/` modules without changing Firestore schemas or security rules.

**Tech Stack:** React 19, TypeScript, Vite (`base: './'`), Tailwind CSS v4 (`@tailwindcss/vite`), `shadcn/ui` (Radix / Base UI), `lucide-react`, `cmdk`, `@tanstack/react-table`, `sonner`, `vite-plugin-pwa`, Firebase JS SDK v10+, lazy SheetJS (`xlsx`), Vitest + React Testing Library + `vitest-axe`, Playwright + `@axe-core/playwright`, Lighthouse CI.

**Reference Baseline:** `upstream/main` (`vikretha`) and `.gemini/rules/keyboard-accessibility.md`.

---

## Global Constraints

- **Zero backend breakage:** Keep Firestore document paths (`/shops/{SHOP_ID}/...`), `firestore.rules`, and `lib/rbac.js` permission resolution precedence (`owner` > `user_permissions` > `role_permissions` > `ROLE_DEFAULTS`) unchanged.
- **Runtime `shop.config.js`:** Root `./shop.config.js` MUST remain at the repo root (copied unbundled into `dist/shop.config.js` and loaded at runtime) so forks can still edit credentials/theme directly on GitHub without path changes or merge conflicts.
- **Static hosting portability:** Vite MUST use `base: './'` and hash routing (`/#/route`) so the same `dist/` works on GitHub Pages subpaths (`/vikretha/`) and Cloudflare Pages roots (`/`).
- **Cashier & POS-grade color/theming:** Do NOT blindly reuse legacy `styles/main.css` colors. Re-design every component's palette and surface hierarchy across all 11 `THEME_PALETTES` + `[data-dark="true"]` for long-shift cashier ergonomics: low-glare canvas vs. crisp card elevation, clear checkout/cart separation, unmistakable semantic status colors (in-stock/paid, low-stock/partial, out-of-stock/void, payment mode pills), and zero FOUC on reload.
- **WCAG 2.1/2.2 AA contrast:** All normal text `>= 4.5:1`; UI component borders, icons, and focus rings `>= 3:1` (never white text on `#f97316` if ratio falls below threshold without darkened fill/text adjustment).
- **Keyboard & dirty-form rules:** Enforce `.gemini/rules/keyboard-accessibility.md` (`Tab`, `Shift+Tab`, `Enter`/`Space`, `Escape` stack closing + focus restoration, `:focus-visible` rings, focus preservation across live re-renders) plus unsaved-changes confirmation before dismissing dirty dialogs/sheets.
- **Numeric clarity:** Apply `tabular-nums` to all prices, stock counts, batch quantities, GST figures, and KPI metrics.
- **Modern viewports:** Full parity from `360px` mobile (`100dvh`, safe-area padding, `>= 44x44px` touch targets), `640px–1023px` tablets/foldables, `1024px–1439px` desktops, up to `2560px` ultrawide (`max-w-[1600px]` bounds + `@container` queries).
- **Lighthouse budgets:** Performance `>= 95`, Accessibility `= 100`, Best Practices `= 100`, SEO `>= 90`, offline PWA installability verified.
- **CI quota protection:** Workflows MUST ignore `docs/**`, `README.md`, and `.planning/**` and cancel superseded non-production runs.

---

## Review Focus

1. **Dirty-form dismissal data loss:** Pressing `Escape` or clicking outside an edited Inventory item/batch/restock form or Billing ad-hoc sheet silently discards typed fields (owned by **Task 4** and **Tasks 7 & 9**).
2. **POS shortcut collision (`Ctrl+Enter` vs. `Enter`):** Submitting a sale with `Ctrl+Enter` while `#product-search` is focused accidentally triggers the search `Enter` handler and adds an extra item to the cart (owned by **Task 7**).
3. **Focus loss on live re-renders:** Incrementing cart quantity, toggling a batch/GST checkbox, or filtering rows destroys DOM focus and drops focus to `<body>` (owned by **Tasks 4, 7, 9, 11**).
4. **Low-contrast accent themes:** Primary `#f97316` (Orange), `#10b981` (Emerald), `#0ea5e9` (Sky), and `#d4af37` (Gold) with white text or subtle borders fail WCAG AA contrast in light or dark mode (owned by **Task 3** and **Task 12**).
5. **Stale PWA cache / broken `shop.config.js` fetch:** Service worker precache serves outdated `shop.config.js` or misses relative `./` subpath assets on GitHub Pages (owned by **Task 1** and **Task 12**).

---

## 1. Old vs. New Comparison (`vikretha` `main` vs. Option 1)

| Area | Existing (`vikretha` `main`) | New (Option 1 Overhaul) | What Changes / Stays Same |
| :--- | :--- | :--- | :--- |
| **Core UI & Language** | Vanilla JS (ES Modules), HTML template strings in `modules/*.js`, `app.js` | **React 19 + TypeScript** (`src/pages/`, `src/components/`) | **Changed:** Typed, declarative components replace manual DOM string injection & event re-binding. |
| **Build Tooling** | Zero build step (`serve` / `python3 -m http.server`) | **Vite (`base: './'`)** | **Changed:** Adds fast `npm run build` (`dist/`) with route code-splitting & tree-shaking. |
| **Styling & Themes** | Single ~3,000-line plain CSS file (`styles/main.css`) with `[data-theme]` / `[data-dark]` | **Tailwind CSS v4 (`@tailwindcss/vite`)** + semantic CSS tokens | **Changed:** Modular utility/token styling; all **11 `THEME_PALETTES` + dark mode preserved** and contrast-audited for WCAG AA. |
| **UI Primitives & Icons** | Custom `lib/modal.js`, `lib/toast.js`, inline SVGs in `app.js` | **`shadcn/ui` (Dialog, Sheet, Combobox, Select, Tabs)** + `sonner` + `lucide-react` | **Changed:** Replaces custom overlays/toasts with accessible, focus-trapped primitives & unified icons. |
| **Tables & Lists** | Custom HTML tables & card lists per module | **`@tanstack/react-table`** (with mobile card view) | **Changed:** Unified sorting, filtering, `tabular-nums`, and keyboard row navigation across Inventory, Customers, and Reports. |
| **Command & Keyboard UX** | `.gemini/rules/keyboard-accessibility.md` manual handlers | **Radix/Base UI focus management + `cmdk` (`Ctrl/Cmd+K`) + POS hotkeys (`/`, `Esc`, `?`)** | **Upgraded:** Keeps focus restoration & zero focus loss on re-render, plus adds instant global command palette & POS shortcuts. |
| **Screen Sizes** | Mobile bottom nav (`<1024px`) + desktop sidebar (`>=1024px`) | **Fluid 4-tier layout:** Mobile (`360px+` + safe-area), Tablet/Foldable rail (`640px+`), Desktop (`1024px+`), Ultrawide (`1440px–2560px+` `@container` + `max-w`) + `100dvh` | **Upgraded:** Eliminates mobile keyboard/viewport cramping and prevents ultrawide monitor over-stretching. |
| **Routing** | Custom hash router (`/#/route`) in `app.js` | **Hash Router (`/#/route`)** with `React.lazy` routes | **Same URLs, New Engine:** Keeps all `#/` routes & GitHub Pages subpath compatibility while adding lazy chunk loading. |
| **PWA & Offline Cache** | Manual `sw.js` (`APP_SHELL` list, `vikretha-v6`) | **`vite-plugin-pwa` (Workbox)** | **Changed:** Automatically precaches hashed Vite chunks and icons; manual file list no longer needed. |
| **Charts & Exports** | Custom `lib/svg-chart.js` + lazy CDN SheetJS (`modules/export.js`) | **Accessible SVG Charts** + lazy-loaded SheetJS (`xlsx`) | **Upgraded:** Adds keyboard-accessible chart tooltips & cleaner layouts; keeps SheetJS lazy-loaded. |
| **Receipts** | Canvas 2D generator + WhatsApp share (`modules/receipt.js`) | **Canvas 2D generator + WhatsApp share** (typed React wrapper) | **Preserved:** Keeps 0 KB Canvas 2D rendering & print/WhatsApp workflows intact. |
| **Backend, Auth & RBAC** | Firebase v10.12.0 CDN (Auth + Firestore + IndexedDB offline) + `lib/rbac.js` | **Firebase v10+ SDK (Auth + Firestore + IndexedDB offline)** + typed `src/lib/rbac.ts` | **Same Data & Security:** Keeps Firestore schema (`/shops/{SHOP_ID}/...`), `firestore.rules`, offline persistence, and RBAC precedence untouched. |
| **Shop Config** | Root `shop.config.js` (ES module export) | **Root `shop.config.js`** (copied unbundled into `dist/` by Vite, loaded at runtime) | **Preserved:** Same path and exports; forkers edit `shop.config.js` in GitHub UI with zero path changes. |
| **Deployment** | GitHub Pages "Deploy from a branch" (`~20–45s`), no `.github/workflows` | **GitHub Actions → GitHub Pages (`~55–95s`)** & **Cloudflare Pages (`~45–75s`)** | **Changed:** Requires one-time switch to GitHub Actions (or Cloudflare Pages, which also works free for private repos). |

---

## 2. Complete Tech Stack & AI Skills Mapping

### Stack Packages
- **Core:** `react`, `react-dom`, `react-router-dom` (HashRouter), `typescript`, `vite`, `@vitejs/plugin-react`
- **Styling & UI:** `tailwindcss`, `@tailwindcss/vite`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner`, `cmdk`, `@tanstack/react-table`, `shadcn/ui` components
- **PWA & Data:** `vite-plugin-pwa`, `firebase` (v10+ modular Auth + Firestore), `xlsx` (dynamically imported on export only)
- **Testing & Quality:** `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `vitest-axe`, `@playwright/test`, `@axe-core/playwright`, `@lhci/cli`

### AI Skills Registry & Active Following List

> **Note:** To avoid conflicting rules and keep token usage lean, only high-value, non-overlapping external skills (`shadcn`, `impeccable`, `performance`, `seo`) were installed into `.agents/skills/` (ignored by `.gitignore`). Overlapping external packs (`emilkowalski/skills`, `jakubkrehel/skills`, `ui-ux-pro-max-skill`, `Nutlope/hallmark`) were intentionally skipped because installed skills already cover their scope.

| Workstream | Active Skills Followed (Global + `.agents/skills/`) | Intentionally Skipped (Redundant / Low Fit) |
| :--- | :--- | :--- |
| **Execution & Quality Discipline** | `executing-plans`, `tdd`, `review`, `verification-before-completion` | — |
| **React & `shadcn/ui`** | `react-best-practices`, `shadcn` *(installed in `.agents/skills/shadcn`)* | — |
| **Design Direction, Color & Layout** | `impeccable` *(installed in `.agents/skills/impeccable`)*, `frontend-design`, `design-an-interface`, Mobbin (`redesign-screen`, `search`, `best-practices`) | `ui-ux-pro-max-skill`, `Nutlope/hallmark` |
| **Micro-interactions & UI Polish** | `make-interfaces-feel-better`, `userinterface-wiki`, `web-design-guidelines` | `emilkowalski/skills`, `jakubkrehel/skills` (`better-ui`) |
| **Keyboard & WCAG Accessibility** | `accessibility`, `.gemini/rules/keyboard-accessibility.md` | `jakubkrehel/skills` (`better-accessibility`) |
| **RBAC, Auth & Data Security** | `security-review` *(STRIDE pass on Auth, RBAC `cost_price.view`, `exports.include_pii`, Firestore)*, `best-practices` | — |
| **Lighthouse & Core Web Vitals** | `web-quality-audit`, `core-web-vitals`, `performance`, `seo` *(last two installed in `.agents/skills/`)*, `agent-browser` | — |

### Execution & Deployment Policy
- **Zero deployment-specific config:** Keep root `./shop.config.js` runtime-loaded, Vite `base: './'`, and hash routing (`/#/route`) so the exact same `npm run build` (`dist/`) deploys unchanged to GitHub Pages, Cloudflare Pages, or any static host at the user's choice.
- **Recommended execution for clean code + fewer tokens:** **Native (`executing-plans`)** with mandatory `tsc --noEmit` + Vitest + Axe gates per task, followed by one final `review` + `security-review` + `verification-before-completion` pass (cutting token usage ~3–4× vs. spawning 24 per-task/per-review subagents).

---

## 3. GitHub Pages & Cloudflare Pages Quota & Usage Figures

> **Note:** Platform limits reflect documented free-tier quotas; Option 1 resource figures are engineering estimates for a ~10–15 screen React + Vite + Tailwind + `shadcn/ui` PWA with lazy-loaded Reports/SheetJS.

### GitHub Pages + GitHub Actions (Free Tier)

| Metric | GitHub Free Limit | Estimated Option 1 Usage | Impact / Notes |
| :--- | :--- | :--- | :--- |
| **Repo Visibility** | Public repos free *(private repo Pages requires paid GitHub plan)* | Works free on public repos | Use Cloudflare Pages if the repo must remain private. |
| **GitHub Actions Minutes** | **Unlimited** (public repos)<br>**2,000 min/month** (private repos) | **0 deducted** (public)<br>**~1–2 min/deploy** (private, cached `npm ci`) | On private repos, **50 deploys/month ≈ 50–100 min (~2.5%–5% of quota)**. Cold-cache builds take ~1.5–2.5 min. |
| **Published Site Size** | **1 GB** max `dist/` | **~0.8–2.5 MB** total | **< 0.3%** of site size limit. |
| **Builds per Hour** | **10 builds/hr** soft cap (default branch Jekyll only) | **Bypassed** by Actions artifact deploy | `concurrency: { cancel-in-progress: true }` prevents wasted queued runs. |
| **Monthly Bandwidth** | **100 GB/month** soft limit | **~150–300 KB** cold shell load; **~0 KB** repeat loads (PWA cache) | **10,000 cold visits/month ≈ 1.5–3 GB (~1.5%–3% of quota)**. |
| **Deployment Time** | **10 min** timeout per job | **~55–95 sec** (cached)<br>**~1.5–2.5 min** (cold cache) | Compared to ~20–45 sec on current plain HTML/CSS/JS. |

### Cloudflare Pages (Free Tier)

| Metric | Cloudflare Free Limit | Estimated Option 1 Usage | Impact / Notes |
| :--- | :--- | :--- | :--- |
| **Repo Visibility** | **Public & Private repos** free | Both fully supported | Best zero-cost option if `sumukha` stays private. |
| **Monthly Builds** | **500 builds/month** (account-wide across all projects) | **1 build** per push or PR preview | **60 deploys/month = 12% of quota**. Restrict preview branches if hosting multiple shops under one account. |
| **Concurrent Builds** | **1 build** at a time per account | **~45–75 sec** per build | Simultaneous pushes queue sequentially instead of failing. |
| **File Count & Max File** | **20,000 files** max, **25 MiB** max per file | **~15–40 files**, largest **< 500 KB** | **< 2%** of per-file cap (SheetJS kept lazy-loaded). |
| **Bandwidth & Requests** | **Unlimited** static bandwidth & requests | **0%** of any cap | Unmetered for static SPAs. |
| **Pages Functions (Workers)** | **100,000 req/day** | **0 used** | Client-side React SPA + Firebase requires zero server functions. |
| **Build Timeout** | **20 min** max per build | **~45–75 sec** | Well below timeout (~30× headroom). |

### Quota-Saving CI Rules
1. Add `paths-ignore: ['docs/**', 'README.md', '.planning/**']` in `.github/workflows/deploy.yml` and Cloudflare build watch paths.
2. Add GitHub Actions `concurrency` cancellation on non-production branches.
3. Optional 0-build Cloudflare path: if hosting many shops under one Cloudflare account approaches 500 builds/month, build in public GitHub Actions (unlimited minutes) and push `dist/` via `wrangler pages deploy` (**0** Cloudflare builds used).

---

## 4. Target File & Directory Structure

```text
shop.config.js                # Runtime shop config at repo root (copied unbundled to dist/)
shop.config.js.template       # Template synced with 11 THEME_PALETTES
public/
  icons/                      # Existing PWA icons (192, 512)
  .nojekyll
src/
  main.tsx                    # React entry + runtime config boot
  App.tsx                     # HashRouter + lazy route guards + ThemeProvider + Toaster
  index.css                   # Tailwind v4 @theme + 11 palettes + dark mode + utilities
  lib/
    config.ts                 # Typed runtime loader for ./shop.config.js + setup validation
    firebase.ts               # Firebase Auth/Firestore + IndexedDB persistence + theme sync
    rbac.ts                   # Typed RBAC presets, resolution, route guards
    costing.ts                # Typed WAC, GST, barcode, batch allocation
    customers.ts              # Typed phone normalization, validation, Firestore CRUD
    receipt-canvas.ts         # Canvas 2D receipt renderer + WhatsApp share helper
    export-xlsx.ts            # Lazy SheetJS dynamic import + workbook builders
    shortcuts.ts              # Modifier-aware hotkey hook (ignores plain keys in inputs)
  components/
    ui/                       # shadcn/ui primitives (Button, Dialog, Sheet, Table, Select, etc.)
    layout/                   # AppShell, Sidebar, BottomNav, TopBar, SyncBadge, CommandPalette, ShortcutHelp
    charts/                   # Accessible SVG AreaChart (7-day & 30-day)
    common/                   # DirtyGuardDialog, DataTable, StatCard, EmptyState, SetupRequired
  pages/
    AuthPage.tsx
    UnauthorizedPage.tsx
    DashboardPage.tsx
    BillingPage.tsx
    ReceiptPage.tsx
    InventoryPage.tsx
    CustomersPage.tsx
    ReportsPage.tsx
    SettingsPage.tsx
    AdminSettingsPage.tsx
tests/
  unit/                       # Vitest unit tests (rbac, costing, customers, config, themes)
  components/                 # RTL + vitest-axe + keyboard interaction tests
  e2e/                        # Playwright multi-viewport + keyboard-only + Lighthouse checks
.github/workflows/
  ci.yml                      # Typecheck + Vitest + Build + Playwright/Axe
  deploy.yml                  # GitHub Pages artifact deploy (paths-ignore + concurrency)
```

---

## 5. Detailed Implementation Tasks

### Task 1: Vite, React 19, TypeScript, Tailwind v4, PWA & CI/CD Scaffold

**Files:**
- Create: `vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`, `components.json`, `.github/workflows/deploy.yml`, `.github/workflows/ci.yml`
- Modify: `package.json`, `index.html`, `manifest.json`
- Move/Copy: `icons/` -> `public/icons/` (keep `./shop.config.js` and `./shop.config.js.template` at repo root; Vite plugin serves/copies `./shop.config.js` to `dist/shop.config.js`)
- Test: `tests/unit/build-output.test.ts`

**Interfaces:**
- Produces: `npm run dev`, `npm run build` (`dist/index.html`, `dist/shop.config.js`, `dist/sw.js`, `dist/manifest.webmanifest`), `npm run test`, `npx tsc --noEmit`.

- [ ] **Step 1: Write scaffold verification test (`tests/unit/build-output.test.ts`)**
  Assert that after `vite build`, `dist/shop.config.js` exists unbundled, `dist/index.html` uses relative `./` asset paths, and `dist/sw.js` excludes `shop.config.js` from immutable precaching (network-first for `shop.config.js`).
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run tests/unit/build-output.test.ts` — Expected: FAIL (`dist/` and Vitest config missing).
- [ ] **Step 3: Initialize Vite + React 19 + TS + Tailwind v4 + `vite-plugin-pwa`**
  Configure `vite.config.ts` with `base: './'`, `@tailwindcss/vite`, manual chunks (`firebase`, `react-vendor`), and `VitePWA` (`registerType: 'autoUpdate'`, Workbox `NetworkFirst` for `shop.config.js` and `StaleWhileRevalidate`/`CacheFirst` for hashed assets). Update `index.html` CSP & blocking pre-paint theme script (reading `vk_theme` and `vk_dark` from `localStorage`). Add `.github/workflows/deploy.yml` and `.github/workflows/ci.yml` with `paths-ignore` and `concurrency`.
- [ ] **Step 4: Run verification**
  Run: `npx tsc --noEmit && npm run build && npx vitest run tests/unit/build-output.test.ts`
  Expected: `dist/` builds cleanly and all assertions PASS.

---

### Task 2: Runtime `shop.config.js` Loader, Firebase Init & Typed Domain Core

**Files:**
- Create: `src/lib/config.ts`, `src/lib/firebase.ts`, `src/lib/rbac.ts`, `src/lib/costing.ts`, `src/lib/customers.ts`
- Test: `tests/unit/config.test.ts`, `tests/unit/rbac.test.ts`, `tests/unit/costing.test.ts`, `tests/unit/customers.test.ts`

**Interfaces:**
- Consumes: root `./shop.config.js` (`FIREBASE_CONFIG`, `SHOP_NAME`, `SHOP_ID`, `CURRENCY`, `LOCALE`, `WHATSAPP_NUMBER`, `LOGO_URL`, `THEME_COLOR`, `RECEIPT_FOOTER`, `COLOR_THEME`, `THEME_PALETTES`).
- Produces: `loadRuntimeConfig(): Promise<ShopConfig>`, `isFirebaseConfigValid(cfg): boolean`, `getFirebaseServices()`, plus full typed exports matching `upstream/main`'s `lib/rbac.js`, `lib/costing.js`, and `lib/customers.js`.

- [ ] **Step 1: Write unit tests for config validation, RBAC resolution, WAC/GST costing, and phone/customer validation**
  Port edge cases directly from `upstream/main`: `owner` always-true override, `user_permissions` > `role_permissions` > `ROLE_DEFAULTS`, `canAccessRoute`, `applyGst`, `computeWAC`, `allocateSaleToBatches`, `normalizePhoneDigits`, and `isFirebaseConfigValid` rejecting placeholder `YOUR-API-KEY`.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/unit/` — Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/config.ts`, `src/lib/firebase.ts`, `src/lib/rbac.ts`, `src/lib/costing.ts`, `src/lib/customers.ts`**
  Load `./shop.config.js` via dynamic runtime import (`/* @vite-ignore */`) with safe fallback to `SetupRequired` state when missing or unconfigured. Enable Firestore IndexedDB offline persistence identically to `lib/firebase-init.js`.
- [ ] **Step 4: Run tests and typecheck**
  Run: `npx tsc --noEmit && npx vitest run tests/unit/` — Expected: PASS.

---

### Task 3: Design Tokens, 11-Palette Contrast Audit & `shadcn/ui` Base Primitives

**Files:**
- Create: `src/index.css`, `src/components/theme/ThemeProvider.tsx`, `src/components/ui/*` (`button.tsx`, `input.tsx`, `label.tsx`, `card.tsx`, `badge.tsx`, `alert.tsx`, `dialog.tsx`, `sheet.tsx`, `select.tsx`, `popover.tsx`, `command.tsx`, `tabs.tsx`, `tooltip.tsx`, `table.tsx`, `checkbox.tsx`, `switch.tsx`)
- Test: `tests/unit/theme-contrast.test.ts`, `tests/components/ui-a11y.test.tsx`

**Interfaces:**
- Consumes: `THEME_PALETTES` from `src/lib/config.ts`.
- Produces: `ThemeProvider`, `useTheme()`, semantic CSS tokens (`--bg-app`, `--bg-surface`, `--bg-sidebar`, `--primary`, `--primary-foreground`, `--border`, `--ring`, `--destructive`), `.tabular-nums` utility, `prefers-reduced-motion` rules, and accessible `shadcn/ui` primitives.

- [ ] **Step 1: Write contrast ratio & component accessibility tests**
  In `tests/unit/theme-contrast.test.ts`, compute WCAG relative luminance contrast for every palette (`orange`, `emerald`, `sky`, `violet`, `rose`, `slate`, `gold`, `trueblack`, `warm`, `nord`, `sepia`) in both light and dark modes—asserting text/background `>= 4.5:1` and button/ring `>= 3:1`. In `tests/components/ui-a11y.test.tsx`, run `vitest-axe` on `Dialog`, `Sheet`, `Select`, and `Button` (verifying `>= 44px` mobile hit area class and `:focus-visible` ring).
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/unit/theme-contrast.test.ts tests/components/ui-a11y.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Author `src/index.css`, `ThemeProvider.tsx`, and install/customize `shadcn/ui` primitives**
  Design a cashier/POS-ergonomic color system across all 11 palettes + dark mode (do NOT copy legacy colors blindly): calm off-white / soft-slate canvas vs. elevated cards, clear sidebar-to-workspace separation, distinct high-confidence Checkout CTA tokens, unmistakable semantic stock/payment/error tokens, and WCAG AA contrast-safe primary fills/foregrounds (e.g., `#0f172a` or darkened accessible fills where orange/gold/sky fail white-text contrast). Configure responsive Dialog (centered modal `>= 640px`, bottom `Sheet` `< 640px` with `max-h-[90dvh]`), and enforce `100dvh` / `env(safe-area-inset-bottom)`.
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/unit/theme-contrast.test.ts tests/components/ui-a11y.test.tsx` — Expected: PASS.

---

### Task 4: Dirty-Form Guard, Global Keyboard Shortcut Engine & Command Palette

**Files:**
- Create: `src/lib/shortcuts.ts`, `src/components/common/DirtyGuardDialog.tsx`, `src/components/layout/CommandPalette.tsx`, `src/components/layout/ShortcutHelpDialog.tsx`
- Test: `tests/components/keyboard-guards.test.tsx`

**Interfaces:**
- Produces: `useHotkeys(bindings, deps)`, `useDirtyModalGuard({ isDirty, onConfirmDiscard })`, `<CommandPalette />` (`Ctrl/Cmd+K`), `<ShortcutHelpDialog />` (`?`).

- [ ] **Step 1: Write keyboard & dirty-guard tests (`tests/components/keyboard-guards.test.tsx`)**
  Verify:
  1. Pressing `Escape` or backdrop-click when `isDirty === true` opens confirmation instead of silently discarding data, and restoring focus returns to the opener when confirmed.
  2. Pressing plain `/` or `?` or `Enter` inside an `<input>`/`<textarea>` does NOT hijack typing or trigger global shortcuts.
  3. Pressing `Ctrl+Enter` does NOT fire plain `Enter` callbacks.
  4. `Ctrl/Cmd+K` opens `<CommandPalette />`, arrow keys navigate items, and `Escape` closes and restores focus.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/components/keyboard-guards.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement `shortcuts.ts`, `DirtyGuardDialog.tsx`, `CommandPalette.tsx`, `ShortcutHelpDialog.tsx`**
  Ensure modifier checks (`!e.ctrlKey && !e.metaKey && !e.altKey`) separate `Enter` from `Ctrl+Enter` cleanly.
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/components/keyboard-guards.test.tsx` — Expected: PASS.

---

### Task 5: Responsive App Shell, Hash Router & Auth / Unauthorized Flow

**Files:**
- Create: `src/App.tsx`, `src/components/layout/AppShell.tsx`, `src/components/layout/Sidebar.tsx`, `src/components/layout/BottomNav.tsx`, `src/components/layout/TopBar.tsx`, `src/components/layout/SyncBadge.tsx`, `src/pages/AuthPage.tsx`, `src/pages/UnauthorizedPage.tsx`, `src/components/common/SetupRequired.tsx`
- Test: `tests/components/shell-routing.test.tsx`

**Interfaces:**
- Consumes: `src/lib/firebase.ts`, `src/lib/rbac.ts`, `src/components/theme/ThemeProvider.tsx`, `src/components/layout/CommandPalette.tsx`.
- Produces: Protected hash routes `['dashboard', 'billing', 'inventory', 'customers', 'reports', 'settings', 'receipt', 'adminSettings']`, RBAC-filtered navigation, skip-to-content link, offline/sync status badge, and `Alt+1..6` route navigation.

- [ ] **Step 1: Write routing, RBAC nav gating, and skip-link tests**
  Assert unauthenticated users redirect to Auth, unauthorized users see `UnauthorizedPage` with Sign Out, sidebar/bottom-nav hide routes denied by `canAccessRoute`, and skip-link focuses `#main-content`.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/components/shell-routing.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement `AppShell`, `Sidebar`, `BottomNav`, `TopBar`, `AuthPage`, `UnauthorizedPage`, and `App.tsx`**
  Use `React.lazy` + `Suspense` for all 8 protected pages. Enforce 4-tier responsive chrome: bottom nav (`<640px`, safe-area aware + "More" popover with `Escape` focus return), collapsible icon rail (`640px–1023px`), persistent sidebar (`>=1024px`), `max-w-[1600px]` inner wrapper (`>=1440px`), and `sonner` `<Toaster />`.
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/components/shell-routing.test.tsx` — Expected: PASS.

---

### Task 6: Shared DataTable, EmptyState & Accessible SVG Chart Primitives

**Files:**
- Create: `src/components/common/DataTable.tsx`, `src/components/common/StatCard.tsx`, `src/components/common/EmptyState.tsx`, `src/components/charts/AreaChart.tsx`
- Test: `tests/components/data-table-chart.test.tsx`

**Interfaces:**
- Produces: `<DataTable columns data mobileCardRenderer />` (built on `@tanstack/react-table` with keyboard-focusable sort headers and `@container` responsive switch), `<StatCard />`, `<AreaChart data ariaLabel formatValue />`.

- [ ] **Step 1: Write tests for table sorting, `tabular-nums`, mobile view, and chart keyboard tooltips**
  Assert arrow-key navigation across chart data points updates live tooltip & `aria-live` readout, and `DataTable` passes `vitest-axe`.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/components/data-table-chart.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement `DataTable.tsx`, `StatCard.tsx`, `EmptyState.tsx`, `AreaChart.tsx`**
  Preserve `vikretha`'s 7-day and 30-day area chart visual clarity with responsive SVG scaling and zero layout shift (`aspect-[2/1]` / explicit container sizing).
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/components/data-table-chart.test.tsx` — Expected: PASS.

---

### Task 7: Overhaul Billing (New Sale POS) Screen

**Files:**
- Create: `src/pages/BillingPage.tsx`, `src/components/billing/ProductSearchGrid.tsx`, `src/components/billing/CartPanel.tsx`, `src/components/billing/VariantPickerModal.tsx`, `src/components/billing/AdhocItemModal.tsx`, `src/components/billing/CustomerAutofillInput.tsx`, `src/components/billing/PaymentModeSelector.tsx`
- Test: `tests/components/billing-pos.test.tsx`

**Interfaces:**
- Consumes: `src/lib/costing.ts` (`allocateSaleToBatches`, `findItemByBarcode`, `calculateSaleFinancials`), `src/lib/customers.ts` (`lookupCustomerByPhone`, `upsertCustomerOnSale`), `src/lib/shortcuts.ts`, `DirtyGuardDialog`.
- Produces: Full POS checkout flow writing atomic Firestore sale + stock/batch updates and navigating to `#/receipt/{saleId}`.

- [ ] **Step 1: Write POS keyboard & validation tests (`tests/components/billing-pos.test.tsx`)**
  Test:
  1. `/` focuses product search; 4-way arrow keys (`ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown`) move across the responsive multi-column product grid; `Enter` selects product/opens Variant Picker.
  2. Barcode exact match adds directly or opens variant selector.
  3. Variant & piece-size picker supports full keyboard selection (`Arrow` keys + `Enter` + `Escape`).
  4. Incrementing/decrementing cart item qty preserves focus on the active button (does NOT drop to `<body>`).
  5. `Ctrl+Enter` submits sale WITHOUT triggering search `Enter` addition; split payment validation blocks invalid totals with accessible inline errors.
  6. Ad-hoc item modal enforces `DirtyGuardDialog` when dirty.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/components/billing-pos.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement Billing components & `BillingPage.tsx`**
  Use responsive split layout: sticky/pinned Cart summary panel on `>=1024px` (with `@container` grid on ultrawide), and sticky checkout bar + Cart drawer/tab on `<1024px`.
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/components/billing-pos.test.tsx` — Expected: PASS.

---

### Task 8: Overhaul Receipt & Canvas 2D Share Experience

**Files:**
- Create: `src/lib/receipt-canvas.ts`, `src/pages/ReceiptPage.tsx`
- Test: `tests/components/receipt.test.tsx`

**Interfaces:**
- Consumes: `getShopConfig()`, `CURRENCY`, `LOCALE`, `WHATSAPP_NUMBER`, `RECEIPT_FOOTER`, `LOGO_URL`, `THEME_COLOR`.
- Produces: `renderReceiptCanvas(canvas, sale, shopCfg)`, Print CSS layout (`@media print`), PNG download & WhatsApp share actions.

- [ ] **Step 1: Write receipt rendering & RBAC/route parameter tests**
  Verify receipt loads sale by `saleId`, renders shop wordmark/logo fallback, handles print/share buttons with proper labels, and passes `vitest-axe`.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/components/receipt.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement `receipt-canvas.ts` and `ReceiptPage.tsx`**
  Keep Canvas 2D 0 KB dependency rendering and add responsive action bar + `@media print` clean styling.
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/components/receipt.test.tsx` — Expected: PASS.

---

### Task 9: Overhaul Inventory, Batch Breakdown & Restock Workflows

**Files:**
- Create: `src/pages/InventoryPage.tsx`, `src/components/inventory/ItemFormModal.tsx`, `src/components/inventory/RestockModal.tsx`, `src/components/inventory/BatchBreakdownSheet.tsx`
- Test: `tests/components/inventory.test.tsx`

**Interfaces:**
- Consumes: `src/lib/costing.ts` (`computeWAC`, `recomputeWACOnBatchRemoval`, `isBarcodeDuplicate`, `applyGst`), `src/lib/rbac.ts` (`cost_price.view`), `DataTable`, `DirtyGuardDialog`.
- Produces: Full item/variant/color/size/batch CRUD, restock with GST checkbox, duplicate barcode check, and responsive table/card views.

- [ ] **Step 1: Write Inventory & dirty-form protection tests**
  Verify:
  1. `cost_price.view` false hides purchase price/margin columns completely.
  2. Dirty `ItemFormModal` or `RestockModal` prompts confirmation on `Escape`/backdrop click and preserves focus.
  3. Toggling GST checkbox or adding color/size rows preserves focus and validates inputs.
  4. Duplicate barcode displays accessible error alert.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/components/inventory.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement Inventory components & `InventoryPage.tsx`**
  Use `@tanstack/react-table` on desktop/ultrawide and clean structured cards on mobile `<640px`, with keyboard-accessible batch expansion.
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/components/inventory.test.tsx` — Expected: PASS.

---

### Task 10: Overhaul Dashboard, Customers, Reports & Lazy Excel Export

**Files:**
- Create: `src/pages/DashboardPage.tsx`, `src/pages/CustomersPage.tsx`, `src/pages/ReportsPage.tsx`, `src/lib/export-xlsx.ts`
- Test: `tests/components/dashboard-reports-customers.test.tsx`

**Interfaces:**
- Consumes: `AreaChart`, `StatCard`, `DataTable`, `src/lib/customers.ts`, `src/lib/rbac.ts` (`dashboard.view`, `reports.view`, `exports.run`, `exports.include_pii`, `cost_price.view`).
- Produces: Dual 7-day/30-day Dashboard, Customer directory + order history drawer, Reports with filters & sale management, and dynamically imported `exportToExcel()`.

- [ ] **Step 1: Write RBAC gating, lazy export & responsive tests**
  Verify `xlsx` is NOT imported in initial bundle, `exports.include_pii = false` omits customer phones from export rows, `cost_price.view = false` omits COGS/profit, and all 3 pages pass `vitest-axe`.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/components/dashboard-reports-customers.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement `DashboardPage.tsx`, `CustomersPage.tsx`, `ReportsPage.tsx`, `export-xlsx.ts`**
  Ensure responsive filter bars wrap cleanly without horizontal overflow from `360px` to `2560px`.
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/components/dashboard-reports-customers.test.tsx` — Expected: PASS.

---

### Task 11: Overhaul Settings & Admin Settings (RBAC Matrix & Theme Gallery)

**Files:**
- Create: `src/pages/SettingsPage.tsx`, `src/pages/AdminSettingsPage.tsx`
- Test: `tests/components/settings-admin.test.tsx`

**Interfaces:**
- Consumes: `ThemeProvider`, `THEME_PALETTES`, `src/lib/rbac.ts` (`ALL_ROLES`, `PERMISSIONS`, `ROLE_META`).
- Produces: Interactive 11-palette + dark-mode live selector, shop receipt settings, and keyboard-navigable RBAC role/user permissions matrix.

- [ ] **Step 1: Write theme picker & RBAC toggle focus tests**
  Verify selecting any of the 11 palettes updates `data-theme` immediately and persists; toggling RBAC permission switches preserves focus on the toggled control and updates Firestore state safely.
- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/components/settings-admin.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement `SettingsPage.tsx` and `AdminSettingsPage.tsx`**
  Provide clear visual swatches with contrast-checked labels and keyboard radio-group navigation for theme selection.
- [ ] **Step 4: Run tests**
  Run: `npx vitest run tests/components/settings-admin.test.tsx` — Expected: PASS.

---

### Task 12: Multi-Viewport, Keyboard-Only E2E, Axe & Lighthouse Verification Gate

**Files:**
- Create: `tests/e2e/overhaul.spec.ts`, `lighthouserc.json`, `docs/DEPLOYMENT.md`
- Modify: `README.md` (document Vite build, GitHub Actions Pages toggle, and Cloudflare Pages setup)

**Interfaces:**
- Produces: Full Playwright E2E + keyboard-only + multi-viewport + Axe suite, Lighthouse CI gate, and updated deployment docs.

- [ ] **Step 1: Write Playwright E2E & Axe verification suite (`tests/e2e/overhaul.spec.ts`)**
  Test against production preview (`vite preview`):
  - Zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`) at `360x800`, `768x1024`, `1280x800`, and `1920x1080`.
  - Complete keyboard-only flow (`Tab`, `Ctrl+K`, `/`, arrow keys, `Enter`, `Escape`) through Login -> Billing -> Inventory -> Settings.
  - `@axe-core/playwright` zero critical/serious WCAG 2.1/2.2 violations in light & dark mode.
  - Offline PWA reload check after service worker registration.
- [ ] **Step 2: Configure `lighthouserc.json` and run full audit**
  Run: `npm run build && npx playwright test && npx lhci autorun`
  Expected: All Playwright & Axe checks PASS; Lighthouse achieves Performance `>= 95`, Accessibility `= 100`, Best Practices `= 100`, SEO `>= 90`.
- [ ] **Step 3: Update `README.md` & `docs/DEPLOYMENT.md`**
  Document the one-time GitHub Pages `Source: GitHub Actions` switch, Cloudflare Pages setup (`npm run build`, `dist`), runtime `public/shop.config.js` editing workflow, and quota tables.
