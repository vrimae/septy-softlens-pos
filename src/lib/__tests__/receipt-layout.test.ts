import test from "node:test";
import assert from "node:assert/strict";
import {
  CHAR_WIDTH,
  center,
  divider,
  formatReceiptText,
  getCharWidth,
  itemLine,
  leftRight,
  money,
  renderReceiptEscPos,
  renderReceiptHtml,
  wrap,
} from "../receipt-layout.ts";
import type { ReceiptDocument } from "../receipt-layout.ts";

test("money formats Indonesian thousands with dots without truncation", () => {
  assert.equal(money(33000), "33.000");
  assert.equal(money(1250000), "1.250.000");
  assert.equal(money(0), "0");
  assert.equal(money(-15000), "-15.000");
});

test("wrap breaks long text on word boundaries without mid-word cutting", () => {
  const lines = wrap("Eyelash Bling Bling Girl Besar Premium Hitam", 20);
  assert.ok(lines.every((l) => l.length <= 20));
  assert.deepEqual(lines, [
    "Eyelash Bling Bling",
    "Girl Besar Premium",
    "Hitam",
  ]);
});

test("center and divider always match CHAR_WIDTH", () => {
  assert.equal(CHAR_WIDTH, 32);
  assert.equal(getCharWidth(80), 48);
  assert.equal(divider().length, 32);
  assert.equal(divider(), "--------------------------------");
  const centered = center("Septy POS");
  assert.equal(centered.length, 1);
  assert.equal(centered[0].length, 32);
  assert.equal(centered[0].trim(), "Septy POS");
});

test("leftRight preserves full right-column digits even when label is very long", () => {
  const normal = leftRight("Subtotal", "33.000");
  assert.equal(normal.length, 1);
  assert.equal(normal[0].length, 32);
  assert.ok(normal[0].endsWith("33.000"));

  const wrapped = leftRight("Potongan Member Gold Eksklusif Banget", "1.250.000");
  assert.ok(wrapped.length >= 2);
  assert.ok(wrapped.every((l) => l.length === 32));
  assert.ok(wrapped[wrapped.length - 1].endsWith("1.250.000"));
});

test("itemLine separates long product name and aligns qty x harga with subtotal", () => {
  const lines = itemLine("Softlens X2 Sanso Pearl Gray 14.5mm", 2, 45000, 90000);
  assert.ok(lines.length >= 3);
  assert.ok(lines.every((l) => l.length === 32));
  assert.match(lines[lines.length - 1], /^2 x 45\.000\s+90\.000$/);
});

const sampleDocs: Record<string, ReceiptDocument> = {
  sale: {
    kind: "sale",
    storeName: "Septy POS",
    address: "Jl. Raya Darmo Permai, Surabaya",
    phone: "081234567890",
    branchName: "Pusat",
    invoice: "INV-261221-1048",
    date: "21/12/2026, 13.00.15",
    cashier: "Vina",
    customer: "Ayu (VIP)",
    items: [
      { name: "Eyelash Bling Bling Girl Besar", qty: 1, price: 20000 },
      { name: "Sol-B Cairan Softlens 60ml", qty: 2, price: 13000 },
    ],
    subtotal: 46000,
    memberDiscount: 5000,
    discount: 0,
    total: 41000,
    paymentMethodLabel: "TUNAI",
    payments: [{ label: "TUNAI", amount: 50000 }],
    amountPaid: 50000,
    change: 9000,
    pointsEarned: 4,
  },
  return: {
    kind: "return",
    storeName: "Septy POS",
    address: "Jl. Raya Darmo Permai, Surabaya",
    branchName: "Pusat",
    returnNumber: "RTN-261221-01",
    originalInvoice: "INV-261221-1048",
    date: "21/12/2026, 14.10.00",
    cashier: "Nabila",
    customer: "Sinta",
    reason: "Tukar Minus -2.50 ke -2.75",
    items: [{ name: "Softlens Adelio Gray", qty: 1, price: 40000 }],
    totalRefund: 40000,
    refundMethod: "Tunai",
  },
  purchase: {
    kind: "purchase",
    storeName: "Septy POS",
    branchName: "Pusat",
    poNumber: "PO-20261221-003",
    date: "21/12/2026, 09.30.00",
    supplierName: "PT Optik Prima Nusantara",
    staffName: "Admin Gudang",
    paymentStatus: "LUNAS (Transfer Bank)",
    items: [{ name: "Cairan X2 60ml Box", qty: 20, price: 15000 }],
    totalAmount: 300000,
  },
  shift_closing: {
    kind: "shift_closing",
    storeName: "Septy POS",
    branchName: "Pusat",
    closingId: "SHF-2112",
    date: "21/12/2026, 21.00.00",
    cashier: "Nabila",
    systemCash: 1250000,
    actualCash: 1250000,
    difference: 0,
    status: "PAS",
    notes: "Tutup shift harian kasir",
  },
  test: {
    kind: "test",
    storeName: "Septy POS",
    address: "Jl. Raya Sedati No. 12",
    phone: "081234567890",
    branchName: "Pusat",
    date: "21/12/2026, 15.00.00",
    cashier: "Kasir",
    printerModel: "PUTIANPOS / 58mm",
  },
};

test("all 5 receipt types stay strictly within CHAR_WIDTH for 58mm and 80mm text preview & ESC/POS", () => {
  for (const [name, doc] of Object.entries(sampleDocs)) {
    const txt58 = formatReceiptText(doc, 58);
    const lines58 = txt58.split("\n");
    assert.ok(lines58.length >= 8, `${name} 58mm must render non-empty receipt`);
    assert.ok(lines58.every((l) => l.length === 32), `${name} 58mm line must be strictly 32 chars`);

    const txt80 = formatReceiptText(doc, 80);
    assert.ok(txt80.split("\n").every((l) => l.length === 48), `${name} 80mm line must be strictly 48 chars`);

    const esc = Buffer.from(renderReceiptEscPos(doc, 58, { cut: false })).toString("latin1");
    assert.ok(esc.startsWith("\x1b@"), `${name} ESC/POS must start with ESC @`);
    assert.ok(esc.includes("\x1b2"), `${name} ESC/POS must set default line spacing ESC 2`);
    assert.ok(esc.includes("\n\n\n\n"), `${name} ESC/POS must include 4 blank feed lines`);
    assert.ok(!esc.includes("\x1dV"), `${name} 58mm must not emit GS V without cut:true`);

    const html58 = renderReceiptHtml(doc, 58);
    assert.match(html58, /size:\s*58mm\s+auto/);
    assert.match(html58, /width:\s*48mm\s*!important/);
    assert.match(html58, /font-size:\s*11px\s*!important/);
    assert.match(html58, /line-height:\s*14px\s*!important/);
    assert.match(html58, /break-inside:\s*avoid\s*!important/);
    assert.match(html58, /white-space:\s*pre\s*!important/);
  }
});
