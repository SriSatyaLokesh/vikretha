export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export type ThemeId =
  | 'orange'
  | 'emerald'
  | 'sky'
  | 'violet'
  | 'rose'
  | 'slate'
  | 'gold'
  | 'trueblack'
  | 'warm'
  | 'nord'
  | 'sepia';

export interface ThemePalette {
  id: ThemeId;
  label: string;
  primary: string;
  lightBg: string;
  darkBg: string;
}

export interface ShopConfig {
  FIREBASE_CONFIG: FirebaseConfig;
  SHOP_NAME: string;
  SHOP_ID: string;
  CURRENCY: string;
  LOCALE: string;
  WHATSAPP_NUMBER: string;
  LOGO_URL: string;
  THEME_COLOR: string;
  RECEIPT_FOOTER: string;
  COLOR_THEME: ThemeId;
  THEME_PALETTES: ThemePalette[];
}

export const DEFAULT_THEME_PALETTES: ThemePalette[] = [
  { id: 'orange', label: 'Orange', primary: '#c2410c', lightBg: '#f8fafc', darkBg: '#0f172a' },
  { id: 'emerald', label: 'Emerald', primary: '#047857', lightBg: '#f0fdf4', darkBg: '#052e16' },
  { id: 'sky', label: 'Sky', primary: '#0369a1', lightBg: '#f0f9ff', darkBg: '#082f49' },
  { id: 'violet', label: 'Violet', primary: '#6d28d9', lightBg: '#f5f3ff', darkBg: '#1e1b4b' },
  { id: 'rose', label: 'Rose', primary: '#be123c', lightBg: '#fff1f2', darkBg: '#4c0519' },
  { id: 'slate', label: 'Slate', primary: '#334155', lightBg: '#f8fafc', darkBg: '#0f172a' },
  { id: 'gold', label: 'Gold', primary: '#a16207', lightBg: '#fffdf0', darkBg: '#0f0c00' },
  { id: 'trueblack', label: 'True Black', primary: '#c2410c', lightBg: '#f8fafc', darkBg: '#000000' },
  { id: 'warm', label: 'Warm', primary: '#b45309', lightBg: '#fffdf7', darkBg: '#1a1208' },
  { id: 'nord', label: 'Nord', primary: '#4c6a92', lightBg: '#eceff4', darkBg: '#2e3440' },
  { id: 'sepia', label: 'Sepia', primary: '#92400e', lightBg: '#f5f0e8', darkBg: '#1a0f07' },
];

export function isFirebaseConfigValid(cfg: Partial<FirebaseConfig> | undefined | null): cfg is FirebaseConfig {
  if (!cfg || !cfg.apiKey || !cfg.projectId || !cfg.appId) return false;
  if (cfg.apiKey.includes('YOUR') || cfg.projectId.includes('your-')) return false;
  return cfg.apiKey.length > 10;
}

export function normalizeShopConfig(raw: Partial<ShopConfig> | undefined | null): ShopConfig {
  const input = raw || {};
  return {
    FIREBASE_CONFIG: (input.FIREBASE_CONFIG || {
      apiKey: '',
      authDomain: '',
      projectId: '',
      storageBucket: '',
      messagingSenderId: '',
      appId: '',
    }) as FirebaseConfig,
    SHOP_NAME: String(input.SHOP_NAME || 'Vikretha').trim(),
    SHOP_ID: String(input.SHOP_ID || '').trim(),
    CURRENCY: String(input.CURRENCY || 'Rs.').trim(),
    LOCALE: String(input.LOCALE || 'en-IN').trim(),
    WHATSAPP_NUMBER: String(input.WHATSAPP_NUMBER || '').trim(),
    LOGO_URL: String(input.LOGO_URL || '').trim(),
    THEME_COLOR: String(input.THEME_COLOR || '#c2410c').trim(),
    RECEIPT_FOOTER: String(input.RECEIPT_FOOTER || '').trim(),
    COLOR_THEME: (input.COLOR_THEME || 'orange') as ThemeId,
    THEME_PALETTES:
      Array.isArray(input.THEME_PALETTES) && input.THEME_PALETTES.length > 0
        ? input.THEME_PALETTES
        : DEFAULT_THEME_PALETTES,
  };
}

let _runtimeConfig: ShopConfig | null = null;

export function getShopConfigSync(): ShopConfig {
  return _runtimeConfig || normalizeShopConfig(null);
}

export function setShopConfigForTesting(cfg: Partial<ShopConfig> | null): void {
  _runtimeConfig = cfg ? normalizeShopConfig(cfg) : null;
}

export async function loadRuntimeConfig(): Promise<ShopConfig> {
  if (_runtimeConfig) return _runtimeConfig;
  const candidates = Array.from(
    new Set([
      new URL('shop.config.js', document.baseURI || window.location.href).href,
      new URL('./shop.config.js', window.location.origin + window.location.pathname.replace(/[^/]*$/, '')).href,
    ]),
  );
  for (const url of candidates) {
    try {
      const mod = (await import(/* @vite-ignore */ url)) as Partial<ShopConfig>;
      _runtimeConfig = normalizeShopConfig(mod);
      return _runtimeConfig;
    } catch {
      // Try next candidate
    }
  }
  console.warn('[Vikretha] Failed to load runtime shop.config.js');
  _runtimeConfig = normalizeShopConfig(null);
  return _runtimeConfig;
}
