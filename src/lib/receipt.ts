// ==============================================================================
// ADAPTER CETAK & HARDWARE THERMAL (DELEGASI PENUH KE src/lib/receipt-layout.ts)
// Mengelola transport cetak: Browser Print Portal (window.print), Web Bluetooth,
// Web Serial (USB/COM), Windows Raw USB Bridge, serta cetak stiker label produk.
// ==============================================================================

import {
  buildReceiptScopedCss,
  calculateReceiptHeightMmForLines,
  formatReceiptText,
  renderReceiptBodyHtml,
  renderReceiptEscPos,
  renderReceiptHtml,
  renderReceiptLines,
} from "./receipt-layout.ts";
import type {
  PaperWidth,
  ReceiptDocument,
  SaleReceiptData,
} from "./receipt-layout.ts";

export type { PaperWidth, ReceiptDocument, SaleReceiptData } from "./receipt-layout.ts";
export type ReceiptData = SaleReceiptData;
export {
  CHAR_WIDTH,
  PAPER_CHAR_WIDTH,
  center,
  divider,
  formatReceiptText,
  getCharWidth,
  itemLine,
  leftRight,
  money,
  renderReceiptLines,
  wrap,
} from "./receipt-layout.ts";

export function calculateReceiptHeightMm(d: ReceiptDocument, paper: PaperWidth = 58): number {
  const lines = renderReceiptLines(d, paper);
  return calculateReceiptHeightMmForLines(lines.length, paper);
}

export function buildReceiptHtml(d: ReceiptDocument, paper: PaperWidth = 58): string {
  return renderReceiptHtml(d, paper);
}

export function buildReceiptEscPos(
  d: ReceiptDocument,
  paper: PaperWidth = 58,
  options?: { cut?: boolean }
): Uint8Array {
  return renderReceiptEscPos(d, paper, options);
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
        overflow: visible !important;
        background: #ffffff !important;
        color: #000000 !important;
        box-shadow: none !important;
        filter: none !important;
        transform: none !important;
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

/**
 * Mencetak segala jenis dokumen struk (penjualan, retur, pembelian, tutup kas, uji cetak)
 * lewat portal print sinkron pada window utama (window.print).
 */
export function printDocument(doc: ReceiptDocument, paper: PaperWidth = 58) {
  if (isReceiptPrintLocked) return;
  isReceiptPrintLocked = true;

  const heightMm = calculateReceiptHeightMm(doc, paper);
  const cleanup = mountTopLevelPrintPortal(
    buildReceiptScopedCss(paper, heightMm, "#septy-print-portal"),
    renderReceiptBodyHtml(doc, paper),
    () => {
      isReceiptPrintLocked = false;
    }
  );

  try {
    window.focus();
    window.print();
  } catch (e) {
    console.error("Print error:", e);
    cleanup();
  } finally {
    setTimeout(() => {
      isReceiptPrintLocked = false;
    }, 2500);
  }
}

export function printReceipt(d: ReceiptDocument, paper: PaperWidth = 58) {
  printDocument(d, paper);
}

// ==============================================================================
// CETAK LABEL BARCODE PRODUK (STIKER LABEL 33x15 / 40x30 / 58x42)
// ==============================================================================

const escLabel = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const rpLabel = (n: number) => Number(n || 0).toLocaleString("id-ID");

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
              <div class="name-33">${escLabel(data.name)}</div>
              <div class="price-33">Rp ${rpLabel(data.price)}</div>
              <div class="code-33">${escLabel(data.code)}</div>
            </div>
          </div>
        </div>`;
      }
      if (codeFormat === "code") {
        return `<div class="label-page label-33x15">
          <div class="col-code-33">
            <div class="name-33-single">${escLabel(data.name)}</div>
            <div class="code-price-row-33">
              <span class="code-pill-33">${escLabel(data.code)}</span>
              <span class="price-33">Rp ${rpLabel(data.price)}</span>
            </div>
          </div>
        </div>`;
      }
      return `<div class="label-page label-33x15">
        <div class="col-bar-33">
          <div class="top-row-33">
            <span class="name-33-single">${escLabel(data.name)}</span>
            <span class="price-33-sm">Rp ${rpLabel(data.price)}</span>
          </div>
          <div class="bar-box-33">${svgBarcodeHtml}</div>
          <div class="code-33-center">${escLabel(data.code)}</div>
        </div>
      </div>`;
    }

    const codeSection =
      codeFormat === "code"
        ? `<div class="code-box">${escLabel(data.code)}</div>`
        : codeFormat === "qr"
        ? `<div class="qr-wrap">${svgBarcodeHtml}</div><div class="code-caption">${escLabel(data.code)}</div>`
        : `<div class="barcode-wrap">${svgBarcodeHtml}</div>`;

    return `<div class="label-page label-std">
      <div class="store-tag">${escLabel(data.storeName || "Septy Softlens")}</div>
      <div class="divider"></div>
      <div class="prod-name">${escLabel(data.name)}</div>
      <div class="prod-price">Rp ${rpLabel(data.price)}</div>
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
<title>Label ${escLabel(data.code)}</title>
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
// WEB BLUETOOTH ESC/POS (PUTIANPOS RPP02N / 58D-03 / POS-58)
// ==============================================================================

const COMMON_PRINTER_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
  "0000af30-0000-1000-8000-00805f9b34fb",
  "0000ae00-0000-1000-8000-00805f9b34fb",
];

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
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
    } catch {}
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
        } catch {}
      }
    } catch {}
  }

  if (!foundChar) {
    throw new Error("Karakteristik cetak printer tidak ditemukan pada perangkat Bluetooth ini.");
  }

  cachedBtCharacteristic = foundChar;
  return foundChar;
}

export async function printDocumentViaBluetooth(
  doc: ReceiptDocument,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string }> {
  if (isBtPrintLocked) {
    return { success: false, message: "Proses cetak Bluetooth sebelumnya masih berjalan." };
  }
  isBtPrintLocked = true;
  try {
    const char = await getOrConnectBtCharacteristic();
    const data = buildReceiptEscPos(doc, paper, { cut: paper !== 58 });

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

export async function printReceiptViaBluetooth(
  d: ReceiptDocument,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string }> {
  return printDocumentViaBluetooth(d, paper);
}

export function createTestReceiptDocument(paper: PaperWidth = 58): ReceiptDocument {
  return {
    kind: "test",
    storeName: "Septy Softlens",
    address: "Jl. Raya Sedati No. 12",
    phone: "081234567890",
    branchName: "Pusat",
    date: new Date().toLocaleString("id-ID"),
    cashier: "Kasir",
    printerModel: `PUTIANPOS / 58mm (${paper}mm)`,
  };
}

export async function printTestReceiptBluetooth(): Promise<{ success: boolean; message: string }> {
  return printDocumentViaBluetooth(createTestReceiptDocument(58), 58);
}

// ==============================================================================
// WEB SERIAL & WINDOWS RAW USB BRIDGE (ESC/POS)
// ==============================================================================

export async function printReceiptViaWebSerial(
  d: ReceiptDocument,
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
    const data = buildReceiptEscPos(d, paper, { cut: paper !== 58 });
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

export async function printReceiptViaWindowsBridge(
  d: ReceiptDocument,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string }> {
  if (isBridgePrintLocked) {
    return { success: false, message: "Proses cetak Bridge USB sebelumnya masih berjalan." };
  }
  isBridgePrintLocked = true;
  try {
    const data = buildReceiptEscPos(d, paper, { cut: paper !== 58 });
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

export async function printDocumentSmartUsb(
  d: ReceiptDocument,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string; usedBridge?: boolean }> {
  const status = await checkWindowsPrintBridge();
  if (status.active) {
    const res = await printReceiptViaWindowsBridge(d, paper);
    return { ...res, usedBridge: true };
  }
  return printReceiptViaWebSerial(d, paper);
}

export async function printReceiptSmartUsb(
  d: ReceiptDocument,
  paper: PaperWidth = 58
): Promise<{ success: boolean; message: string; usedBridge?: boolean }> {
  return printDocumentSmartUsb(d, paper);
}

export { formatReceiptText as renderReceiptPreviewText };
