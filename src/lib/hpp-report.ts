// ==============================================================================
// HPP & PRODUCT PROFITABILITY REPORT HELPERS
// Pure aggregation & calculation utilities for Owner-only HPP reporting.
// Formula matches retail accounting standard:
//   Modal (HPP) = sum(qty * unit_hpp)
//   Laba        = Penjualan - Modal (HPP) - Diskon
// ==============================================================================

export interface HppProductRecord {
  id: string;
  product_code?: string | null;
  barcode?: string | null;
  name?: string | null;
  brand?: string | null;
  type?: string | null;
  color?: string | null;
  sku?: string | null;
  cost_price?: number | string | null;
  price_regular?: number | string | null;
  price_gold?: number | string | null;
  price_vip?: number | string | null;
  stock_global?: number | string | null;
  min_stock?: number | string | null;
  expiry_date?: string | null;
  category_id?: string | null;
  is_active?: boolean | null;
  categories?: { name?: string | null } | { name?: string | null }[] | null;
  branch_id?: string | null;
}

const getCategoryName = (cats: HppProductRecord["categories"]): string => {
  if (!cats) return "Umum";
  if (Array.isArray(cats)) return cats[0]?.name || "Umum";
  return cats.name || "Umum";
};

export interface HppSaleItemRecord {
  id?: string;
  product_id?: string | null;
  qty?: number | string | null;
  price?: number | string | null;
  price_at_sale?: number | string | null;
  cost_at_sale?: number | string | null;
  discount_item?: number | string | null;
  subtotal?: number | string | null;
  products?: HppProductRecord | HppProductRecord[] | null;
}

export interface HppSaleRecord {
  id: string;
  receipt_number?: string | null;
  invoice_number?: string | null;
  status?: string | null;
  branch_id?: string | null;
  subtotal?: number | string | null;
  discount?: number | string | null;
  discount_amount?: number | string | null;
  total_amount?: number | string | null;
  created_at: string;
  isReconstructed?: boolean;
  sale_items?: HppSaleItemRecord[] | null;
}

export interface HppStockMovementRecord {
  id: string;
  product_id?: string | null;
  movement_type?: string | null;
  qty_change?: number | string | null;
  reference_table?: string | null;
  reference_id?: string | null;
  notes?: string | null;
  created_at: string;
  branch_id?: string | null;
  products?: HppProductRecord | HppProductRecord[] | null;
}

export interface HppSalesProductRow {
  key: string;
  productId: string | null;
  productCode: string;
  barcode?: string;
  name: string;
  categoryName: string;
  brand: string;
  type: string;
  color: string;
  sku: string;
  expiryDate: string | null;
  stockGlobal: number;
  minStock: number;
  unitHppCurrent: number;
  avgUnitHppSold: number;
  avgSellPrice: number;
  priceRegular: number;
  priceGold: number;
  priceVip: number;
  qtySold: number;
  penjualan: number;
  modalHpp: number;
  diskon: number;
  laba: number;
  marginPercent: number;
  transactionCount: number;
  hasZeroHpp: boolean;
  variantCount?: number;
  variantSummary?: string;
}

export interface HppSalesSummary {
  totalSku: number;
  totalQty: number;
  totalPenjualan: number;
  totalModal: number;
  totalDiskon: number;
  totalLaba: number;
  avgMarginPercent: number;
}

export interface HppCatalogProductRow {
  id: string;
  productCode: string;
  name: string;
  categoryName: string;
  brand: string;
  type: string;
  color: string;
  sku: string;
  expiryDate: string | null;
  stockGlobal: number;
  minStock: number;
  unitHpp: number;
  priceRegular: number;
  priceGold: number;
  priceVip: number;
  marginRegRp: number;
  marginRegPercent: number;
  marginGoldRp: number;
  marginVipRp: number;
  stockAssetHpp: number;
  potentialRevenueReg: number;
  hasZeroHpp: boolean;
}

export interface HppCatalogSummary {
  totalSku: number;
  totalStock: number;
  totalAssetHpp: number;
  totalPotentialRevenue: number;
  zeroHppCount: number;
  lowMarginCount: number;
}

const toNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Reconstructs estimated historical HPP sales records from immutable `stock_movements`
 * for older transactions whose `sales` rows were pruned by the legacy 100-row database trigger.
 * Existing rows in `sales` are never duplicated, and cancelled/deleted movements are excluded.
 */
export function reconstructArchivedSalesFromMovements(
  movements: HppStockMovementRecord[],
  existingSales: HppSaleRecord[],
  productMap?: Map<string, HppProductRecord>
): {
  archivedSales: HppSaleRecord[];
  archivedTrxCount: number;
  archivedItemCount: number;
} {
  const existingIds = new Set((existingSales || []).map((s) => s.id));
  const cancelledIds = new Set<string>();

  for (const m of movements || []) {
    const t = (m.movement_type || "").toUpperCase();
    if ((t === "SALE_CANCEL" || t === "SALE_DELETE") && m.reference_id) {
      cancelledIds.add(m.reference_id);
    }
  }

  const grouped = new Map<string, HppSaleRecord & { sale_items: HppSaleItemRecord[] }>();
  let archivedItemCount = 0;

  for (const m of movements || []) {
    const t = (m.movement_type || "").toUpperCase();
    if (t !== "SALE") continue;
    if (m.reference_table && m.reference_table !== "sales") continue;

    const refId = m.reference_id || m.id;
    if (existingIds.has(refId) || cancelledIds.has(refId)) continue;

    const qty = Math.abs(toNum(m.qty_change));
    if (qty <= 0) continue;

    const rawJoined = m.products;
    const joinedProd = Array.isArray(rawJoined) ? rawJoined[0] : rawJoined || undefined;
    const mappedProd =
      m.product_id && productMap ? productMap.get(m.product_id) : undefined;
    const prod = mappedProd || joinedProd;

    const unitSell = toNum(prod?.price_regular);
    const unitCost = toNum(prod?.cost_price);
    const itemSub = qty * unitSell;

    let sale = grouped.get(refId);
    if (!sale) {
      const invMatch = (m.notes || "").match(/INV-[A-Z0-9-]+/i);
      const inv = invMatch ? invMatch[0].toUpperCase() : null;
      sale = {
        id: refId,
        invoice_number: inv,
        receipt_number: inv,
        status: "COMPLETED",
        branch_id: m.branch_id || null,
        subtotal: 0,
        discount: 0,
        discount_amount: 0,
        total_amount: 0,
        created_at: m.created_at,
        isReconstructed: true,
        sale_items: [],
      };
      grouped.set(refId, sale);
    }

    sale.sale_items.push({
      id: m.id,
      product_id: m.product_id || prod?.id || null,
      qty,
      price: unitSell,
      price_at_sale: unitSell,
      cost_at_sale: unitCost,
      discount_item: 0,
      subtotal: itemSub,
      products: prod || null,
    });
    sale.subtotal = toNum(sale.subtotal) + itemSub;
    sale.total_amount = toNum(sale.total_amount) + itemSub;
    archivedItemCount += 1;
  }

  const archivedSales = Array.from(grouped.values());
  return {
    archivedSales,
    archivedTrxCount: archivedSales.length,
    archivedItemCount,
  };
}

/**
 * Aggregates completed sales line items per product with accurate HPP,
 * item + proportional invoice discounts, and profit (Laba = Penjualan - Modal - Diskon).
 */
export function aggregateSalesByProduct(
  salesRows: HppSaleRecord[],
  productMap?: Map<string, HppProductRecord>
): HppSalesProductRow[] {
  const agg = new Map<
    string,
    HppSalesProductRow & { _saleIds: Set<string> }
  >();

  for (const sale of salesRows || []) {
    const status = (sale.status || "COMPLETED").toUpperCase();
    if (
      status === "CANCELLED" ||
      status === "VOID" ||
      status === "RETURNED" ||
      status === "REFUNDED" ||
      status === "FAILED" ||
      status === "HOLD" ||
      status === "PENDING"
    ) {
      continue;
    }

    const items = sale.sale_items || [];
    if (items.length === 0) continue;

    let grossSumFromItems = 0;
    let totalItemDiscounts = 0;
    const preparedItems = items
      .map((item) => {
        const qty = toNum(item.qty);
        if (qty <= 0) return null;

        const rawJoined = item.products;
        const joinedProd = Array.isArray(rawJoined) ? rawJoined[0] : rawJoined || undefined;
        const mappedProd =
          item.product_id && productMap ? productMap.get(item.product_id) : undefined;
        const prod = mappedProd || joinedProd;

        const unitSell =
          toNum(item.price_at_sale) || toNum(item.price) || toNum(prod?.price_regular);
        const grossCalc = qty * unitSell;
        const rawSub = toNum(item.subtotal);
        const rawItemDisc = Math.max(0, toNum(item.discount_item));

        // If item.subtotal was already stored net of discount_item, restore gross so Penjualan & Diskon never double-subtract.
        const isSubAlreadyNet =
          rawSub > 0 &&
          rawItemDisc > 0 &&
          grossCalc > 0 &&
          Math.abs(rawSub - (grossCalc - rawItemDisc)) < 0.01;
        const linePenjualan = isSubAlreadyNet ? grossCalc : rawSub || grossCalc;

        grossSumFromItems += Math.max(0, linePenjualan);
        totalItemDiscounts += rawItemDisc;

        return { item, prod, qty, linePenjualan, itemDiscount: rawItemDisc };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (preparedItems.length === 0) continue;

    const rawSaleDiscount = Math.max(
      toNum(sale.discount_amount),
      toNum(sale.discount)
    );
    const saleLevelDiscount = Math.min(
      rawSaleDiscount,
      Math.max(0, grossSumFromItems - totalItemDiscounts)
    );

    for (const { item, prod, qty, linePenjualan, itemDiscount } of preparedItems) {
      const productId = item.product_id || prod?.id || null;
      const productCode = (prod?.product_code || "-").trim() || "-";
      const name = (prod?.name || "Produk").trim() || "Produk";
      const key = productId || `${productCode}::${name}`;

      const costAtSale = toNum(item.cost_at_sale);
      const masterCost = toNum(prod?.cost_price);
      const unitCost = costAtSale > 0 ? costAtSale : masterCost;
      const lineModal = qty * unitCost;

      const allocatedSaleDiscount =
        saleLevelDiscount > 0 && grossSumFromItems > 0
          ? (linePenjualan / grossSumFromItems) * saleLevelDiscount
          : 0;
      const lineDiskon = itemDiscount + allocatedSaleDiscount;

      let entry = agg.get(key);
      if (!entry) {
        entry = {
          key,
          productId,
          productCode,
          barcode: prod?.barcode || productCode,
          name,
          categoryName: getCategoryName(prod?.categories),
          brand: prod?.brand || "",
          type: prod?.type || "",
          color: prod?.color || "",
          sku: prod?.sku || "",
          expiryDate: prod?.expiry_date || null,
          stockGlobal: toNum(prod?.stock_global),
          minStock: toNum(prod?.min_stock),
          unitHppCurrent: masterCost > 0 ? masterCost : unitCost,
          avgUnitHppSold: 0,
          avgSellPrice: 0,
          priceRegular: toNum(prod?.price_regular),
          priceGold: toNum(prod?.price_gold),
          priceVip: toNum(prod?.price_vip),
          qtySold: 0,
          penjualan: 0,
          modalHpp: 0,
          diskon: 0,
          laba: 0,
          marginPercent: 0,
          transactionCount: 0,
          hasZeroHpp: unitCost <= 0,
          _saleIds: new Set<string>(),
        };
        agg.set(key, entry);
      }

      entry.qtySold += qty;
      entry.penjualan += linePenjualan;
      entry.modalHpp += lineModal;
      entry.diskon += lineDiskon;
      if (unitCost <= 0) entry.hasZeroHpp = true;
      entry._saleIds.add(sale.id);
    }
  }

  const result: HppSalesProductRow[] = [];
  for (const row of agg.values()) {
    const netSales = row.penjualan - row.diskon;
    const laba = netSales - row.modalHpp;
    const marginPercent = netSales > 0 ? (laba / netSales) * 100 : 0;
    const avgUnitHppSold = row.qtySold > 0 ? row.modalHpp / row.qtySold : row.unitHppCurrent;
    const avgSellPrice = row.qtySold > 0 ? row.penjualan / row.qtySold : row.priceRegular;

    const { _saleIds, ...cleanRow } = row;
    result.push({
      ...cleanRow,
      avgUnitHppSold,
      avgSellPrice,
      laba,
      marginPercent,
      transactionCount: _saleIds.size,
      hasZeroHpp: cleanRow.modalHpp <= 0,
    });
  }

  return result.sort((a, b) => b.penjualan - a.penjualan || a.name.localeCompare(b.name));
}

function stripVariantSuffix(name: string, color?: string, sku?: string): string {
  const n = (name || "Produk").trim();
  const c = (color || "").trim();
  const s = (sku || "").trim();
  if (c && s) {
    const escaped = `${c}\\s*\\(${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`;
    const stripped = n.replace(new RegExp(`\\s*-\\s*${escaped}$`, "i"), "").trim();
    if (stripped) return stripped;
  }
  if (c) {
    const escapedC = c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stripped = n.replace(new RegExp(`\\s*-\\s*${escapedC}(?:\\s*\\([^)]+\\))?$`, "i"), "").trim();
    if (stripped) return stripped;
  }
  const parenVariant = n.replace(/\s*-\s*[^-]+\([^)]+\)\s*$/, "").trim();
  return parenVariant || n;
}

/**
 * Merges variant HPP sales rows that share the same barcode (or base product name)
 * into a single consolidated product row while preserving exact totals.
 */
export function groupHppSalesRowsByProduct(rows: HppSalesProductRow[]): HppSalesProductRow[] {
  const grouped = new Map<
    string,
    HppSalesProductRow & { _variants: string[]; _seenProductIds: Set<string> }
  >();

  for (const row of rows || []) {
    const baseName = stripVariantSuffix(row.name, row.color, row.sku);
    const effBarcode = (row.barcode || row.productCode || "").trim();
    const gKey = effBarcode
      ? `bc:${effBarcode.toLowerCase()}|${baseName.toLowerCase()}`
      : `name:${baseName.toLowerCase()}`;

    const vLabel = [row.color, row.sku].filter(Boolean).join(" ").trim();
    const vText = vLabel ? `${vLabel} (${row.qtySold})` : `${row.name} (${row.qtySold})`;

    let entry = grouped.get(gKey);
    if (!entry) {
      entry = {
        ...row,
        key: gKey,
        productCode: effBarcode || row.productCode,
        name: baseName,
        stockGlobal: 0,
        qtySold: 0,
        penjualan: 0,
        modalHpp: 0,
        diskon: 0,
        laba: 0,
        variantCount: 0,
        _variants: [],
        _seenProductIds: new Set<string>(),
      };
      grouped.set(gKey, entry);
    }

    if (!row.productId || !entry._seenProductIds.has(row.productId)) {
      entry.stockGlobal += row.stockGlobal;
      if (row.productId) entry._seenProductIds.add(row.productId);
    }
    entry.qtySold += row.qtySold;
    entry.penjualan += row.penjualan;
    entry.modalHpp += row.modalHpp;
    entry.diskon += row.diskon;
    entry.transactionCount = Math.max(entry.transactionCount, row.transactionCount);
    entry.hasZeroHpp = entry.hasZeroHpp || row.hasZeroHpp;
    entry.variantCount = (entry.variantCount || 0) + 1;
    if (vLabel || row.name !== baseName) {
      entry._variants.push(vText);
    }
  }

  return Array.from(grouped.values())
    .map(({ _variants, _seenProductIds, ...rest }) => {
      const netSales = rest.penjualan - rest.diskon;
      const laba = netSales - rest.modalHpp;
      const marginPercent = netSales > 0 ? (laba / netSales) * 100 : 0;
      const avgUnitHppSold = rest.qtySold > 0 ? rest.modalHpp / rest.qtySold : rest.unitHppCurrent;
      const avgSellPrice = rest.qtySold > 0 ? rest.penjualan / rest.qtySold : rest.priceRegular;
      return {
        ...rest,
        laba,
        marginPercent,
        avgUnitHppSold,
        avgSellPrice,
        hasZeroHpp: rest.modalHpp <= 0,
        variantSummary: _variants.join(", "),
      };
    })
    .sort((a, b) => b.penjualan - a.penjualan || a.name.localeCompare(b.name));
}

export function summarizeHppSalesRows(rows: HppSalesProductRow[]): HppSalesSummary {
  let totalQty = 0;
  let totalPenjualan = 0;
  let totalModal = 0;
  let totalDiskon = 0;
  let totalLaba = 0;

  for (const r of rows) {
    totalQty += r.qtySold;
    totalPenjualan += r.penjualan;
    totalModal += r.modalHpp;
    totalDiskon += r.diskon;
    totalLaba += r.laba;
  }

  const netSales = totalPenjualan - totalDiskon;
  const avgMarginPercent = netSales > 0 ? (totalLaba / netSales) * 100 : 0;

  return {
    totalSku: rows.length,
    totalQty,
    totalPenjualan,
    totalModal,
    totalDiskon,
    totalLaba,
    avgMarginPercent,
  };
}

export function buildCatalogHppRows(products: HppProductRecord[]): HppCatalogProductRow[] {
  return (products || []).map((p) => {
    const unitHpp = toNum(p.cost_price);
    const priceRegular = toNum(p.price_regular);
    const priceGold = toNum(p.price_gold);
    const priceVip = toNum(p.price_vip);
    const stockGlobal = toNum(p.stock_global);

    const marginRegRp = priceRegular - unitHpp;
    const marginRegPercent = priceRegular > 0 ? (marginRegRp / priceRegular) * 100 : 0;
    const marginGoldRp = (priceGold > 0 ? priceGold : priceRegular) - unitHpp;
    const marginVipRp = (priceVip > 0 ? priceVip : priceRegular) - unitHpp;

    return {
      id: p.id,
      productCode: p.product_code || "-",
      name: p.name || "Produk",
      categoryName: getCategoryName(p.categories),
      brand: p.brand || "",
      type: p.type || "",
      color: p.color || "",
      sku: p.sku || "",
      expiryDate: p.expiry_date || null,
      stockGlobal,
      minStock: toNum(p.min_stock),
      unitHpp,
      priceRegular,
      priceGold,
      priceVip,
      marginRegRp,
      marginRegPercent,
      marginGoldRp,
      marginVipRp,
      stockAssetHpp: Math.max(0, stockGlobal) * unitHpp,
      potentialRevenueReg: Math.max(0, stockGlobal) * priceRegular,
      hasZeroHpp: unitHpp <= 0,
    };
  });
}

export function summarizeCatalogHppRows(rows: HppCatalogProductRow[]): HppCatalogSummary {
  let totalStock = 0;
  let totalAssetHpp = 0;
  let totalPotentialRevenue = 0;
  let zeroHppCount = 0;
  let lowMarginCount = 0;

  for (const r of rows) {
    totalStock += Math.max(0, r.stockGlobal);
    totalAssetHpp += r.stockAssetHpp;
    totalPotentialRevenue += r.potentialRevenueReg;
    if (r.hasZeroHpp) zeroHppCount += 1;
    else if (r.marginRegPercent < 15) lowMarginCount += 1;
  }

  return {
    totalSku: rows.length,
    totalStock,
    totalAssetHpp,
    totalPotentialRevenue,
    zeroHppCount,
    lowMarginCount,
  };
}
