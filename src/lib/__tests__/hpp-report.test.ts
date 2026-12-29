import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateSalesByProduct,
  buildCatalogHppRows,
  groupHppSalesRowsByProduct,
  reconstructArchivedSalesFromMovements,
  summarizeCatalogHppRows,
  summarizeHppSalesRows,
} from "../hpp-report.ts";
import type { HppProductRecord, HppSaleRecord, HppStockMovementRecord } from "../hpp-report.ts";

const sampleProducts: HppProductRecord[] = [
  {
    id: "p1",
    product_code: "ey-0005",
    name: "Eyelash Jastelle",
    brand: "Jastelle",
    type: "Lash",
    color: "Natural",
    sku: "SKU-EY05",
    cost_price: 20999,
    price_regular: 25000,
    price_gold: 22000,
    price_vip: 20000,
    stock_global: 58,
    min_stock: 5,
    categories: { name: "Eyelash" },
  },
  {
    id: "p2",
    product_code: "sf-0001",
    name: "Ice n8",
    cost_price: 33000,
    price_regular: 45000,
    price_gold: 42000,
    price_vip: 40000,
    stock_global: 11,
    min_stock: 3,
    categories: { name: "Softlens" },
  },
  {
    id: "p3",
    product_code: "ak-0001",
    name: "Pinset Gratis HPP 0",
    cost_price: 0,
    price_regular: 12000,
    stock_global: 10,
    categories: { name: "Aksesoris" },
  },
];

test("aggregateSalesByProduct groups sold items, applies cost_at_sale fallback, discounts, and computes exact profit", () => {
  const map = new Map(sampleProducts.map((p) => [p.id, p]));
  const sales: HppSaleRecord[] = [
    {
      id: "s1",
      status: "COMPLETED",
      discount_amount: 0,
      created_at: "2026-12-23T10:00:00Z",
      sale_items: [
        {
          product_id: "p1",
          qty: 2,
          price_at_sale: 25000,
          cost_at_sale: 20999,
          discount_item: 0,
          subtotal: 50000,
        },
        {
          product_id: "p2",
          qty: 1,
          price_at_sale: 45000,
          cost_at_sale: 0, // fallback to master cost_price 33000
          discount_item: 0,
          subtotal: 45000,
        },
      ],
    },
    {
      id: "s2",
      status: "COMPLETED",
      discount_amount: 10000, // promo discount causing loss on p1 if large enough
      created_at: "2026-12-23T11:00:00Z",
      sale_items: [
        {
          product_id: "p1",
          qty: 1,
          price_at_sale: 25000,
          cost_at_sale: 20999,
          discount_item: 0,
          subtotal: 25000,
        },
      ],
    },
    {
      id: "s3_cancelled",
      status: "CANCELLED",
      discount_amount: 0,
      created_at: "2026-12-23T12:00:00Z",
      sale_items: [
        {
          product_id: "p2",
          qty: 5,
          price_at_sale: 45000,
          cost_at_sale: 33000,
          subtotal: 225000,
        },
      ],
    },
  ];

  const rows = aggregateSalesByProduct(sales, map);
  assert.equal(rows.length, 2);

  const p1 = rows.find((r) => r.productId === "p1")!;
  assert.equal(p1.qtySold, 3);
  assert.equal(p1.penjualan, 75000);
  assert.equal(p1.modalHpp, 62997);
  assert.equal(p1.diskon, 10000);
  assert.equal(p1.laba, 75000 - 62997 - 10000); // 2003
  assert.equal(p1.transactionCount, 2);
  assert.equal(p1.brand, "Jastelle");

  const p2 = rows.find((r) => r.productId === "p2")!;
  assert.equal(p2.qtySold, 1);
  assert.equal(p2.modalHpp, 33000); // fallback from product cost_price worked
  assert.equal(p2.laba, 12000);

  const summary = summarizeHppSalesRows(rows);
  assert.equal(summary.totalQty, 4);
  assert.equal(summary.totalPenjualan, 120000);
  assert.equal(summary.totalModal, 95997);
  assert.equal(summary.totalDiskon, 10000);
  assert.equal(summary.totalLaba, 14003);
});

test("buildCatalogHppRows and summarizeCatalogHppRows compute margins and asset value accurately", () => {
  const catalog = buildCatalogHppRows(sampleProducts);
  assert.equal(catalog.length, 3);

  const p1 = catalog.find((c) => c.id === "p1")!;
  assert.equal(p1.unitHpp, 20999);
  assert.equal(p1.marginRegRp, 4001);
  assert.equal(p1.stockAssetHpp, 58 * 20999);
  assert.equal(p1.hasZeroHpp, false);

  const p3 = catalog.find((c) => c.id === "p3")!;
  assert.equal(p3.hasZeroHpp, true);

  const sum = summarizeCatalogHppRows(catalog);
  assert.equal(sum.totalSku, 3);
  assert.equal(sum.totalStock, 58 + 11 + 10);
  assert.equal(sum.totalAssetHpp, 58 * 20999 + 11 * 33000);
  assert.equal(sum.zeroHppCount, 1);
});

test("aggregateSalesByProduct caps oversized promo discounts, avoids double-counting net item subtotal, and skips void/returned sales", () => {
  const map = new Map(sampleProducts.map((p) => [p.id, p]));
  const sales: HppSaleRecord[] = [
    {
      id: "s-cap",
      status: "COMPLETED",
      discount_amount: 50000, // exceeds 25000 item subtotal -> capped to 25000 (total_amount = 0)
      created_at: "2026-12-23T09:00:00Z",
      sale_items: [
        {
          product_id: "p1",
          qty: 1,
          price_at_sale: 25000,
          cost_at_sale: 20999,
          discount_item: 0,
          subtotal: 25000,
        },
      ],
    },
    {
      id: "s-net-item",
      status: "COMPLETED",
      discount_amount: 0,
      created_at: "2026-12-23T10:00:00Z",
      sale_items: [
        {
          product_id: "p2",
          qty: 2,
          price_at_sale: 45000,
          cost_at_sale: 33000,
          discount_item: 5000,
          subtotal: 85000, // already net of 5000 item discount
        },
      ],
    },
    {
      id: "s-void",
      status: "VOID",
      discount_amount: 0,
      created_at: "2026-12-23T11:00:00Z",
      sale_items: [{ product_id: "p1", qty: 10, price_at_sale: 25000, cost_at_sale: 20999, subtotal: 250000 }],
    },
    {
      id: "s-returned",
      status: "RETURNED",
      discount_amount: 0,
      created_at: "2026-12-23T12:00:00Z",
      sale_items: [{ product_id: "p2", qty: 5, price_at_sale: 45000, cost_at_sale: 33000, subtotal: 225000 }],
    },
  ];

  const rows = aggregateSalesByProduct(sales, map);
  const p1 = rows.find((r) => r.productId === "p1")!;
  assert.equal(p1.qtySold, 1);
  assert.equal(p1.penjualan, 25000);
  assert.equal(p1.diskon, 25000);
  assert.equal(p1.laba, -20999);

  const p2 = rows.find((r) => r.productId === "p2")!;
  assert.equal(p2.qtySold, 2);
  assert.equal(p2.penjualan, 90000);
  assert.equal(p2.diskon, 5000);
  assert.equal(p2.laba, 90000 - 5000 - 66000); // 19000
});

test("groupHppSalesRowsByProduct consolidates minus variants sharing a barcode into 1 row with identical totals", () => {
  const variantProducts: HppProductRecord[] = [
    { id: "d1", product_code: "sfm-0019-CHOC-050", barcode: "sfm-0019", name: "Dubai - Choco (-0.50)", color: "Choco", sku: "-0.50", cost_price: 25000, price_regular: 48000, stock_global: 5 },
    { id: "d2", product_code: "sfm-0019-CHOC-100", barcode: "sfm-0019", name: "Dubai - Choco (-1.00)", color: "Choco", sku: "-1.00", cost_price: 25000, price_regular: 48000, stock_global: 4 },
  ];
  const map = new Map(variantProducts.map((p) => [p.id, p]));
  const sales: HppSaleRecord[] = [
    {
      id: "sd1",
      status: "COMPLETED",
      created_at: "2026-12-29T05:00:00Z",
      sale_items: [
        { product_id: "d1", qty: 2, price_at_sale: 48000, cost_at_sale: 25000, subtotal: 96000 },
        { product_id: "d2", qty: 1, price_at_sale: 48000, cost_at_sale: 25000, subtotal: 48000 },
      ],
    },
  ];

  const perVariant = aggregateSalesByProduct(sales, map);
  assert.equal(perVariant.length, 2);

  const grouped = groupHppSalesRowsByProduct(perVariant);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].name, "Dubai");
  assert.equal(grouped[0].productCode, "sfm-0019");
  assert.equal(grouped[0].qtySold, 3);
  assert.equal(grouped[0].penjualan, 144000);
  assert.equal(grouped[0].modalHpp, 75000);
  assert.equal(grouped[0].laba, 69000);
  assert.equal(grouped[0].stockGlobal, 9);
  assert.match(grouped[0].variantSummary || "", /Choco -0\.50 \(2\)/);
});

test("reconstructArchivedSalesFromMovements recovers pruned sales without duplicating active sales or cancelled movements", () => {
  const map = new Map(sampleProducts.map((p) => [p.id, p]));
  const existingSales: HppSaleRecord[] = [
    {
      id: "sale-active-1",
      status: "COMPLETED",
      created_at: "2026-12-23T10:00:00Z",
      sale_items: [
        { product_id: "p1", qty: 1, price_at_sale: 25000, cost_at_sale: 20999, subtotal: 25000 },
      ],
    },
  ];
  const movements: HppStockMovementRecord[] = [
    // Already present in existingSales -> must be skipped
    {
      id: "sm-1",
      product_id: "p1",
      movement_type: "SALE",
      qty_change: -1,
      reference_table: "sales",
      reference_id: "sale-active-1",
      notes: "Penjualan kasir Struk INV-261223-AAA1",
      created_at: "2026-12-23T10:00:00Z",
    },
    // Archived November transaction (pruned from sales) -> must be reconstructed
    {
      id: "sm-2",
      product_id: "p1",
      movement_type: "SALE",
      qty_change: -2,
      reference_table: "sales",
      reference_id: "sale-nov-1",
      notes: "Penjualan kasir Struk INV-261115-BBB2",
      created_at: "2026-11-15T10:00:00Z",
    },
    {
      id: "sm-3",
      product_id: "p2",
      movement_type: "SALE",
      qty_change: -1,
      reference_table: "sales",
      reference_id: "sale-nov-1",
      notes: "Penjualan kasir Struk INV-261115-BBB2",
      created_at: "2026-11-15T10:00:00Z",
    },
    // Cancelled November transaction -> must be ignored
    {
      id: "sm-4",
      product_id: "p2",
      movement_type: "SALE",
      qty_change: -3,
      reference_table: "sales",
      reference_id: "sale-nov-cancelled",
      created_at: "2026-11-16T10:00:00Z",
    },
    {
      id: "sm-5",
      product_id: "p2",
      movement_type: "SALE_CANCEL",
      qty_change: 3,
      reference_table: "sales",
      reference_id: "sale-nov-cancelled",
      created_at: "2026-11-16T10:05:00Z",
    },
  ];

  const rec = reconstructArchivedSalesFromMovements(movements, existingSales, map);
  assert.equal(rec.archivedTrxCount, 1);
  assert.equal(rec.archivedItemCount, 2);

  const combined = aggregateSalesByProduct([...existingSales, ...rec.archivedSales], map);
  const p1 = combined.find((r) => r.productId === "p1")!;
  const p2 = combined.find((r) => r.productId === "p2")!;
  assert.equal(p1.qtySold, 3); // 1 active + 2 archived Nov
  assert.equal(p2.qtySold, 1); // only sale-nov-1; sale-nov-cancelled excluded
  assert.equal(p2.penjualan, 45000);
  assert.equal(p2.modalHpp, 33000);
});
