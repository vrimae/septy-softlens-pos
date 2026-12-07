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

export function calculateReceiptHeightMm(d: ReceiptData): number {
  let mm = 4; // Padding atas & bawah

  // 1. Header toko
  mm += 7; // Nama toko
  if (d.address) mm += Math.max(1, Math.ceil((d.address.length || 0) / 26)) * 4.2;
  if (d.phone) mm += 4.2;
  if (d.branchName) mm += 4.2;
  mm += 3; // Divider

  // 2. Metadata transaksi
  mm += 4.2; // No. Struk
  mm += 4.2; // Tanggal
  if (d.cashier) mm += 4.2;
  if (d.customer) mm += 4.2;
  if (d.paymentMethodLabel) mm += 4.2;
  mm += 3; // Divider

  // 3. Daftar barang
  for (const it of d.items || []) {
    const lines = Math.max(1, Math.ceil((it.name?.length || 1) / 24));
    mm += lines * 4.2;
    mm += 4.2; // qty x price
    mm += 1.5;
  }
  mm += 3; // Divider

  // 4. Subtotal, diskon member, diskon manual & total
  mm += 4.2; // Subtotal
  if ((d.memberDiscount || 0) > 0) mm += 4.2;
  if (d.discount > 0) mm += 4.2;
  mm += 6.0; // TOTAL
  mm += 3; // Divider

  // 5. Pembayaran, uang diterima, kembali & poin
  for (let i = 0; i < (d.payments?.length || 1); i++) {
    mm += 4.2;
  }
  if ((d.amountPaid || 0) > 0) mm += 4.2;
  mm += 4.2; // Kembali
  if ((d.pointsEarned || 0) > 0) mm += 4.2;
  mm += 3; // Divider

  // 6. Footer & catatan
  if (d.footer) mm += Math.max(1, Math.ceil((d.footer.length || 1) / 26)) * 4.2;
  mm += 8.5; // Catatan tidak dapat ditukar

  // 7. Margin sobek pisau manual (tear-off margin)
  mm += 10;

  return Math.max(50, Math.ceil(mm));
}

export function buildReceiptHtml(d: ReceiptData, paper: PaperWidth = 58): string {
  // Kalibrasi ukuran cetak presisi:
  // Kertas 58mm -> lebar head fisik 48mm.
  const base = paper === 58 ? 10 : paper === 80 ? 12 : 13;
  const printWidth = paper === 58 ? 48 : paper === 80 ? 72 : 94;
  const heightMm = calculateReceiptHeightMm(d);

  const row = (l: string, r: string, bold = false) =>
    `<div class="row${bold ? " bold" : ""}"><span class="l">${l}</span><span class="r">${r}</span></div>`;

  const items = (d.items || [])
    .map(
      (it) => `
      <div class="item">
        <div class="name">${esc(it.name)}</div>
        <div class="row">
          <span class="l">${it.qty} x ${rp(it.price)}</span>
          <span class="r">${rp(it.qty * it.price)}</span>
        </div>
      </div>`
    )
    .join("");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Struk ${esc(d.invoice)}</title>
<style>
  @page {
    size: ${paper}mm ${heightMm}mm;
    margin: 0mm !important;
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
    width: 100% !important;
  }
  body {
    font-family: Arial, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, sans-serif;
    font-size: ${base}px;
    line-height: 1.3;
    word-break: break-word;
    overflow-wrap: break-word;
    text-align: left;
    color: #000 !important;
    background: #fff !important;
  }
  .receipt-wrap {
    width: ${printWidth}mm;
    max-width: ${printWidth}mm;
    margin: 0 auto;
    padding: 1.5mm 0.5mm 3mm 0.5mm;
  }
  .center { text-align: center; }
  .bold { font-weight: bold; }
  .title { 
    font-size: ${base + 2}px; 
    font-weight: bold; 
    line-height: 1.25; 
    margin-bottom: 2px;
  }
  .muted { font-size: ${base - 1}px; color: #000 !important; }
  .divider { 
    border-top: 1px dashed #000; 
    margin: 3px 0; 
    width: 100%; 
  }
  .row { 
    display: flex; 
    justify-content: space-between; 
    align-items: flex-start;
    gap: 2px; 
    width: 100%;
    margin-bottom: 1px;
  }
  .row .l { 
    flex: 1 1 auto; 
    min-width: 0; 
    word-break: break-word; 
  }
  .row .r { 
    flex: 0 0 auto; 
    text-align: right; 
    white-space: nowrap; 
    margin-left: auto;
  }
  .item { 
    margin-bottom: 2px; 
    page-break-inside: avoid !important; 
    break-inside: avoid !important; 
  }
  .item .name { 
    font-weight: bold; 
    line-height: 1.2;
    word-break: break-word; 
  }
  .total { 
    font-size: ${base + 1.5}px; 
    font-weight: bold; 
    margin: 2px 0;
  }
  
  @media print {
    @page {
      size: ${paper}mm ${heightMm}mm;
      margin: 0mm !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #fff !important;
      color: #000 !important;
      width: ${paper}mm !important;
    }
    .receipt-wrap {
      width: ${printWidth}mm !important;
      max-width: ${printWidth}mm !important;
      margin: 0 auto !important;
      padding: 1mm 0.5mm 3mm 0.5mm !important;
      page-break-inside: avoid !important;
      break-inside: avoid !important;
      page-break-after: avoid !important;
      break-after: avoid !important;
    }
    .item, .row, .divider {
      page-break-inside: avoid !important;
      break-inside: avoid !important;
    }
  }
</style>
</head>
<body>
<div class="receipt-wrap">
  <div class="center title">${esc(d.storeName)}</div>
  ${d.address ? `<div class="center muted">${esc(d.address)}</div>` : ""}
  ${d.phone ? `<div class="center muted">Telp/WA: ${esc(d.phone)}</div>` : ""}
  ${d.branchName ? `<div class="center muted">Cabang: ${esc(d.branchName)}</div>` : ""}
  <div class="divider"></div>
  <div class="muted">
    ${row("No. Struk", esc(d.invoice))}
    ${row("Tanggal", esc(d.date))}
    ${d.cashier ? row("Kasir", esc(d.cashier)) : ""}
    ${row("Pelanggan", esc(d.customer ? `${d.customer}${d.customerLevel && d.customerLevel !== 'REGULER' ? ` (${d.customerLevel})` : ''}` : "Umum"))}
    ${row("Metode Bayar", esc(d.paymentMethodLabel || (d.payments || []).map((p) => p.label).join(" + ") || "Tunai"))}
  </div>
  <div class="divider"></div>
  ${items}
  <div class="divider"></div>
  ${row("Subtotal", rp(d.subtotal))}
  ${(d.memberDiscount || 0) > 0 ? row(`Potongan Member${d.customerLevel ? ` (${esc(d.customerLevel)})` : ""}`, `- ${rp(d.memberDiscount || 0)}`) : ""}
  ${d.discount > 0 ? row("Diskon Manual", `- ${rp(d.discount)}`) : ""}
  <div class="total">${row("TOTAL", rp(d.total), true)}</div>
  <div class="divider"></div>
  ${(d.payments || []).map((p) => row(esc(p.label), rp(p.amount))).join("")}
  ${row("Uang Diterima", rp(d.amountPaid ?? (d.payments || []).reduce((acc, p) => acc + Number(p.amount || 0), 0)))}
  ${row("Kembalian", rp(d.change), true)}
  ${(d.pointsEarned || 0) > 0 ? row("Poin Didapat", `+${d.pointsEarned} Poin`, true) : ""}
  <div class="divider"></div>
  <div class="center muted">${esc(d.footer || "Terima kasih telah berbelanja di Septy Softlens!")}</div>
  <div class="center muted" style="margin-top:2px">Barang yang sudah dibeli tidak dapat ditukar/dikembalikan.</div>
</div>
</body>
</html>`;
}

export function printReceipt(d: ReceiptData, paper: PaperWidth = 58) {
  // 1. Jika preview struk di modal sedang aktif/terbuka, gunakan langsung iframe tersebut.
  // Ini 100% instan dan tidak akan pernah diblokir Chrome karena langsung dari gesture klik user!
  const previewFrame = document.getElementById("preview-receipt-iframe") as HTMLIFrameElement;
  if (previewFrame && previewFrame.contentWindow) {
    try {
      previewFrame.contentWindow.focus();
      previewFrame.contentWindow.print();
      return;
    } catch (e) {
      console.warn("Direct preview print failed, fallback to helper frame:", e);
    }
  }

  // 2. Helper iframe untuk auto-print (di-posisikan 1x1px di pojok kanan bawah, in-viewport agar tidak diblokir Chrome)
  let iframe = document.getElementById("thermal-print-iframe") as HTMLIFrameElement;
  if (iframe) {
    try { iframe.remove(); } catch (e) {}
  }

  iframe = document.createElement("iframe");
  iframe.id = "thermal-print-iframe";
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "1px";
  iframe.style.height = "1px";
  iframe.style.border = "none";
  iframe.style.margin = "0";
  iframe.style.padding = "0";
  iframe.style.zIndex = "-1";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(buildReceiptHtml(d, paper));
  doc.close();

  const doPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch (e) {
      console.error("Print error:", e);
    }
  };

  setTimeout(doPrint, 100);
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

export function printProductLabel(data: ProductLabelData, svgBarcodeHtml: string) {
  let iframe = document.getElementById("thermal-label-iframe") as HTMLIFrameElement;
  if (iframe) {
    try { iframe.remove(); } catch (e) {}
  }

  iframe = document.createElement("iframe");
  iframe.id = "thermal-label-iframe";
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "1px";
  iframe.style.height = "1px";
  iframe.style.border = "none";
  iframe.style.margin = "0";
  iframe.style.padding = "0";
  iframe.style.zIndex = "-1";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(buildProductLabelHtml(data, svgBarcodeHtml));
  doc.close();

  const doPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch (e) {
      console.error("Label print error:", e);
    }
  };

  setTimeout(doPrint, 100);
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
    left = String(left || "");
    right = String(right || "");
    const space = width - left.length - right.length;
    if (space >= 1) {
      return left + " ".repeat(space) + right + "\n";
    }
    return left + "\n" + " ".repeat(Math.max(0, width - right.length)) + right + "\n";
  }

  function center(text: string): string {
    text = String(text || "").trim();
    if (text.length >= width) return text + "\n";
    const pad = Math.floor((width - text.length) / 2);
    return " ".repeat(pad) + text + "\n";
  }

  const ESC = "\x1b";
  const GS = "\x1d";

  let buf = "";
  // 1. Inisialisasi printer ESC @
  buf += ESC + "@";
  // Set character code table ke PC437 (Standar)
  buf += ESC + "t\x00";
  // Reset line spacing ke standar 1/6 inci
  buf += ESC + "2";

  // 2. Header Toko
  buf += ESC + "a\x01"; // Align Center
  buf += ESC + "E\x01"; // Bold On
  buf += GS + "!\x11"; // Double Height & Width
  buf += (d.storeName || "Septy Softlens") + "\n";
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
    buf += (it.name || "Produk") + "\n";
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
  buf += (d.footer || "Terima kasih telah berbelanja di Septy Softlens!") + "\n";
  buf += "Barang yang sudah dibeli tidak\ndapat ditukar/dikembalikan.\n";

  // 7. Feed 3-4 baris kertas agar melewati pisau sobek manual, lalu reset printer
  buf += "\n\n\n\n";
  buf += ESC + "@";

  return new TextEncoder().encode(buf);
}

let cachedBtDevice: any = null;
let cachedBtCharacteristic: any = null;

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
 * Menggunakan chunk size 20 bytes (BLE MTU standard) dan jeda 20ms agar buffer printer tidak overflow.
 */
export async function printReceiptViaBluetooth(
  d: ReceiptData,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string }> {
  try {
    const char = await getOrConnectBtCharacteristic();
    const data = buildReceiptEscPos(d, paper);

    // Kirim data dalam potongan chunk 20-byte (BLE ATT standard payload) dengan jeda 20ms
    const CHUNK_SIZE = 20;
    for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
      const chunk = data.slice(offset, offset + CHUNK_SIZE);
      if (char.writeValueWithoutResponse) {
        await char.writeValueWithoutResponse(chunk);
      } else {
        await char.writeValue(chunk);
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    return { success: true, message: "Struk berhasil dicetak ke Printer Bluetooth!" };
  } catch (err: any) {
    if (err.name === "NotFoundError") {
      return { success: false, message: "Pemilihan printer Bluetooth dibatalkan." };
    }
    cachedBtCharacteristic = null;
    return { success: false, message: err.message || "Gagal mencetak struk ke printer Bluetooth." };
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
 * Mengirim byte perintah ESC/POS langsung lewat kabel USB tanpa melewati jendela dialog cetak Chrome
 * dan bebas dari masalah ukuran kertas 3.276 mm di komputer baru.
 */
export async function printReceiptViaWebSerial(
  d: ReceiptData,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string }> {
  const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
  if (!nav || !nav.serial) {
    return {
      success: false,
      message: "Browser ini belum mendukung Web Serial. Harap gunakan Google Chrome atau Microsoft Edge versi terbaru.",
    };
  }

  try {
    const port = await nav.serial.requestPort();
    await port.open({ baudRate: 9600 });
    const writer = port.writable.getWriter();
    const data = buildReceiptEscPos(d, paper);
    await writer.write(data);
    writer.releaseLock();
    await port.close();

    return { success: true, message: "Struk berhasil dicetak langsung via USB Serial!" };
  } catch (err: any) {
    if (err.name === "NotFoundError") {
      return { success: false, message: "Pemilihan perangkat USB dibatalkan." };
    }
    return { success: false, message: err.message || "Gagal mencetak via USB Serial." };
  }
}
