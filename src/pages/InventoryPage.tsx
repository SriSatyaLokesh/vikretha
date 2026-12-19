import { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  increment,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  appendItemsToBatch,
  createPurchaseBatch,
  deletePurchaseBatch,
  tagItemsToBatch,
  updateBatchItemQty,
  type BatchEntryInput,
} from '@/lib/batches';
import { getShopConfigSync } from '@/lib/config';
import {
  computeWAC,
  getInventoryStockTotal,
  type InventoryItemRecord,
  type PurchaseBatchRecord,
} from '@/lib/costing';
import { getFirebaseDb } from '@/lib/firebase';
import { can, type RBACContext } from '@/lib/rbac';
import { useShopConfig } from '@/lib/shop-context';
import { formatCurrency } from '@/lib/utils';
import { BatchModals } from '@/components/inventory/BatchModals';
import {
  InventoryWorkspace,
  type InventoryItemFormValues,
  type QuickBatchResult,
} from '@/components/inventory/InventoryWorkspace';
import { StockByBatchesTab } from '@/components/inventory/StockByBatchesTab';

function batchCreatedMillis(b: PurchaseBatchRecord): number {
  if (!b.created_at) return 0;
  if (typeof b.created_at.toMillis === 'function') return b.created_at.toMillis();
  if (typeof b.created_at.seconds === 'number') return b.created_at.seconds * 1000;
  return 0;
}

function sortBatchesNewestFirst(list: PurchaseBatchRecord[]): PurchaseBatchRecord[] {
  return [...list].sort((a, b) => {
    const da = String(b.date || '').localeCompare(String(a.date || ''));
    if (da !== 0) return da;
    return batchCreatedMillis(b) - batchCreatedMillis(a);
  });
}

export function InventoryPage({ rbac }: { rbac: RBACContext }) {
  const cfg = getShopConfigSync();
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const { purchaseGstPct, sellingGstPct } = useShopConfig();

  const canManageBatches = can(rbac, 'batches.manage');
  const canViewCostPrice = can(rbac, 'cost_price.view');
  const activeTab: 'items' | 'batches' = tab === 'batches' && canManageBatches ? 'batches' : 'items';

  const [items, setItems] = useState<InventoryItemRecord[]>([]);
  const [batches, setBatches] = useState<PurchaseBatchRecord[]>([]);
  const [newBatchOpen, setNewBatchOpen] = useState(false);
  const [editBatchTarget, setEditBatchTarget] = useState<{
    batch: PurchaseBatchRecord;
    itemIdx: number;
  } | null>(null);
  const [tagBatchTarget, setTagBatchTarget] = useState<PurchaseBatchRecord | null>(null);
  const [deleteBatchTarget, setDeleteBatchTarget] = useState<PurchaseBatchRecord | null>(null);

  useEffect(() => {
    const db = getFirebaseDb();
    return onSnapshot(
      collection(db, 'shops', cfg.SHOP_ID, 'inventory'),
      (snap) => {
        setItems(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as InventoryItemRecord)),
        );
      },
      () => {
        toast.error('Failed to sync inventory');
      },
    );
  }, [cfg.SHOP_ID]);

  useEffect(() => {
    if (!canManageBatches) {
      setBatches([]);
      return;
    }
    const db = getFirebaseDb();
    return onSnapshot(
      collection(db, 'shops', cfg.SHOP_ID, 'batches'),
      (snap) => {
        const loaded = snap.docs.map(
          (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as PurchaseBatchRecord),
        );
        setBatches(sortBatchesNewestFirst(loaded));
      },
      () => {
        toast.error('Failed to sync purchase batches');
      },
    );
  }, [canManageBatches, cfg.SHOP_ID]);

  async function handleQuickCreateBatch({
    date,
    label,
  }: {
    date: string;
    label: string;
  }): Promise<QuickBatchResult> {
    const created = await createPurchaseBatch({
      shopId: cfg.SHOP_ID,
      userEmail: rbac.email,
      date,
      label,
      entries: [],
      inventoryItems: items,
      skipInventoryUpdate: true,
    });
    setBatches((prev) => {
      if (prev.some((b) => b.id === created.id)) return prev;
      return sortBatchesNewestFirst([
        {
          id: created.id,
          batch_id: created.batch_id,
          date: created.date,
          label: created.label,
          status: 'open',
          items: [],
        },
        ...prev,
      ]);
    });
    toast.success(`Batch "${created.label}" created`);
    return {
      id: created.id,
      batch_id: created.batch_id,
      date: created.date,
      label: created.label,
    };
  }

  async function handleSaveItem(values: InventoryItemFormValues) {
    const db = getFirebaseDb();

    if (values.id) {
      const existingItem = items.find((it) => it.id === values.id);
      const existingName = String(existingItem?.name || values.name);
      const updates: Record<string, unknown> = {
        unitType: values.unitType,
        unit: values.unit,
        price: values.price,
        stock: values.stock,
        threshold: values.threshold,
        hasSizes: values.hasSizes,
        type: values.type,
        brand: values.brand,
        color: values.color,
        has_colors: values.has_colors,
        has_sizes: values.has_sizes,
        barcode: values.barcode || null,
        batch_id: values.batch_id || null,
        purchase_price: values.purchase_price != null ? values.purchase_price : null,
        selling_gst_applied: Boolean(values.selling_gst_applied),
        selling_gst_pct: values.selling_gst_applied ? values.selling_gst_pct : 0,
        selling_base_price: values.selling_gst_applied ? values.selling_base_price : null,
        purchase_gst_applied: Boolean(values.purchase_gst_applied),
        purchase_gst_pct: values.purchase_gst_applied ? values.purchase_gst_pct : 0,
        purchase_base_price: values.purchase_gst_applied ? values.purchase_base_price : null,
        costing_method: 'wac',
        variants: values.has_colors && values.variants ? values.variants : null,
        updated_at: serverTimestamp(),
      };
      if (values.hasSizes && values.sizes) {
        updates.sizes = values.sizes;
      } else if (existingItem?.sizes) {
        updates.sizes = deleteField();
      }

      await updateDoc(doc(db, 'shops', cfg.SHOP_ID, 'inventory', values.id), updates);

      if (values.pendingRestock && values.pendingRestock.qty > 0) {
        const entry = {
          item_id: values.id,
          name: existingName,
          size_key: null,
          qty_bought: values.pendingRestock.qty,
          unit_cost: values.pendingRestock.unit_cost,
          selling_price_at_purchase: Number(values.price || 0),
        };
        const targetBatchId = values.pendingRestock.targetBatchId;
        if (targetBatchId && targetBatchId !== '__new__') {
          await appendItemsToBatch({
            shopId: cfg.SHOP_ID,
            batchId: targetBatchId,
            newEntries: [entry],
            existingBatch: batches.find((b) => b.id === targetBatchId) || null,
          });
        } else {
          const today = new Date().toISOString().slice(0, 10);
          await createPurchaseBatch({
            shopId: cfg.SHOP_ID,
            userEmail: rbac.email,
            date: today,
            label: `Restock: ${existingName}`,
            entries: [entry],
            inventoryItems: items,
            skipInventoryUpdate: true,
          });
        }
      } else if (
        values.batch_id &&
        values.batch_id !== (existingItem?.batch_id || '') &&
        Number(values.stock) > 0
      ) {
        await appendItemsToBatch({
          shopId: cfg.SHOP_ID,
          batchId: values.batch_id,
          newEntries: [
            {
              item_id: values.id,
              name: existingName,
              size_key: null,
              qty_bought: Number(values.stock),
              unit_cost: Number(values.purchase_price || 0),
              selling_price_at_purchase: Number(values.price || 0),
            },
          ],
          existingBatch: batches.find((b) => b.id === values.batch_id) || null,
        });
      }

      toast.success(`Updated ${existingName}`);
    } else {
      const docData: Record<string, unknown> = {
        name: values.name,
        unitType: values.unitType,
        unit: values.unit,
        price: values.price,
        stock: values.stock,
        threshold: values.threshold,
        hasSizes: values.hasSizes,
        type: values.type,
        brand: values.brand,
        color: values.color,
        has_colors: values.has_colors,
        has_sizes: values.has_sizes,
        costing_method: 'wac',
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      };
      if (values.barcode) docData.barcode = values.barcode;
      if (values.purchase_price != null) docData.purchase_price = values.purchase_price;
      if (values.batch_id) docData.batch_id = values.batch_id;
      if (values.selling_gst_applied) {
        docData.selling_gst_applied = true;
        docData.selling_gst_pct = values.selling_gst_pct;
        docData.selling_base_price = values.selling_base_price;
      }
      if (values.purchase_gst_applied) {
        docData.purchase_gst_applied = true;
        docData.purchase_gst_pct = values.purchase_gst_pct;
        docData.purchase_base_price = values.purchase_base_price;
      }
      if (values.hasSizes && values.sizes) docData.sizes = values.sizes;
      if (values.has_colors && values.variants) docData.variants = values.variants;

      const docRef = await addDoc(collection(db, 'shops', cfg.SHOP_ID, 'inventory'), docData);

      if (values.batch_id && Number(values.stock) > 0) {
        await appendItemsToBatch({
          shopId: cfg.SHOP_ID,
          batchId: values.batch_id,
          newEntries: [
            {
              item_id: docRef.id,
              name: values.name,
              size_key: null,
              qty_bought: Number(values.stock),
              unit_cost: Number(values.purchase_price || 0),
              selling_price_at_purchase: Number(values.price || 0),
            },
          ],
          existingBatch: batches.find((b) => b.id === values.batch_id) || null,
        });
      }

      toast.success(`Added ${values.name}`);
    }
  }

  async function handleRestock(
    item: InventoryItemRecord,
    addedQty: number,
    newUnitCost: number,
    logToBatch?: { enabled: boolean; targetBatchId: string },
  ) {
    const db = getFirebaseDb();
    const currentStock = getInventoryStockTotal(item);
    const nextWac = computeWAC(currentStock, Number(item.purchase_price || 0), addedQty, newUnitCost);
    await updateDoc(doc(db, 'shops', cfg.SHOP_ID, 'inventory', item.id), {
      stock: increment(addedQty),
      purchase_price: nextWac,
      updated_at: serverTimestamp(),
    });

    if (logToBatch?.enabled && canManageBatches) {
      const entry = {
        item_id: item.id,
        name: String(item.name || ''),
        size_key: null,
        qty_bought: addedQty,
        unit_cost: newUnitCost,
        selling_price_at_purchase: Number(item.price || 0),
      };
      if (logToBatch.targetBatchId && logToBatch.targetBatchId !== '__new__') {
        await appendItemsToBatch({
          shopId: cfg.SHOP_ID,
          batchId: logToBatch.targetBatchId,
          newEntries: [entry],
          existingBatch: batches.find((b) => b.id === logToBatch.targetBatchId) || null,
        });
      } else {
        const today = new Date().toISOString().slice(0, 10);
        await createPurchaseBatch({
          shopId: cfg.SHOP_ID,
          userEmail: rbac.email,
          date: today,
          label: `Restock: ${item.name}`,
          entries: [entry],
          inventoryItems: items,
          skipInventoryUpdate: true,
        });
      }
    }

    toast.success(`Restocked ${item.name} (+${addedQty})`);
  }

  async function handleDelete(item: InventoryItemRecord) {
    const db = getFirebaseDb();
    await deleteDoc(doc(db, 'shops', cfg.SHOP_ID, 'inventory', item.id));
    toast.success(`Deleted ${item.name}`);
  }

  async function handleCreateFullBatch({
    date,
    label,
    entries,
    skipInventoryUpdate,
  }: {
    date: string;
    label: string;
    entries: BatchEntryInput[];
    skipInventoryUpdate: boolean;
  }) {
    const created = await createPurchaseBatch({
      shopId: cfg.SHOP_ID,
      userEmail: rbac.email,
      date,
      label,
      entries,
      inventoryItems: items,
      skipInventoryUpdate,
    });
    setBatches((prev) => {
      if (prev.some((b) => b.id === created.id)) return prev;
      return sortBatchesNewestFirst([
        {
          id: created.id,
          batch_id: created.batch_id,
          date: created.date,
          label: created.label,
          status: created.status,
          total_qty: created.totals.total_qty,
          total_cost: created.totals.total_cost,
          projected_revenue: created.totals.projected_revenue,
          projected_profit: created.totals.projected_profit,
          sold_qty: 0,
          items: created.items,
        },
        ...prev,
      ]);
    });
    if (entries.length > 0) {
      toast.success(
        canViewCostPrice
          ? `Batch saved! Total cost: ${formatCurrency(created.totals.total_cost, cfg.CURRENCY, cfg.LOCALE)}`
          : 'Batch saved & stock updated!',
      );
    } else {
      toast.success(`Empty batch "${created.label}" created! New items will auto-select it.`);
    }
  }

  async function handleEditBatchQty({
    batchDoc,
    itemIdx,
    newQtyBought,
    newUnitCost,
  }: {
    batchDoc: PurchaseBatchRecord;
    itemIdx: number;
    newQtyBought: number;
    newUnitCost?: number;
  }) {
    await updateBatchItemQty({
      shopId: cfg.SHOP_ID,
      batchDoc,
      itemIdx,
      newQtyBought,
      newUnitCost,
      allBatches: batches,
      inventoryItems: items,
    });
    toast.success('Batch quantity updated!');
  }

  async function handleTagItemsToBatch({
    batchDoc,
    entries,
  }: {
    batchDoc: PurchaseBatchRecord;
    entries: BatchEntryInput[];
  }) {
    await tagItemsToBatch({
      shopId: cfg.SHOP_ID,
      batchDoc,
      taggedEntries: entries,
      allBatches: batches,
      inventoryItems: items,
    });
    toast.success(`Tagged ${entries.length} item${entries.length === 1 ? '' : 's'} to batch!`);
  }

  async function handleDeleteBatch({
    batchDoc,
    deleteItems,
  }: {
    batchDoc: PurchaseBatchRecord;
    deleteItems: boolean;
  }) {
    await deletePurchaseBatch({
      shopId: cfg.SHOP_ID,
      batchDoc,
      deleteItems,
      allBatches: batches,
      inventoryItems: items,
    });
    toast.success(
      deleteItems
        ? 'Batch deleted and inventory updated.'
        : 'Batch deleted and items detagged.',
    );
  }

  const batchesContent = canManageBatches ? (
    <StockByBatchesTab
      batches={batches}
      canViewCostPrice={canViewCostPrice}
      currency={cfg.CURRENCY}
      locale={cfg.LOCALE}
      onOpenNewBatch={() => setNewBatchOpen(true)}
      onEditBatchQty={(batch, itemIdx) => setEditBatchTarget({ batch, itemIdx })}
      onTagItems={(batch) => setTagBatchTarget(batch)}
      onDeleteBatch={(batch) => setDeleteBatchTarget(batch)}
    />
  ) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold tracking-tight">Inventory</h1>
      <InventoryWorkspace
        items={items}
        batches={batches}
        canEdit={can(rbac, 'inventory.edit')}
        canDelete={can(rbac, 'inventory.delete')}
        canViewCostPrice={canViewCostPrice}
        canManageBatches={canManageBatches}
        currency={cfg.CURRENCY}
        locale={cfg.LOCALE}
        purchaseGstPct={purchaseGstPct}
        sellingGstPct={sellingGstPct}
        activeTab={activeTab}
        onTabChange={(nextTab) => {
          navigate(nextTab === 'batches' ? '/inventory/batches' : '/inventory');
        }}
        batchesContent={batchesContent}
        onSaveItem={handleSaveItem}
        onRestockItem={handleRestock}
        onDeleteItem={handleDelete}
        onQuickCreateBatch={canManageBatches ? handleQuickCreateBatch : undefined}
        onOpenNewBatch={canManageBatches ? () => setNewBatchOpen(true) : undefined}
      />
      {canManageBatches && (
        <BatchModals
          items={items}
          batches={batches}
          canViewCostPrice={canViewCostPrice}
          currency={cfg.CURRENCY}
          locale={cfg.LOCALE}
          newBatchOpen={newBatchOpen}
          onNewBatchOpenChange={setNewBatchOpen}
          onCreateBatch={handleCreateFullBatch}
          editTarget={editBatchTarget}
          onCloseEditTarget={() => setEditBatchTarget(null)}
          onEditBatchQty={handleEditBatchQty}
          tagTarget={tagBatchTarget}
          onCloseTagTarget={() => setTagBatchTarget(null)}
          onTagItems={handleTagItemsToBatch}
          deleteTarget={deleteBatchTarget}
          onCloseDeleteTarget={() => setDeleteBatchTarget(null)}
          onDeleteBatch={handleDeleteBatch}
        />
      )}
    </div>
  );
}
