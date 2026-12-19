import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve(import.meta.dirname, '../..');
const distDir = path.join(rootDir, 'dist');

describe('Task 1: Vite production build & static portability', () => {
  it('outputs index.html with relative ./ asset paths and CSP', () => {
    const htmlPath = path.join(distDir, 'index.html');
    expect(fs.existsSync(htmlPath)).toBe(true);
    const html = fs.readFileSync(htmlPath, 'utf8');
    expect(html).toMatch(/\.\/assets\//);
    expect(html).not.toMatch(/(src|href)="\/assets\//);
    expect(html).toContain('Content-Security-Policy');
  });

  it('copies root shop.config.js unbundled into dist/shop.config.js', () => {
    const cfgPath = path.join(distDir, 'shop.config.js');
    expect(fs.existsSync(cfgPath)).toBe(true);
    const cfg = fs.readFileSync(cfgPath, 'utf8');
    expect(cfg).toContain('export const FIREBASE_CONFIG');
    expect(cfg).toContain('export const THEME_PALETTES');
  });

  it('generates PWA manifest, icons, .nojekyll, and service worker excluding shop.config.js from precache', () => {
    expect(fs.existsSync(path.join(distDir, '.nojekyll'))).toBe(true);
    expect(fs.existsSync(path.join(distDir, 'manifest.webmanifest'))).toBe(true);
    expect(fs.existsSync(path.join(distDir, 'icons/icon-192.png'))).toBe(true);
    expect(fs.existsSync(path.join(distDir, 'icons/icon-512.png'))).toBe(true);

    const swPath = path.join(distDir, 'sw.js');
    expect(fs.existsSync(swPath)).toBe(true);
    const sw = fs.readFileSync(swPath, 'utf8');
    expect(sw).toContain('shop.config.js');
    expect(sw).toContain('NetworkFirst');
  });
});
