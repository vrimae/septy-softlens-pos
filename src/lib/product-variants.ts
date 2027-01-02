// ==============================================================================
// FILE: src/lib/product-variants.ts
// Product Type Schemas & Multi-Variant (Color/Size/Minus) Builders
// Replaces brand-only product entry with type-specific variant input so web
// stock-out checking works per color, size, minus, or model.
// ==============================================================================

export type ProductTypeSchemaKey =
  | "softlens_normal"
  | "softlens_minus"
  | "eyelash"
  | "nails"
  | "cairan_alat"
  | "aksesoris";

export interface ProductTypeSchema {
  key: ProductTypeSchemaKey;
  label: string;
  typeValue: string;
  baseNamePlaceholder: string;
  primaryLabel: string;
  primaryPlaceholder: string;
  primaryPresets: string[];
  secondaryLabel: string;
  secondaryPlaceholder: string;
  secondaryPresets: string[];
  helperText: string;
}

export interface VariantDraftRow {
  tempId: string;
  name: string;
  primaryValue: string;
  secondaryValue: string;
  productCode: string;
  stock: string;
  minStock: string;
}

export const PRODUCT_TYPE_SCHEMAS: Record<ProductTypeSchemaKey, ProductTypeSchema> = {
  softlens_normal: {
    key: "softlens_normal",
    label: "Softlens Normal (Per Warna)",
    typeValue: "Softlens Normal",
    baseNamePlaceholder: "Cth: Adelio / Airy / Innocent",
    primaryLabel: "Warna / Motif",
    primaryPlaceholder: "Cth: Brown / Grey / Black",
    primaryPresets: ["Black", "Brown", "Grey", "Choco", "Blue", "Green", "Hazel", "Violet", "Pink"],
    secondaryLabel: "Diameter / Seri",
    secondaryPlaceholder: "Cth: Normal (14.2mm)",
    secondaryPresets: ["Normal (14.2mm)", "Normal (14.5mm)", "Normal (14.0mm)"],
    helperText: "Pilih beberapa warna sekaligus (atau ketik warna custom). Setiap warna dibuatkan SKU & stok sendiri sehingga stok habis per warna langsung terlihat.",
  },
  softlens_minus: {
    key: "softlens_minus",
    label: "Softlens Minus (Warna & Minus)",
    typeValue: "Softlens Minus",
    baseNamePlaceholder: "Cth: Gelinces / Ice N8 / Jamilla",
    primaryLabel: "Warna / Motif",
    primaryPlaceholder: "Cth: Brown / Grey / Black",
    primaryPresets: ["Black", "Brown", "Grey", "Choco", "Blue", "Green", "Hazel"],
    secondaryLabel: "Ukuran Minus",
    secondaryPlaceholder: "Cth: -1.50 / -2.00",
    secondaryPresets: [
      "Normal",
      "-0.25",
      "-0.50",
      "-0.75",
      "-1.00",
      "-1.25",
      "-1.50",
      "-1.75",
      "-2.00",
      "-2.25",
      "-2.50",
      "-2.75",
      "-3.00",
      "-3.25",
      "-3.50",
      "-3.75",
      "-4.00",
      "-4.25",
      "-4.50",
      "-4.75",
      "-5.00",
      "-5.25",
      "-5.50",
      "-5.75",
      "-6.00",
    ],
    helperText: "Pilih warna dan/atau ukuran minus yang tersedia. Tiap kombinasi warna & minus otomatis tersimpan terpisah.",
  },
  eyelash: {
    key: "eyelash",
    label: "Eyelash (Model & Ukuran)",
    typeValue: "Eyelash",
    baseNamePlaceholder: "Cth: Eyelash Tastelle / Bling Bling",
    primaryLabel: "Model / Kelentikan",
    primaryPlaceholder: "Cth: Natural / Cat Eye / Bold",
    primaryPresets: ["Natural", "Cat Eye", "Bold", "Dolly", "Wispy", "3D", "Russian"],
    secondaryLabel: "Ukuran / Panjang",
    secondaryPlaceholder: "Cth: Kecil / Tanggung / Besar",
    secondaryPresets: ["Kecil", "Tanggung", "Besar", "10mm", "12mm", "14mm"],
    helperText: "Masukkan model dan ukuran eyelash agar sisa stok per ukuran (Kecil / Tanggung / Besar) bisa dicek langsung.",
  },
  nails: {
    key: "nails",
    label: "Nails / Kuku Palsu (Warna & Bentuk)",
    typeValue: "Nails",
    baseNamePlaceholder: "Cth: Press-On Nails Korean / Custom",
    primaryLabel: "Warna / Nuansa",
    primaryPlaceholder: "Cth: Nude / Pink / Cat Eye",
    primaryPresets: ["Nude", "Pink", "Red", "French", "Cat Eye", "Glitter", "Black", "White", "Burgundy"],
    secondaryLabel: "Bentuk / Panjang",
    secondaryPlaceholder: "Cth: Short / Almond / Coffin",
    secondaryPresets: ["Short", "Medium", "Almond", "Coffin", "Square", "Stiletto"],
    helperText: "Pilih warna & bentuk kuku agar stok habis per motif/warna mudah dipantau.",
  },
  cairan_alat: {
    key: "cairan_alat",
    label: "Cairan / Lem / Softlens Tool",
    typeValue: "Cairan & Alat",
    baseNamePlaceholder: "Cth: Cairan Ice / Lem Salsa / Case Softlens",
    primaryLabel: "Varian / Warna",
    primaryPlaceholder: "Cth: Clear / Sensitive / Pink",
    primaryPresets: ["Clear", "Black", "Sensitive", "Mint", "Pink", "Blue", "White"],
    secondaryLabel: "Volume / Ukuran",
    secondaryPlaceholder: "Cth: 60ml / 120ml / 150ml",
    secondaryPresets: ["5ml", "10ml", "30ml", "60ml", "100ml", "120ml", "150ml", "360ml", "Standar"],
    helperText: "Kelompokkan per formula/warna dan volume isi sehingga botol ukuran tertentu yang habis segera terdeteksi.",
  },
  aksesoris: {
    key: "aksesoris",
    label: "Bodycare / Aksesoris / Umum",
    typeValue: "Aksesoris & Umum",
    baseNamePlaceholder: "Cth: Jam Tangan / Parfum / Pinset",
    primaryLabel: "Warna / Aroma / Motif",
    primaryPlaceholder: "Cth: Black / Gold / Rose",
    primaryPresets: ["Black", "White", "Gold", "Silver", "Pink", "Brown"],
    secondaryLabel: "Ukuran / Seri",
    secondaryPlaceholder: "Cth: Standar / Small / Large",
    secondaryPresets: ["Standar", "Mini", "Medium", "Large"],
    helperText: "Simpan per warna, aroma, atau ukuran agar laporan stok habis di web selalu akurat.",
  },
};

export const PRODUCT_TYPE_SCHEMA_LIST: ProductTypeSchema[] = Object.values(PRODUCT_TYPE_SCHEMAS);

export function inferProductTypeSchemaKey(
  categoryName?: string | null,
  typeName?: string | null
): ProductTypeSchemaKey {
  const combined = `${categoryName || ""} ${typeName || ""}`.toLowerCase();
  if (combined.includes("softlens") && combined.includes("minus")) return "softlens_minus";
  if (combined.includes("softlens") && (combined.includes("tool") || combined.includes("alat"))) return "cairan_alat";
  if (combined.includes("softlens")) return "softlens_normal";
  if (combined.includes("eyelash") || combined.includes("bulu mata")) {
    if (combined.includes("lem") || combined.includes("tool") || combined.includes("alat")) return "cairan_alat";
    return "eyelash";
  }
  if (combined.includes("nail") || combined.includes("kuku")) {
    if (combined.includes("tool") || combined.includes("alat") || combined.includes("lem")) return "cairan_alat";
    return "nails";
  }
  if (combined.includes("cairan") || combined.includes("lem") || combined.includes("tool") || combined.includes("alat")) {
    return "cairan_alat";
  }
  return "aksesoris";
}

export function buildVariantName(
  baseName: string,
  primaryValue?: string | null,
  secondaryValue?: string | null
): string {
  const base = baseName.trim();
  const primary = (primaryValue || "").trim();
  const secondary = (secondaryValue || "").trim();
  const parts = [primary, secondary].filter(Boolean);
  if (!base) return parts.join(" ");
  if (parts.length === 0) return base;
  const suffix = primary && secondary ? `${primary} (${secondary})` : parts[0];
  return `${base} - ${suffix}`;
}

function toShortToken(text: string, maxLen: number): string {
  const cleaned = text
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  return cleaned.slice(0, maxLen) || "VAR";
}

export function buildVariantProductCode(
  baseCode: string,
  primaryValue: string,
  secondaryValue: string,
  usedCodes: Set<string>
): string {
  const prefix = baseCode.trim() || "PRD";
  const tokens = [
    primaryValue ? toShortToken(primaryValue, 4) : "",
    secondaryValue ? toShortToken(secondaryValue, 5) : "",
  ].filter(Boolean);

  const rootCandidate = tokens.length > 0 ? `${prefix}-${tokens.join("-")}` : `${prefix}-VAR`;
  if (!usedCodes.has(rootCandidate.toLowerCase())) {
    usedCodes.add(rootCandidate.toLowerCase());
    return rootCandidate;
  }

  let seq = 2;
  while (usedCodes.has(`${rootCandidate}-${seq}`.toLowerCase())) {
    seq += 1;
  }
  const unique = `${rootCandidate}-${seq}`;
  usedCodes.add(unique.toLowerCase());
  return unique;
}

export interface StockCheckProductLike {
  name: string;
  product_code?: string | null;
  type?: string | null;
  color?: string | null;
  sku?: string | null;
  stock_global?: number | null;
  min_stock?: number | null;
  categories?: { name?: string | null } | null;
}

export function isStockOutProduct(p: StockCheckProductLike): boolean {
  return Number(p.stock_global || 0) <= 0;
}

export function isLowStockProduct(p: StockCheckProductLike): boolean {
  const stock = Number(p.stock_global || 0);
  const min = p.min_stock != null ? Number(p.min_stock) : 5;
  return stock > 0 && stock <= min;
}

export function buildStockOutChecklistText(
  products: StockCheckProductLike[],
  mode: "HABIS" | "HABIS_DAN_MENIPIS" = "HABIS_DAN_MENIPIS"
): string {
  const filtered = products.filter((p) => {
    if (mode === "HABIS") return isStockOutProduct(p);
    return isStockOutProduct(p) || isLowStockProduct(p);
  });

  if (filtered.length === 0) {
    return "Semua stok barang dalam kondisi aman.";
  }

  const grouped = new Map<string, StockCheckProductLike[]>();
  for (const item of filtered) {
    const groupName = (item.type || item.categories?.name || "Umum").trim();
    const list = grouped.get(groupName) || [];
    list.push(item);
    grouped.set(groupName, list);
  }

  const lines: string[] = [
    `*CEK BARANG ${mode === "HABIS" ? "STOK HABIS (0)" : "HABIS & MENIPIS"} - Septy Softlens*`,
    `Total Item: ${filtered.length} varian`,
    "--------------------------------",
  ];

  for (const [group, items] of grouped.entries()) {
    lines.push(`\n*[${group}]* (${items.length})`);
    items.forEach((p, idx) => {
      const specs = [p.color ? `Warna: ${p.color}` : "", p.sku ? `Uk: ${p.sku}` : ""].filter(Boolean).join(" | ");
      const specLabel = specs ? ` (${specs})` : " [Belum ada info warna/varian]";
      const min = p.min_stock != null ? Number(p.min_stock) : 5;
      const st = Number(p.stock_global || 0);
      const badge = st <= 0 ? "HABIS (0)" : `Sisa ${st}/${min}`;
      lines.push(`${idx + 1}. ${p.name}${specLabel} - *${badge}*`);
    });
  }

  return lines.join("\n");
}
