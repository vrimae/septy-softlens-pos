// ==============================================================================
// FILE: src/lib/profit-loss.ts
// Pure Automatic Profit & Loss (Laba Rugi) & WhatsApp Report Reconciliation
// Single source of truth used by Laporan Utama, Owner Dashboard, Tutup Kas,
// and reportsService so Web numbers and WhatsApp reports always match 100%.
// ==============================================================================

import {
  aggregateSalesByProduct,
  reconstructArchivedSalesFromMovements,
  summarizeHppSalesRows,
} from "./hpp-report.ts";
import type {
  HppProductRecord,
  HppSaleRecord,
  HppStockMovementRecord,
} from "./hpp-report.ts";

export interface ProfitLossCashFlowRecord {
  id: string;
  flow_type?: string | null;
  category?: string | null;
  amount?: number | string | null;
  description?: string | null;
  branch_id?: string | null;
  created_at: string;
}

export interface ProfitLossSalePayment {
  payment_method?: string | null;
  amount?: number | string | null;
}

export interface ProfitLossSaleRecord extends HppSaleRecord {
  payment_method?: string | null;
  sale_payments?: ProfitLossSalePayment[] | null;
}

export interface PaymentMethodBreakdown {
  tunai: number;
  qris: number;
  transfer: number;
  lainnya: number;
  arsip: number;
}

export interface ExpenseCategoryRow {
  category: string;
  count: number;
  total: number;
}

export interface ProfitLossStatement {
  grossSales: number;
  totalDiscount: number;
  netSales: number;
  cogs: number;
  grossProfit: number;
  grossMarginPercent: number;
  operatingExpenses: number;
  expenseCount: number;
  expenseByCategory: ExpenseCategoryRow[];
  netProfit: number;
  netMarginPercent: number;
  isLoss: boolean;
  totalTransactions: number;
  activeTransactions: number;
  archivedTransactions: number;
  totalQtySold: number;
  paymentBreakdown: PaymentMethodBreakdown;
}

const NON_COMPLETED_STATUSES = new Set([
  "CANCELLED",
  "VOID",
  "RETURNED",
  "REFUNDED",
  "FAILED",
  "HOLD",
  "PENDING",
]);

const NON_EXPENSE_OUT_CATEGORIES = new Set([
  "MUTASI KELUAR",
  "MODAL KAS PENGELUARAN",
  "BATAL PENJUALAN",
  "TRANSFER KAS",
  "BAYAR UTANG SUPPLIER",
  "PEMBELIAN STOK",
  "PURCHASE",
  "RETUR PENJUALAN",
  "REFUND PENJUALAN",
]);

const toNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Checks whether a cash_flows record represents a real operational expense
 * (excludes internal register transfers, float allocations, and void reversals).
 */
export function isOperationalExpenseFlow(flow: ProfitLossCashFlowRecord): boolean {
  if ((flow.flow_type || "").toUpperCase() !== "OUT") return false;
  const cat = (flow.category || "").trim().toUpperCase();
  if (!cat) return true;
  return !NON_EXPENSE_OUT_CATEGORIES.has(cat);
}

function addPaymentBucket(
  breakdown: PaymentMethodBreakdown,
  methodRaw: string | null | undefined,
  amount: number
) {
  if (amount <= 0) return;
  const m = (methodRaw || "TUNAI").trim().toUpperCase();
  if (m === "ARSIP") breakdown.arsip += amount;
  else if (m.includes("TUNAI") || m === "CASH") breakdown.tunai += amount;
  else if (m.includes("QRIS")) breakdown.qris += amount;
  else if (m.includes("TRANSFER") || m.includes("BANK") || m.includes("DEBIT")) breakdown.transfer += amount;
  else breakdown.lainnya += amount;
}

export function calculateProfitLossStatement(input: {
  sales: ProfitLossSaleRecord[];
  archivedMovements?: HppStockMovementRecord[];
  cashFlows?: ProfitLossCashFlowRecord[];
  productMap?: Map<string, HppProductRecord>;
}): ProfitLossStatement {
  const validSales = (input.sales || []).filter((s) => {
    const st = (s.status || "COMPLETED").toUpperCase();
    return !NON_COMPLETED_STATUSES.has(st);
  });

  const { archivedSales } = reconstructArchivedSalesFromMovements(
    input.archivedMovements || [],
    validSales,
    input.productMap
  );

  const mergedSales: ProfitLossSaleRecord[] = [
    ...validSales,
    ...(archivedSales as ProfitLossSaleRecord[]),
  ];

  const productRows = aggregateSalesByProduct(mergedSales, input.productMap);
  const salesSummary = summarizeHppSalesRows(productRows);

  const grossSales = salesSummary.totalPenjualan;
  const totalDiscount = salesSummary.totalDiskon;
  const netSales = grossSales - totalDiscount;
  const cogs = salesSummary.totalModal;
  const grossProfit = salesSummary.totalLaba;
  const grossMarginPercent = netSales > 0 ? (grossProfit / netSales) * 100 : 0;

  const paymentBreakdown: PaymentMethodBreakdown = {
    tunai: 0,
    qris: 0,
    transfer: 0,
    lainnya: 0,
    arsip: 0,
  };

  for (const s of mergedSales) {
    const saleNet = Math.max(0, toNum(s.total_amount));
    if (s.isReconstructed) {
      addPaymentBucket(paymentBreakdown, "ARSIP", saleNet);
      continue;
    }

    const payments = s.sale_payments || [];
    if (payments.length > 0 && (s.payment_method || "").toUpperCase() === "SPLIT") {
      // Scale split payments down to net total_amount so tendered cash change is never counted as omzet.
      const sumPay = payments.reduce((acc, p) => acc + Math.max(0, toNum(p.amount)), 0);
      const scale = sumPay > saleNet && sumPay > 0 ? saleNet / sumPay : 1;
      for (const p of payments) {
        addPaymentBucket(paymentBreakdown, p.payment_method, Math.max(0, toNum(p.amount)) * scale);
      }
    } else {
      addPaymentBucket(paymentBreakdown, s.payment_method, saleNet);
    }
  }

  let operatingExpenses = 0;
  let expenseCount = 0;
  const catMap = new Map<string, ExpenseCategoryRow>();

  for (const cf of input.cashFlows || []) {
    if (!isOperationalExpenseFlow(cf)) continue;
    const amt = Math.max(0, toNum(cf.amount));
    if (amt <= 0) continue;

    operatingExpenses += amt;
    expenseCount += 1;
    const cat = (cf.category || "OPERASIONAL").trim().toUpperCase();
    const prev = catMap.get(cat);
    if (prev) {
      prev.count += 1;
      prev.total += amt;
    } else {
      catMap.set(cat, { category: cat, count: 1, total: amt });
    }
  }

  const expenseByCategory = Array.from(catMap.values()).sort((a, b) => b.total - a.total);
  const netProfit = grossProfit - operatingExpenses;
  const netMarginPercent = netSales > 0 ? (netProfit / netSales) * 100 : 0;

  return {
    grossSales,
    totalDiscount,
    netSales,
    cogs,
    grossProfit,
    grossMarginPercent,
    operatingExpenses,
    expenseCount,
    expenseByCategory,
    netProfit,
    netMarginPercent,
    isLoss: netProfit < 0,
    totalTransactions: mergedSales.length,
    activeTransactions: validSales.length,
    archivedTransactions: archivedSales.length,
    totalQtySold: salesSummary.totalQty,
    paymentBreakdown,
  };
}

const fmtRp = (n: number): string => {
  const r = Math.round(Number(n) || 0);
  const abs = Math.abs(r).toLocaleString("id-ID");
  return r < 0 ? `-Rp ${abs}` : `Rp ${abs}`;
};

export function buildWhatsappReportText(input: {
  storeName?: string;
  branchName?: string;
  periodLabel: string;
  statement: ProfitLossStatement;
  includeProfitLoss?: boolean;
  cashBalance?: number;
}): string {
  const s = input.statement;
  const lines: string[] = [
    `*LAPORAN PENJUALAN & LABA RUGI - ${input.storeName || "Septy Softlens"}*`,
    `Cabang: ${input.branchName || "Semua Cabang"}`,
    `Periode: ${input.periodLabel}`,
    `--------------------------------`,
    `Transaksi: ${s.totalTransactions} struk (${s.totalQtySold} pcs)`,
    `- Tunai: ${fmtRp(s.paymentBreakdown.tunai)}`,
    `- QRIS: ${fmtRp(s.paymentBreakdown.qris)}`,
    `- Transfer: ${fmtRp(s.paymentBreakdown.transfer)}`,
  ];

  if (s.paymentBreakdown.lainnya > 0) {
    lines.push(`- Lainnya: ${fmtRp(s.paymentBreakdown.lainnya)}`);
  }
  if (s.paymentBreakdown.arsip > 0) {
    lines.push(`- Arsip Mutasi Stok: ${fmtRp(s.paymentBreakdown.arsip)}`);
  }
  if (s.totalDiscount > 0) {
    lines.push(`- Diskon: -${fmtRp(s.totalDiscount)}`);
  }

  lines.push(`*Total Omzet Bersih: ${fmtRp(s.netSales)}*`);
  lines.push(`Pengeluaran Operasional (${s.expenseCount}x): ${fmtRp(s.operatingExpenses)}`);

  if (input.includeProfitLoss) {
    lines.push(`--------------------------------`);
    lines.push(`Modal (HPP): ${fmtRp(s.cogs)}`);
    lines.push(`Laba Kotor: ${fmtRp(s.grossProfit)} (${s.grossMarginPercent.toFixed(1)}%)`);
    lines.push(
      `*${s.isLoss ? "RUGI BERSIH" : "LABA BERSIH"}: ${fmtRp(s.netProfit)} (${s.netMarginPercent.toFixed(1)}%)*`
    );
  }

  if (typeof input.cashBalance === "number") {
    lines.push(`Saldo Kas Sistem: ${fmtRp(input.cashBalance)}`);
  }

  return lines.join("\n");
}
