import { normalizeScanCode } from "./barcode.ts";
import { extractBaseProductName } from "./sales-history.ts";

export type PosVariantProduct = {
  id: string;
  product_code: string;
  barcode?: string | null;
  name: string;
  type?: string | null;
  color?: string | null;
  sku?: string | null;
  price_regular: number;
  price_gold?: number | null;
  price_vip?: number | null;
  stock_global: number;
  category_id?: string | null;
};

export interface PosProductGroup<T extends PosVariantProduct = PosVariantProduct> {
  groupKey: string;
  displayName: string;
  displayBarcode: string;
  primaryProduct: T;
  variants: T[];
  colors: string[];
  skus: string[];
  totalStock: number;
  minRegularPrice: number;
  maxRegularPrice: number;
  hasMultipleVariants: boolean;
}

function parseMinusSortOrder(sku?: string | null): number {
  const s = (sku || "").trim().toLowerCase();
  if (!s) return 9999;
  if (s === "normal" || s.startsWith("normal ") || s === "0" || s === "0.00") return 0;
  const numMatch = s.match(/-\s*(\d+(?:\.\d+)?)/);
  if (numMatch) {
    return 1 + parseFloat(numMatch[1]);
  }
  return 5000;
}

export function sortProductVariants<T extends PosVariantProduct>(variants: T[]): T[] {
  return [...variants].sort((a, b) => {
    const aHasMeta = Boolean(a.color?.trim() || a.sku?.trim());
    const bHasMeta = Boolean(b.color?.trim() || b.sku?.trim());
    if (aHasMeta !== bHasMeta) return aHasMeta ? -1 : 1;

    const cCmp = (a.color || "").localeCompare(b.color || "", "id-ID", { sensitivity: "base" });
    if (cCmp !== 0) return cCmp;

    const mDiff = parseMinusSortOrder(a.sku) - parseMinusSortOrder(b.sku);
    if (mDiff !== 0) return mDiff;

    const sCmp = (a.sku || "").localeCompare(b.sku || "", "id-ID", { sensitivity: "base" });
    if (sCmp !== 0) return sCmp;

    return a.name.localeCompare(b.name, "id-ID", { sensitivity: "base" });
  });
}

/**
 * Groups POS products sharing the same barcode into 1 catalog card so kasir
 * sees 1 card per product (e.g. "Dubai") and picks Color + Minus at sale time.
 */
export function groupProductsForPosCatalog<T extends PosVariantProduct>(
  products: T[]
): PosProductGroup<T>[] {
  const map = new Map<string, T[]>();

  for (const p of products || []) {
    const sharedCode = normalizeScanCode(p.barcode || p.product_code || "").toLowerCase();
    const key = sharedCode ? `bc:${sharedCode}` : `id:${p.id}`;
    const list = map.get(key);
    if (list) list.push(p);
    else map.set(key, [p]);
  }

  const groups: PosProductGroup<T>[] = [];
  for (const [groupKey, rawVariants] of map.entries()) {
    const variants = sortProductVariants(rawVariants);
    const primaryProduct =
      rawVariants.find((v) => !v.color?.trim() && !v.sku?.trim()) || variants[0];

    const displayName = extractBaseProductName(
      primaryProduct.name,
      primaryProduct.color,
      primaryProduct.sku
    );
    const displayBarcode = normalizeScanCode(
      primaryProduct.barcode || primaryProduct.product_code || ""
    );

    const colorSet = new Set<string>();
    const skuSet = new Set<string>();
    let totalStock = 0;
    let minRegularPrice = Infinity;
    let maxRegularPrice = 0;

    for (const v of variants) {
      if (v.color?.trim()) colorSet.add(v.color.trim());
      if (v.sku?.trim()) skuSet.add(v.sku.trim());
      totalStock += Math.max(0, Number(v.stock_global || 0));
      const reg = Number(v.price_regular || 0);
      if (reg < minRegularPrice) minRegularPrice = reg;
      if (reg > maxRegularPrice) maxRegularPrice = reg;
    }

    if (!Number.isFinite(minRegularPrice)) minRegularPrice = 0;

    groups.push({
      groupKey,
      displayName,
      displayBarcode,
      primaryProduct,
      variants,
      colors: Array.from(colorSet),
      skus: Array.from(skuSet).sort((a, b) => {
        const d = parseMinusSortOrder(a) - parseMinusSortOrder(b);
        return d !== 0 ? d : a.localeCompare(b);
      }),
      totalStock,
      minRegularPrice,
      maxRegularPrice,
      hasMultipleVariants: variants.length > 1,
    });
  }

  return groups;
}
