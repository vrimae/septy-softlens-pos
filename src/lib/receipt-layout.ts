// ==============================================================================
// RECEIPT LAYOUT ENGINE (SINGLE SOURCE OF TRUTH)
// Modul terpusat untuk seluruh jenis struk thermal (Penjualan, Retur, Pembelian,
// Laporan Tutup Kas / Shift, dan Uji Printer) untuk output Teks Monospace,
// ESC/POS RAW, dan HTML/CSS Cetak Browser.
// ==============================================================================

export type PaperWidth = 58 | 80 | 104;

/**
 * Lebar karakter standar per ukuran kertas (konstanta tunggal).
 * 32 kolom = area cetak aman 58mm (Font A 32 kol / HTML 44mm dalam kepala cetak 48mm).
 * 48 kolom = area cetak aman 80mm.
 * 58 kolom = area cetak aman 104mm.
 */
export const CHAR_WIDTH = 32;

export const PAPER_CHAR_WIDTH: Record<PaperWidth, number> = {
  58: CHAR_WIDTH,
  80: 48,
  104: 58,
};

export function getCharWidth(paper: PaperWidth = 58): number {
  return PAPER_CHAR_WIDTH[paper] ?? CHAR_WIDTH;
}

// ==============================================================================
// TIPE DATA SEMUA JENIS STRUK
// ==============================================================================

export type SaleReceiptItem = {
  name: string;
  qty: number;
  price: number;
  regularPrice?: number;
};

export type SaleReceiptData = {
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
  items: SaleReceiptItem[];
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

export type ReturnReceiptData = {
  kind: "return";
  storeName: string;
  address?: string;
  phone?: string;
  branchName?: string;
  returnNumber: string;
  originalInvoice: string;
  date: string;
  cashier?: string;
  customer?: string;
  reason?: string;
  items: { name: string; qty: number; price: number }[];
  totalRefund: number;
  refundMethod?: string;
  footer?: string;
};

export type PurchaseReceiptData = {
  kind: "purchase";
  storeName: string;
  address?: string;
  phone?: string;
  branchName?: string;
  poNumber: string;
  date: string;
  supplierName: string;
  staffName?: string;
  items: { name: string; qty: number; price: number }[];
  totalAmount: number;
  paymentStatus?: string;
  notes?: string;
};

export type ShiftClosingReceiptData = {
  kind: "shift_closing";
  storeName: string;
  address?: string;
  phone?: string;
  branchName?: string;
  closingId?: string;
  date: string;
  cashier?: string;
  systemCash: number;
  actualCash: number;
  difference: number;
  status: "PAS" | "LEBIH" | "KURANG";
  notes?: string;
};

export type TestReceiptData = {
  kind: "test";
  storeName: string;
  address?: string;
  phone?: string;
  branchName?: string;
  date: string;
  cashier?: string;
  printerModel?: string;
};

export type ReceiptDocument =
  | ({ kind?: "sale" } & SaleReceiptData)
  | ReturnReceiptData
  | PurchaseReceiptData
  | ShiftClosingReceiptData
  | TestReceiptData;

export type RenderedLine = {
  text: string;
  bold?: boolean;
  align?: "left" | "center";
  role?: "title" | "total" | "normal";
};

// ==============================================================================
// HELPER LAYOUT MONOSPACE TERPUSAT
// ==============================================================================

/** Normalisasi teks menjadi ASCII bersih agar lebar karakter 1:1 di ESC/POS & monospace. */
export function sanitizeReceiptText(input: string): string {
  return String(input ?? "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00D7/g, "x")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Format nominal ribuan Indonesia dengan titik, misalnya 33000 -> "33.000". */
export function money(angka: number): string {
  const val = Math.round(Number(angka) || 0);
  const absStr = String(Math.abs(val)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return val < 0 ? `-${absStr}` : absStr;
}

/** Memecah teks panjang menjadi beberapa baris tanpa memotong kata (kecuali kata > width). */
export function wrap(text: string, width = CHAR_WIDTH): string[] {
  const w = Math.max(8, Math.floor(width));
  const clean = sanitizeReceiptText(text);
  if (!clean) return [];
  if (clean.length <= w) return [clean];

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      if (word.length <= w) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += w) {
          const part = word.slice(i, i + w);
          if (part.length === w) lines.push(part);
          else current = part;
        }
      }
    } else if (current.length + 1 + word.length <= w) {
      current += " " + word;
    } else {
      lines.push(current);
      if (word.length <= w) {
        current = word;
      } else {
        current = "";
        for (let i = 0; i < word.length; i += w) {
          const part = word.slice(i, i + w);
          if (part.length === w) lines.push(part);
          else current = part;
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Meratakan teks di tengah sepanjang CHAR_WIDTH (mendukung wrap multi-baris). */
export function center(text: string, width = CHAR_WIDTH): string[] {
  const w = Math.max(8, Math.floor(width));
  const wrapped = wrap(text, w);
  if (wrapped.length === 0) return [];
  return wrapped.map((line) => {
    const padLeft = Math.floor((w - line.length) / 2);
    const padRight = Math.max(0, w - padLeft - line.length);
    return " ".repeat(Math.max(0, padLeft)) + line + " ".repeat(padRight);
  });
}

/**
 * Label rata kiri dan nilai rata kanan dengan panjang baris tepat = CHAR_WIDTH.
 * Jika label terlalu panjang, label di-wrap ke baris sebelumnya agar nilai kanan tetap utuh 100%.
 */
export function leftRight(left: string, right: string, width = CHAR_WIDTH): string[] {
  const w = Math.max(8, Math.floor(width));
  const cleanLeft = sanitizeReceiptText(left);
  const cleanRight = sanitizeReceiptText(right);

  // Pastikan nilai kanan tidak pernah terpotong
  if (cleanRight.length >= w) {
    return cleanLeft ? [...wrap(cleanLeft, w), cleanRight] : [cleanRight];
  }

  if (cleanLeft.length + 1 + cleanRight.length <= w) {
    const spaces = w - cleanLeft.length - cleanRight.length;
    return [cleanLeft + " ".repeat(spaces) + cleanRight];
  }

  const wrappedLeft = wrap(cleanLeft, w);
  if (wrappedLeft.length === 0) {
    return [" ".repeat(w - cleanRight.length) + cleanRight];
  }

  const head = wrappedLeft.slice(0, -1);
  const tail = wrappedLeft[wrappedLeft.length - 1];
  if (tail.length + 1 + cleanRight.length <= w) {
    const spaces = w - tail.length - cleanRight.length;
    return [...head.map((l) => l.padEnd(w, " ")), tail + " ".repeat(spaces) + cleanRight];
  }

  return [...wrappedLeft.map((l) => l.padEnd(w, " ")), " ".repeat(w - cleanRight.length) + cleanRight];
}

/**
 * Format 1 item transaksi: nama barang di baris sendiri (wrap bila panjang),
 * diikuti baris berikut "qty x harga" di kiri dan subtotal di kanan.
 */
export function itemLine(
  nama: string,
  qty: number,
  harga: number,
  subtotal: number,
  width = CHAR_WIDTH
): string[] {
  const w = Math.max(8, Math.floor(width));
  const nameLines = wrap(nama || "Produk", w).map((l) => l.padEnd(w, " "));
  const detailLines = leftRight(`${qty} x ${money(harga)}`, money(subtotal), w);
  return [...nameLines, ...detailLines];
}

/** Garis pemisah ASCII sepanjang CHAR_WIDTH. */
export function divider(width = CHAR_WIDTH, ch = "-"): string {
  const w = Math.max(8, Math.floor(width));
  return (ch || "-").slice(0, 1).repeat(w);
}

// ==============================================================================
// RENDERER BARIS TERSTRUKTUR UNTUK SEMUA JENIS STRUK
// ==============================================================================

function renderHeaderLines(
  opts: { storeName: string; address?: string; phone?: string; branchName?: string },
  w: number
): RenderedLine[] {
  const out: RenderedLine[] = [];
  for (const l of center(opts.storeName || "Septy Softlens", w)) {
    out.push({ text: l, bold: true, align: "center", role: "title" });
  }
  if (opts.address) {
    for (const l of center(opts.address, w)) out.push({ text: l, align: "center" });
  }
  if (opts.phone) {
    for (const l of center(`Telp/WA: ${opts.phone}`, w)) out.push({ text: l, align: "center" });
  }
  if (opts.branchName) {
    for (const l of center(`Cabang: ${opts.branchName}`, w)) out.push({ text: l, align: "center" });
  }
  out.push({ text: divider(w) });
  return out;
}

function pushLeftRight(out: RenderedLine[], l: string, r: string, w: number, opts?: { bold?: boolean; role?: RenderedLine["role"] }) {
  for (const line of leftRight(l, r, w)) {
    out.push({ text: line, bold: opts?.bold, role: opts?.role });
  }
}

export function renderReceiptLines(doc: ReceiptDocument, paper: PaperWidth = 58): RenderedLine[] {
  const w = getCharWidth(paper);
  const out: RenderedLine[] = [];

  if (doc.kind === "return") {
    out.push(...renderHeaderLines(doc, w));
    for (const l of center("STRUK RETUR PENJUALAN", w)) {
      out.push({ text: l, bold: true, align: "center", role: "title" });
    }
    out.push({ text: divider(w) });
    pushLeftRight(out, "No. Retur", doc.returnNumber, w);
    pushLeftRight(out, "No. Struk", doc.originalInvoice, w);
    pushLeftRight(out, "Tanggal", doc.date, w);
    if (doc.cashier) pushLeftRight(out, "Petugas", doc.cashier, w);
    pushLeftRight(out, "Pelanggan", doc.customer || "Umum", w);
    out.push({ text: divider(w) });
    for (const it of doc.items || []) {
      for (const l of itemLine(it.name, it.qty, it.price, it.qty * it.price, w)) {
        out.push({ text: l });
      }
    }
    out.push({ text: divider(w) });
    pushLeftRight(out, "TOTAL REFUND", money(doc.totalRefund), w, { bold: true, role: "total" });
    if (doc.refundMethod) pushLeftRight(out, "Metode", doc.refundMethod, w);
    if (doc.reason) {
      out.push({ text: divider(w) });
      for (const l of wrap(`Alasan: ${doc.reason}`, w)) out.push({ text: l.padEnd(w, " ") });
    }
    out.push({ text: divider(w) });
    for (const l of center(doc.footer || "Barang retur telah diverifikasi.", w)) {
      out.push({ text: l, align: "center" });
    }
    return out;
  }

  if (doc.kind === "purchase") {
    out.push(...renderHeaderLines(doc, w));
    for (const l of center("BUKTI PEMBELIAN (PO)", w)) {
      out.push({ text: l, bold: true, align: "center", role: "title" });
    }
    out.push({ text: divider(w) });
    pushLeftRight(out, "No. PO", doc.poNumber, w);
    pushLeftRight(out, "Tanggal", doc.date, w);
    pushLeftRight(out, "Supplier", doc.supplierName, w);
    if (doc.staffName) pushLeftRight(out, "Petugas", doc.staffName, w);
    if (doc.paymentStatus) pushLeftRight(out, "Status", doc.paymentStatus, w);
    out.push({ text: divider(w) });
    for (const it of doc.items || []) {
      for (const l of itemLine(it.name, it.qty, it.price, it.qty * it.price, w)) {
        out.push({ text: l });
      }
    }
    out.push({ text: divider(w) });
    pushLeftRight(out, "TOTAL BELI", money(doc.totalAmount), w, { bold: true, role: "total" });
    if (doc.notes) {
      out.push({ text: divider(w) });
      for (const l of wrap(`Catatan: ${doc.notes}`, w)) out.push({ text: l.padEnd(w, " ") });
    }
    out.push({ text: divider(w) });
    for (const l of center("Dokumen Internal Gudang", w)) {
      out.push({ text: l, align: "center" });
    }
    return out;
  }

  if (doc.kind === "shift_closing") {
    out.push(...renderHeaderLines(doc, w));
    for (const l of center("LAPORAN TUTUP KAS", w)) {
      out.push({ text: l, bold: true, align: "center", role: "title" });
    }
    out.push({ text: divider(w) });
    if (doc.closingId) pushLeftRight(out, "No. Shift", doc.closingId, w);
    pushLeftRight(out, "Waktu", doc.date, w);
    if (doc.cashier) pushLeftRight(out, "Kasir", doc.cashier, w);
    out.push({ text: divider(w) });
    pushLeftRight(out, "Kas Sistem", money(doc.systemCash), w);
    pushLeftRight(out, "Kas Fisik", money(doc.actualCash), w);
    pushLeftRight(out, "Selisih", money(doc.difference), w);
    out.push({ text: divider(w) });
    pushLeftRight(out, "STATUS SHIFT", doc.status, w, { bold: true, role: "total" });
    if (doc.notes) {
      out.push({ text: divider(w) });
      for (const l of wrap(`Catatan: ${doc.notes}`, w)) out.push({ text: l.padEnd(w, " ") });
    }
    out.push({ text: divider(w) });
    for (const l of center("Rekonsiliasi Shift Kasir", w)) {
      out.push({ text: l, align: "center" });
    }
    return out;
  }

  if (doc.kind === "test") {
    out.push(...renderHeaderLines(doc, w));
    for (const l of center("TES CETAK PRINTER", w)) {
      out.push({ text: l, bold: true, align: "center", role: "title" });
    }
    out.push({ text: divider(w) });
    pushLeftRight(out, "Tanggal", doc.date, w);
    if (doc.cashier) pushLeftRight(out, "Kasir", doc.cashier, w);
    pushLeftRight(out, "Lebar", `${paper}mm (${w} kol)`, w);
    if (doc.printerModel) pushLeftRight(out, "Printer", doc.printerModel, w);
    out.push({ text: divider(w) });
    for (const l of itemLine("Uji Baris Item Thermal", 1, 33000, 33000, w)) {
      out.push({ text: l });
    }
    out.push({ text: divider(w) });
    pushLeftRight(out, "TOTAL", money(33000), w, { bold: true, role: "total" });
    out.push({ text: divider(w) });
    for (const l of center("Koneksi Berhasil! Printer Siap.", w)) {
      out.push({ text: l, align: "center" });
    }
    return out;
  }

  // Default: Struk Penjualan ("sale")
  out.push(...renderHeaderLines(doc, w));
  pushLeftRight(out, "No. Struk", doc.invoice, w);
  pushLeftRight(out, "Tanggal", doc.date, w);
  if (doc.cashier) pushLeftRight(out, "Kasir", doc.cashier, w);
  const custLabel = doc.customer
    ? `${doc.customer}${doc.customerLevel && doc.customerLevel !== "REGULER" ? ` (${doc.customerLevel})` : ""}`
    : "Umum";
  pushLeftRight(out, "Pelanggan", custLabel, w);
  pushLeftRight(
    out,
    "Metode",
    doc.paymentMethodLabel || (doc.payments || []).map((p) => p.label).join(" + ") || "Tunai",
    w
  );
  out.push({ text: divider(w) });

  for (const it of doc.items || []) {
    for (const l of itemLine(it.name, it.qty, it.price, it.qty * it.price, w)) {
      out.push({ text: l });
    }
  }
  out.push({ text: divider(w) });

  pushLeftRight(out, "Subtotal", money(doc.subtotal), w);
  if ((doc.memberDiscount || 0) > 0) {
    const potLabel = `Pot. Member${doc.customerLevel ? ` (${doc.customerLevel})` : ""}`;
    pushLeftRight(out, potLabel, `- ${money(doc.memberDiscount || 0)}`, w);
  }
  if ((doc.discount || 0) > 0) {
    pushLeftRight(out, "Diskon", `- ${money(doc.discount)}`, w);
  }
  pushLeftRight(out, "TOTAL", money(doc.total), w, { bold: true, role: "total" });
  out.push({ text: divider(w) });

  for (const p of doc.payments || []) {
    pushLeftRight(out, p.label, money(p.amount), w);
  }
  const paidAmt = doc.amountPaid ?? (doc.payments || []).reduce((acc, p) => acc + Number(p.amount || 0), 0);
  pushLeftRight(out, "Uang Diterima", money(paidAmt), w);
  pushLeftRight(out, "Kembalian", money(doc.change), w);
  if ((doc.pointsEarned || 0) > 0) {
    pushLeftRight(out, "Poin Didapat", `+${doc.pointsEarned} Poin`, w);
  }
  out.push({ text: divider(w) });

  for (const l of center(doc.footer || "Terima kasih telah berbelanja di Septy Softlens!", w)) {
    out.push({ text: l, align: "center" });
  }
  for (const l of center("Barang yang sudah dibeli tidak dapat ditukar/dikembalikan.", w)) {
    out.push({ text: l, align: "center" });
  }
  return out;
}

// ==============================================================================
// OUTPUT 1: TEKS MONOSPACE PREVIEW
// ==============================================================================

export function formatReceiptText(doc: ReceiptDocument, paper: PaperWidth = 58): string {
  return renderReceiptLines(doc, paper)
    .map((l) => l.text)
    .join("\n");
}

// ==============================================================================
// OUTPUT 2: BYTES ESC/POS MURNI
// ==============================================================================

export function renderReceiptEscPos(
  doc: ReceiptDocument,
  paper: PaperWidth = 58,
  options?: { cut?: boolean }
): Uint8Array {
  const ESC = "\x1b";
  const GS = "\x1d";
  const lines = renderReceiptLines(doc, paper);

  let buf = "";
  buf += ESC + "@";      // Reset printer
  buf += ESC + "t\x00";  // Codepage PC437 standar
  buf += ESC + "2";      // Line spacing default 1/6 inch

  let boldActive = false;
  let dblHeightActive = false;

  for (const line of lines) {
    // Bold HANYA untuk judul & TOTAL (sesuai panduan kestabilan head thermal)
    const wantBold = Boolean(line.bold && (line.role === "title" || line.role === "total"));
    const wantDbl = line.role === "title";

    if (wantDbl !== dblHeightActive) {
      buf += wantDbl ? GS + "!\x01" : GS + "!\x00";
      dblHeightActive = wantDbl;
    }
    if (wantBold !== boldActive) {
      buf += wantBold ? ESC + "E\x01" : ESC + "E\x00";
      boldActive = wantBold;
    }

    // Karena teks sudah diformat tepat CHAR_WIDTH dengan padding spasi, cetak rata kiri
    buf += sanitizeReceiptTextKeepSpaces(line.text) + "\n";
  }

  if (dblHeightActive) buf += GS + "!\x00";
  if (boldActive) buf += ESC + "E\x00";

  // 4 baris kosong agar struk melewati pisau sobek manual
  buf += "\n\n\n\n";

  // Opsi cut: hanya aktif jika diminta secara eksplisit (mis. printer 80mm dengan auto-cutter).
  // Printer 58mm portabel tanpa cutter (RPP02N/YICHIP POS58) tidak boleh diberi GS V.
  if (options?.cut) {
    buf += GS + "V\x00";
  }
  buf += ESC + "@";

  const bytes = new Uint8Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    bytes[i] = buf.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function sanitizeReceiptTextKeepSpaces(line: string): string {
  return String(line ?? "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00D7/g, "x")
    .replace(/[^\x20-\x7E]/g, " ");
}

// ==============================================================================
// OUTPUT 3: HTML & CSS PRINT PORTAL / IFRAME PREVIEW (SERAGAM UNTUK SEMUA STRUK)
// ==============================================================================

const escHtml = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function calculateReceiptHeightMmForLines(lineCount: number, paper: PaperWidth = 58): number {
  const lineMm = paper === 58 ? 3.8 : 4.2;
  return Math.max(70, Math.ceil(lineCount * lineMm + 16));
}

function renderHtmlFromStructuredBlocks(doc: ReceiptDocument, paper: PaperWidth): string {
  const htmlDivLen = paper === 58 ? 26 : paper === 80 ? 40 : 48;
  const htmlDiv = "-".repeat(htmlDivLen);

  const mkRow = (left: string, right: string, extraCls = "") =>
    `<div class="r-row${extraCls ? " " + extraCls : ""}"><span class="r-l">${escHtml(sanitizeReceiptText(left))}</span><span class="r-r">${escHtml(sanitizeReceiptText(right))}</span></div>`;

  const mkCenter = (text: string, isTitle = false) =>
    `<div class="r-line r-center${isTitle ? " r-title" : ""}">${escHtml(sanitizeReceiptText(text))}</div>`;

  const mkWrap = (text: string) =>
    `<div class="r-line r-wrap">${escHtml(sanitizeReceiptText(text))}</div>`;

  const mkDiv = () => `<div class="r-line r-div">${htmlDiv}</div>`;
  const mkBlank = () => `<div class="r-line r-spacer">&nbsp;</div>`;

  const parts: string[] = [];

  // Header toko seragam untuk semua jenis struk
  const pushStoreHeader = (storeName: string, address?: string, phone?: string, branchName?: string) => {
    parts.push(mkCenter(storeName || "Septy Softlens", true));
    if (address) parts.push(mkCenter(address));
    if (phone) parts.push(mkCenter(`Telp/WA: ${phone}`));
    if (branchName) parts.push(mkCenter(`Cabang: ${branchName}`));
    parts.push(mkDiv());
  };

  if (doc.kind === "return") {
    pushStoreHeader(doc.storeName, doc.address, doc.phone, doc.branchName);
    parts.push(mkCenter("STRUK RETUR PENJUALAN", true));
    parts.push(mkDiv());
    parts.push(mkRow("No. Retur", doc.returnNumber));
    parts.push(mkRow("No. Struk", doc.originalInvoice));
    parts.push(mkRow("Tanggal", doc.date));
    if (doc.cashier) parts.push(mkRow("Petugas", doc.cashier));
    parts.push(mkRow("Pelanggan", doc.customer || "Umum"));
    parts.push(mkDiv());
    for (const it of doc.items || []) {
      parts.push(`<div class="r-block">${mkWrap(it.name || "Produk")}${mkRow(`${it.qty} x ${money(it.price)}`, money(it.qty * it.price))}</div>`);
    }
    parts.push(mkDiv());
    parts.push(mkRow("TOTAL REFUND", money(doc.totalRefund), "r-total"));
    if (doc.refundMethod) parts.push(mkRow("Metode", doc.refundMethod));
    if (doc.reason) {
      parts.push(mkDiv());
      parts.push(mkWrap(`Alasan: ${doc.reason}`));
    }
    parts.push(mkDiv());
    parts.push(mkCenter(doc.footer || "Barang retur telah diverifikasi."));
  } else if (doc.kind === "purchase") {
    pushStoreHeader(doc.storeName, doc.address, doc.phone, doc.branchName);
    parts.push(mkCenter("BUKTI PEMBELIAN (PO)", true));
    parts.push(mkDiv());
    parts.push(mkRow("No. PO", doc.poNumber));
    parts.push(mkRow("Tanggal", doc.date));
    parts.push(mkRow("Supplier", doc.supplierName));
    if (doc.staffName) parts.push(mkRow("Petugas", doc.staffName));
    if (doc.paymentStatus) parts.push(mkRow("Status", doc.paymentStatus));
    parts.push(mkDiv());
    for (const it of doc.items || []) {
      parts.push(`<div class="r-block">${mkWrap(it.name || "Produk")}${mkRow(`${it.qty} x ${money(it.price)}`, money(it.qty * it.price))}</div>`);
    }
    parts.push(mkDiv());
    parts.push(mkRow("TOTAL BELI", money(doc.totalAmount), "r-total"));
    if (doc.notes) {
      parts.push(mkDiv());
      parts.push(mkWrap(`Catatan: ${doc.notes}`));
    }
    parts.push(mkDiv());
    parts.push(mkCenter("Dokumen Internal Gudang"));
  } else if (doc.kind === "shift_closing") {
    pushStoreHeader(doc.storeName, doc.address, doc.phone, doc.branchName);
    parts.push(mkCenter("LAPORAN TUTUP KAS", true));
    parts.push(mkDiv());
    if (doc.closingId) parts.push(mkRow("No. Shift", doc.closingId));
    parts.push(mkRow("Waktu", doc.date));
    if (doc.cashier) parts.push(mkRow("Kasir", doc.cashier));
    parts.push(mkDiv());
    parts.push(mkRow("Kas Sistem", money(doc.systemCash)));
    parts.push(mkRow("Kas Fisik", money(doc.actualCash)));
    parts.push(mkRow("Selisih", money(doc.difference)));
    parts.push(mkDiv());
    parts.push(mkRow("STATUS SHIFT", doc.status, "r-total"));
    if (doc.notes) {
      parts.push(mkDiv());
      parts.push(mkWrap(`Catatan: ${doc.notes}`));
    }
    parts.push(mkDiv());
    parts.push(mkCenter("Rekonsiliasi Shift Kasir"));
  } else if (doc.kind === "test") {
    pushStoreHeader(doc.storeName, doc.address, doc.phone, doc.branchName);
    parts.push(mkCenter("TES CETAK PRINTER", true));
    parts.push(mkDiv());
    parts.push(mkRow("Tanggal", doc.date));
    if (doc.cashier) parts.push(mkRow("Kasir", doc.cashier));
    parts.push(mkRow("Lebar", `${paper}mm (${getCharWidth(paper)} kol)`));
    if (doc.printerModel) parts.push(mkRow("Printer", doc.printerModel));
    parts.push(mkDiv());
    parts.push(`<div class="r-block">${mkWrap("Uji Baris Item Thermal")}${mkRow("1 x 33.000", "33.000")}</div>`);
    parts.push(mkDiv());
    parts.push(mkRow("TOTAL", "33.000", "r-total"));
    parts.push(mkDiv());
    parts.push(mkCenter("Koneksi Berhasil! Printer Siap."));
  } else {
    pushStoreHeader(doc.storeName, doc.address, doc.phone, doc.branchName);
    parts.push(mkRow("No. Struk", doc.invoice));
    parts.push(mkRow("Tanggal", doc.date));
    if (doc.cashier) parts.push(mkRow("Kasir", doc.cashier));
    const custLabel = doc.customer
      ? `${doc.customer}${doc.customerLevel && doc.customerLevel !== "REGULER" ? ` (${doc.customerLevel})` : ""}`
      : "Umum";
    parts.push(mkRow("Pelanggan", custLabel));
    parts.push(
      mkRow(
        "Metode",
        doc.paymentMethodLabel || (doc.payments || []).map((p) => p.label).join(" + ") || "Tunai"
      )
    );
    parts.push(mkDiv());
    for (const it of doc.items || []) {
      parts.push(`<div class="r-block">${mkWrap(it.name || "Produk")}${mkRow(`${it.qty} x ${money(it.price)}`, money(it.qty * it.price))}</div>`);
    }
    parts.push(mkDiv());
    parts.push(mkRow("Subtotal", money(doc.subtotal)));
    if ((doc.memberDiscount || 0) > 0) {
      parts.push(
        mkRow(`Pot. Member${doc.customerLevel ? ` (${doc.customerLevel})` : ""}`, `- ${money(doc.memberDiscount || 0)}`)
      );
    }
    if ((doc.discount || 0) > 0) {
      parts.push(mkRow("Diskon", `- ${money(doc.discount)}`));
    }
    parts.push(mkRow("TOTAL", money(doc.total), "r-total"));
    parts.push(mkDiv());
    for (const p of doc.payments || []) {
      parts.push(mkRow(p.label, money(p.amount)));
    }
    const paidAmt = doc.amountPaid ?? (doc.payments || []).reduce((acc, p) => acc + Number(p.amount || 0), 0);
    parts.push(mkRow("Uang Diterima", money(paidAmt)));
    parts.push(mkRow("Kembalian", money(doc.change)));
    if ((doc.pointsEarned || 0) > 0) {
      parts.push(mkRow("Poin Didapat", `+${doc.pointsEarned} Poin`));
    }
    parts.push(mkDiv());
    parts.push(mkCenter(doc.footer || "Terima kasih telah berbelanja di Septy Softlens!"));
    parts.push(mkCenter("Barang yang sudah dibeli tidak dapat ditukar/dikembalikan."));
  }

  // Ruang kosong secukupnya untuk sobek manual tanpa halaman tambahan
  parts.push(mkBlank(), mkBlank(), mkBlank());

  return `<div class="receipt-wrap">\n${parts.join("\n")}\n</div>`;
}

export function renderReceiptBodyHtml(doc: ReceiptDocument, paper: PaperWidth = 58): string {
  return renderHtmlFromStructuredBlocks(doc, paper);
}

export function buildReceiptScopedCss(paper: PaperWidth, _heightMm: number, scopePrefix = ""): string {
  const bodyWidthMm = paper === 58 ? 48 : paper === 80 ? 72 : 96;
  const p = scopePrefix ? `${scopePrefix} ` : "";

  return `
  @page {
    size: ${paper}mm auto;
    margin: 0 !important;
  }
  ${p}.receipt-wrap {
    width: ${bodyWidthMm}mm !important;
    max-width: ${bodyWidthMm}mm !important;
    margin: 0 auto !important;
    padding: 1mm 0.5mm 0 0.5mm !important;
    font-family: "Courier New", Consolas, monospace !important;
    font-size: 11px !important;
    line-height: 14px !important;
    letter-spacing: 0 !important;
    font-weight: 400 !important;
    color: #000000 !important;
    background: #ffffff !important;
    box-shadow: none !important;
    opacity: 1 !important;
    filter: none !important;
    transform: none !important;
    position: static !important;
    overflow: visible !important;
    -webkit-font-smoothing: none !important;
    text-rendering: optimizeSpeed !important;
    font-kerning: none !important;
  }
  ${p}.receipt-wrap * {
    font-family: "Courier New", Consolas, monospace !important;
    font-size: 11px !important;
    line-height: 14px !important;
    letter-spacing: 0 !important;
    color: #000000 !important;
    background: transparent !important;
    box-shadow: none !important;
    opacity: 1 !important;
    filter: none !important;
    transform: none !important;
    box-sizing: border-box !important;
    margin: 0 !important;
    padding: 0 !important;
    -webkit-font-smoothing: none !important;
    text-rendering: optimizeSpeed !important;
    font-kerning: none !important;
  }
  ${p}.r-line,
  ${p}.r-row,
  ${p}.r-block {
    break-inside: avoid !important;
    page-break-inside: avoid !important;
    overflow: visible !important;
  }
  ${p}.r-line {
    display: block !important;
    font-weight: 400 !important;
  }
  ${p}.r-center {
    text-align: center !important;
    white-space: pre-wrap !important;
    word-break: normal !important;
    overflow-wrap: break-word !important;
  }
  ${p}.r-wrap {
    text-align: left !important;
    white-space: pre-wrap !important;
    word-break: normal !important;
    overflow-wrap: break-word !important;
  }
  ${p}.r-div {
    text-align: center !important;
    white-space: pre !important;
    font-weight: 400 !important;
  }
  ${p}.r-row {
    display: flex !important;
    flex-wrap: wrap !important;
    justify-content: space-between !important;
    align-items: flex-start !important;
    column-gap: 4px !important;
    row-gap: 0 !important;
    width: 100% !important;
    font-weight: 400 !important;
  }
  ${p}.r-row .r-l {
    flex: 0 1 auto !important;
    min-width: 0 !important;
    text-align: left !important;
    white-space: pre-wrap !important;
    word-break: normal !important;
    overflow-wrap: break-word !important;
  }
  ${p}.r-row .r-r {
    flex: 0 0 auto !important;
    margin-left: auto !important;
    text-align: right !important;
    white-space: pre !important;
    font-variant-numeric: tabular-nums !important;
  }
  ${p}.r-title {
    font-weight: 700 !important;
  }
  ${p}.r-total,
  ${p}.r-total * {
    font-weight: 700 !important;
  }`;
}

export function renderReceiptHtml(doc: ReceiptDocument, paper: PaperWidth = 58): string {
  const lines = renderReceiptLines(doc, paper);
  const heightMm = calculateReceiptHeightMmForLines(lines.length, paper);
  const widthMm = paper === 58 ? 48 : paper === 80 ? 72 : 96;
  const titleText =
    doc.kind === "return"
      ? `Retur ${doc.returnNumber}`
      : doc.kind === "purchase"
      ? `PO ${doc.poNumber}`
      : doc.kind === "shift_closing"
      ? `Tutup Kas ${doc.date}`
      : doc.kind === "test"
      ? "Tes Cetak Printer"
      : `Struk ${doc.invoice}`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escHtml(titleText)}</title>
<style id="receipt-page-style">
  @page {
    size: ${paper}mm auto;
    margin: 0 !important;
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
    background: #ffffff !important;
    color: #000000 !important;
    width: ${widthMm}mm !important;
    height: auto !important;
    overflow: visible !important;
    font-family: "Courier New", Consolas, monospace !important;
    font-size: 11px !important;
    line-height: 14px !important;
  }
  ${buildReceiptScopedCss(paper, heightMm, "")}
  @media print {
    html, body {
      visibility: visible !important;
      opacity: 1 !important;
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #000000 !important;
      width: ${widthMm}mm !important;
      overflow: visible !important;
    }
  }
</style>
</head>
<body>
${renderReceiptBodyHtml(doc, paper)}
</body>
</html>`;
}
