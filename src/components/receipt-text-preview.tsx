"use client";

import {
  formatReceiptText,
  getCharWidth,
  PaperWidth,
  ReceiptDocument,
} from "@/lib/receipt-layout";

type ReceiptTextPreviewProps = {
  document: ReceiptDocument;
  paper?: PaperWidth;
  className?: string;
  showHeaderMeta?: boolean;
};

/**
 * Komponen preview teks monospace tunggal untuk menguji tampilan semua jenis struk
 * (penjualan, retur, pembelian, tutup kas, uji printer) secara akurat 1:1 per kolom karakter.
 */
export function ReceiptTextPreview({
  document,
  paper = 58,
  className = "",
  showHeaderMeta = true,
}: ReceiptTextPreviewProps) {
  const charWidth = getCharWidth(paper);
  const text = formatReceiptText(document, paper);
  const lines = text.split("\n");

  return (
    <div
      className={`rounded-lg border border-gray-200 dark:border-gray-800 bg-white text-black p-3 overflow-x-auto ${className}`}
    >
      {showHeaderMeta && (
        <div className="flex items-center justify-between text-[10px] font-mono text-gray-500 border-b border-dashed border-gray-300 pb-1.5 mb-2">
          <span>Preview Monospace ({paper}mm)</span>
          <span>Lebar: {charWidth} karakter/baris • {lines.length} baris</span>
        </div>
      )}
      <pre
        className="mx-auto text-black bg-white select-all"
        style={{
          fontFamily: '"Consolas", "Lucida Console", "Courier New", monospace',
          fontSize: paper === 58 ? "11.5px" : "11px",
          lineHeight: 1.35,
          whiteSpace: "pre",
          width: `${charWidth}ch`,
          margin: "0 auto",
        }}
      >
        {text}
      </pre>
    </div>
  );
}
