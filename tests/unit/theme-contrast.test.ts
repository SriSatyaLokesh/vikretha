import { describe, expect, it } from 'vitest';
import { THEME_TOKENS, type ThemeTokenSet } from '@/lib/themes';
import { DEFAULT_THEME_PALETTES } from '@/lib/config';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

describe('Task 3: Cashier-grade 11-palette WCAG AA contrast audit', () => {
  it('defines tokens for all 11 shop themes in both light and dark modes', () => {
    for (const p of DEFAULT_THEME_PALETTES) {
      expect(THEME_TOKENS[p.id]).toBeDefined();
      expect(THEME_TOKENS[p.id].light).toBeDefined();
      expect(THEME_TOKENS[p.id].dark).toBeDefined();
    }
  });

  it('meets WCAG AA (>= 4.5:1) for all text pairs and (>= 3:1) for input borders & focus rings', () => {
    for (const [themeId, modes] of Object.entries(THEME_TOKENS)) {
      for (const mode of ['light', 'dark'] as const) {
        const t: ThemeTokenSet = modes[mode];
        const ctx = `${themeId}.${mode}`;

        expect(contrastRatio(t.foreground, t.background), `${ctx} fg/bg`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.cardForeground, t.card), `${ctx} cardFg/card`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.mutedForeground, t.muted), `${ctx} mutedFg/muted`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.mutedForeground, t.card), `${ctx} mutedFg/card`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.primaryForeground, t.primary), `${ctx} primaryFg/primary`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.destructiveForeground, t.destructive), `${ctx} destructiveFg/destructive`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.sidebarForeground, t.sidebar), `${ctx} sidebarFg/sidebar`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.sidebarPrimaryForeground, t.sidebarPrimary), `${ctx} sidebarPrimaryFg/sidebarPrimary`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.statusSuccessFg, t.statusSuccessBg), `${ctx} success`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.statusWarningFg, t.statusWarningBg), `${ctx} warning`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.statusDangerFg, t.statusDangerBg), `${ctx} danger`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.statusInfoFg, t.statusInfoBg), `${ctx} info`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.checkoutFg, t.checkout), `${ctx} checkout`).toBeGreaterThanOrEqual(4.5);

        expect(contrastRatio(t.inputBorder, t.card), `${ctx} inputBorder/card`).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio(t.ring, t.background), `${ctx} ring/background`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});
