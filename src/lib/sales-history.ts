// ==============================================================================
// FILE: src/lib/sales-history.ts
// Pure helpers for Riwayat Transaksi date matching and recovering historical
// transactions from immutable stock_movements when older sales rows were
// pruned by the legacy 100-row database trigger.
// ==============================================================================

export interface HistorySaleItem {
  id: string;
  qty: number;
  price_at_sale: number;
  subtotal: number;
  products?: {
    name: string;
    product_code: string;
    price_regular?: number | null;
  } | null;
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
        price_regular?: number | string | null;
      }
    | {
        name?: string | null;
        product_code?: string | null;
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
      qty,
      price_at_sale: unitPrice,
      subtotal: itemSubtotal,
      products: {
        name: rawProd?.name || "Produk",
        product_code: rawProd?.product_code || "-",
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
