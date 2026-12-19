import { describe, expect, it } from 'vitest';
import { isFirebaseConfigValid, normalizeShopConfig } from '@/lib/config';

describe('Task 2: config validation & normalization', () => {
  it('rejects placeholder or incomplete Firebase config', () => {
    expect(isFirebaseConfigValid(undefined)).toBe(false);
    expect(
      isFirebaseConfigValid({
        apiKey: 'AIzaSy-YOUR-API-KEY-HERE',
        authDomain: 'your-project.firebaseapp.com',
        projectId: 'your-project-id',
        storageBucket: 'your-project-id.firebasestorage.app',
        messagingSenderId: '123456',
        appId: '1:123:web:abc',
      }),
    ).toBe(false);
  });

  it('accepts a real Firebase config', () => {
    expect(
      isFirebaseConfigValid({
        apiKey: 'AIzaSyRealKeyValue1234567890',
        authDomain: 'my-shop.firebaseapp.com',
        projectId: 'my-shop-123',
        storageBucket: 'my-shop-123.firebasestorage.app',
        messagingSenderId: '123456789012',
        appId: '1:123456789012:web:abcdef',
      }),
    ).toBe(true);
  });

  it('applies defaults for optional shop branding fields', () => {
    const cfg = normalizeShopConfig({
      FIREBASE_CONFIG: {
        apiKey: 'AIzaSyRealKeyValue1234567890',
        authDomain: 'my-shop.firebaseapp.com',
        projectId: 'my-shop-123',
        storageBucket: 'my-shop-123.firebasestorage.app',
        messagingSenderId: '123456789012',
        appId: '1:123456789012:web:abcdef',
      },
      SHOP_NAME: 'Sumukha Mart',
      SHOP_ID: 'sumukha_mart',
    });

    expect(cfg.CURRENCY).toBe('Rs.');
    expect(cfg.LOCALE).toBe('en-IN');
    expect(cfg.COLOR_THEME).toBe('orange');
    expect(cfg.THEME_PALETTES.length).toBeGreaterThanOrEqual(11);
  });
});
