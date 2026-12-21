// ==============================================================================
// Util Struk & Label Thermal: membangun HTML struk & barcode label yang presisi
// untuk printer thermal 58mm / 80mm dan mencetaknya lewat iframe tersembunyi
// tanpa merusak DOM atau memicu reload halaman.
// Kompatibel penuh dengan printer PUTIANPOS RPP02N / 58D-03 / POS-58 (USB & Bluetooth).
// ==============================================================================

export type ReceiptData = {
  storeName: string;
  address?: string;
  phone?: string;
  footer?: string;
  branchName?: string;
  cashier?: string;
  customer?: string;
  customerLevel?: string;
  invoice: string;
  date: string;
  items: { name: string; qty: number; price: number; regularPrice?: number }[];
  subtotal: number;
  memberDiscount?: number;
  discount: number;
  total: number;
  paymentMethodLabel?: string;
  payments: { label: string; amount: number }[];
  amountPaid?: number;
  change: number;
  pointsEarned?: number;
};

export type PaperWidth = 58 | 80 | 104;

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const rp = (n: number) => Number(n || 0).toLocaleString("id-ID");

export function calculateReceiptHeightMm(d: ReceiptData, paper: PaperWidth = 58): number {
  const charsPerNameLine = paper === 58 ? 20 : paper === 80 ? 32 : 42;
  const charsPerMetaLine = paper === 58 ? 26 : paper === 80 ? 40 : 52;
  const lineH = paper === 58 ? 4.6 : 5.0;
  let mm = 8; // Padding atas & bawah

  // 1. Header toko
  mm += 7.5; // Nama toko
  if (d.address) mm += Math.max(1, Math.ceil((d.address.length || 0) / charsPerMetaLine)) * lineH;
  if (d.phone) mm += lineH;
  if (d.branchName) mm += lineH;
  mm += 3.5; // Divider

  // 2. Metadata transaksi
  mm += lineH * 2; // No. Struk + Tanggal
  if (d.cashier) mm += lineH;
  mm += lineH; // Pelanggan
  mm += lineH; // Metode Bayar
  mm += 3.5; // Divider

  // 3. Daftar barang
  for (const it of d.items || []) {
    const lines = Math.max(1, Math.ceil((it.name?.length || 1) / charsPerNameLine));
    mm += lines * lineH;
    mm += lineH; // qty x price
    mm += 2.0;
  }
  mm += 3.5; // Divider

  // 4. Subtotal, diskon member, diskon manual & total
  mm += lineH; // Subtotal
  if ((d.memberDiscount || 0) > 0) mm += lineH;
  if (d.discount > 0) mm += lineH;
  mm += 6.5; // TOTAL
  mm += 3.5; // Divider

  // 5. Pembayaran, uang diterima, kembali & poin
  for (let i = 0; i < (d.payments?.length || 1); i++) {
    mm += lineH;
  }
  mm += lineH; // Uang Diterima
  mm += lineH; // Kembalian
  if ((d.pointsEarned || 0) > 0) mm += lineH;
  mm += 3.5; // Divider

  // 6. Footer & catatan
  const footerText = d.footer || "Terima kasih telah berbelanja di Septy Softlens!";
  mm += Math.max(1, Math.ceil(footerText.length / charsPerMetaLine)) * lineH;
  mm += 10; // Catatan tidak dapat ditukar

  // 7. Margin sobek pisau manual + safety buffer agar TIDAK PERNAH pecah ke Halaman 2
  mm += 16;

  return Math.max(70, Math.ceil(mm));
}

function renderReceiptBodyHtml(d: ReceiptData): string {
  const row = (l: string, r: string, bold = false) =>
    `<table class="tbl${bold ? " bold" : ""}"><tbody><tr><td class="l">${l}</td><td class="r">${r}</td></tr></tbody></table>`;

  const items = (d.items || [])
    .map(
      (it) => `
      <div class="item">
        <div class="name">${esc(it.name)}</div>
        ${row(`${it.qty} x ${rp(it.price)}`, rp(it.qty * it.price))}
      </div>`
    )
    .join("");

  return `<div class="receipt-wrap">
  <div class="center title">${esc(d.storeName)}</div>
  ${d.address ? `<div class="center muted">${esc(d.address)}</div>` : ""}
  ${d.phone ? `<div class="center muted">Telp/WA: ${esc(d.phone)}</div>` : ""}
  ${d.branchName ? `<div class="center muted">Cabang: ${esc(d.branchName)}</div>` : ""}
  <div class="divider"></div>
  <div class="meta">
    ${row("No. Struk", esc(d.invoice))}
    ${row("Tanggal", esc(d.date))}
    ${d.cashier ? row("Kasir", esc(d.cashier)) : ""}
    ${row("Pelanggan", esc(d.customer ? `${d.customer}${d.customerLevel && d.customerLevel !== 'REGULER' ? ` (${d.customerLevel})` : ''}` : "Umum"))}
    ${row("Metode", esc(d.paymentMethodLabel || (d.payments || []).map((p) => p.label).join(" + ") || "Tunai"))}
  </div>
  <div class="divider"></div>
  ${items}
  <div class="divider"></div>
  ${row("Subtotal", rp(d.subtotal))}
  ${(d.memberDiscount || 0) > 0 ? row(`Pot. Member${d.customerLevel ? ` (${esc(d.customerLevel)})` : ""}`, `- ${rp(d.memberDiscount || 0)}`) : ""}
  ${d.discount > 0 ? row("Diskon", `- ${rp(d.discount)}`) : ""}
  <div class="total">${row("TOTAL", rp(d.total), true)}</div>
  <div class="divider"></div>
  ${(d.payments || []).map((p) => row(esc(p.label), rp(p.amount))).join("")}
  ${row("Uang Diterima", rp(d.amountPaid ?? (d.payments || []).reduce((acc, p) => acc + Number(p.amount || 0), 0)))}
  ${row("Kembalian", rp(d.change), true)}
  ${(d.pointsEarned || 0) > 0 ? row("Poin Didapat", `+${d.pointsEarned} Poin`) : ""}
  <div class="divider"></div>
  <div class="center muted">${esc(d.footer || "Terima kasih telah berbelanja di Septy Softlens!")}</div>
  <div class="center muted" style="margin-top:3px">Barang yang sudah dibeli tidak dapat ditukar/dikembalikan.</div>
</div>`;
}

function buildReceiptScopedCss(paper: PaperWidth, heightMm: number, scopePrefix = ""): string {
  const base = paper === 58 ? 11 : paper === 80 ? 12 : 13;
  const printWidth = paper === 58 ? 42 : paper === 80 ? 68 : 90;
  const p = scopePrefix ? `${scopePrefix} ` : "";

  return `
  ${p}.receipt-wrap {
    width: ${printWidth}mm;
    max-width: 100%;
    margin: 0 auto;
    padding: 1mm 0.5mm 6mm 0.5mm;
    font-family: "Consolas", "Lucida Console", "Courier New", monospace !important;
    font-size: ${base}px;
    font-weight: 400;
    line-height: 1.45;
    word-break: break-word;
    overflow-wrap: break-word;
    text-align: left;
    color: #000 !important;
    background: #fff !important;
    -webkit-font-smoothing: none;
    text-rendering: optimizeSpeed;
  }
  ${p}.receipt-wrap * {
    font-family: "Consolas", "Lucida Console", "Courier New", monospace !important;
    color: #000 !important;
    box-sizing: border-box !important;
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: none !important;
    text-rendering: optimizeSpeed !important;
    font-kerning: none;
  }
  ${p}.center { text-align: center; }
  ${p}.bold { font-weight: 700; }
  ${p}.title { font-size: ${base + 3}px; font-weight: 700; line-height: 1.3; margin-bottom: 2px; }
  ${p}.muted { font-size: ${base - 0.5}px; font-weight: 400; color: #000 !important; line-height: 1.38; }
  ${p}.meta { font-size: ${paper === 58 ? 9.5 : base - 0.5}px; font-weight: 400; }
  ${p}.meta .tbl td { font-size: ${paper === 58 ? 9.5 : base - 0.5}px; }
  ${p}.meta .tbl td.l { white-space: nowrap; }
  ${p}.divider { border-top: 1px dashed #000; margin: 4.5px 0; width: 100%; height: 0; }
  ${p}.tbl { width: 100%; border-collapse: collapse; table-layout: auto; margin-bottom: 1.5px; break-inside: avoid; page-break-inside: avoid; }
  ${p}.tbl td { padding: 0.5px 0; vertical-align: top; color: #000 !important; font-weight: 400; }
  ${p}.tbl td.l { text-align: left; padding-right: 4px; overflow-wrap: break-word; }
  ${p}.tbl td.r { text-align: right; white-space: nowrap; }
  ${p}.tbl.bold td { font-weight: 700; }
  ${p}.item { margin-bottom: 4px; break-inside: avoid; page-break-inside: avoid; }
  ${p}.item .name { font-weight: 700; line-height: 1.32; word-break: break-word; margin-bottom: 0.5px; }
  ${p}.total .tbl td { font-size: ${base + 2}px; font-weight: 700; padding: 1.5px 0; }
  @page {
    ${scopePrefix ? "size: auto;" : `size: ${paper}mm ${heightMm}mm;`}
    margin: 0mm !important;
  }`;
}

export function buildReceiptHtml(d: ReceiptData, paper: PaperWidth = 58): string {
  const heightMm = calculateReceiptHeightMm(d, paper);
  const base = paper === 58 ? 11 : paper === 80 ? 12 : 13;
  const printWidth = paper === 58 ? 42 : paper === 80 ? 68 : 90;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Struk ${esc(d.invoice)}</title>
<style id="receipt-page-style">
  @page {
    size: ${paper}mm ${heightMm}mm;
    margin: 0mm !important;
  }
</style>
<style>
  * {
    box-sizing: border-box !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #fff !important;
    color: #000 !important;
    width: 100% !important;
    height: auto !important;
    overflow: visible !important;
  }
  body {
    font-family: Tahoma, Arial, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: ${base}px;
    line-height: 1.38;
    color: #000 !important;
    background: #fff !important;
    text-rendering: optimizeSpeed;
    -webkit-font-smoothing: none;
  }
  ${buildReceiptScopedCss(paper, heightMm, "")}
  @media print {
    html, body {
      visibility: visible !important;
      opacity: 1 !important;
      margin: 0 !important;
      padding: 0 !important;
      background: #fff !important;
      color: #000 !important;
      width: 100% !important;
    }
    .receipt-wrap {
      width: ${printWidth}mm !important;
      max-width: 100% !important;
      margin: 0 auto !important;
      padding: 1.5mm 0.5mm 4mm 0.5mm !important;
    }
  }
</style>
</head>
<body>
${renderReceiptBodyHtml(d)}
</body>
</html>`;
}

let isReceiptPrintLocked = false;
let activeReceiptCleanupTimer: ReturnType<typeof setTimeout> | null = null;

function mountTopLevelPrintPortal(portalCss: string, bodyHtml: string, onCleanup: () => void) {
  const prevPortal = document.getElementById("septy-print-portal");
  if (prevPortal) prevPortal.remove();
  const prevStyle = document.getElementById("septy-print-style");
  if (prevStyle) prevStyle.remove();

  const style = document.createElement("style");
  style.id = "septy-print-style";
  style.textContent = `
    @media screen {
      #septy-print-portal { display: none !important; }
    }
    @media print {
      html, body {
        visibility: visible !important;
        opacity: 1 !important;
        margin: 0 !important;
        padding: 0 !important;
        width: 100% !important;
        max-width: none !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        position: static !important;
        background: #ffffff !important;
        color: #000000 !important;
      }
      body > *:not(#septy-print-portal) {
        display: none !important;
      }
      #septy-print-portal {
        display: block !important;
        visibility: visible !important;
        opacity: 1 !important;
        position: static !important;
        width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        color: #000000 !important;
      }
      ${portalCss}
    }
  `;

  const portal = document.createElement("div");
  portal.id = "septy-print-portal";
  portal.innerHTML = bodyHtml;

  document.head.appendChild(style);
  document.body.appendChild(portal);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (activeReceiptCleanupTimer) {
      clearTimeout(activeReceiptCleanupTimer);
      activeReceiptCleanupTimer = null;
    }
    try { portal.remove(); } catch {}
    try { style.remove(); } catch {}
    onCleanup();
  };

  window.addEventListener("afterprint", cleanup, { once: true });
  activeReceiptCleanupTimer = setTimeout(cleanup, 30000);

  return cleanup;
}

export function printReceipt(d: ReceiptData, paper: PaperWidth = 58) {
  // Guard keras agar tidak pernah memicu print bertumpuk / berulang-ulang terus menerus
  if (isReceiptPrintLocked) return;
  isReceiptPrintLocked = true;

  const heightMm = calculateReceiptHeightMm(d, paper);
  const cleanup = mountTopLevelPrintPortal(
    buildReceiptScopedCss(paper, heightMm, "#septy-print-portal"),
    renderReceiptBodyHtml(d),
    () => { isReceiptPrintLocked = false; }
  );

  try {
    // Panggil window.print() secara sinkron pada window utama via #septy-print-portal
    // Bebas dari bug iframe kosong Edge, modal overflow, & kehilangan user-gesture.
    window.focus();
    window.print();
  } catch (e) {
    console.error("Print error:", e);
    cleanup();
  } finally {
    // Izinkan tombol diklik lagi setelah 2.5s bila user menutup / kiosk print tidak memicu afterprint
    setTimeout(() => { isReceiptPrintLocked = false; }, 2500);
  }
}

// ==============================================================================
// CETAK LABEL BARCODE PRODUK (THERMAL 58MM / STIKER LABEL)
// ==============================================================================

export type LabelPaperSize = "33x15" | "40x30" | "58x42";

export type ProductLabelData = {
  name: string;
  price: number;
  code: string;
  storeName?: string;
  codeFormat?: "barcode" | "qr" | "code";
  labelSize?: LabelPaperSize;
  copies?: number;
};

export function buildProductLabelHtml(data: ProductLabelData, svgBarcodeHtml: string): string {
  const esc = (s: string) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

  const codeFormat = data.codeFormat || "barcode";
  const labelSize: LabelPaperSize = data.labelSize || "33x15";
  const copies = Math.max(1, Math.min(50, Math.round(data.copies || 1)));

  const dims =
    labelSize === "33x15"
      ? { pageW: "33mm", pageH: "15mm", boxW: "33mm", boxH: "14.5mm" }
      : labelSize === "40x30"
      ? { pageW: "40mm", pageH: "30mm", boxW: "40mm", boxH: "29mm" }
      : { pageW: "58mm", pageH: "42mm", boxW: "48mm", boxH: "40.5mm" };

  const renderSingleLabel = () => {
    if (labelSize === "33x15") {
      if (codeFormat === "qr") {
        return `<div class="label-page label-33x15">
          <div class="row-qr">
            <div class="qr-box-33">${svgBarcodeHtml}</div>
            <div class="info-33">
              <div class="name-33">${esc(data.name)}</div>
              <div class="price-33">Rp ${rp(data.price)}</div>
              <div class="code-33">${esc(data.code)}</div>
            </div>
          </div>
        </div>`;
      }
      if (codeFormat === "code") {
        return `<div class="label-page label-33x15">
          <div class="col-code-33">
            <div class="name-33-single">${esc(data.name)}</div>
            <div class="code-price-row-33">
              <span class="code-pill-33">${esc(data.code)}</span>
              <span class="price-33">Rp ${rp(data.price)}</span>
            </div>
          </div>
        </div>`;
      }
      return `<div class="label-page label-33x15">
        <div class="col-bar-33">
          <div class="top-row-33">
            <span class="name-33-single">${esc(data.name)}</span>
            <span class="price-33-sm">Rp ${rp(data.price)}</span>
          </div>
          <div class="bar-box-33">${svgBarcodeHtml}</div>
          <div class="code-33-center">${esc(data.code)}</div>
        </div>
      </div>`;
    }

    const codeSection =
      codeFormat === "code"
        ? `<div class="code-box">${esc(data.code)}</div>`
        : codeFormat === "qr"
        ? `<div class="qr-wrap">${svgBarcodeHtml}</div><div class="code-caption">${esc(data.code)}</div>`
        : `<div class="barcode-wrap">${svgBarcodeHtml}</div>`;

    return `<div class="label-page label-std">
      <div class="store-tag">${esc(data.storeName || "Septy Softlens")}</div>
      <div class="divider"></div>
      <div class="prod-name">${esc(data.name)}</div>
      <div class="prod-price">Rp ${rp(data.price)}</div>
      ${codeSection}
      <div class="divider"></div>
    </div>`;
  };

  const pagesHtml = Array.from({ length: copies }, () => renderSingleLabel()).join("\n");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Label ${esc(data.code)}</title>
<style>
  @page {
    size: ${dims.pageW} ${dims.pageH};
    margin: 0 !important;
  }
  * {
    box-sizing: border-box !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #fff !important;
    color: #000 !important;
    width: ${dims.boxW} !important;
    font-family: Arial, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .label-page {
    width: ${dims.boxW};
    height: ${dims.boxH};
    max-width: ${dims.boxW};
    max-height: ${dims.boxH};
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .label-page:last-child {
    page-break-after: auto;
    break-after: auto;
  }

  /* Compact 33x15mm sticker layout */
  .label-33x15 {
    padding: 0.8mm 1.2mm;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .row-qr {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 1.5mm;
    width: 100%;
    height: 100%;
  }
  .qr-box-33 {
    width: 11.4mm;
    height: 11.4mm;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .qr-box-33 svg {
    width: 11.4mm !important;
    height: 11.4mm !important;
    display: block;
    shape-rendering: crispEdges;
  }
  .info-33 {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.4mm;
    text-align: left;
  }
  .name-33 {
    font-size: 6.4pt;
    font-weight: 700;
    line-height: 1.1;
    color: #000;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .price-33 {
    font-size: 8pt;
    font-weight: 800;
    line-height: 1.1;
    color: #000;
    white-space: nowrap;
  }
  .code-33 {
    font-family: monospace;
    font-size: 6pt;
    font-weight: 700;
    line-height: 1.05;
    color: #000;
    text-transform: uppercase;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .col-bar-33 {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    text-align: center;
  }
  .top-row-33 {
    width: 100%;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1mm;
  }
  .name-33-single {
    font-size: 6pt;
    font-weight: 700;
    line-height: 1.1;
    color: #000;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
    text-align: left;
  }
  .price-33-sm {
    font-size: 6.5pt;
    font-weight: 800;
    line-height: 1.1;
    color: #000;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .bar-box-33 {
    width: 100%;
    height: 7mm;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .bar-box-33 svg {
    max-width: 30mm !important;
    max-height: 7mm !important;
    height: 7mm !important;
    width: auto !important;
    display: block;
    shape-rendering: crispEdges;
  }
  .code-33-center {
    font-family: monospace;
    font-size: 5.8pt;
    font-weight: 700;
    line-height: 1;
    color: #000;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }
  .col-code-33 {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 0.8mm;
  }
  .col-code-33 .name-33-single {
    text-align: center;
    flex: none;
    max-width: 100%;
    font-size: 6.8pt;
  }
  .code-price-row-33 {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1.5mm;
  }
  .code-pill-33 {
    border: 1px solid #000;
    border-radius: 2px;
    padding: 0.4mm 1.5mm;
    font-family: monospace;
    font-size: 7.2pt;
    font-weight: 800;
    text-transform: uppercase;
    line-height: 1.1;
  }

  /* Larger 40x30mm and 58x42mm layouts */
  .label-std {
    padding: 1mm 1mm;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    text-align: center;
    margin: 0 auto;
    word-break: break-word;
  }
  .store-tag {
    font-size: ${labelSize === "40x30" ? "7pt" : "8.5px"};
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #333;
    margin-bottom: 1.5px;
  }
  .divider { border-top: 1px dashed #000; margin: 1.5px 0; width: 100%; }
  .prod-name {
    font-size: ${labelSize === "40x30" ? "8pt" : "10px"};
    font-weight: bold;
    line-height: 1.15;
    margin: 1px 0;
    word-break: break-word;
  }
  .prod-price {
    font-size: ${labelSize === "40x30" ? "9.5pt" : "12px"};
    font-weight: 800;
    margin: 1px 0 2px 0;
    color: #000;
  }
  .barcode-wrap {
    width: 100%;
    display: flex;
    justify-content: center;
    align-items: center;
    overflow: hidden;
    margin: 1px 0;
  }
  .barcode-wrap svg {
    max-width: ${labelSize === "40x30" ? "36mm" : "43mm"} !important;
    max-height: ${labelSize === "40x30" ? "11mm" : "16mm"} !important;
    height: auto !important;
    display: block;
    margin: 0 auto;
    shape-rendering: crispEdges;
  }
  .qr-wrap {
    width: 100%;
    display: flex;
    justify-content: center;
    align-items: center;
    margin: 1.5px 0 1px 0;
  }
  .qr-wrap svg {
    width: ${labelSize === "40x30" ? "13mm" : "19mm"} !important;
    height: ${labelSize === "40x30" ? "13mm" : "19mm"} !important;
    display: block;
    shape-rendering: crispEdges;
  }
  .code-caption {
    font-family: monospace;
    font-size: 8.5px;
    font-weight: 700;
    letter-spacing: 0.4px;
    margin-top: 1px;
    text-transform: uppercase;
  }
  .code-box {
    display: inline-block;
    border: 1.5px solid #000;
    border-radius: 3px;
    padding: 2.5px 7px;
    margin: 2px 0;
    font-family: monospace;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.8px;
    text-transform: uppercase;
  }
  @media print {
    @page {
      size: ${dims.pageW} ${dims.pageH};
      margin: 0 !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: ${dims.boxW} !important;
    }
  }
</style>
</head>
<body>
  ${pagesHtml}
</body>
</html>`;
}

let isLabelPrintLocked = false;

export function printProductLabel(data: ProductLabelData, svgBarcodeHtml: string) {
  if (isLabelPrintLocked) return;
  isLabelPrintLocked = true;

  const labelHtml = buildProductLabelHtml(data, svgBarcodeHtml);
  const parsed = new DOMParser().parseFromString(labelHtml, "text/html");
  const styles = Array.from(parsed.querySelectorAll("style"))
    .map((s) => s.textContent || "")
    .join("\n")
    .replace(/\bhtml,\s*body\s*\{[^}]*\}/g, "");
  const bodyContent = parsed.body?.innerHTML || "";

  const cleanup = mountTopLevelPrintPortal(styles, bodyContent, () => {
    isLabelPrintLocked = false;
  });

  try {
    window.focus();
    window.print();
  } catch (e) {
    console.error("Label print error:", e);
    cleanup();
  } finally {
    setTimeout(() => {
      isLabelPrintLocked = false;
    }, 2500);
  }
}

// ==============================================================================
// KONEKSI BLUETOOTH THERMAL PRINTER NATIVE (PUTIANPOS RPP02N / 58D-03 / POS-58)
// Mengirim perintah ESC/POS langsung lewat Web Bluetooth tanpa print dialog browser.
// ==============================================================================

const COMMON_PRINTER_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb", // Standard ESC/POS Service
  "0000ffe0-0000-1000-8000-00805f9b34fb", // Chinese POS Thermal Printer (RPP02N / POS-58)
  "0000ff00-0000-1000-8000-00805f9b34fb", // Alternative POS Service
  "49535343-fe7d-4ae5-8fa9-9fafd205e455", // ISSC Transparent UART
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // Vendor POS UART
  "0000af30-0000-1000-8000-00805f9b34fb",
  "0000ae00-0000-1000-8000-00805f9b34fb",
];

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
}

function sanitizeEscPosText(input: string): string {
  return String(input ?? "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00D7/g, "x")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapEscPosLines(text: string, width: number): string[] {
  const clean = sanitizeEscPosText(text);
  if (!clean) return [];
  if (clean.length <= width) return [clean];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      if (w.length <= width) {
        current = w;
      } else {
        for (let i = 0; i < w.length; i += width) {
          const part = w.slice(i, i + width);
          if (part.length === width) lines.push(part);
          else current = part;
        }
      }
    } else if (current.length + 1 + w.length <= width) {
      current += " " + w;
    } else {
      lines.push(current);
      if (w.length <= width) {
        current = w;
      } else {
        current = "";
        for (let i = 0; i < w.length; i += width) {
          const part = w.slice(i, i + width);
          if (part.length === width) lines.push(part);
          else current = part;
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Format receipt data menjadi ESC/POS bytes 32 kolom untuk printer thermal 58mm RPP02N.
 * PENTING: Printer 58mm portabel RPP02N TIDAK memiliki auto-cutter.
 * Jangan pernah mengirim GS V (Cut paper) karena akan menyebabkan printer masuk
 * mode kalibrasi black-mark dan mengeluarkan kertas tanpa henti!
 */
export function buildReceiptEscPos(d: ReceiptData, paper: PaperWidth = 58): Uint8Array {
  const width = paper === 58 ? 32 : 48;
  const divider = "-".repeat(width) + "\n";
  const rp = (n: number) => Number(n || 0).toLocaleString("id-ID");

  function row(left: string, right: string): string {
    left = sanitizeEscPosText(left);
    right = sanitizeEscPosText(right);
    const space = width - left.length - right.length;
    if (space >= 1) {
      return left + " ".repeat(space) + right + "\n";
    }
    const maxLeft = Math.max(0, width - right.length - 1);
    if (left.length > width) {
      const wrapped = wrapEscPosLines(left, width);
      const last = wrapped[wrapped.length - 1] || "";
      if (last.length + 1 + right.length <= width) {
        return wrapped.slice(0, -1).join("\n") + (wrapped.length > 1 ? "\n" : "") + last + " ".repeat(width - last.length - right.length) + right + "\n";
      }
      return wrapped.join("\n") + "\n" + " ".repeat(Math.max(0, width - right.length)) + right + "\n";
    }
    return left.slice(0, maxLeft ? left.length : width) + "\n" + " ".repeat(Math.max(0, width - right.length)) + right + "\n";
  }

  function center(text: string): string {
    return wrapEscPosLines(text, width)
      .map((line) => {
        const pad = Math.floor((width - line.length) / 2);
        return " ".repeat(Math.max(0, pad)) + line;
      })
      .join("\n") + "\n";
  }

  const ESC = "\x1b";
  const GS = "\x1d";

  let buf = "";
  // 1. Inisialisasi printer ESC @ dan pastikan mode standar aktif (non-Kanji, line spacing 1/6")
  buf += ESC + "@";
  buf += ESC + "t\x00";
  buf += ESC + "2";

  // 2. Header Toko
  buf += ESC + "a\x01"; // Align Center
  buf += ESC + "E\x01"; // Bold On
  buf += GS + "!\x01"; // Double Height (lebih proporsional & tidak meluber di 58mm)
  buf += sanitizeEscPosText(d.storeName || "Septy Softlens") + "\n";
  buf += GS + "!\x00"; // Normal size
  buf += ESC + "E\x00"; // Bold Off

  if (d.address) buf += center(d.address);
  if (d.phone) buf += center("Telp/WA: " + d.phone);
  if (d.branchName) buf += center("Cabang: " + d.branchName);

  // 3. Metadata Transaksi
  buf += ESC + "a\x00"; // Align Left
  buf += divider;
  buf += row("No. Struk", d.invoice);
  buf += row("Tanggal", d.date);
  if (d.cashier) buf += row("Kasir", d.cashier);
  const custDisplay = d.customer ? `${d.customer}${d.customerLevel && d.customerLevel !== 'REGULER' ? ` (${d.customerLevel})` : ''}` : "Umum";
  buf += row("Pelanggan", custDisplay);
  buf += row("Metode", d.paymentMethodLabel || (d.payments || []).map((p) => p.label).join("+") || "Tunai");
  buf += divider;

  // 4. Daftar Barang
  for (const it of d.items || []) {
    const nameLines = wrapEscPosLines(it.name || "Produk", width);
    buf += (nameLines.length > 0 ? nameLines.join("\n") : "Produk") + "\n";
    buf += row(" " + it.qty + " x " + rp(it.price), rp(it.qty * it.price));
  }
  buf += divider;

  // 5. Total & Pembayaran
  buf += row("Subtotal", rp(d.subtotal));
  if ((d.memberDiscount || 0) > 0) buf += row("Pot. Member", "- " + rp(d.memberDiscount || 0));
  if (d.discount > 0) buf += row("Diskon", "- " + rp(d.discount));

  buf += ESC + "E\x01"; // Bold On
  buf += row("TOTAL", rp(d.total));
  buf += ESC + "E\x00"; // Bold Off
  buf += divider;

  for (const p of d.payments || []) {
    buf += row(p.label, rp(p.amount));
  }
  const paidAmt = d.amountPaid ?? (d.payments || []).reduce((acc, p) => acc + Number(p.amount || 0), 0);
  buf += row("Diterima", rp(paidAmt));
  buf += ESC + "E\x01"; // Bold On
  buf += row("KEMBALI", rp(d.change));
  buf += ESC + "E\x00"; // Bold Off
  if ((d.pointsEarned || 0) > 0) {
    buf += row("Poin Didapat", "+" + d.pointsEarned + " Poin");
  }
  buf += divider;

  // 6. Footer Struk
  buf += ESC + "a\x01"; // Align Center
  buf += center(d.footer || "Terima kasih telah berbelanja di Septy Softlens!");
  buf += center("Barang yang sudah dibeli tidak dapat ditukar/dikembalikan.");

  // 7. Feed 4 baris kertas agar melewati pisau sobek manual, tanpa GS V, lalu reset font
  buf += ESC + "a\x00";
  buf += "\n\n\n\n";
  buf += ESC + "@";

  const bytes = new Uint8Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    bytes[i] = buf.charCodeAt(i) & 0xff;
  }
  return bytes;
}

let cachedBtDevice: any = null;
let cachedBtCharacteristic: any = null;
let isBtPrintLocked = false;
let isSerialPrintLocked = false;

async function getOrConnectBtCharacteristic(): Promise<any> {
  const nav = (typeof navigator !== "undefined" ? navigator : null) as any;
  if (!nav || !nav.bluetooth) {
    throw new Error("Web Bluetooth tidak didukung pada browser ini. Harap gunakan Google Chrome atau Microsoft Edge (Windows / Android).");
  }

  // Jika sudah tersambung dan masih aktif, gunakan kembali koneksi aktif
  if (cachedBtDevice && cachedBtDevice.gatt?.connected && cachedBtCharacteristic) {
    return cachedBtCharacteristic;
  }

  let device = cachedBtDevice;
  if (!device || !device.gatt?.connected) {
    device = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: COMMON_PRINTER_SERVICES,
    });
    cachedBtDevice = device;
    device.addEventListener?.("gattserverdisconnected", () => {
      cachedBtCharacteristic = null;
    });
  }

  const server = await device.gatt.connect();

  // Cari characteristic yang mendukung perintah Write
  let foundChar: any = null;
  for (const sUuid of COMMON_PRINTER_SERVICES) {
    try {
      const service = await server.getPrimaryService(sUuid);
      const chars = await service.getCharacteristics();
      for (const ch of chars) {
        if (ch.properties.writeWithoutResponse || ch.properties.write) {
          foundChar = ch;
          break;
        }
      }
      if (foundChar) break;
    } catch (e) {}
  }

  if (!foundChar) {
    try {
      const services = await server.getPrimaryServices();
      for (const service of services) {
        try {
          const chars = await service.getCharacteristics();
          for (const ch of chars) {
            if (ch.properties.writeWithoutResponse || ch.properties.write) {
              foundChar = ch;
              break;
            }
          }
          if (foundChar) break;
        } catch (e) {}
      }
    } catch (e) {}
  }

  if (!foundChar) {
    throw new Error("Karakteristik cetak printer tidak ditemukan pada perangkat Bluetooth ini.");
  }

  cachedBtCharacteristic = foundChar;
  return foundChar;
}

/**
 * Mencetak struk thermal langsung ke printer PUTIANPOS RPP02N via Web Bluetooth.
 * Menggunakan chunk size 20 bytes + ACK/pacing terukur agar buffer printer tidak overflow atau tumpang tindih baris.
 */
export async function printReceiptViaBluetooth(
  d: ReceiptData,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string }> {
  if (isBtPrintLocked) {
    return { success: false, message: "Proses cetak Bluetooth sebelumnya masih berjalan." };
  }
  isBtPrintLocked = true;
  try {
    const char = await getOrConnectBtCharacteristic();
    const data = buildReceiptEscPos(d, paper);

    const CHUNK_SIZE = 20;
    const useAck = Boolean(char.properties?.write && char.writeValueWithResponse);
    for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
      const chunk = data.slice(offset, offset + CHUNK_SIZE);
      if (useAck) {
        await char.writeValueWithResponse(chunk);
        await new Promise((r) => setTimeout(r, 18));
      } else if (char.writeValueWithoutResponse) {
        await char.writeValueWithoutResponse(chunk);
        await new Promise((r) => setTimeout(r, 38));
      } else {
        await char.writeValue(chunk);
        await new Promise((r) => setTimeout(r, 30));
      }
    }

    return { success: true, message: "Struk berhasil dicetak ke Printer Bluetooth!" };
  } catch (err: any) {
    if (err.name === "NotFoundError") {
      return { success: false, message: "Pemilihan printer Bluetooth dibatalkan." };
    }
    cachedBtCharacteristic = null;
    return { success: false, message: err.message || "Gagal mencetak struk ke printer Bluetooth." };
  } finally {
    isBtPrintLocked = false;
  }
}

/**
 * Tes koneksi dan cetak uji coba struk thermal PUTIANPOS via Bluetooth.
 */
export async function printTestReceiptBluetooth(): Promise<{ success: boolean; message: string }> {
  const testData: ReceiptData = {
    storeName: "Septy Softlens",
    address: "Jl. Raya Sedati No. 12",
    phone: "081234567890",
    branchName: "Pusat",
    invoice: "TES-RPP02N-58",
    date: new Date().toLocaleString("id-ID"),
    cashier: "Kasir",
    customer: "Tes Printer",
    items: [{ name: "Uji Coba Printer PUTIANPOS RPP02N 58mm", qty: 1, price: 1000 }],
    subtotal: 1000,
    discount: 0,
    total: 1000,
    payments: [{ label: "Tunai", amount: 1000 }],
    change: 0,
    footer: "Koneksi Berhasil! Printer Siap Pakai.",
  };
  return printReceiptViaBluetooth(testData, 58);
}

/**
 * Mencetak struk thermal langsung ke printer USB thermal via Web Serial API (Chrome / Edge di Windows / Mac).
 * Menggunakan chunk pacing + cleanup port di blok finally agar buffer tidak tumpang tindih atau port terkunci.
 */
export async function printReceiptViaWebSerial(
  d: ReceiptData,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string }> {
  if (isSerialPrintLocked) {
    return { success: false, message: "Proses cetak USB Direct sebelumnya masih berjalan." };
  }
  const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
  if (!nav || !nav.serial) {
    return {
      success: false,
      message: "Browser ini belum mendukung Web Serial. Harap gunakan Google Chrome atau Microsoft Edge versi terbaru.",
    };
  }

  isSerialPrintLocked = true;
  let port: any = null;
  let writer: any = null;
  let openedHere = false;

  try {
    const existingPorts = typeof nav.serial.getPorts === "function" ? await nav.serial.getPorts() : [];
    port = existingPorts && existingPorts.length === 1 ? existingPorts[0] : await nav.serial.requestPort();

    if (!port.readable && !port.writable) {
      await port.open({ baudRate: 9600 });
      openedHere = true;
    }

    writer = port.writable.getWriter();
    const data = buildReceiptEscPos(d, paper);
    const CHUNK_SIZE = 48;
    for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
      await writer.write(data.slice(offset, offset + CHUNK_SIZE));
      await new Promise((r) => setTimeout(r, 25));
    }
    await new Promise((r) => setTimeout(r, 250));

    return { success: true, message: "Struk berhasil dicetak langsung via USB Serial!" };
  } catch (err: any) {
    if (err.name === "NotFoundError") {
      return { success: false, message: "Pemilihan perangkat USB dibatalkan." };
    }
    return { success: false, message: err.message || "Gagal mencetak via USB Serial." };
  } finally {
    try { writer?.releaseLock?.(); } catch {}
    if (openedHere && port) {
      try { await port.close(); } catch {}
    }
    isSerialPrintLocked = false;
  }
}

const WINDOWS_BRIDGE_URL = "http://127.0.0.1:19100";
let isBridgePrintLocked = false;

/**
 * Mengecek apakah Septy Print USB Bridge (http://127.0.0.1:19100) sedang aktif di Windows kasir.
 */
export async function checkWindowsPrintBridge(): Promise<{ active: boolean; printer?: string }> {
  if (typeof fetch === "undefined") return { active: false };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 750);
  try {
    const res = await fetch(`${WINDOWS_BRIDGE_URL}/status`, {
      method: "GET",
      signal: ctrl.signal,
    });
    if (!res.ok) return { active: false };
    const data = (await res.json()) as { ok?: boolean; printer?: string };
    return data?.ok ? { active: true, printer: data.printer } : { active: false };
  } catch {
    return { active: false };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mengirim byte ESC/POS mentah (mode RAW) ke Septy Print USB Bridge di Windows
 * agar printer thermal 58mm mencetak teks bawaan pabrik tanpa distorsi driver GDI Chrome/Edge.
 */
export async function printReceiptViaWindowsBridge(
  d: ReceiptData,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string }> {
  if (isBridgePrintLocked) {
    return { success: false, message: "Proses cetak Bridge USB sebelumnya masih berjalan." };
  }
  isBridgePrintLocked = true;
  try {
    const data = buildReceiptEscPos(d, paper);
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const res = await fetch(`${WINDOWS_BRIDGE_URL}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: copy.buffer,
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    if (!res.ok || !json.ok) {
      return { success: false, message: json.message || "Gagal mengirim data ke Bridge USB Windows." };
    }
    return { success: true, message: "Struk berhasil dicetak langsung via USB RAW (ESC/POS)!" };
  } catch (err: any) {
    return { success: false, message: err?.message || "Bridge Print USB tidak merespons." };
  } finally {
    isBridgePrintLocked = false;
  }
}

/**
 * Prioritaskan Windows Raw USB Bridge bila aktif (tanpa putus-putus GDI),
 * lalu fallback ke Web Serial (COM Port).
 */
export async function printReceiptSmartUsb(
  d: ReceiptData,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string; usedBridge?: boolean }> {
  const status = await checkWindowsPrintBridge();
  if (status.active) {
    const res = await printReceiptViaWindowsBridge(d, paper);
    return { ...res, usedBridge: true };
  }
  const serialRes = await printReceiptViaWebSerial(d, paper);
  if (
    !serialRes.success &&
    (serialRes.message.includes("dibatalkan") || serialRes.message.includes("belum mendukung"))
  ) {
    return {
      success: false,
      message: `${serialRes.message}\n\nTips Printer USB Windows: Klik "Unduh Bridge Print USB (.bat)" di bawah panduan cetak dan jalankan sekali di laptop agar printer USB langsung mencetak teks ESC/POS rapi tanpa putus-putus.`,
    };
  }
  return serialRes;
}
