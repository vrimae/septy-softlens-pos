import test from "node:test";
import assert from "node:assert/strict";
import {
  buildStockOutChecklistText,
  buildVariantName,
  buildVariantProductCode,
  inferProductTypeSchemaKey,
  PRODUCT_TYPE_SCHEMAS,
} from "../product-variants.ts";

test("inferProductTypeSchemaKey maps categories/types without brand grouping", () => {
  assert.equal(inferProductTypeSchemaKey("Softlens", null), "softlens_normal");
  assert.equal(inferProductTypeSchemaKey("Softlens Minus", null), "softlens_minus");
  assert.equal(inferProductTypeSchemaKey("Eyelash", null), "eyelash");
  assert.equal(inferProductTypeSchemaKey("Nails 35k", null), "nails");
  assert.equal(inferProductTypeSchemaKey("Cairan mata", null), "cairan_alat");
  assert.equal(inferProductTypeSchemaKey("Softlens Tool", null), "cairan_alat");
  assert.equal(inferProductTypeSchemaKey("Aksesoris", null), "aksesoris");
  assert.equal(PRODUCT_TYPE_SCHEMAS.softlens_normal.primaryLabel, "Warna / Motif");
  const minus = PRODUCT_TYPE_SCHEMAS.softlens_minus.secondaryPresets;
  assert.ok(minus.includes("-0.25"));
  assert.ok(minus.includes("-3.25"));
  assert.ok(minus.includes("-3.50"));
  assert.ok(minus.includes("-3.75"));
  assert.ok(minus.includes("-6.00"));
});

test("buildVariantName and buildVariantProductCode generate clean per-color unique variants", () => {
  assert.equal(buildVariantName("Adelio", "Brown", ""), "Adelio - Brown");
  assert.equal(buildVariantName("Gelinces", "Grey", "-1.50"), "Gelinces - Grey (-1.50)");

  const used = new Set<string>(["sf-0014", "sf-0014-brow"]);
  const code1 = buildVariantProductCode("sf-0014", "Brown", "", used);
  const code2 = buildVariantProductCode("sf-0014", "Grey", "-1.50", used);
  assert.equal(code1, "sf-0014-BROW-2");
  assert.equal(code2, "sf-0014-GREY-150");
});

test("buildStockOutChecklistText groups out-of-stock variants by type with color & size details", () => {
  const txt = buildStockOutChecklistText([
    {
      name: "Adelio - Brown",
      type: "Softlens Normal",
      color: "Brown",
      sku: "14.2mm",
      stock_global: 0,
      min_stock: 5,
    },
    {
      name: "Gelinces - Grey (-1.50)",
      type: "Softlens Minus",
      color: "Grey",
      sku: "-1.50",
      stock_global: 2,
      min_stock: 5,
    },
  ], "HABIS_DAN_MENIPIS");

  assert.match(txt, /\[Softlens Normal\]/);
  assert.match(txt, /Warna: Brown/);
  assert.match(txt, /\*HABIS \(0\)\*/);
  assert.match(txt, /Warna: Grey \| Uk: -1\.50/);
  assert.match(txt, /\*Sisa 2\/5\*/);
});
