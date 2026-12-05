import test from "node:test";
import assert from "node:assert/strict";
import {
  computeEan13CheckDigit,
  findMatchingProduct,
  formatBarcodeRenderValue,
  generateRetailBarcode,
  normalizeScanCode,
} from "../barcode.ts";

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

test("generateRetailBarcode produces valid 13-digit 899 EAN-13 barcode", () => {
  const code = generateRetailBarcode(["8991234567893"]);
  assert.match(code, /^899\d{10}$/);
  assert.equal(code.slice(12), computeEan13CheckDigit(code.slice(0, 12)));
});

test("formatBarcodeRenderValue normalizes uppercase Code 128 printable payload", () => {
  assert.equal(formatBarcodeRenderValue(" sf-0014 "), "SF-0014");
});
