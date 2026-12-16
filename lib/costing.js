/**
 * lib/costing.js — Inventory Costing, Valuation (WAC), & Barcode Resolution Service
 * 
 * Implements:
 * 1. Moving Weighted Average Cost (WAC) calculations
 * 2. Sale-level financial snapshotting (COGS, Gross Profit, Margin %)
 * 3. Barcode resolution and uniqueness validation
 * 4. Pluggable Costing Strategy interface for future FIFO/Batch support
 */

export function applyGst(baseAmount, gstPct) {
  const base = Number(baseAmount) || 0;
  const pct = Number(gstPct) || 0;
  if (base <= 0 || pct <= 0) return Math.round(base * 100) / 100;
  return Math.round(base * (1 + pct / 100) * 100) / 100;
}

/**
 * Calculates new Moving Weighted Average Cost (WAC) when receiving fresh inventory stock.
 * Formula: ((currentStock * currentCost) + (addedQty * newBatchCost)) / (currentStock + addedQty)
 * 
 * @param {number} currentStock - Existing units in stock before restock
 * @param {number} currentCost - Existing unit purchase price (WAC)
 * @param {number} addedQty - Incoming quantity being added
 * @param {number} newBatchCost - Purchase price per unit for the new batch
 * @returns {number} Updated unit purchase price rounded to 2 decimal places
 */
export function computeWAC(currentStock, currentCost, addedQty, newBatchCost) {
  const stock = Number(currentStock) || 0;
  const cost = Number(currentCost) || 0;
  const addQty = Number(addedQty) || 0;
  const addCost = Number(newBatchCost) || 0;

  if (addQty <= 0) return Math.round(cost * 100) / 100;
  
  // If no prior stock or prior cost was zero/unset, adoption of new batch cost
  if (stock <= 0 || cost <= 0) {
    return Math.round(addCost * 100) / 100;
  }

  const currentValuation = stock * cost;
  const incomingValuation = addQty * addCost;
  const totalQty = stock + addQty;

  const blendedUnitCost = (currentValuation + incomingValuation) / totalQty;
  return Math.round(blendedUnitCost * 100) / 100;
}

/**
 * Recomputes Moving Weighted Average Cost (WAC) when a purchase batch is deleted
 * and its remaining unsold units are removed from a shared inventory item.
 *
 * Uses remaining batch entries directly when all remaining stock is batch-tracked
 * (avoiding rounding drift), and falls back to Reverse-WAC when untracked stock exists.
 *
 * @param {Object} params
 * @param {number} params.currentStock - Item's current total stock before removal
 * @param {number} params.currentCost - Item's current unit purchase_price (WAC)
 * @param {number} params.removedQty - Unsold qty_remaining being removed from the deleted batch
 * @param {number} params.removedUnitCost - Unit cost of the item in the deleted batch
 * @param {Array<{qty_remaining: number, unit_cost: number}>} [params.remainingBatchEntries] - Entries for this item in other batches
 * @returns {number} Recomputed unit purchase price rounded to 2 decimal places
 */
export function recomputeWACOnBatchRemoval({
  currentStock,
  currentCost,
  removedQty,
  removedUnitCost,
  remainingBatchEntries = []
}) {
  const curStock = Number(currentStock) || 0;
  const curCost = Number(currentCost) || 0;
  const remQty = Math.max(0, Number(removedQty) || 0);
  const remCost = Number(removedUnitCost) || 0;
  const newStock = Math.max(0, curStock - remQty);

  if (newStock <= 0 || remQty <= 0) {
    return Math.round(curCost * 100) / 100;
  }

  let sumQty = 0;
  let sumVal = 0;
  for (const entry of remainingBatchEntries) {
    const q = Math.max(0, Number(entry.qty_remaining) || 0);
    const c = Number(entry.unit_cost) || 0;
    if (q > 0) {
      sumQty += q;
      sumVal += q * c;
    }
  }

  // Fully batch-tracked: recompute directly from remaining batches to avoid rounding drift
  if (sumQty > 0 && sumQty >= newStock) {
    return Math.round((sumVal / sumQty) * 100) / 100;
  }

  // Mixed tracked + untracked stock (or no remaining batches): reverse-WAC
  const remainingVal = (curStock * curCost) - (remQty * remCost);
  if (remainingVal <= 0) {
    return sumQty > 0 ? Math.round((sumVal / sumQty) * 100) / 100 : 0;
  }
  return Math.round((remainingVal / newStock) * 100) / 100;
}

/**
 * Calculates unit profit and profit margin percentage for an item.
 * 
 * @param {number} sellingPrice - Selling price (MRP)
 * @param {number} purchasePrice - Unit cost / purchase price
 * @returns {{ profit: number, marginPct: number }}
 */
export function calculateUnitMargin(sellingPrice, purchasePrice) {
  const sp = Number(sellingPrice) || 0;
  const pp = Number(purchasePrice) || 0;
  const profit = Math.round((sp - pp) * 100) / 100;
  const marginPct = sp > 0 ? Math.round(((profit / sp) * 100) * 10) / 10 : 0;
  return { profit, marginPct };
}

/**
 * Calculates Cost of Goods Sold (COGS), Gross Profit, and Profit Margin %
 * for a sale bill snapshot.
 * 
 * @param {Array<Object>} cartItems - Array of cart item rows
 * @param {number} totalSaleAmount - Final payable amount of the sale (after discounts)
 * @returns {{ cogs: number, gross_profit: number, profit_margin_pct: number }}
 */
export function calculateSaleFinancials(cartItems, totalSaleAmount) {
  const total = Number(totalSaleAmount) || 0;
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    return { cogs: 0, gross_profit: total, profit_margin_pct: total > 0 ? 100 : 0 };
  }

  // Sum line costs
  const cogsRaw = cartItems.reduce((acc, item) => {
    const qty = Number(item.qty || item.quantity || 0);
    const purchasePrice = Number(item.purchase_price || 0);
    return acc + (qty * purchasePrice);
  }, 0);

  const cogs = Math.round(cogsRaw * 100) / 100;
  const grossProfit = Math.round((total - cogs) * 100) / 100;
  const profitMarginPct = total > 0 ? Math.round(((grossProfit / total) * 100) * 100) / 100 : 0;

  return {
    cogs,
    gross_profit: grossProfit,
    profit_margin_pct: profitMarginPct
  };
}

/**
 * Looks up an inventory item by its exact barcode.
 * Handles both item-level and variant-level barcodes.
 * 
 * @param {Array<Object>} inventory - Array of inventory items
 * @param {string} barcode - Barcode to search
 * @returns {Object|null} Matching inventory item (and variant info if applicable)
 */
export function findItemByBarcode(inventory, barcode) {
  if (!barcode || !Array.isArray(inventory)) return null;
  const code = String(barcode).trim();
  if (!code) return null;

  for (const item of inventory) {
    // 1. Direct item barcode match
    if (item.barcode && String(item.barcode).trim() === code) {
      return { item, variant: null };
    }

    // 2. Multi-dimensional variant barcode match (if present)
    if (item.has_colors && Array.isArray(item.variants)) {
      const matchedVariant = item.variants.find(v => v.barcode && String(v.barcode).trim() === code);
      if (matchedVariant) {
        return { item, variant: matchedVariant, variantType: 'color_variant' };
      }
    }

    // 3. Size map barcode match (if present)
    if (item.hasSizes && item.sizes && typeof item.sizes === 'object') {
      for (const [key, sizeObj] of Object.entries(item.sizes)) {
        if (sizeObj && sizeObj.barcode && String(sizeObj.barcode).trim() === code) {
          return { item, variant: sizeObj, sizeKey: key, variantType: 'size_variant' };
        }
      }
    }
  }

  return null;
}

/**
 * Checks if a barcode is already used by another inventory item or variant.
 * 
 * @param {Array<Object>} inventory - Array of inventory items
 * @param {string} barcode - Barcode string to validate
 * @param {string|null} currentItemId - Current item ID being edited (to exclude self)
 * @returns {boolean} True if barcode is already claimed by another item
 */
export function isBarcodeDuplicate(inventory, barcode, currentItemId = null) {
  if (!barcode || !Array.isArray(inventory)) return false;
  const code = String(barcode).trim();
  if (!code) return false;

  for (const it of inventory) {
    if (currentItemId && it.id === currentItemId) continue;

    // Check item-level barcode
    if (it.barcode && String(it.barcode).trim() === code) {
      return true;
    }

    // Check variants
    if (it.has_colors && Array.isArray(it.variants)) {
      if (it.variants.some(v => v.barcode && String(v.barcode).trim() === code)) {
        return true;
      }
    }
    if (it.hasSizes && it.sizes && typeof it.sizes === 'object') {
      if (Object.values(it.sizes).some(s => s && s.barcode && String(s.barcode).trim() === code)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Costing Strategy Router (Strategy Pattern)
 */
export class WACCostingStrategy {
  calculateRestockCost(currentStock, currentCost, addedQty, newBatchCost) {
    return computeWAC(currentStock, currentCost, addedQty, newBatchCost);
  }

  resolveSaleCOGS(cartItems, totalSaleAmount) {
    return calculateSaleFinancials(cartItems, totalSaleAmount);
  }
}

const STRATEGIES = {
  wac: new WACCostingStrategy()
};

export function getCostingStrategy(method = 'wac') {
  return STRATEGIES[method] || STRATEGIES.wac;
}

/**
 * Computes summary totals for a list of batch line items.
 *
 * @param {Array<Object>} items - Batch items with qty_bought, unit_cost, selling_price_at_purchase
 * @returns {{ total_qty: number, total_cost: number, projected_revenue: number, projected_profit: number }}
 */
export function computeBatchTotals(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return { total_qty: 0, total_cost: 0, projected_revenue: 0, projected_profit: 0 };
  }

  let totalQty = 0;
  let totalCost = 0;
  let projectedRev = 0;

  for (const it of items) {
    const qty = Number(it.qty_bought || 0);
    const unitCost = Number(it.unit_cost || 0);
    const sellPrice = Number(it.selling_price_at_purchase || 0);
    if (qty <= 0) continue;
    totalQty += qty;
    totalCost += qty * unitCost;
    projectedRev += qty * sellPrice;
  }

  totalCost = Math.round(totalCost * 100) / 100;
  projectedRev = Math.round(projectedRev * 100) / 100;
  const projectedProfit = Math.round((projectedRev - totalCost) * 100) / 100;

  return {
    total_qty: totalQty,
    total_cost: totalCost,
    projected_revenue: projectedRev,
    projected_profit: projectedProfit
  };
}

/**
 * Allocates a sold item quantity across open purchase batches in FIFO order
 * (oldest batch date / created_at first) and returns per-batch allocations
 * plus mutated clones of affected batch documents.
 *
 * @param {Array<Object>} openBatches - Open batch docs (each with id, date, items[])
 * @param {string} itemId - Inventory item ID
 * @param {string|null} sizeKey - Size key if item has sizes
 * @param {number} qtyToSell - Quantity sold
 * @param {number} effectiveUnitSellPrice - Effective selling price per unit (after proportional discount)
 * @returns {{ allocations: Array<Object>, updatedBatches: Map<string, Object> }}
 */
export function allocateSaleToBatches(openBatches, itemId, sizeKey, qtyToSell, effectiveUnitSellPrice) {
  const allocations = [];
  const updatedBatches = new Map();
  let remainingToAllocate = Number(qtyToSell || 0);

  if (!itemId || remainingToAllocate <= 0 || !Array.isArray(openBatches) || openBatches.length === 0) {
    return { allocations, updatedBatches };
  }

  const normSize = sizeKey || null;
  const sorted = [...openBatches].sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (da !== db) return da.localeCompare(db);
    const ta = a.created_at?.toMillis ? a.created_at.toMillis() : (a.created_at?.seconds ? a.created_at.seconds * 1000 : 0);
    const tb = b.created_at?.toMillis ? b.created_at.toMillis() : (b.created_at?.seconds ? b.created_at.seconds * 1000 : 0);
    return ta - tb;
  });

  for (const batch of sorted) {
    if (remainingToAllocate <= 0) break;
    if (!Array.isArray(batch.items)) continue;

    // Clone batch once if we haven't touched it yet in this allocation pass
    const working = updatedBatches.get(batch.id) || {
      ...batch,
      items: batch.items.map(it => ({ ...it }))
    };

    let touched = false;
    for (const bItem of working.items) {
      if (remainingToAllocate <= 0) break;
      const bSize = bItem.size_key || null;
      if (bItem.item_id !== itemId || bSize !== normSize) continue;

      const avail = Number(bItem.qty_remaining != null ? bItem.qty_remaining : (Number(bItem.qty_bought || 0) - Number(bItem.qty_sold || 0)));
      if (avail <= 0) continue;

      const take = Math.min(avail, remainingToAllocate);
      const unitCost = Number(bItem.unit_cost || 0);
      const rev = Math.round(take * Number(effectiveUnitSellPrice || 0) * 100) / 100;
      const cogs = Math.round(take * unitCost * 100) / 100;
      const profit = Math.round((rev - cogs) * 100) / 100;

      bItem.qty_sold = Number(bItem.qty_sold || 0) + take;
      bItem.qty_remaining = Math.max(0, avail - take);
      bItem.realized_revenue = Math.round((Number(bItem.realized_revenue || 0) + rev) * 100) / 100;
      bItem.realized_profit = Math.round((Number(bItem.realized_profit || 0) + profit) * 100) / 100;

      working.sold_qty = Number(working.sold_qty || 0) + take;
      working.realized_revenue = Math.round((Number(working.realized_revenue || 0) + rev) * 100) / 100;
      working.realized_cogs = Math.round((Number(working.realized_cogs || 0) + cogs) * 100) / 100;
      working.realized_profit = Math.round((Number(working.realized_profit || 0) + profit) * 100) / 100;

      allocations.push({
        batch_doc_id: batch.id,
        batch_id: batch.batch_id || batch.id,
        qty: take,
        unit_cost: unitCost,
        revenue: rev,
        cogs,
        profit
      });

      remainingToAllocate -= take;
      touched = true;
    }

    if (touched) {
      const allSoldOut = working.items.every(it => Number(it.qty_remaining || 0) <= 0);
      working.status = allSoldOut ? 'sold_out' : 'open';
      updatedBatches.set(batch.id, working);
    }
  }

  return { allocations, updatedBatches };
}
