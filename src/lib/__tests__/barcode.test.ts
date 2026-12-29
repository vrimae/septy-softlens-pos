import test from "node:test";
import assert from "node:assert/strict";
import {
  computeEan13CheckDigit,
  findAllMatchingProducts,
  findMatchingProduct,
  formatBarcodeRenderValue,
  generateRetailBarcode,
  normalizeScanCode,
} from "../barcode.ts";
import { buildProductLabelHtml, buildReceiptHtml, buildReceiptEscPos } from "../receipt.ts";

const sampleProducts = [
  { id: "p1", product_code: "sf-0014", name: "Adelio", sku: "SKU-SF0014", barcode: null },
  { id: "p2", product_code: "8991234567893", name: "Cairan X2 60ml", sku: null, barcode: "08991234567893" },
  { id: "p3", product_code: "EY-0052", name: "Eyelash Vances", sku: null, barcode: null },
];

test("normalizeScanCode trims CR/LF/tabs and control chars from scanners", () => {
  assert.equal(normalizeScanCode("  sf-0014\r\n "), "sf-0014");
  assert.equal(normalizeScanCode("\t8991234567893\x00"), "8991234567893");
});

test("findMatchingProduct matches case-insensitive, missing dashes, and EAN/UPC leading zero", () => {
  assert.equal(findMatchingProduct(sampleProducts, "SF-0014")?.id, "p1");
  assert.equal(findMatchingProduct(sampleProducts, "SF0014")?.id, "p1");
  assert.equal(findMatchingProduct(sampleProducts, "sf 0014\r\n")?.id, "p1");
  assert.equal(findMatchingProduct(sampleProducts, "08991234567893")?.id, "p2");
  assert.equal(findMatchingProduct(sampleProducts, "8991234567893")?.id, "p2");
  assert.equal(findMatchingProduct(sampleProducts, "ey0052")?.id, "p3");
});

test("findAllMatchingProducts returns all minus/color variants sharing the same barcode", () => {
  const sharedVariants = [
    { id: "d1", product_code: "sfm-0019-CHOC-NORMA", name: "Dubai - Choco (Normal)", barcode: "sfm-0019", sku: "Normal" },
    { id: "d2", product_code: "sfm-0019-CHOC-050", name: "Dubai - Choco (-0.50)", barcode: "sfm-0019", sku: "-0.50" },
    { id: "d3", product_code: "sfm-0019-CHOC-075", name: "Dubai - Choco (-0.75)", barcode: "sfm-0019", sku: "-0.75" },
    { id: "d4", product_code: "sf-0025", name: "Airy", barcode: "sf-0025", sku: null },
  ];
  const matches = findAllMatchingProducts(sharedVariants, "SFM-0019");
  assert.deepEqual(
    matches.map((m) => m.id),
    ["d1", "d2", "d3"]
  );
});

test("generateRetailBarcode produces valid 13-digit 899 EAN-13 barcode", () => {
  const code = generateRetailBarcode(["8991234567893"]);
  assert.match(code, /^899\d{10}$/);
  assert.equal(code.slice(12), computeEan13CheckDigit(code.slice(0, 12)));
});

test("formatBarcodeRenderValue normalizes uppercase Code 128 printable payload", () => {
  assert.equal(formatBarcodeRenderValue(" sf-0014 "), "SF-0014");
});

test("buildProductLabelHtml renders exact 33x15mm @page size, compact QR layout, and multi-copy pages", () => {
  const html = buildProductLabelHtml(
    {
      name: "Mageloy Eyelash + Remover",
      price: 35000,
      code: "le-0006",
      codeFormat: "qr",
      labelSize: "33x15",
      copies: 2,
    },
    '<svg viewBox="0 0 21 21"></svg>'
  );
  assert.match(html, /size:\s*33mm\s+15mm/);
  assert.match(html, /class="label-page label-33x15"/);
  assert.equal((html.match(/class="label-page label-33x15"/g) || []).length, 2);
  assert.match(html, /Rp 35\.000/);
  assert.match(html, /le-0006/);
});

test("buildReceiptHtml formats 58mm receipt via centralized monospace pre layout without overflow or break-inside bug", () => {
  const html = buildReceiptHtml(
    {
      storeName: "Septy POS",
      address: "Jl. Raya Darmo Permai, Surabaya",
      phone: "081234567890",
      branchName: "Pusat",
      invoice: "INV-261221-1048",
      date: "21/12/2026, 13.00",
      cashier: "Vina",
      customer: "Umum",
      items: [
        { name: "Eyelash Bling Bling Girl Besar", qty: 1, price: 20000 },
        { name: "Sol-B", qty: 1, price: 13000 },
      ],
      subtotal: 33000,
      discount: 0,
      total: 33000,
      payments: [{ label: "TUNAI", amount: 50000 }],
      amountPaid: 50000,
      change: 17000,
    },
    58
  );
  assert.match(html, /id="receipt-page-style"/);
  assert.match(html, /size:\s*58mm\s+auto/);
  assert.match(html, /line-height:\s*14px\s*!important/);
  assert.match(html, /break-inside:\s*avoid\s*!important/);
  assert.match(html, /white-space:\s*pre\s*!important/);
  assert.match(html, /overflow:\s*visible\s*!important/);
  assert.match(html, /visibility:\s*visible\s*!important/);
  assert.doesNotMatch(html, /overflow:\s*hidden/i);
});

test("buildReceiptEscPos emits 32-column sanitized ASCII for 58mm and never emits GS V cut command", () => {
  const bytes = buildReceiptEscPos(
    {
      storeName: "Septy POS — Cabang",
      address: "Jl. Raya Darmo Permai, Surabaya",
      invoice: "INV-261221-1048",
      date: "21/12/2026",
      items: [{ name: "Eyelash Bling Bling Girl Besar × 1", qty: 1, price: 20000 }],
      subtotal: 20000,
      discount: 0,
      total: 20000,
      payments: [{ label: "TUNAI", amount: 50000 }],
      amountPaid: 50000,
      change: 30000,
    },
    58
  );
  const str = Buffer.from(bytes).toString("latin1");
  assert.ok(!str.includes("\x1dV"), "Must never emit GS V cut command on RPP02N/POS-58");
  assert.ok(str.includes("--------------------------------\n"));
  assert.ok(str.includes("Septy POS - Cabang"));
});
