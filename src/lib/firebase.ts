import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  doc,
  getDoc,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { getShopConfigSync, isFirebaseConfigValid, type ShopConfig, type ThemeId } from './config';

let _app: FirebaseApp | null = null;
let _auth: Auth | null = null;
let _db: Firestore | null = null;

export function initFirebase(cfg: ShopConfig): { app: FirebaseApp; auth: Auth; db: Firestore } {
  if (_app && _auth && _db) {
    return { app: _app, auth: _auth, db: _db };
  }
  if (!isFirebaseConfigValid(cfg.FIREBASE_CONFIG)) {
    throw new Error('[Vikretha] Invalid or missing FIREBASE_CONFIG in shop.config.js');
  }

  _app = getApps().length > 0 ? getApps()[0] : initializeApp(cfg.FIREBASE_CONFIG);
  _auth = getAuth(_app);
  try {
    _db = initializeFirestore(_app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    _db = getFirestore(_app);
  }
  return { app: _app, auth: _auth, db: _db };
}

export function getFirebaseAuth(): Auth {
  if (!_auth) {
    return initFirebase(getShopConfigSync()).auth;
  }
  return _auth;
}

export function getFirebaseDb(): Firestore {
  if (!_db) {
    return initFirebase(getShopConfigSync()).db;
  }
  return _db;
}

export function applyThemeToDom(themeId: ThemeId | string | undefined, dark: boolean): void {
  const html = document.documentElement;
  if (themeId && themeId !== 'orange') {
    html.setAttribute('data-theme', themeId);
  } else {
    html.removeAttribute('data-theme');
  }
  if (dark) {
    html.setAttribute('data-dark', 'true');
  } else {
    html.removeAttribute('data-dark');
  }
}

export async function getShopDocConfig(): Promise<Record<string, unknown>> {
  const shopId = getShopConfigSync().SHOP_ID;
  if (!shopId) return {};
  try {
    const db = getFirebaseDb();
    const snap = await getDoc(doc(db, 'shops', shopId, 'config', 'main'));
    return snap.exists() ? (snap.data() as Record<string, unknown>) : {};
  } catch (err) {
    console.warn('[Vikretha] Could not read shop config:', err);
    return {};
  }
}

export async function loadThemeFromFirestore(): Promise<{ theme: ThemeId; dark: boolean }> {
  const cfg = getShopConfigSync();
  const fallbackDark = localStorage.getItem('vk_dark') === 'true';
  const fallbackTheme = (localStorage.getItem('vk_theme') as ThemeId | null) || cfg.COLOR_THEME;
  try {
    const docData = await getShopDocConfig();
    const theme = (docData.theme as ThemeId | undefined) || cfg.COLOR_THEME;
    localStorage.setItem('vk_theme', theme);
    applyThemeToDom(theme, fallbackDark);
    return { theme, dark: fallbackDark };
  } catch {
    applyThemeToDom(fallbackTheme, fallbackDark);
    return { theme: fallbackTheme, dark: fallbackDark };
  }
}
