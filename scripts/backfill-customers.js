/**
 * scripts/backfill-customers.js
 *
 * One-time backfill script to populate `salesCount` and `totalBilled` on
 * existing customer documents in `shops/{SHOP_ID}/customers` from `sales`.
 *
 * Usage (with Firebase Admin / service account configured):
 *   node scripts/backfill-customers.js
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { SHOP_ID } from '../shop.config.js';

initializeApp({ credential: applicationDefault() });
const db = getFirestore();

async function run() {
  const shopRef = db.collection('shops').doc(SHOP_ID);
  const [custSnap, salesSnap] = await Promise.all([
    shopRef.collection('customers').get(),
    shopRef.collection('sales').get()
  ]);

  const statsById = new Map();
  const statsByPhone = new Map();

  for (const docSnap of salesSnap.docs) {
    const s = docSnap.data();
    const total = Number(s.total || 0);
    if (s.customer_id) {
      const cur = statsById.get(s.customer_id) || { count: 0, billed: 0 };
      cur.count += 1;
      cur.billed += total;
      statsById.set(s.customer_id, cur);
    } else if (s.customer_phone) {
      const key = String(s.customer_phone).trim().replace(/\s+/g, '');
      const cur = statsByPhone.get(key) || { count: 0, billed: 0 };
      cur.count += 1;
      cur.billed += total;
      statsByPhone.set(key, cur);
    }
  }

  let updated = 0;
  for (const custDoc of custSnap.docs) {
    const data = custDoc.data();
    const phoneKey = String(data.phone || custDoc.id).trim().replace(/\s+/g, '');
    const fromId = statsById.get(custDoc.id) || { count: 0, billed: 0 };
    const fromPhone = statsByPhone.get(phoneKey) || { count: 0, billed: 0 };

    const salesCount = fromId.count + fromPhone.count;
    const totalBilled = fromId.billed + fromPhone.billed;

    await custDoc.ref.set({ salesCount, totalBilled }, { merge: true });
    const digits = phoneKey.replace(/\D/g, '');
    const indexKey = (digits.length === 12 && digits.startsWith('91')) ? digits.slice(2) : (digits || phoneKey);
    if (indexKey) {
      await shopRef.collection('customer_phone_index').doc(indexKey).set({
        customerId: custDoc.id,
        name: data.name || ''
      }, { merge: true });
    }
    updated += 1;
  }

  console.log(`Backfilled ${updated} customer documents for shop ${SHOP_ID}.`);
}

run().catch(err => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
