import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSoldProductsRecap,
  groupHistoryReceiptItems,
  mergeSalesWithArchivedHistory,
  reconstructArchivedHistoryFromMovements,
  toLocalDateKey,
} from "../sales-history.ts";
import type { ArchivedHistoryMovement, HistorySaleRecord } from "../sales-history.ts";

test("toLocalDateKey converts ISO string safely to local YYYY-MM-DD", () => {
  const d = new Date(2026, 11, 11, 20, 15, 0); // Dec 11, 2026 local
  assert.equal(toLocalDateKey(d), "2026-12-11");
  assert.equal(toLocalDateKey("not-a-date"), "");
});

test("reconstructArchivedHistoryFromMovements recovers Dec 11 transactions without duplicating sales or cancelled items", () => {
  const activeSales: HistorySaleRecord[] = [
    {
      id: "sale-active-dec27",
      receipt_number: "INV-261227-1111",
      created_at: "2026-12-27T05:00:00Z",
      total_amount: 48000,
      payment_method: "TUNAI",
      status: "COMPLETED",
      sale_items: [
        {
          id: "si-1",
          qty: 1,
          price_at_sale: 48000,
          subtotal: 48000,
          products: { name: "Dubai", product_code: "sf-0019", price_regular: 48000 },
        },
      ],
    },
  ];

  const movements: ArchivedHistoryMovement[] = [
    // Overlapping movement for active sale -> ignored
    {
      id: "sm-dup",
      movement_type: "SALE",
      qty_change: -1,
      reference_table: "sales",
      reference_id: "sale-active-dec27",
      notes: "Penjualan kasir Struk INV-261227-1111",
      created_at: "2026-12-27T05:00:00Z",
      products: { name: "Dubai", product_code: "sf-0019", price_regular: 48000 },
    },
    // Multi-item Dec 11 transaction by Admin Valin
    {
      id: "sm-dec11-a",
      movement_type: "SALE",
      qty_change: -1,
      reference_table: "sales",
      reference_id: "sale-dec11-1",
      notes: "Penjualan kasir Struk INV-261211-5AE7",
      created_by: "u-valin",
      created_at: "2026-12-11T09:07:02.386Z",
      cashier: { id: "u-valin", full_name: "Valin", role: "ADMIN" },
      products: { name: "Recipe", product_code: "sf-0001", price_regular: 38000 },
    },
    {
      id: "sm-dec11-b",
      movement_type: "SALE",
      qty_change: -2,
      reference_table: "sales",
      reference_id: "sale-dec11-1",
      notes: "Penjualan kasir Struk INV-261211-5AE7",
      created_by: "u-valin",
      created_at: "2026-12-11T09:07:02.386Z",
      cashier: { id: "u-valin", full_name: "Valin", role: "ADMIN" },
      products: { name: "Sol-8", product_code: "sl-0008", price_regular: 13000 },
    },
    // Cancelled Dec 11 sale -> excluded
    {
      id: "sm-dec11-cancel-1",
      movement_type: "SALE",
      qty_change: -1,
      reference_table: "sales",
      reference_id: "sale-dec11-void",
      notes: "Penjualan kasir Struk INV-261211-VOID",
      created_at: "2026-12-11T10:00:00Z",
      products: { name: "Dubai", product_code: "sf-0019", price_regular: 48000 },
    },
    {
      id: "sm-dec11-cancel-2",
      movement_type: "SALE_CANCEL",
      qty_change: 1,
      reference_table: "sales",
      reference_id: "sale-dec11-void",
      created_at: "2026-12-11T10:05:00Z",
    },
  ];

  const archived = reconstructArchivedHistoryFromMovements(movements, activeSales);
  assert.equal(archived.length, 1);
  assert.equal(archived[0].receipt_number, "INV-261211-5AE7");
  assert.equal(archived[0].isArchived, true);
  assert.equal(archived[0].cashier?.full_name, "Valin");
  assert.equal(archived[0].cashier?.role, "ADMIN");
  assert.equal(archived[0].sale_items?.length, 2);
  assert.equal(archived[0].total_amount, 38000 + 2 * 13000);

  const merged = mergeSalesWithArchivedHistory(activeSales, movements);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, "sale-active-dec27");
  assert.equal(merged[1].id, "sale-dec11-1");
});

test("groupHistoryReceiptItems & buildSoldProductsRecap merge minus variants sharing a barcode into 1 product row", () => {
  const multiMinusSales: HistorySaleRecord[] = [
    {
      id: "s1",
      receipt_number: "INV-001",
      created_at: "2026-12-29T04:00:00Z",
      total_amount: 96000,
      payment_method: "TUNAI",
      status: "COMPLETED",
      sale_items: [
        {
          id: "i1",
          qty: 1,
          price_at_sale: 48000,
          subtotal: 48000,
          products: { name: "Dubai - Choco (-0.50)", product_code: "sfm-0019-CHOC-050", barcode: "sfm-0019", color: "Choco", sku: "-0.50" },
        },
        {
          id: "i2",
          qty: 1,
          price_at_sale: 48000,
          subtotal: 48000,
          products: { name: "Dubai - Choco (-1.00)", product_code: "sfm-0019-CHOC-100", barcode: "sfm-0019", color: "Choco", sku: "-1.00" },
        },
      ],
    },
    {
      id: "s2",
      receipt_number: "INV-002",
      created_at: "2026-12-29T05:00:00Z",
      total_amount: 48000,
      payment_method: "QRIS",
      status: "COMPLETED",
      sale_items: [
        {
          id: "i3",
          qty: 1,
          price_at_sale: 48000,
          subtotal: 48000,
          products: { name: "Dubai", product_code: "sfm-0019", barcode: "sfm-0019" },
        },
      ],
    },
  ];

  const groupedReceipt = groupHistoryReceiptItems(multiMinusSales[0].sale_items);
  assert.equal(groupedReceipt.length, 1);
  assert.equal(groupedReceipt[0].baseName, "Dubai");
  assert.equal(groupedReceipt[0].qty, 2);
  assert.equal(groupedReceipt[0].subtotal, 96000);
  assert.match(groupedReceipt[0].variantSummary, /Choco -0\.50 ×1/);
  assert.match(groupedReceipt[0].variantSummary, /Choco -1\.00 ×1/);

  const recap = buildSoldProductsRecap(multiMinusSales);
  assert.equal(recap.length, 1);
  assert.equal(recap[0].displayCode, "sfm-0019");
  assert.equal(recap[0].baseName, "Dubai");
  assert.equal(recap[0].totalQty, 3);
  assert.equal(recap[0].totalAmount, 144000);
  assert.equal(recap[0].transactionCount, 2);
});
