import { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  increment,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import { computeWAC, type InventoryItemRecord } from '@/lib/costing';
import { getFirebaseDb } from '@/lib/firebase';
import { can, type RBACContext } from '@/lib/rbac';
import { InventoryWorkspace, type InventoryItemFormValues } from '@/components/inventory/InventoryWorkspace';

export function InventoryPage({ rbac }: { rbac: RBACContext }) {
  const cfg = getShopConfigSync();
  const [items, setItems] = useState<InventoryItemRecord[]>([]);

  useEffect(() => {
    const db = getFirebaseDb();
    return onSnapshot(
      collection(db, 'shops', cfg.SHOP_ID, 'inventory'),
      (snap) => {
        setItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as InventoryItemRecord)));
      },
      () => {
        toast.error('Failed to sync inventory');
      },
    );
  }, [cfg.SHOP_ID]);

  async function handleSaveItem(values: InventoryItemFormValues) {
    const db = getFirebaseDb();
    const payload: Record<string, unknown> = {
      name: values.name,
      price: values.price,
      unit: values.unit,
      barcode: values.barcode,
      threshold: values.threshold,
      updated_at: serverTimestamp(),
    };
    if (typeof values.stock === 'number') {
      payload.stock = values.stock;
    }
    if (typeof values.purchase_price === 'number') {
      payload.purchase_price = values.purchase_price;
    }

    if (values.id) {
      await updateDoc(doc(db, 'shops', cfg.SHOP_ID, 'inventory', values.id), payload);
      toast.success(`Updated ${values.name}`);
    } else {
      await addDoc(collection(db, 'shops', cfg.SHOP_ID, 'inventory'), {
        ...payload,
        created_at: serverTimestamp(),
      });
      toast.success(`Added ${values.name}`);
    }
  }

  async function handleRestock(item: InventoryItemRecord, addedQty: number, newUnitCost: number) {
    const db = getFirebaseDb();
    const nextWac = computeWAC(Number(item.stock || 0), Number(item.purchase_price || 0), addedQty, newUnitCost);
    await updateDoc(doc(db, 'shops', cfg.SHOP_ID, 'inventory', item.id), {
      stock: increment(addedQty),
      purchase_price: nextWac,
      updated_at: serverTimestamp(),
    });
    toast.success(`Restocked ${item.name} (+${addedQty})`);
  }

  async function handleDelete(item: InventoryItemRecord) {
    const db = getFirebaseDb();
    await deleteDoc(doc(db, 'shops', cfg.SHOP_ID, 'inventory', item.id));
    toast.success(`Deleted ${item.name}`);
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold tracking-tight">Inventory</h1>
      <InventoryWorkspace
        items={items}
        canEdit={can(rbac, 'inventory.edit')}
        canDelete={can(rbac, 'inventory.delete')}
        canViewCostPrice={can(rbac, 'cost_price.view')}
        currency={cfg.CURRENCY}
        locale={cfg.LOCALE}
        onSaveItem={handleSaveItem}
        onRestockItem={handleRestock}
        onDeleteItem={handleDelete}
      />
    </div>
  );
}
