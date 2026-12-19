import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { getShopConfigSync, type ShopConfig } from '@/lib/config';
import { getShopDocConfig } from '@/lib/firebase';
import type { ShopRBACConfig } from '@/lib/rbac';

export interface ShopDocConfig extends ShopRBACConfig {
  shopName?: string;
  shop_name?: string;
  receiptLogoUrl?: string;
  purchaseGstPct?: number;
  sellingGstPct?: number;
  loginTagline?: string;
  loginDesc?: string;
  loginFeatures?: string;
  receiptFooter?: string;
  accessMode?: 'invite_only' | 'request_access' | string;
  theme?: string;
  whatsapp_number?: string;
  kaathaEnabled?: boolean;
  kaathaRequirePhone?: boolean;
  kaathaRequireNote?: boolean;
}

export interface ShopConfigContextValue {
  shopDoc: ShopDocConfig;
  shopName: string;
  logoUrl: string;
  purchaseGstPct: number;
  sellingGstPct: number;
  receiptFooter: string;
  accessMode: 'invite_only' | 'request_access';
  kaathaEnabled: boolean;
  kaathaRequirePhone: boolean;
  kaathaRequireNote: boolean;
  refreshShopDoc: () => Promise<ShopDocConfig>;
  updateShopDocLocal: (patch: Partial<ShopDocConfig>) => void;
  setShopDoc: (doc: ShopDocConfig) => void;
}

function parseGstPct(value: unknown, fallback = 5): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

export function deriveShopMeta(shopDoc: ShopDocConfig, staticCfg: ShopConfig) {
  const shopName = String(shopDoc.shopName || shopDoc.shop_name || staticCfg.SHOP_NAME || 'Vikretha').trim() || 'Vikretha';
  const logoUrl = String(shopDoc.receiptLogoUrl || staticCfg.LOGO_URL || '').trim();
  const purchaseGstPct = parseGstPct(shopDoc.purchaseGstPct, 5);
  const sellingGstPct = parseGstPct(shopDoc.sellingGstPct, 5);
  const receiptFooter = String(shopDoc.receiptFooter || staticCfg.RECEIPT_FOOTER || '').trim();
  const accessMode: 'invite_only' | 'request_access' =
    shopDoc.accessMode === 'request_access' ? 'request_access' : 'invite_only';
  const kaathaEnabled = Boolean(shopDoc.kaathaEnabled);
  const kaathaRequirePhone = Boolean(shopDoc.kaathaRequirePhone);
  const kaathaRequireNote = Boolean(shopDoc.kaathaRequireNote);

  return {
    shopName,
    logoUrl,
    purchaseGstPct,
    sellingGstPct,
    receiptFooter,
    accessMode,
    kaathaEnabled,
    kaathaRequirePhone,
    kaathaRequireNote,
  };
}

const ShopConfigContext = createContext<ShopConfigContextValue | null>(null);

export function ShopConfigProvider({
  initialDoc = {},
  staticConfig,
  onDocRefreshed,
  children,
}: {
  initialDoc?: ShopDocConfig;
  staticConfig?: ShopConfig;
  onDocRefreshed?: (doc: ShopDocConfig) => void;
  children: ReactNode;
}) {
  const [shopDoc, setShopDocState] = useState<ShopDocConfig>(initialDoc);

  const setShopDoc = useCallback((nextDoc: ShopDocConfig) => {
    setShopDocState(nextDoc || {});
  }, []);

  const updateShopDocLocal = useCallback((patch: Partial<ShopDocConfig>) => {
    setShopDocState((prev) => ({ ...prev, ...patch }));
  }, []);

  const refreshShopDoc = useCallback(async () => {
    const nextDoc = (await getShopDocConfig()) as ShopDocConfig;
    setShopDocState(nextDoc);
    onDocRefreshed?.(nextDoc);
    return nextDoc;
  }, [onDocRefreshed]);

  const cfg = staticConfig || getShopConfigSync();
  const value = useMemo<ShopConfigContextValue>(() => {
    const meta = deriveShopMeta(shopDoc, cfg);
    return {
      shopDoc,
      ...meta,
      refreshShopDoc,
      updateShopDocLocal,
      setShopDoc,
    };
  }, [cfg, refreshShopDoc, setShopDoc, shopDoc, updateShopDocLocal]);

  return <ShopConfigContext.Provider value={value}>{children}</ShopConfigContext.Provider>;
}

export function useShopConfig(): ShopConfigContextValue {
  const ctx = useContext(ShopConfigContext);
  const cfg = getShopConfigSync();
  if (ctx) return ctx;

  const fallbackMeta = deriveShopMeta({}, cfg);
  return {
    shopDoc: {},
    ...fallbackMeta,
    refreshShopDoc: async () => (await getShopDocConfig()) as ShopDocConfig,
    updateShopDocLocal: () => {},
    setShopDoc: () => {},
  };
}
