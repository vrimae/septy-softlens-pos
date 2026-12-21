"use client";

import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  buildReceiptHtml,
  PaperWidth,
  printDocument,
  printDocumentSmartUsb,
  printDocumentViaBluetooth,
  ReceiptDocument,
} from "@/lib/receipt";
import { ReceiptTextPreview } from "./receipt-text-preview";

type ReceiptPrintDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  document: ReceiptDocument | null;
};

/**
 * Dialog terpusat untuk pratinjau teks monospace, pratinjau HTML cetak,
 * dan pencetakan (Bluetooth / USB Direct / Dialog Chrome) untuk seluruh jenis struk.
 */
export function ReceiptPrintDialog({
  open,
  onOpenChange,
  title = "Preview & Cetak Struk",
  document,
}: ReceiptPrintDialogProps) {
  const [paper, setPaper] = useState<PaperWidth>(58);
  const [viewMode, setViewMode] = useState<"text" | "html">("text");
  const [isPrinting, setIsPrinting] = useState(false);
  const [isBluetoothPrinting, setIsBluetoothPrinting] = useState(false);
  const [isSerialPrinting, setIsSerialPrinting] = useState(false);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("septy_paper") : null;
    if (saved === "58") setPaper(58);
    if (saved === "80") setPaper(80);
    if (saved === "104") setPaper(104);
  }, []);

  if (!document) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-[460px] max-h-[92vh] overflow-y-auto overflow-x-hidden">
        <DialogHeader>
          <DialogTitle className="text-center">{title}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold bg-gray-50 dark:bg-[#1a1f26] p-2 rounded-lg">
            <div className="flex items-center gap-1.5">
              <span className="text-gray-500">Kertas:</span>
              {([58, 80, 104] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => {
                    setPaper(w);
                    localStorage.setItem("septy_paper", String(w));
                  }}
                  className={`px-2 py-0.5 rounded border text-xs ${
                    paper === w
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800"
                  }`}
                >
                  {w}mm
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setViewMode("text")}
                className={`px-2 py-0.5 rounded border text-[11px] ${
                  viewMode === "text"
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800"
                }`}
              >
                Preview Teks
              </button>
              <button
                type="button"
                onClick={() => setViewMode("html")}
                className={`px-2 py-0.5 rounded border text-[11px] ${
                  viewMode === "html"
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800"
                }`}
              >
                Preview Cetak
              </button>
            </div>
          </div>

          {viewMode === "text" ? (
            <ReceiptTextPreview document={document} paper={paper} className="max-h-[340px] overflow-y-auto" />
          ) : (
            <div className="bg-gray-100 dark:bg-[#0f1115] rounded-lg p-2 overflow-auto">
              <iframe
                title="Preview Cetak Struk"
                srcDoc={buildReceiptHtml(document, paper)}
                className="bg-white mx-auto block rounded shadow-sm w-full"
                style={{ maxWidth: paper === 58 ? 260 : paper === 80 ? 340 : 420, height: 320, border: 0 }}
              />
            </div>
          )}

          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-2.5 text-[11px] text-amber-800 dark:text-amber-300 leading-snug">
            <strong>Setelan Dialog Chrome/Edge:</strong> Paper size <strong>{paper}mm</strong> (Printer 58(48) x 210 mm), Scale <strong>100% / Actual size</strong>, Margins <strong>None</strong>, matikan Headers &amp; footers.
          </div>

          <div className="pt-1 flex flex-col gap-2 w-full">
            <div className="flex flex-wrap gap-2 w-full">
              <Button
                disabled={isBluetoothPrinting}
                variant="outline"
                onClick={async () => {
                  if (isBluetoothPrinting) return;
                  setIsBluetoothPrinting(true);
                  try {
                    const res = await printDocumentViaBluetooth(document, paper);
                    if (!res.success) alert(res.message);
                  } finally {
                    setIsBluetoothPrinting(false);
                  }
                }}
                className="flex-1 min-w-[115px] shrink-0 whitespace-nowrap border-blue-500 text-blue-600 hover:bg-blue-50 font-bold text-[11px] px-2.5 h-9"
              >
                <Printer className="h-3.5 w-3.5 mr-1 shrink-0" />
                {isBluetoothPrinting ? "Menghubungkan..." : "1. Bluetooth"}
              </Button>
              <Button
                disabled={isSerialPrinting}
                variant="outline"
                onClick={async () => {
                  if (isSerialPrinting) return;
                  setIsSerialPrinting(true);
                  try {
                    const res = await printDocumentSmartUsb(document, paper);
                    if (!res.success) alert(res.message);
                  } finally {
                    setIsSerialPrinting(false);
                  }
                }}
                className="flex-1 min-w-[115px] shrink-0 whitespace-nowrap border-emerald-600 text-emerald-700 hover:bg-emerald-50 font-bold text-[11px] px-2.5 h-9"
              >
                <Printer className="h-3.5 w-3.5 mr-1 shrink-0" />
                {isSerialPrinting ? "Mencetak..." : "2. USB Direct"}
              </Button>
              <Button
                disabled={isPrinting}
                onClick={() => {
                  if (isPrinting) return;
                  setIsPrinting(true);
                  printDocument(document, paper);
                  setTimeout(() => setIsPrinting(false), 2000);
                }}
                className="flex-1 min-w-[122px] shrink-0 whitespace-nowrap bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] px-2.5 h-9"
              >
                <Printer className="h-3.5 w-3.5 mr-1 shrink-0" />
                {isPrinting ? "Membuka..." : "3. Dialog Chrome"}
              </Button>
            </div>
            <Button
              variant="outline"
              className="w-full shrink-0 whitespace-nowrap text-xs font-semibold h-9"
              onClick={() => onOpenChange(false)}
            >
              Tutup
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
