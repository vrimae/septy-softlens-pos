"use client";

import { useState, useEffect } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Search, Printer, Eye, RefreshCw, Copy, Check, Trash2, Calendar, UserCheck, Filter, Sparkles, TrendingUp, Info } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { fetchAllPages, notifyErpDataChanged, subscribeErpDataChanges } from "@/lib/supabase/db";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/providers/auth-provider";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import useSWR from "swr";
import { printReceipt, printReceiptSmartUsb, printReceiptViaBluetooth, ReceiptData, PaperWidth } from "@/lib/receipt";
import { ReceiptTextPreview } from "@/components/receipt-text-preview";
import {
  ArchivedHistoryMovement,
  HistorySaleRecord,
  buildSoldProductsRecap,
  groupHistoryReceiptItems,
  mergeSalesWithArchivedHistory,
  toLocalDateKey,
} from "@/lib/sales-history";

type SaleTransaction = HistorySaleRecord;

export default function RiwayatTransaksiPage() {
  const { role } = useAuth();
  const isOwner = role === "owner";
  const isAdmin = role === "admin" || role === "owner";

  const [search, setSearch] = useState("");
  const [filterRole, setFilterRole] = useState<string>("ALL");
  const [filterDate, setFilterDate] = useState<string>("");
  const [filterUpselling, setFilterUpselling] = useState<string>("ALL");

  // Helper cek upselling konsisten dengan Dashboard Utama: [UPSELLING] atau total qty item > 1
  const getUpsellingItemCount = (t: SaleTransaction) => {
    return t.sale_items?.reduce((sum, it) => sum + (Number(it.qty) || 1), 0) || t.sale_items?.length || 0;
  };

  const isUpsellingTrx = (t: SaleTransaction) => {
    return Boolean(t.notes?.includes("[UPSELLING]")) || getUpsellingItemCount(t) > 1;
  };

  const [selectedTrx, setSelectedTrx] = useState<SaleTransaction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SaleTransaction | null>(null);
  const [restoreStock, setRestoreStock] = useState<boolean>(true);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeViewTab, setActiveViewTab] = useState<"transactions" | "products">("transactions");
  const [paper, setPaper] = useState<PaperWidth>(58);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isBluetoothPrinting, setIsBluetoothPrinting] = useState(false);
  const [isSerialPrinting, setIsSerialPrinting] = useState(false);
  const [modalViewMode, setModalViewMode] = useState<"detail" | "text">("detail");

  useEffect(() => {
    const saved = localStorage.getItem("septy_paper");
    if (saved === "58") setPaper(58);
    if (saved === "80") setPaper(80);
    if (saved === "104") setPaper(104);
  }, []);

  const { data: storeInfo = {} as any } = useSWR("store_info_history", async () => {
    const { data } = await supabase
      .from("store_settings")
      .select("store_name, address, phone, receipt_footer")
      .limit(1)
      .maybeSingle();
    return (data || {}) as any;
  });

  const copyReceipt = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopiedId(text);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const fetchTransactions = async (): Promise<SaleTransaction[]> => {
    const [salesRows, movementRows] = await Promise.all([
      fetchAllPages<any>((from, to) =>
        supabase
          .from("sales")
          .select("*, customers(name, customer_level), sale_items(*, products(name, product_code, barcode, type, color, sku, price_regular)), sale_payments(*), cashier:profiles(id, full_name, role, email)")
          .order("created_at", { ascending: false })
          .range(from, to) as any
      ),
      fetchAllPages<ArchivedHistoryMovement>((from, to) =>
        supabase
          .from("stock_movements")
          .select("id, product_id, movement_type, qty_change, reference_table, reference_id, notes, created_by, created_at, products(name, product_code, barcode, type, color, sku, price_regular), cashier:profiles(id, full_name, role, email)")
          .in("movement_type", ["SALE", "SALE_CANCEL", "SALE_DELETE"])
          .order("created_at", { ascending: false })
          .range(from, to) as any
      ),
    ]);

    const normalizedSales = salesRows.map((s) => ({
      ...s,
      receipt_number: s.receipt_number || s.invoice_number,
    })) as SaleTransaction[];

    return mergeSalesWithArchivedHistory(normalizedSales, movementRows);
  };

  const { data: transactions = [], isValidating, mutate } = useSWR("sales_history", fetchTransactions);
  const loading = !transactions.length && isValidating;

  useEffect(() => {
    const onFocus = () => mutate();
    window.addEventListener("focus", onFocus);
    const unsub = subscribeErpDataChanges(() => mutate());
    return () => {
      window.removeEventListener("focus", onFocus);
      unsub();
    };
  }, [mutate]);

  const handleDeleteTransaction = async () => {
    if (!isOwner) {
      alert("Hanya akun Owner yang berhak menghapus transaksi!");
      return;
    }
    if (!deleteTarget) return;

    setIsDeleting(true);
    try {
      const { error } = await supabase.rpc("delete_sale", {
        p_sale_id: deleteTarget.id,
        p_restore_stock: restoreStock,
      });

      if (error) throw error;

      await mutate();
      notifyErpDataChanged('sales');
      setDeleteTarget(null);
    } catch (err: any) {
      console.error("Gagal menghapus transaksi:", err);
      alert(`Gagal menghapus transaksi: ${err.message || "Terjadi kesalahan"}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const getReceiptBreakdown = (trx: SaleTransaction) => {
    const items = trx.sale_items || [];
    const subtotalRegular = items.reduce((acc, it) => {
      const regUnit = Number(it.products?.price_regular || it.price_at_sale || 0);
      return acc + regUnit * Number(it.qty || 1);
    }, 0);
    const subtotalEffective = items.reduce((acc, it) => acc + Number(it.price_at_sale || 0) * Number(it.qty || 1), 0);
    const memberDiscount = Math.max(0, subtotalRegular - subtotalEffective);
    const manualDiscount = Number(trx.discount_amount || 0);
    const total = Number(trx.total_amount || 0);
    const totalPaidRaw = (trx.sale_payments || []).reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0);
    const amountPaid = totalPaidRaw > 0 ? totalPaidRaw : total;
    const change = Math.max(0, amountPaid - total);
    const hasCustomer = Boolean(trx.customer_id || trx.customers?.name);
    const pointsEarned = hasCustomer ? Math.floor(total / 10000) : 0;
    const customerLevel = (trx.customers?.customer_level || "").toUpperCase() || undefined;
    return {
      subtotalRegular: subtotalRegular > 0 ? subtotalRegular : total + manualDiscount,
      memberDiscount,
      manualDiscount,
      total,
      amountPaid,
      change,
      pointsEarned,
      customerLevel,
    };
  };

  const toReceiptData = (trx: SaleTransaction): ReceiptData => {
    const b = getReceiptBreakdown(trx);

    return {
      storeName: storeInfo.store_name || "Septy Softlens",
      address: storeInfo.address || "",
      phone: storeInfo.phone || "",
      footer: storeInfo.receipt_footer || "Terima kasih atas kunjungan Anda!",
      branchName: "Pusat",
      cashier: trx.cashier?.full_name || "Kasir",
      customer: trx.customers?.name || "Umum",
      customerLevel: b.customerLevel,
      invoice: trx.receipt_number,
      date: new Date(trx.created_at).toLocaleString("id-ID"),
      items: (trx.sale_items || []).map((it) => ({
        name: it.products?.name || "Produk",
        qty: it.qty,
        price: it.price_at_sale,
        regularPrice: Number(it.products?.price_regular || it.price_at_sale || 0),
      })),
      subtotal: b.subtotalRegular,
      memberDiscount: b.memberDiscount,
      discount: b.manualDiscount,
      total: b.total,
      paymentMethodLabel: trx.payment_method || "TUNAI",
      payments:
        trx.sale_payments && trx.sale_payments.length > 0
          ? trx.sale_payments.map((p: any) => ({
              label: p.payment_method || "PEMBAYARAN",
              amount: Number(p.amount || 0),
            }))
          : [{ label: trx.payment_method || "TUNAI", amount: b.amountPaid }],
      amountPaid: b.amountPaid,
      change: b.change,
      pointsEarned: b.pointsEarned,
    };
  };

  const handlePrint = (trx: SaleTransaction) => {
    if (isPrinting) return;
    setIsPrinting(true);
    setSelectedTrx(trx);
    printReceipt(toReceiptData(trx), paper);
    setTimeout(() => setIsPrinting(false), 2000);
  };

  const handlePrintSerial = async (trx: SaleTransaction) => {
    if (isSerialPrinting) return;
    setIsSerialPrinting(true);
    try {
      const res = await printReceiptSmartUsb(toReceiptData(trx), paper);
      if (!res.success) {
        alert(res.message);
      }
    } catch (e: any) {
      alert(`Error USB Langsung: ${e.message}`);
    } finally {
      setIsSerialPrinting(false);
    }
  };

  const handlePrintBluetooth = async (trx: SaleTransaction) => {
    if (isBluetoothPrinting) return;
    setIsBluetoothPrinting(true);
    try {
      const res = await printReceiptViaBluetooth(toReceiptData(trx), paper);
      if (!res.success) {
        alert(res.message);
      }
    } catch (e: any) {
      alert(`Error Bluetooth: ${e.message}`);
    } finally {
      setIsBluetoothPrinting(false);
    }
  };

  // Helper untuk set filter ke Hari Ini
  const handleSetToday = () => {
    setFilterDate(toLocalDateKey(new Date()));
  };

  // Filter gabungan: Pencarian, Role, dan Tanggal
  const filtered = transactions.filter((t) => {
    // 1. Filter Pencarian Text
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      t.receipt_number?.toLowerCase().includes(q) ||
      t.customers?.name?.toLowerCase().includes(q) ||
      t.payment_method?.toLowerCase().includes(q) ||
      t.cashier?.full_name?.toLowerCase().includes(q) ||
      Boolean(t.sale_items?.some((it) => it.products?.name?.toLowerCase().includes(q)));

    // 2. Filter Role
    let matchesRole = true;
    const trxRole = (t.cashier?.role || "kasir").toLowerCase();
    if (isAdmin) {
      if (filterRole !== "ALL") {
        matchesRole = trxRole === filterRole.toLowerCase();
      }
    } else {
      // Non-admin (misal Kasir biasa) hanya melihat transaksi kasir
      matchesRole = trxRole === (role || "kasir").toLowerCase();
    }

    // 3. Filter Tanggal per Hari (sesuai zona waktu lokal WIB)
    let matchesDate = true;
    if (filterDate) {
      matchesDate = toLocalDateKey(t.created_at) === filterDate;
    }

    // 4. Filter Upselling
    let matchesUpselling = true;
    if (filterUpselling === "UPSELLING") {
      matchesUpselling = isUpsellingTrx(t);
    } else if (filterUpselling === "REGULAR") {
      matchesUpselling = !isUpsellingTrx(t);
    }

    return matchesSearch && matchesRole && matchesDate && matchesUpselling;
  });

  const archivedShownCount = filtered.filter((t) => t.isArchived).length;
  const soldProductsRecap = buildSoldProductsRecap(filtered);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-10">
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100 tracking-normal">Riwayat Transaksi</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">Pantau riwayat penjualan per role, per tanggal, rekap produk terjual (1 produk 1 baris), dan cetak ulang struk.</p>
        </div>
        <button
          onClick={() => mutate()}
          disabled={isValidating}
          className="flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl text-sm font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-[#2a303c] transition-colors shadow-sm self-start disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${isValidating ? "animate-spin" : ""}`} /> Muat Ulang Data
        </button>
      </div>

      {/* Tab Tampilan Riwayat: Per Struk vs Produk Terjual (1 Produk 1 Baris) */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveViewTab("transactions")}
          className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all ${
            activeViewTab === "transactions"
              ? "bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600 shadow-xs"
              : "bg-white dark:bg-[#13151a] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800 hover:bg-gray-50"
          }`}
        >
          Riwayat per Struk ({filtered.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveViewTab("products")}
          className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all ${
            activeViewTab === "products"
              ? "bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600 shadow-xs"
              : "bg-white dark:bg-[#13151a] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800 hover:bg-gray-50"
          }`}
        >
          Produk Terjual (1 Baris / Produk: {soldProductsRecap.length})
        </button>
      </div>

      <div className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl shadow-sm overflow-hidden p-1">
        {/* Panel Kontrol Filter (Role, Tanggal, & Pencarian) */}
        <div className="p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-800/60">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
            {/* Search Box */}
            <div className="relative flex-1 min-w-[240px]">
              <Search className="h-4 w-4 absolute left-3 top-3 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari ID Struk, Pelanggan, Kasir..."
                className="w-full pl-10 pr-4 py-2 border border-gray-200 dark:border-gray-800 rounded-xl text-sm bg-transparent focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            {/* Filter Role (Khusus Admin & Owner bisa lihat dan pilih semua role) */}
            {isAdmin && (
              <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 rounded-xl px-2.5 py-1">
                <UserCheck className="h-4 w-4 text-gray-400 shrink-0" />
                <select
                  value={filterRole}
                  onChange={(e) => setFilterRole(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 py-1.5 pr-2 focus:outline-none cursor-pointer"
                >
                  <option value="ALL">Semua Role</option>
                  <option value="owner">Role: Owner</option>
                  <option value="admin">Role: Admin</option>
                  <option value="kasir">Role: Kasir</option>
                  <option value="warehouse">Role: Warehouse</option>
                </select>
              </div>
            )}

            {/* Filter Tanggal (Per Hari) */}
            <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 rounded-xl px-2.5 py-1">
              <Calendar className="h-4 w-4 text-gray-400 shrink-0" />
              <input
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="bg-transparent text-xs font-semibold text-gray-700 dark:text-gray-300 py-1 focus:outline-none cursor-pointer"
              />
              {filterDate ? (
                <button
                  type="button"
                  onClick={() => setFilterDate("")}
                  className="text-[11px] text-red-500 hover:text-red-700 font-bold ml-1 px-1"
                  title="Hapus filter tanggal"
                >
                  ✕
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSetToday}
                  className="text-[11px] text-blue-600 hover:text-blue-800 dark:text-blue-400 font-bold ml-1 hover:underline whitespace-nowrap"
                >
                  Hari Ini
                </button>
              )}
            </div>
          </div>

          {/* Info Jumlah Transaksi & Upselling */}
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 text-xs font-medium text-gray-500 dark:text-gray-400">
            <span className="bg-gray-100 dark:bg-[#1e2329] px-3 py-1.5 rounded-lg">
              Total: <strong>{filtered.length}</strong> transaksi
            </span>
            <span className="bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 px-3 py-1.5 rounded-lg flex items-center gap-1.5 font-bold">
              <Sparkles className="h-3.5 w-3.5 text-amber-500 fill-amber-400" />
              Upselling: <strong>{filtered.filter(isUpsellingTrx).length}</strong> transaksi
            </span>
          </div>
        </div>

        {archivedShownCount > 0 && (
          <div className="mx-4 mt-3 mb-1 flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
            <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Menampilkan <strong>{archivedShownCount} transaksi arsip</strong> (sebelum batas 100 baris database dihapus) yang dipulihkan dari{" "}
              <strong>Mutasi Stok</strong>. Rincian item, petugas &amp; waktu transaksi asli tetap tampil, sedangkan total pembayaran diestimasi dari harga reguler produk.
            </span>
          </div>
        )}

        {activeViewTab === "products" ? (
          <Table>
            <TableHeader>
              <TableRow className="bg-gray-50 dark:bg-[#1e2329]/50 hover:bg-gray-50 dark:hover:bg-[#2a303c] border-b-0 border-t border-gray-100 dark:border-gray-800/50">
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 whitespace-nowrap">Barcode / Kode</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 whitespace-nowrap">Nama Produk &amp; Rincian Varian / Minus Terjual</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-center whitespace-nowrap">Transaksi</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-right whitespace-nowrap">Qty Terjual</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-right whitespace-nowrap">Total Penjualan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-16 text-gray-400">
                    <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-slate-600" />
                    Memuat rekap produk terjual...
                  </TableCell>
                </TableRow>
              ) : soldProductsRecap.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-16 text-gray-500 dark:text-gray-400 font-medium border-b-0">
                    Belum ada produk terjual pada filter/tanggal ini.
                  </TableCell>
                </TableRow>
              ) : (
                soldProductsRecap.map((item) => (
                  <TableRow key={item.groupKey} className="border-b border-gray-50 dark:border-gray-800/50 hover:bg-gray-50/70 dark:hover:bg-[#1e2329]">
                    <TableCell className="px-3 py-3 font-mono text-xs font-semibold text-gray-600 dark:text-gray-400 whitespace-nowrap">
                      {item.displayCode}
                    </TableCell>
                    <TableCell className="px-3 py-3 min-w-[240px]">
                      <div className="font-bold text-gray-900 dark:text-gray-100">{item.baseName}</div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {item.variants.map((v, vIdx) => (
                          <span
                            key={vIdx}
                            className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-300"
                          >
                            {v.label}: {v.qty} pcs
                          </span>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-300 whitespace-nowrap">
                      {item.transactionCount} trx
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-bold tabular-nums text-gray-900 dark:text-gray-100 whitespace-nowrap">
                      {item.totalQty} pcs
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-bold tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                      Rp {Math.round(item.totalAmount).toLocaleString("id-ID")}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        ) : (
        <Table>
          <TableHeader>
            <TableRow className="bg-gray-50 dark:bg-[#1e2329]/50 hover:bg-gray-50 dark:hover:bg-[#2a303c] border-b-0 border-t border-gray-100 dark:border-gray-800/50">
              <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 whitespace-nowrap">No. Struk & Waktu</TableHead>
              <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-center whitespace-nowrap">Petugas & Role</TableHead>
              <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-center whitespace-nowrap">Pelanggan</TableHead>
              <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-center whitespace-nowrap">Metode Bayar</TableHead>
              <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-right whitespace-nowrap">Total Pembayaran</TableHead>
              <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-center whitespace-nowrap">Upselling</TableHead>
              <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-center whitespace-nowrap">Status</TableHead>
              <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3.5 px-3 text-center whitespace-nowrap">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-16 text-gray-400">
                  <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-slate-600" />
                  Memuat riwayat transaksi...
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-16 text-gray-500 dark:text-gray-400 font-medium border-b-0">
                  Tidak ada riwayat transaksi yang cocok dengan filter.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((t) => {
                const roleName = (t.cashier?.role || "KASIR").toUpperCase();
                const badgeColor =
                  roleName === "OWNER"
                    ? "bg-purple-100 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300"
                    : roleName === "ADMIN"
                    ? "bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300"
                    : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300";

                return (
                  <TableRow key={t.id} className="border-b border-gray-50 hover:bg-gray-50 dark:hover:bg-[#2a303c] dark:bg-[#1e2329]/50">
                    <TableCell className="px-3 py-3 whitespace-nowrap">
                      <p className="font-bold text-gray-900 dark:text-gray-100 flex items-center gap-1.5 text-xs">
                        <span className="select-all">{t.receipt_number}</span>
                        <button
                          onClick={() => copyReceipt(t.receipt_number)}
                          title="Salin No. Struk"
                          className="p-1 rounded hover:bg-gray-100 dark:hover:bg-[#2a303c]"
                        >
                          {copiedId === t.receipt_number ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-gray-400" />
                          )}
                        </button>
                      </p>
                      <p className="text-[11px] text-gray-400">
                        {new Date(t.created_at).toLocaleDateString("id-ID", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center whitespace-nowrap">
                      <p className="font-semibold text-gray-800 dark:text-gray-200 text-xs">
                        {t.cashier?.full_name || "Kasir Toko"}
                      </p>
                      <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full mt-0.5 ${badgeColor}`}>
                        {roleName}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center font-semibold text-gray-800 dark:text-gray-200 text-xs">
                      {t.customers?.name || "Umum / Regular"}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center whitespace-nowrap">
                      <span
                        className={`font-bold text-[11px] px-2 py-0.5 rounded-md ${
                          t.isArchived
                            ? "bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300"
                            : "bg-slate-100 dark:bg-[#2a303c] text-blue-700 dark:text-blue-400"
                        }`}
                      >
                        {t.payment_method}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-semibold text-gray-900 dark:text-gray-100 text-xs whitespace-nowrap">
                      {t.isArchived ? "~" : ""}Rp {t.total_amount?.toLocaleString("id-ID")}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center whitespace-nowrap">
                      {isUpsellingTrx(t) ? (
                        <div className="inline-flex flex-col items-center">
                          <span className="inline-flex items-center gap-1 bg-gradient-to-r from-amber-500/15 to-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-800 px-2 py-0.5 rounded-full text-[10px] font-extrabold shadow-xs">
                            <Sparkles className="h-3 w-3 text-amber-500 fill-amber-400" />
                            Upselling
                          </span>
                          <span className="text-[10px] text-gray-400 font-semibold mt-0.5">
                            {getUpsellingItemCount(t)} produk
                          </span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-gray-400 font-medium">
                          Reguler
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center whitespace-nowrap">
                      <span className="bg-green-100 dark:bg-green-950/40 text-green-700 dark:text-green-300 font-bold text-[10px] px-2 py-0.5 rounded-full">
                        {t.isArchived ? "ARSIP" : t.status}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => setSelectedTrx(t)}
                          className="p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#2a303c] rounded-lg transition-colors"
                          title="Lihat Detail Struk"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handlePrint(t)}
                          className="p-1.5 text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-[#2a303c] rounded-lg transition-colors"
                          title="Cetak Ulang Struk"
                        >
                          <Printer className="h-4 w-4" />
                        </button>
                        {isOwner && !t.isArchived && (
                          <button
                            onClick={() => {
                              setDeleteTarget(t);
                              setRestoreStock(true);
                            }}
                            className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                            title="Hapus Transaksi (Khusus Owner)"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        )}
      </div>

      {/* Modal Detail & Cetak Struk */}
      <Dialog open={!!selectedTrx} onOpenChange={(open) => !open && setSelectedTrx(null)}>
        <DialogContent className="w-[95vw] sm:max-w-[440px] max-h-[92vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle className="text-center">Detail Struk Transaksi</DialogTitle>
          </DialogHeader>
          {selectedTrx && (() => {
            const rb = getReceiptBreakdown(selectedTrx);
            return (
            <div className="space-y-4 pt-2 text-sm">
              <div className="border-b pb-3 text-center">
                <h3 className="font-semibold text-base">{storeInfo.store_name || "Septy Softlens"}</h3>
                <p className="text-xs text-gray-400">{storeInfo.address || "Jl. Raya Darmo Permai, Surabaya"}</p>
                <p className="text-xs font-mono font-bold mt-1 text-gray-700 dark:text-gray-300 flex items-center justify-center gap-1.5">
                  {selectedTrx.receipt_number}
                  <button
                    onClick={() => copyReceipt(selectedTrx.receipt_number)}
                    title="Salin No. Struk"
                    className="p-1 rounded hover:bg-gray-100 dark:hover:bg-[#2a303c]"
                  >
                    {copiedId === selectedTrx.receipt_number ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-gray-500" />
                    )}
                  </button>
                </p>
                <p className="text-[11px] text-gray-400">
                  {new Date(selectedTrx.created_at).toLocaleString("id-ID")}
                </p>
              </div>

              {selectedTrx.isArchived && (
                <div className="flex items-start gap-2 p-2.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl text-amber-900 dark:text-amber-200 text-[11px] leading-snug">
                  <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Transaksi arsip ini dipulihkan dari <strong>Mutasi Stok</strong>. Harga total diestimasi berdasarkan harga reguler produk saat ini.
                  </span>
                </div>
              )}

              {isUpsellingTrx(selectedTrx) && (
                <div className="w-full max-w-full overflow-hidden flex items-center gap-2 p-2.5 bg-gradient-to-r from-amber-50 to-emerald-50 dark:from-amber-950/30 dark:to-emerald-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl text-amber-900 dark:text-amber-200 text-xs font-bold shadow-xs">
                  <Sparkles className="h-4 w-4 text-amber-500 fill-amber-400 shrink-0" />
                  <span className="flex-1 min-w-0 break-words leading-snug">
                    Transaksi ini Berhasil Upselling ({getUpsellingItemCount(selectedTrx)} produk terjual)!
                  </span>
                </div>
              )}

              <div className="space-y-1.5 border-b pb-3">
                <div className="flex justify-between text-xs font-bold text-gray-600 dark:text-gray-400">
                  <span>Petugas / Kasir:</span>
                  <span>{selectedTrx.cashier?.full_name || "Kasir"} ({selectedTrx.cashier?.role || "KASIR"})</span>
                </div>
                <div className="flex justify-between text-xs font-bold text-gray-600 dark:text-gray-400">
                  <span>Pelanggan / Member:</span>
                  <span>
                    {selectedTrx.customers?.name || "Umum / Reguler"}
                    {rb.customerLevel && rb.customerLevel !== "REGULER" ? ` (${rb.customerLevel})` : ""}
                  </span>
                </div>
                <div className="flex justify-between text-xs font-bold text-gray-600 dark:text-gray-400">
                  <span>Metode Bayar:</span>
                  <span>{selectedTrx.payment_method}</span>
                </div>
                {rb.pointsEarned > 0 && (
                  <div className="flex justify-between text-xs font-bold text-amber-600 dark:text-amber-400">
                    <span>Poin Didapat:</span>
                    <span>+{rb.pointsEarned} Poin</span>
                  </div>
                )}
              </div>

              {/* Items */}
              <div className="space-y-2 border-b pb-3 max-h-52 overflow-y-auto">
                {groupHistoryReceiptItems(selectedTrx.sale_items || []).map((item, idx) => (
                  <div key={`${item.groupKey}-${idx}`} className="flex justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-gray-800 dark:text-gray-200">
                        {item.baseName}{" "}
                        {item.displayCode && (
                          <span className="font-mono text-[10px] font-normal text-gray-400">({item.displayCode})</span>
                        )}
                      </p>
                      <p className="text-gray-500">Total {item.qty} pcs</p>
                      {item.variants.length > 1 || (item.variants[0]?.label && item.variants[0].label !== item.baseName) ? (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {item.variants.map((v, vIdx) => (
                            <span
                              key={vIdx}
                              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-700 dark:text-slate-300 font-medium"
                            >
                              {v.label} ({v.qty}x Rp {Math.round(v.subtotal / Math.max(1, v.qty)).toLocaleString("id-ID")})
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-gray-400">{item.qty} x Rp {item.price_at_sale.toLocaleString("id-ID")}</p>
                      )}
                    </div>
                    <span className="font-bold text-gray-900 dark:text-gray-100 shrink-0">Rp {item.subtotal.toLocaleString("id-ID")}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between font-medium text-gray-600 dark:text-gray-400">
                  <span>Subtotal:</span>
                  <span>Rp {rb.subtotalRegular.toLocaleString("id-ID")}</span>
                </div>
                {rb.memberDiscount > 0 && (
                  <div className="flex justify-between font-semibold text-emerald-600 dark:text-emerald-400">
                    <span>Potongan Member ({rb.customerLevel || "Member"}):</span>
                    <span>- Rp {rb.memberDiscount.toLocaleString("id-ID")}</span>
                  </div>
                )}
                {rb.manualDiscount > 0 && (
                  <div className="flex justify-between font-semibold text-rose-600 dark:text-rose-400">
                    <span>Diskon / Potongan Harga:</span>
                    <span>- Rp {rb.manualDiscount.toLocaleString("id-ID")}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-base pt-1.5 border-t border-gray-100 dark:border-gray-800">
                  <span>Total Akhir:</span>
                  <span className="text-slate-900 dark:text-slate-100">Rp {rb.total.toLocaleString("id-ID")}</span>
                </div>
                <div className="flex justify-between font-semibold text-gray-700 dark:text-gray-300 pt-1">
                  <span>Uang Diterima ({selectedTrx.payment_method}):</span>
                  <span>Rp {rb.amountPaid.toLocaleString("id-ID")}</span>
                </div>
                <div className="flex justify-between font-bold text-emerald-600 dark:text-emerald-400">
                  <span>Kembalian:</span>
                  <span>Rp {rb.change.toLocaleString("id-ID")}</span>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs font-semibold pt-2 border-t gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <span className="text-gray-500">Kertas:</span>
                  {([58, 80, 104] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => { setPaper(w); localStorage.setItem("septy_paper", String(w)); }}
                      className={`px-2.5 py-1 rounded-md text-xs font-bold border transition-colors ${
                        paper === w
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800"
                      }`}
                    >
                      {w} mm
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setModalViewMode("detail")}
                    className={`px-2 py-1 rounded text-[11px] border ${modalViewMode === "detail" ? "bg-slate-900 text-white border-slate-900" : "bg-white dark:bg-[#1e2329] text-gray-600 border-gray-200"}`}
                  >
                    Ringkasan
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalViewMode("text")}
                    className={`px-2 py-1 rounded text-[11px] border ${modalViewMode === "text" ? "bg-slate-900 text-white border-slate-900" : "bg-white dark:bg-[#1e2329] text-gray-600 border-gray-200"}`}
                  >
                    Preview Teks
                  </button>
                </div>
              </div>

              {modalViewMode === "text" && (
                <ReceiptTextPreview
                  document={{ kind: "sale", ...toReceiptData(selectedTrx) }}
                  paper={paper}
                  className="max-h-60 overflow-y-auto"
                />
              )}

              {/* Tips Cetak Rapi 58mm */}
              <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-0.5">
                <p className="font-bold">💡 Setelan Cetak Dialog Chrome / Edge (58mm):</p>
                <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-snug">
                  Pilih printer <strong>RONGTA 58mm Series Printer</strong>, Paper size <strong>Printer 58(48) x 210 mm</strong>, Scale <strong>Actual size</strong>, Margins <strong>None</strong>, dan matikan <strong>Headers and footers</strong>.
                </p>
              </div>

              <div className="pt-2 flex flex-col gap-2 w-full">
                <div className="flex flex-wrap gap-2 w-full">
                  <Button
                    disabled={isBluetoothPrinting}
                    variant="outline"
                    onClick={() => {
                      if (isBluetoothPrinting || !selectedTrx) return;
                      handlePrintBluetooth(selectedTrx);
                    }}
                    className="flex-1 min-w-[120px] shrink-0 whitespace-nowrap border-blue-500 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950 font-bold text-[11px] px-2.5 h-9"
                  >
                    <Printer className="h-3.5 w-3.5 mr-1 shrink-0 text-blue-600" /> {isBluetoothPrinting ? "Menghubungkan..." : "1. Bluetooth"}
                  </Button>
                  <Button
                    disabled={isSerialPrinting}
                    variant="outline"
                    onClick={() => {
                      if (isSerialPrinting || !selectedTrx) return;
                      handlePrintSerial(selectedTrx);
                    }}
                    className="flex-1 min-w-[120px] shrink-0 whitespace-nowrap border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950 font-bold text-[11px] px-2.5 h-9"
                  >
                    <Printer className="h-3.5 w-3.5 mr-1 shrink-0 text-emerald-600" /> {isSerialPrinting ? "Mencetak..." : "2. USB / COM Direct"}
                  </Button>
                  <Button
                    disabled={isPrinting}
                    onClick={() => {
                      if (isPrinting || !selectedTrx) return;
                      setIsPrinting(true);
                      printReceipt(toReceiptData(selectedTrx), paper);
                      setTimeout(() => setIsPrinting(false), 2000);
                    }}
                    className="flex-1 min-w-[128px] shrink-0 whitespace-nowrap bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] px-2.5 h-9"
                  >
                    <Printer className="h-3.5 w-3.5 mr-1 shrink-0" /> {isPrinting ? "Membuka..." : "3. Dialog Chrome"}
                  </Button>
                </div>
                <Button variant="outline" className="w-full shrink-0 whitespace-nowrap text-xs font-semibold h-9" onClick={() => setSelectedTrx(null)}>
                  Tutup
                </Button>
              </div>
            </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Modal Konfirmasi Hapus Transaksi (Khusus Owner) */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="h-5 w-5" /> Hapus Transaksi Penjualan
            </DialogTitle>
          </DialogHeader>
          {deleteTarget && (
            <div className="space-y-4 pt-2 text-sm">
              <p className="text-gray-600 dark:text-gray-300">
                Apakah Anda yakin ingin menghapus transaksi ini secara permanen dari sistem?
              </p>

              <div className="p-3 bg-gray-50 dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 rounded-xl space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-gray-500">No. Struk:</span>
                  <span className="font-bold text-gray-900 dark:text-gray-100">{deleteTarget.receipt_number}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Waktu:</span>
                  <span className="font-medium text-gray-700 dark:text-gray-300">
                    {new Date(deleteTarget.created_at).toLocaleString("id-ID")}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Pelanggan:</span>
                  <span className="font-medium text-gray-700 dark:text-gray-300">{deleteTarget.customers?.name || "Umum / Regular"}</span>
                </div>
                <div className="flex justify-between border-t border-gray-200 dark:border-gray-700 pt-1.5 mt-1.5">
                  <span className="font-bold text-gray-700 dark:text-gray-300">Total Pembayaran:</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">Rp {deleteTarget.total_amount?.toLocaleString("id-ID")}</span>
                </div>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer text-xs p-2.5 rounded-lg border border-gray-200 dark:border-gray-800 bg-amber-50/50 dark:bg-amber-950/20">
                <input
                  type="checkbox"
                  checked={restoreStock}
                  onChange={(e) => setRestoreStock(e.target.checked)}
                  className="mt-0.5 rounded border-gray-300 text-red-600 focus:ring-red-500 h-4 w-4"
                />
                <div>
                  <span className="font-semibold text-gray-900 dark:text-gray-100">Kembalikan stok produk (Restock)</span>
                  <p className="text-gray-500 text-[11px] mt-0.5 leading-relaxed">
                    Jumlah barang pada transaksi ini akan dikembalikan secara otomatis ke stok toko.
                  </p>
                </div>
              </label>

              <div className="p-2.5 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg text-[11px] text-red-700 dark:text-red-300 leading-relaxed">
                ⚠️ <strong>Peringatan:</strong> Data transaksi yang dihapus tidak dapat dipulihkan kembali. Tindakan ini hanya boleh dilakukan oleh Owner.
              </div>

              <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t">
                <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={isDeleting}>
                  Batal
                </Button>
                <Button
                  onClick={handleDeleteTransaction}
                  disabled={isDeleting}
                  className="bg-red-600 hover:bg-red-700 text-white font-bold"
                >
                  {isDeleting ? "Menghapus..." : "Ya, Hapus Permanen"}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
