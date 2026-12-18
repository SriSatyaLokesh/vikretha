# Deployment Guide (GitHub Pages & Cloudflare Pages)

Vikretha builds into a pure static bundle (`dist/`) with relative `./` asset paths (`base: './'`) and hash routing (`/#/route`). Root `./shop.config.js` stays unbundled and is copied directly into `dist/shop.config.js` so shop owners can fork and configure credentials without modifying TypeScript source.

---

## 1. GitHub Pages (Free on Public Repos)

1. Push to `main` (`.github/workflows/deploy.yml` runs `npm ci && npm run build` and deploys `dist/`).
2. One-time repo setting: **Settings → Pages → Source → GitHub Actions**.

## 2. Cloudflare Pages (Free on Public & Private Repos)

1. Connect your repository in **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
2. Set:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. No extra config files (`_redirects`, `wrangler.toml`) are needed because hash routing (`/#/route`) and relative `base: './'` work out of the box.

---

## 3. Free-Tier Quota & Usage Figures

### GitHub Pages + GitHub Actions

| Metric | GitHub Free Limit | Estimated Option 1 Usage | Notes |
| :--- | :--- | :--- | :--- |
| **Repo Visibility** | Public repos free *(private repo Pages requires paid plan)* | Works free on public repos | Use Cloudflare Pages if repo is private. |
| **GitHub Actions Minutes** | **Unlimited** (public) / **2,000 min/month** (private) | **0 deducted** (public) / **~1–2 min/deploy** (private) | 50 deploys/mo on private ≈ 2.5%–5% of quota. |
| **Published Site Size** | **1 GB** max `dist/` | **~2.0 MB** total precache (`45` entries) | `< 0.2%` of limit. |
| **Monthly Bandwidth** | **100 GB/month** soft cap | **~150–300 KB** cold load; **~0 KB** repeat (PWA) | 10,000 cold visits/mo ≈ 1.5–3 GB. |

### Cloudflare Pages

| Metric | Cloudflare Free Limit | Estimated Option 1 Usage | Notes |
| :--- | :--- | :--- | :--- |
| **Repo Visibility** | Public & Private repos free | Both supported | Best free host for private forks. |
| **Monthly Builds** | **500 builds/month** (account-wide) | **1 build** per push/preview | 60 deploys/mo = 12% of quota. |
| **Concurrent Builds** | **1** build at a time | **~45–75 sec** per build | Extra pushes queue sequentially. |
| **Files & Max File** | **20,000 files**, **25 MiB/file** | **~37 files**, largest **~500 KB** | `< 2%` of single-file limit (SheetJS lazy-loaded). |
| **Bandwidth & Requests** | **Unlimited** | **0%** of any cap | Unmetered static hosting. |
| **Pages Functions** | **100,000 req/day** | **0 used** | Pure client-side SPA + Firebase. |
