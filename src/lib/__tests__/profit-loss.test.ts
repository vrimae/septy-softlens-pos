import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWhatsappReportText,
  calculateProfitLossStatement,
  isOperationalExpenseFlow,
} from "../profit-loss.ts";
import type {
  ProfitLossCashFlowRecord,
  ProfitLossSaleRecord,
} from "../profit-loss.ts";
import type { HppProductRecord, HppStockMovementRecord } from "../hpp-report.ts";

test("isOperationalExpenseFlow excludes internal transfers/topups and keeps real expenses", () => {
  assert.equal(isOperationalExpenseFlow({ id: "1", flow_type: "OUT", category: "PENGELUARAN KASIR", created_at: "2026-12-27" }), true);
  assert.equal(isOperationalExpenseFlow({ id: "2", flow_type: "OUT", category: "BIAYA LISTRIK", created_at: "2026-12-27" }), true);
  assert.equal(isOperationalExpenseFlow({ id: "3", flow_type: "OUT", category: "MUTASI KELUAR", created_at: "2026-12-27" }), false);
  assert.equal(isOperationalExpenseFlow({ id: "4", flow_type: "OUT", category: "MODAL KAS PENGELUARAN", created_at: "2026-12-27" }), false);
  assert.equal(isOperationalExpenseFlow({ id: "4b", flow_type: "OUT", category: "BAYAR UTANG SUPPLIER", created_at: "2026-12-27" }), false);
  assert.equal(isOperationalExpenseFlow({ id: "4c", flow_type: "OUT", category: "PEMBELIAN STOK", created_at: "2026-12-27" }), false);
  assert.equal(isOperationalExpenseFlow({ id: "5", flow_type: "IN", category: "PENJUALAN", created_at: "2026-12-27" }), false);
});

test("calculateProfitLossStatement computes net sales, COGS, operating expenses, net profit/loss, and WA report accurately", () => {
  const products: HppProductRecord[] = [
    { id: "p1", product_code: "sf-01", name: "Softlens X", cost_price: 20000, price_regular: 45000 },
  ];
  const productMap = new Map(products.map((p) => [p.id, p]));

  const sales: ProfitLossSaleRecord[] = [
    {
      id: "s1",
      status: "COMPLETED",
      payment_method: "TUNAI",
      subtotal: 90000,
      discount_amount: 5000,
      total_amount: 85000,
      created_at: "2026-12-27T04:00:00Z",
      sale_items: [
        { id: "si1", product_id: "p1", qty: 2, price_at_sale: 45000, cost_at_sale: 20000, subtotal: 90000 },
      ],
    },
    {
      id: "s2",
      status: "COMPLETED",
      payment_method: "QRIS",
      subtotal: 45000,
      discount_amount: 0,
      total_amount: 45000,
      created_at: "2026-12-27T05:00:00Z",
      sale_items: [
        { id: "si2", product_id: "p1", qty: 1, price_at_sale: 45000, cost_at_sale: 20000, subtotal: 45000 },
      ],
    },
  ];

  const archivedMovements: HppStockMovementRecord[] = [
    {
      id: "sm1",
      product_id: "p1",
      movement_type: "SALE",
      qty_change: -1,
      reference_table: "sales",
      reference_id: "s-old-dec11",
      notes: "Penjualan kasir Struk INV-261211-AAAA",
      created_at: "2026-12-11T05:00:00Z",
    },
  ];

  const cashFlows: ProfitLossCashFlowRecord[] = [
    { id: "cf1", flow_type: "OUT", category: "PENGELUARAN KASIR", amount: 30000, created_at: "2026-12-27T06:00:00Z" },
    { id: "cf2", flow_type: "OUT", category: "MUTASI KELUAR", amount: 500000, created_at: "2026-12-27T06:05:00Z" },
  ];

  const stmt = calculateProfitLossStatement({ sales, archivedMovements, cashFlows, productMap });
  assert.equal(stmt.totalTransactions, 3);
  assert.equal(stmt.activeTransactions, 2);
  assert.equal(stmt.archivedTransactions, 1);
  assert.equal(stmt.totalQtySold, 4);
  assert.equal(stmt.grossSales, 180000);
  assert.equal(stmt.totalDiscount, 5000);
  assert.equal(stmt.netSales, 175000); // 85k + 45k + 45k
  assert.equal(stmt.cogs, 80000); // 4 * 20k
  assert.equal(stmt.grossProfit, 95000); // 175k - 80k
  assert.equal(stmt.operatingExpenses, 30000); // MUTASI KELUAR excluded
  assert.equal(stmt.netProfit, 65000); // 95k - 30k
  assert.equal(stmt.isLoss, false);
  assert.equal(stmt.paymentBreakdown.tunai, 85000);
  assert.equal(stmt.paymentBreakdown.qris, 45000);
  assert.equal(stmt.paymentBreakdown.arsip, 45000);

  const waText = buildWhatsappReportText({
    storeName: "Septy Softlens",
    branchName: "Pusat",
    periodLabel: "Semua Periode",
    statement: stmt,
    includeProfitLoss: true,
  });
  assert.match(waText, /Total Omzet Bersih: Rp 175\.000/);
  assert.match(waText, /LABA BERSIH: Rp 65\.000/);
});
