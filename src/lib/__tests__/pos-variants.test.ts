import assert from "node:assert/strict";
import test from "node:test";
import { groupProductsForPosCatalog, sortProductVariants } from "../pos-variants.ts";

test("groupProductsForPosCatalog collapses variants sharing a barcode into 1 POS product card", () => {
  const products = [
    {
      id: "1",
      product_code: "sfm-0019",
      barcode: "sfm-0019",
      name: "Dubai",
      type: "Softlens Minus",
      color: null,
      sku: null,
      price_regular: 48000,
      stock_global: 10,
      category_id: "cat-sfm",
    },
    {
      id: "2",
      product_code: "sfm-0019-CHOC-100",
      barcode: "sfm-0019",
      name: "Dubai - Choco (-1.00)",
      type: "Softlens Minus",
      color: "Choco",
      sku: "-1.00",
      price_regular: 48000,
      stock_global: 3,
      category_id: "cat-sfm",
    },
    {
      id: "3",
      product_code: "sfm-0019-CHOC-NORMA",
      barcode: "sfm-0019",
      name: "Dubai - Choco (Normal)",
      type: "Softlens Minus",
      color: "Choco",
      sku: "Normal",
      price_regular: 48000,
      stock_global: 2,
      category_id: "cat-sfm",
    },
    {
      id: "4",
      product_code: "sfm-0019-BROW-050",
      barcode: "sfm-0019",
      name: "Dubai - Brown (-0.50)",
      type: "Softlens Minus",
      color: "Brown",
      sku: "-0.50",
      price_regular: 48000,
      stock_global: 5,
      category_id: "cat-sfm",
    },
    {
      id: "5",
      product_code: "sf-0019",
      barcode: "sf-0019",
      name: "Dubai",
      type: "Softlens Normal",
      color: "Black",
      sku: "Normal (14.2mm)",
      price_regular: 38000,
      stock_global: 12,
      category_id: "cat-sf",
    },
  ];

  const groups = groupProductsForPosCatalog(products);
  assert.equal(groups.length, 2);

  const dubaiMinus = groups[0];
  assert.equal(dubaiMinus.displayName, "Dubai");
  assert.equal(dubaiMinus.displayBarcode, "sfm-0019");
  assert.equal(dubaiMinus.hasMultipleVariants, true);
  assert.equal(dubaiMinus.variants.length, 4);
  assert.equal(dubaiMinus.totalStock, 20);
  assert.deepEqual(dubaiMinus.colors, ["Brown", "Choco"]);
  assert.deepEqual(dubaiMinus.skus, ["Normal", "-0.50", "-1.00"]);

  const sorted = sortProductVariants(dubaiMinus.variants);
  assert.equal(sorted[0].color, "Brown");
  assert.equal(sorted[1].sku, "Normal");
  assert.equal(sorted[2].sku, "-1.00");
});
