import { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  FieldPath,
  increment,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import {
  allocateSaleToBatches,
  calculateSaleFinancials,
  type InventoryItemRecord,
  type InventoryVariant,
  type PurchaseBatchRecord,
} from '@/lib/costing';
import {
  findCustomerByPhone,
  listCustomers,
  lookupCustomerByPhone,
  upsertCustomerOnSale,
  type CustomerRecord,
} from '@/lib/customers';
import { getFirebaseAuth, getFirebaseDb } from '@/lib/firebase';
import { can, type RBACContext } from '@/lib/rbac';
import { useShopConfig } from '@/lib/shop-context';
import { getLocalDateKey } from '@/lib/utils';
import { BillingWorkspace, type SubmitSalePayload } from '@/components/billing/BillingWorkspace';

export function BillingPage({ rbac }: { rbac: RBACContext }) {
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const { kaathaEnabled, kaathaRequirePhone, kaathaRequireNote } = useShopConfig();
  const [inventory, setInventory] = useState<InventoryItemRecord[]>([]);
  const [openBatches, setOpenBatches] = useState<PurchaseBatchRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);

  const canViewCustomers = can(rbac, 'customers.view');
  const canEditInventory = can(rbac, 'inventory.edit');

  useEffect(() => {
    const db = getFirebaseDb();
    const unsubInv = onSnapshot(collection(db, 'shops', cfg.SHOP_ID, 'inventory'), (snap) => {
      setInventory(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as InventoryItemRecord)));
    });
    const unsubBatches = onSnapshot(
      query(collection(db, 'shops', cfg.SHOP_ID, 'batches'), where('status', '==', 'open')),
      (snap) => {
        setOpenBatches(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as PurchaseBatchRecord)));
      },
    );

    if (canViewCustomers) {
      listCustomers().then(setCustomers).catch(() => {});
    }

    return () => {
      unsubInv();
      unsubBatches();
    };
  }, [cfg.SHOP_ID, canViewCustomers]);

  async function generateSaleId(): Promise<string> {
    const db = getFirebaseDb();
    const counterRef = doc(db, 'shops', cfg.SHOP_ID, 'counters', 'sales_counter');
    return runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      const next = snap.exists() ? Number(snap.data().last_seq || 0) + 1 : 1;
      if (snap.exists()) tx.update(counterRef, { last_seq: next });
      else tx.set(counterRef, { last_seq: next });
      const today = getLocalDateKey().replace(/-/g, '');
      return `${today}-${String(next).padStart(4, '0')}`;
    });
  }

  async function handleSaveAdhocToInventory(item: { name: string; price: number; stock: number }): Promise<void> {
    const db = getFirebaseDb();
    await addDoc(collection(db, 'shops', cfg.SHOP_ID, 'inventory'), {
      name: item.name,
      price: item.price,
      unit: 'pc',
      stock: item.stock,
      threshold: 5,
      unitType: 'other',
      hasSizes: false,
    });
  }

  function subscribeSaleSync(saleId: string, cb: (synced: boolean) => void): () => void {
    const db = getFirebaseDb();
    const saleRef = doc(db, 'shops', cfg.SHOP_ID, 'sales', saleId);
    let closed = false;
    const unsub = onSnapshot(saleRef, { includeMetadataChanges: true }, (snap) => {
      if (!snap.metadata.hasPendingWrites && !closed) {
        closed = true;
        cb(true);
        unsub();
      }
    });
    return () => {
      closed = true;
      unsub();
    };
  }

  async function handleSubmitSale(payload: SubmitSalePayload): Promise<string> {
    const db = getFirebaseDb();
    const auth = getFirebaseAuth();

    let saleId: string;
    try {
      saleId = await generateSaleId();
    } catch {
      const date = getLocalDateKey().replace(/-/g, '');
      saleId = `${date}-OFF-${Date.now().toString(36).toUpperCase()}`;
    }

    const cartArr = payload.items.map((i) => {
      const lineGross = i.line_gross ?? +(i.price * i.qty).toFixed(2);
      const lineTotal = i.line_total ?? lineGross;
      const lineCost = +(i.purchase_price * i.qty).toFixed(2);
      const lineProfit = +(lineTotal - lineCost).toFixed(2);
      return {
        item_id: i.item_id,
        name: i.name,
        price: i.price,
        purchase_price: i.purchase_price,
        unit: i.unit,
        qty: i.qty,
        line_gross: lineGross,
        discount_mode: i.discount_mode || null,
        discount_value: i.discount_value || 0,
        discount_amount: i.discount_amount || 0,
        discount_pct: i.discount_pct || 0,
        line_total: lineTotal,
        line_cost: lineCost,
        line_profit: lineProfit,
        size_key: i.size_key || null,
        size_label: i.size_label || null,
        adhoc: Boolean(i.adhoc),
        batch_allocations: undefined as unknown,
      };
    });

    const { cogs, gross_profit, profit_margin_pct } = calculateSaleFinancials(cartArr, payload.total);
    const subtotalAfterItemDisc = Math.max(0, payload.subtotal - payload.item_discount_total);
    const extraRatio = subtotalAfterItemDisc > 0 ? payload.total / subtotalAfterItemDisc : 1;
    let workingBatches = openBatches.map((b) => ({
      ...b,
      items: Array.isArray(b.items) ? b.items.map((it) => ({ ...it })) : [],
    }));
    const dirtyBatches = new Map<string, PurchaseBatchRecord>();

    for (const item of cartArr) {
      if (item.adhoc || !item.item_id || workingBatches.length === 0) continue;
      const effectiveUnitPrice = item.qty > 0 ? (Number(item.line_total || 0) * extraRatio) / item.qty : 0;
      const { allocations, updatedBatches } = allocateSaleToBatches(
        workingBatches,
        item.item_id,
        item.size_key || null,
        item.qty,
        effectiveUnitPrice,
      );
      if (allocations.length > 0) {
        item.batch_allocations = allocations;
        for (const [bId, bData] of updatedBatches.entries()) {
          dirtyBatches.set(bId, bData);
          workingBatches = workingBatches.map((wb) => (wb.id === bId ? bData : wb));
        }
      }
    }

    const matchedCustomer = payload.customer_phone
      ? findCustomerByPhone(customers, payload.customer_phone)
      : null;

    const batch = writeBatch(db);
    const saleRef = doc(db, 'shops', cfg.SHOP_ID, 'sales', saleId);

    batch.set(saleRef, {
      saleId,
      timestamp: serverTimestamp(),
      items: cartArr.map(({ batch_allocations, ...rest }) =>
        batch_allocations ? { ...rest, batch_allocations } : rest,
      ),
      subtotal: payload.subtotal,
      item_discount_total: payload.item_discount_total,
      overall_discount: payload.overall_discount,
      overall_discount_mode: payload.overall_discount_mode,
      overall_discount_value: payload.overall_discount_value,
      discount: payload.discount,
      discount_pct: payload.discount_pct,
      total: payload.total,
      cogs,
      gross_profit,
      profit_margin_pct,
      customer_id: matchedCustomer?.id || null,
      customer_name: payload.customer_name,
      customer_phone: payload.customer_phone,
      note: payload.note || null,
      payment_mode: payload.payment_mode,
      payment_split: payload.payment_split,
      payment_status: payload.payment_status,
      amount_paid: payload.amount_paid,
      amount_due: payload.amount_due,
      created_by: auth.currentUser?.email ?? null,
    });

    const dirtyColorVariants = new Map<string, InventoryVariant[]>();
    for (const item of cartArr) {
      if (!item.item_id) continue;
      const invRef = doc(db, 'shops', cfg.SHOP_ID, 'inventory', item.item_id);
      const invDoc = inventory.find((p) => p.id === item.item_id);

      if (invDoc?.has_colors && Array.isArray(invDoc.variants) && item.size_key) {
        const currentVariants =
          dirtyColorVariants.get(item.item_id) || invDoc.variants.map((v) => ({ ...v }));
        const matchedVariant = currentVariants.find((v) => {
          const composite = v.size ? `${v.color}/${v.size}` : v.color;
          return composite === item.size_key || v.color === item.size_key;
        });
        if (matchedVariant) {
          const nextQty = Math.max(0, Number(matchedVariant.qty ?? matchedVariant.stock ?? 0) - item.qty);
          matchedVariant.qty = nextQty;
          if (matchedVariant.stock !== undefined) {
            matchedVariant.stock = nextQty;
          }
          dirtyColorVariants.set(item.item_id, currentVariants);
        }
      } else if (item.size_key) {
        batch.update(invRef, new FieldPath('sizes', item.size_key, 'stock'), increment(-item.qty));
      } else {
        batch.update(invRef, { stock: increment(-item.qty) });
      }
    }

    for (const [itemId, nextVariants] of dirtyColorVariants.entries()) {
      batch.update(doc(db, 'shops', cfg.SHOP_ID, 'inventory', itemId), {
        variants: nextVariants,
      });
    }

    for (const [bId, bData] of dirtyBatches.entries()) {
      batch.update(doc(db, 'shops', cfg.SHOP_ID, 'batches', bId), {
        items: bData.items,
        sold_qty: bData.sold_qty,
        realized_revenue: bData.realized_revenue,
        realized_cogs: bData.realized_cogs,
        realized_profit: bData.realized_profit,
        status: bData.status,
        updated_at: serverTimestamp(),
      });
    }

    const today = getLocalDateKey();
    batch.set(
      doc(db, 'shops', cfg.SHOP_ID, 'daily_summary', today),
      {
        date: today,
        count: increment(1),
        revenue: increment(payload.total),
        gross_profit: increment(gross_profit),
        cogs: increment(cogs),
        last_updated: serverTimestamp(),
      },
      { merge: true },
    );

    const month = today.slice(0, 7);
    batch.set(
      doc(db, 'shops', cfg.SHOP_ID, 'monthly_summary', month),
      {
        month,
        count: increment(1),
        revenue: increment(payload.total),
        gross_profit: increment(gross_profit),
        cogs: increment(cogs),
        last_updated: serverTimestamp(),
      },
      { merge: true },
    );

    await batch.commit();

    if (payload.customer_phone) {
      upsertCustomerOnSale({
        phone: payload.customer_phone,
        name: payload.customer_name || '',
        total: payload.total,
        knownCustomers: customers,
      })
        .then((saved) => {
          if (!saved) return;
          setCustomers((prev) => {
            const existing = findCustomerByPhone(prev, payload.customer_phone);
            if (!existing) {
              return [
                ...prev,
                {
                  id: saved.id,
                  name: saved.name,
                  phone: saved.phone,
                  salesCount: 1,
                  totalBilled: payload.total,
                },
              ];
            }
            return prev.map((c) =>
              c.id === existing.id
                ? {
                    ...c,
                    name: saved.name || c.name,
                    salesCount: (c.salesCount || 0) + 1,
                    totalBilled: (c.totalBilled || 0) + payload.total,
                  }
                : c,
            );
          });
        })
        .catch(() => {});
    }

    toast.success(`Sale ${saleId} completed`);
    return saleId;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">New Sale</h1>
      </div>
      <BillingWorkspace
        inventory={inventory}
        customers={customers}
        canViewCustomers={canViewCustomers}
        canEditInventory={canEditInventory}
        currency={cfg.CURRENCY}
        locale={cfg.LOCALE}
        kaathaEnabled={kaathaEnabled}
        kaathaRequirePhone={kaathaRequirePhone}
        kaathaRequireNote={kaathaRequireNote}
        onLookupCustomerByPhone={lookupCustomerByPhone}
        onSaveAdhocToInventory={handleSaveAdhocToInventory}
        subscribeSaleSync={subscribeSaleSync}
        onViewReceipt={(saleId) => navigate(`/receipt/${encodeURIComponent(saleId)}`)}
        onSubmitSale={handleSubmitSale}
      />
    </div>
  );
}
