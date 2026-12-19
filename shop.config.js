// ================================================================
// VIKRETHA — SHOP CONFIGURATION
// Edit this file to configure your shop. All settings in one place.
// See README.md for setup instructions.
// ================================================================

/**
 * Firebase Configuration
 * Get these values from: Firebase Console → Project Settings → Your apps → Config
 */
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCoCUb_y1EOaZ87rS6idIsCCwsFUdXIVAY",
  authDomain: "vikretha-8978b.firebaseapp.com",
  projectId: "vikretha-8978b",
  storageBucket: "vikretha-8978b.firebasestorage.app",
  messagingSenderId: "210720989974",
  appId: "1:210720989974:web:fd3869cde378f5c6936637"
};

/**
 * Shop Identity
 */
export const SHOP_NAME = "Vikretha";          // Displayed in header and receipts
export const SHOP_ID = "shop_001";           // Unique ID for Firestore path: /shops/{SHOP_ID}/
                                             // Use a URL-safe string (no spaces)

/**
 * Localization
 */
export const CURRENCY = "₹";                // Currency symbol shown on receipts and reports
export const LOCALE = "en-IN";              // Locale for date/number formatting (e.g., "en-IN", "en-US")

/**
 * WhatsApp
 */
export const WHATSAPP_NUMBER = "";          // Your shop's WhatsApp number with country code
                                             // e.g., "+919876543210" — used for receipt sharing

/**
 * Branding
 */
export const THEME_COLOR = "#1c0070";        // Primary color (hex) — used for header, buttons, charts
export const LOGO_URL = "";                  // URL to shop logo image — shown on receipts; leave empty to show shop name as wordmark
export const RECEIPT_FOOTER = "";             // Custom footer text on receipts; leave empty for default 'THANK YOU FOR SHOPPING!'

/**
 * Color Theme
 * Set the app-wide color palette here. This is a config-level setting — not changeable in the app UI.
 * Available values: 'orange' | 'emerald' | 'sky' | 'violet' | 'rose' | 'slate'
 * The id matches the data-theme HTML attribute defined in styles/main.css.
 */
export const COLOR_THEME = 'gold';

/**
 * Theme Palette Reference (CSS only — not exposed in the app UI)
 * These palettes are defined as [data-theme="..."] blocks in styles/main.css.
 * Change COLOR_THEME above to switch the active palette.
 */
export const THEME_PALETTES = [
  { id: 'orange',    label: 'Orange',     primary: '#aa4124', lightBg: '#f6f1ef', darkBg: '#161310' },
  { id: 'emerald',   label: 'Emerald',    primary: '#00714c', lightBg: '#eff4f1', darkBg: '#101512' },
  { id: 'sky',       label: 'Sky',        primary: '#006a93', lightBg: '#eff3f6', darkBg: '#0f1418' },
  { id: 'violet',    label: 'Violet',     primary: '#674ca8', lightBg: '#f2f2f6', darkBg: '#131318' },
  { id: 'rose',      label: 'Rose',       primary: '#a33854', lightBg: '#f6f1f1', darkBg: '#181212' },
  { id: 'slate',     label: 'Slate',      primary: '#36414c', lightBg: '#eff3f6', darkBg: '#111417' },
  { id: 'gold',      label: 'Gold',       primary: '#855c00', lightBg: '#f5f2eb', darkBg: '#15130e' },
  { id: 'trueblack', label: 'True Black', primary: '#a6431c', lightBg: '#f1f2f4', darkBg: '#070709' },
  { id: 'warm',      label: 'Warm',       primary: '#944e00', lightBg: '#f8f1e9', darkBg: '#17130d' },
  { id: 'nord',      label: 'Nord',       primary: '#256691', lightBg: '#e7eef5', darkBg: '#202a32' },
  { id: 'sepia',     label: 'Sepia',      primary: '#8f461f', lightBg: '#f7ebe0', darkBg: '#19120b' },
];
