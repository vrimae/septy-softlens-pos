export type ProductScanCandidate = {
  id: string;
  name: string;
  product_code: string;
  sku?: string | null;
  barcode?: string | null;
};

/**
 * Normalizes raw input from keyboard, HID USB/Bluetooth scanner, or camera scan.
 */
export function normalizeScanCode(raw: string): string {
  return String(raw ?? "")
    .replace(/[\r\n\t\u0000-\u001F\u007F]/g, "")
    .trim();
}

/**
 * Computes the standard EAN-13 check digit for a 12-digit numeric string.
 */
export function computeEan13CheckDigit(twelveDigits: string): string {
  const digits = twelveDigits.replace(/\D/g, "").slice(0, 12).padStart(12, "0");
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const n = Number(digits[i]);
    sum += i % 2 === 0 ? n : n * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * Generates a 13-digit GS1 Indonesia (899) retail barcode unique against existing codes.
 */
export function generateRetailBarcode(existingCodes: string[] = []): string {
  const existingSet = new Set(existingCodes.map((c) => normalizeScanCode(c).toLowerCase()));
  for (let attempt = 0; attempt < 25; attempt++) {
    const timePart = Date.now().toString().slice(-6);
    const randPart = Math.floor(100 + Math.random() * 900).toString();
    const base12 = `899${timePart}${randPart}`;
    const full13 = `${base12}${computeEan13CheckDigit(base12)}`;
    if (!existingSet.has(full13.toLowerCase())) {
      return full13;
    }
  }
  const fallback12 = `899${Math.floor(100000000 + Math.random() * 899999999)}`;
  return `${fallback12}${computeEan13CheckDigit(fallback12)}`;
}

/**
 * Formats a product code safely for Code 128 printing so 1D thermal scanners decode cleanly.
 */
export function formatBarcodeRenderValue(code: string): string {
  const clean = normalizeScanCode(code);
  // Uppercase alpha characters simplify Code 128 set switching on narrow thermal labels.
  return clean.toUpperCase();
}

/**
 * Matches ALL products/variants sharing a scanned barcode or code.
 * Supports shared product barcodes across different minus/color variants
 * (e.g. Dubai -0.50 and -1.00 both having barcode "sfm-0019").
 */
export function findAllMatchingProducts<T extends ProductScanCandidate>(
  products: T[],
  scannedRaw: string
): T[] {
  const code = normalizeScanCode(scannedRaw);
  if (!code) return [];

  const lower = code.toLowerCase();
  const cleanAlpha = lower.replace(/[^a-z0-9]/g, "");
  const cleanDigits = lower.replace(/\D/g, "");
  const noLeadingZeros = cleanDigits.replace(/^0+/, "");

  const dedupe = (list: T[]) => {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const p of list) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        out.push(p);
      }
    }
    return out;
  };

  // 1. Exact match on shared barcode, product_code, or sku (case-insensitive)
  const exactBarcode = products.filter(
    (p) => p.barcode && normalizeScanCode(p.barcode).toLowerCase() === lower
  );
  const exactCodeOrSku = products.filter(
    (p) =>
      normalizeScanCode(p.product_code).toLowerCase() === lower ||
      (p.sku && normalizeScanCode(p.sku).toLowerCase() === lower)
  );
  if (exactBarcode.length > 0 || exactCodeOrSku.length > 0) {
    return dedupe([...exactCodeOrSku, ...exactBarcode]);
  }

  // 2. Separator-insensitive alphanumeric match ("SF-0014" == "sf0014" == "SF 0014")
  if (cleanAlpha.length >= 2) {
    const alphaMatches = products.filter((p) => {
      const pCodeClean = normalizeScanCode(p.product_code).toLowerCase().replace(/[^a-z0-9]/g, "");
      const pBarcodeClean = p.barcode ? normalizeScanCode(p.barcode).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
      const pSkuClean = p.sku ? normalizeScanCode(p.sku).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
      return pCodeClean === cleanAlpha || pBarcodeClean === cleanAlpha || pSkuClean === cleanAlpha;
    });
    if (alphaMatches.length > 0) return dedupe(alphaMatches);
  }

  // 3. Numeric leading-zero normalization (handles UPC-A 12-digit vs EAN-13 13-digit scanner prefix)
  if (noLeadingZeros.length >= 6 && cleanDigits.length === lower.length) {
    const digitMatches = products.filter((p) => {
      const pCodeDigits = normalizeScanCode(p.product_code).replace(/\D/g, "").replace(/^0+/, "");
      const pBarcodeDigits = p.barcode ? normalizeScanCode(p.barcode).replace(/\D/g, "").replace(/^0+/, "") : "";
      return pCodeDigits === noLeadingZeros || (pBarcodeDigits !== "" && pBarcodeDigits === noLeadingZeros);
    });
    if (digitMatches.length > 0) return dedupe(digitMatches);
  }

  // 4. Match by internal ID
  const byId = products.filter((p) => p.id === code);
  if (byId.length > 0) return byId;

  // 5. Fallback exact product name
  return products.filter((p) => p.name.trim().toLowerCase() === lower);
}

/**
 * Matches a scanned code against products robustly across code formats, separators, and leading zeros.
 */
export function findMatchingProduct<T extends ProductScanCandidate>(
  products: T[],
  scannedRaw: string
): T | undefined {
  return findAllMatchingProducts(products, scannedRaw)[0];
}
