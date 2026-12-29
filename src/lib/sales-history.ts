// ==============================================================================
// FILE: src/lib/sales-history.ts
// Pure helpers for Riwayat Transaksi date matching and recovering historical
// transactions from immutable stock_movements when older sales rows were
// pruned by the legacy 100-row database trigger.
// ==============================================================================

export interface HistorySaleItem {
  id: string;
  product_id?: string | null;
  qty: number;
  price_at_sale: number;
  subtotal: number;
  products?: {
    name: string;
    product_code: string;
    barcode?: string | null;
    type?: string | null;
    color?: string | null;
    sku?: string | null;
    price_regular?: number | null;
  } | null;
}

export interface GroupedReceiptItem {
  groupKey: string;
  displayCode: string;
  baseName: string;
  qty: number;
  price_at_sale: number;
  subtotal: number;
  variantSummary: string;
  variants: { label: string; qty: number; subtotal: number }[];
}

export interface SoldProductRecapRow {
  groupKey: string;
  displayCode: string;
  baseName: string;
  totalQty: number;
  totalAmount: number;
  transactionCount: number;
  variants: { label: string; qty: number; totalAmount: number }[];
  lastSoldAt: string;
}

export interface HistorySaleRecord {
  id: string;
  receipt_number: string;
  created_at: string;
  total_amount: number;
  discount_amount?: number | null;
  payment_method: string;
  status: string;
  notes?: string | null;
  cashier_id?: string | null;
  isArchived?: boolean;
  cashier?: {
    id?: string;
    full_name?: string;
    role?: string;
    email?: string;
  } | null;
  customers?: { name: string; customer_level?: string | null } | null;
  customer_id?: string | null;
  sale_items?: HistorySaleItem[];
  sale_payments?: {
    payment_method: string;
    amount: number;
  }[];
}

export interface ArchivedHistoryMovement {
  id: string;
  product_id?: string | null;
  movement_type?: string | null;
  qty_change?: number | string | null;
  reference_table?: string | null;
  reference_id?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  products?:
    | {
        name?: string | null;
        product_code?: string | null;
        barcode?: string | null;
        type?: string | null;
        color?: string | null;
        sku?: string | null;
        price_regular?: number | string | null;
      }
    | {
        name?: string | null;
        product_code?: string | null;
        barcode?: string | null;
        type?: string | null;
        color?: string | null;
        sku?: string | null;
        price_regular?: number | string | null;
      }[]
    | null;
  cashier?:
    | {
        id?: string;
        full_name?: string;
        role?: string;
        email?: string;
      }
    | {
        id?: string;
        full_name?: string;
        role?: string;
        email?: string;
      }[]
    | null;
}

const toNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Formats an ISO timestamp or Date to local calendar YYYY-MM-DD so date filters
 * match <input type="date"> values in the user's timezone (e.g. WIB).
 */
export function toLocalDateKey(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function reconstructArchivedHistoryFromMovements(
  movements: ArchivedHistoryMovement[],
  existingSales: HistorySaleRecord[]
): HistorySaleRecord[] {
  const existingIds = new Set((existingSales || []).map((s) => s.id));
  const cancelledIds = new Set<string>();

  for (const m of movements || []) {
    const t = (m.movement_type || "").toUpperCase();
    if ((t === "SALE_CANCEL" || t === "SALE_DELETE") && m.reference_id) {
      cancelledIds.add(m.reference_id);
    }
  }

  const grouped = new Map<string, HistorySaleRecord>();

  for (const m of movements || []) {
    const t = (m.movement_type || "").toUpperCase();
    if (t !== "SALE") continue;
    if (m.reference_table && m.reference_table !== "sales") continue;

    const refId = m.reference_id || m.id;
    if (existingIds.has(refId) || cancelledIds.has(refId)) continue;

    const qty = Math.abs(toNum(m.qty_change));
    if (qty <= 0) continue;

    const rawProd = Array.isArray(m.products) ? m.products[0] : m.products;
    const rawCashier = Array.isArray(m.cashier) ? m.cashier[0] : m.cashier;

    const unitPrice = toNum(rawProd?.price_regular);
    const itemSubtotal = qty * unitPrice;

    let sale = grouped.get(refId);
    if (!sale) {
      const invMatch = (m.notes || "").match(/INV-[A-Z0-9-]+/i);
      const receiptNumber = invMatch
        ? invMatch[0].toUpperCase()
        : `ARSIP-${refId.slice(0, 8).toUpperCase()}`;

      sale = {
        id: refId,
        receipt_number: receiptNumber,
        created_at: m.created_at,
        total_amount: 0,
        discount_amount: 0,
        payment_method: "ARSIP",
        status: "COMPLETED",
        notes: m.notes || null,
        cashier_id: m.created_by || rawCashier?.id || null,
        isArchived: true,
        cashier: rawCashier
          ? {
              id: rawCashier.id,
              full_name: rawCashier.full_name,
              role: rawCashier.role,
              email: rawCashier.email,
            }
          : null,
        customers: null,
        customer_id: null,
        sale_items: [],
        sale_payments: [],
      };
      grouped.set(refId, sale);
    }

    sale.sale_items!.push({
      id: m.id,
      product_id: m.product_id || null,
      qty,
      price_at_sale: unitPrice,
      subtotal: itemSubtotal,
      products: {
        name: rawProd?.name || "Produk",
        product_code: rawProd?.product_code || "-",
        barcode: rawProd?.barcode || rawProd?.product_code || null,
        type: rawProd?.type || null,
        color: rawProd?.color || null,
        sku: rawProd?.sku || null,
        price_regular: unitPrice,
      },
    });
    sale.total_amount += itemSubtotal;
  }

  return Array.from(grouped.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export function mergeSalesWithArchivedHistory(
  sales: HistorySaleRecord[],
  movements: ArchivedHistoryMovement[]
): HistorySaleRecord[] {
  const archived = reconstructArchivedHistoryFromMovements(movements, sales);
  return [...(sales || []), ...archived].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

/**
 * Strips variant suffixes like " - Choco (-0.50)" or " - Brown" so variants
 * sharing one product/barcode collapse cleanly into one product name.
 */
export function extractBaseProductName(rawName: string | null | undefined, color?: string | null, sku?: string | null): string {
  const name = (rawName || "Produk").trim();
  const c = (color || "").trim();
  const s = (sku || "").trim();
  if (c && s) {
    const escaped = `${c}\\s*\\(${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`;
    const stripped = name.replace(new RegExp(`\\s*-\\s*${escaped}$`, "i"), "").trim();
    if (stripped) return stripped;
  }
  if (c) {
    const escapedC = c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stripped = name.replace(new RegExp(`\\s*-\\s*${escapedC}(?:\\s*\\([^)]+\\))?$`, "i"), "").trim();
    if (stripped) return stripped;
  }
  if (s) {
    const escapedS = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stripped = name.replace(new RegExp(`\\s*-\\s*\\(?${escapedS}\\)?$`, "i"), "").trim();
    if (stripped) return stripped;
  }
  const parenVariant = name.replace(/\s*-\s*[^-]+\([^)]+\)\s*$/, "").trim();
  return parenVariant || name;
}

export function getSoldProductGroupMeta(input: {
  name?: string | null;
  product_code?: string | null;
  barcode?: string | null;
  color?: string | null;
  sku?: string | null;
}): {
  groupKey: string;
  displayCode: string;
  baseName: string;
  variantLabel: string;
} {
  const baseName = extractBaseProductName(input.name, input.color, input.sku);
  const sharedBarcode = (input.barcode || "").trim();
  const prodCode = (input.product_code || "").trim();
  const effectiveCode = sharedBarcode || prodCode;
  const displayCode = effectiveCode || "-";

  // Group primarily by shared barcode (when set) + base product name so minus/color
  // variants sharing one barcode always combine into 1 sold product entry.
  const groupKey = effectiveCode
    ? `bc:${effectiveCode.toLowerCase()}|${baseName.toLowerCase()}`
    : `name:${baseName.toLowerCase()}`;

  const variantParts = [input.color?.trim(), input.sku?.trim()].filter(Boolean);
  let variantLabel = variantParts.join(" ");
  if (!variantLabel && input.name && baseName.toLowerCase() !== input.name.trim().toLowerCase()) {
    variantLabel = input.name.trim().slice(baseName.length).replace(/^[\s-]+/, "");
  }

  return {
    groupKey,
    displayCode,
    baseName,
    variantLabel: variantLabel || "Reguler/Utama",
  };
}

/**
 * Combines same-product/same-barcode items inside one receipt (e.g. -0.50 & -1.00)
 * into a single consolidated product line while preserving total qty & subtotal.
 */
export function groupHistoryReceiptItems(items: HistorySaleItem[] = []): GroupedReceiptItem[] {
  const map = new Map<string, GroupedReceiptItem & { _vMap: Map<string, { label: string; qty: number; subtotal: number }> }>();

  for (const item of items) {
    const qty = Math.max(0, toNum(item.qty));
    if (qty <= 0) continue;
    const subtotal = toNum(item.subtotal);
    const meta = getSoldProductGroupMeta({
      name: item.products?.name,
      product_code: item.products?.product_code,
      barcode: item.products?.barcode,
      color: item.products?.color,
      sku: item.products?.sku,
    });

    let entry = map.get(meta.groupKey);
    if (!entry) {
      entry = {
        groupKey: meta.groupKey,
        displayCode: meta.displayCode,
        baseName: meta.baseName,
        qty: 0,
        price_at_sale: toNum(item.price_at_sale),
        subtotal: 0,
        variantSummary: "",
        variants: [],
        _vMap: new Map(),
      };
      map.set(meta.groupKey, entry);
    }

    entry.qty += qty;
    entry.subtotal += subtotal;
    entry.price_at_sale = entry.qty > 0 ? Math.round(entry.subtotal / entry.qty) : entry.price_at_sale;

    const prevVar = entry._vMap.get(meta.variantLabel);
    if (prevVar) {
      prevVar.qty += qty;
      prevVar.subtotal += subtotal;
    } else {
      entry._vMap.set(meta.variantLabel, { label: meta.variantLabel, qty, subtotal });
    }
  }

  return Array.from(map.values()).map(({ _vMap, ...rest }) => {
    const variants = Array.from(_vMap.values());
    const hasSpecificVariants = variants.some((v) => v.label !== "Reguler/Utama");
    const variantSummary = hasSpecificVariants
      ? variants.map((v) => `${v.label} ×${v.qty}`).join(", ")
      : "";
    return {
      ...rest,
      variantSummary,
      variants,
    };
  });
}

/**
 * Consolidates sold items across filtered transactions into 1 row per product.
 */
export function buildSoldProductsRecap(sales: HistorySaleRecord[] = []): SoldProductRecapRow[] {
  const map = new Map<
    string,
    SoldProductRecapRow & {
      _saleIds: Set<string>;
      _vMap: Map<string, { label: string; qty: number; totalAmount: number }>;
    }
  >();

  for (const s of sales) {
    const st = (s.status || "COMPLETED").toUpperCase();
    if (["CANCELLED", "VOID", "RETURNED", "REFUNDED", "FAILED", "HOLD", "PENDING"].includes(st)) continue;

    for (const item of s.sale_items || []) {
      const qty = Math.max(0, toNum(item.qty));
      if (qty <= 0) continue;
      const subtotal = toNum(item.subtotal);
      const meta = getSoldProductGroupMeta({
        name: item.products?.name,
        product_code: item.products?.product_code,
        barcode: item.products?.barcode,
        color: item.products?.color,
        sku: item.products?.sku,
      });

      let row = map.get(meta.groupKey);
      if (!row) {
        row = {
          groupKey: meta.groupKey,
          displayCode: meta.displayCode,
          baseName: meta.baseName,
          totalQty: 0,
          totalAmount: 0,
          transactionCount: 0,
          variants: [],
          lastSoldAt: s.created_at,
          _saleIds: new Set(),
          _vMap: new Map(),
        };
        map.set(meta.groupKey, row);
      }

      row.totalQty += qty;
      row.totalAmount += subtotal;
      row._saleIds.add(s.id);
      if (new Date(s.created_at).getTime() > new Date(row.lastSoldAt).getTime()) {
        row.lastSoldAt = s.created_at;
      }

      const prevVar = row._vMap.get(meta.variantLabel);
      if (prevVar) {
        prevVar.qty += qty;
        prevVar.totalAmount += subtotal;
      } else {
        row._vMap.set(meta.variantLabel, { label: meta.variantLabel, qty, totalAmount: subtotal });
      }
    }
  }

  return Array.from(map.values())
    .map(({ _saleIds, _vMap, ...rest }) => ({
      ...rest,
      transactionCount: _saleIds.size,
      variants: Array.from(_vMap.values()).sort((a, b) => b.qty - a.qty),
    }))
    .sort((a, b) => b.totalQty - a.totalQty || b.totalAmount - a.totalAmount);
}
