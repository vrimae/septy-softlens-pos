"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import {
  ShieldCheck,
  Search,
  Download,
  RefreshCw,
  Package,
  TrendingUp,
  Wallet,
  AlertTriangle,
  Eye,
  X,
  ArrowUpDown,
  Calculator,
  Layers,
  Tag,
  Calendar,
  Info,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { fetchAllPages, subscribeErpDataChanges } from "@/lib/supabase/db";
import { useAuth } from "@/components/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  aggregateSalesByProduct,
  buildCatalogHppRows,
  groupHppSalesRowsByProduct,
  HppCatalogProductRow,
  HppProductRecord,
  HppSaleRecord,
  HppSalesProductRow,
  HppStockMovementRecord,
  reconstructArchivedSalesFromMovements,
  summarizeCatalogHppRows,
  summarizeHppSalesRows,
} from "@/lib/hpp-report";

type ActiveTab = "sales" | "catalog";
type PeriodPreset = "all" | "today" | "7d" | "30d" | "month" | "prev_month" | "custom";
type SortField = "penjualan" | "qty" | "modal" | "laba" | "margin" | "name" | "stock";

function cleanFloat(value: number): number {
  const num = Number(value) || 0;
  const rounded = Math.round(num * 100) / 100;
  return Math.abs(rounded - Math.round(rounded)) < 0.005 ? Math.round(rounded) : rounded;
}

function formatRp(value: number): string {
  const num = cleanFloat(value);
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString("id-ID", {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

function formatNumber(value: number): string {
  const num = cleanFloat(value);
  return num.toLocaleString("id-ID", {
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export default function LaporanHppPage() {
  const { role, loading: authLoading, activeBranch } = useAuth();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<ActiveTab>("sales");
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>("all");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [scopeAllBranches, setScopeAllBranches] = useState<boolean>(true);
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  const [catalogFilter, setCatalogFilter] = useState<"ALL" | "ZERO_HPP" | "LOW_MARGIN">("ALL");
  const [sortBy, setSortBy] = useState<SortField>("penjualan");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");

  const [products, setProducts] = useState<HppProductRecord[]>([]);
  const [sales, setSales] = useState<HppSaleRecord[]>([]);
  const [stockMovements, setStockMovements] = useState<HppStockMovementRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [detailModalData, setDetailModalData] = useState<{
    productCode: string;
    name: string;
    categoryName: string;
    brand: string;
    type: string;
    color: string;
    sku: string;
    expiryDate: string | null;
    stockGlobal: number;
    minStock: number;
    unitHpp: number;
    priceRegular: number;
    priceGold: number;
    priceVip: number;
    salesRow?: HppSalesProductRow;
  } | null>(null);
  const [groupByProduct, setGroupByProduct] = useState(true);

  useEffect(() => {
    if (!authLoading && role && role !== "owner") {
      router.push("/pos");
    }
  }, [authLoading, role, router]);

  const applyPreset = (preset: PeriodPreset) => {
    setPeriodPreset(preset);
    const now = new Date();
    if (preset === "today") {
      const todayStr = toLocalDateStr(now);
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === "7d") {
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      setStartDate(toLocalDateStr(start));
      setEndDate(toLocalDateStr(now));
    } else if (preset === "30d") {
      const start = new Date(now);
      start.setDate(start.getDate() - 29);
      setStartDate(toLocalDateStr(start));
      setEndDate(toLocalDateStr(now));
    } else if (preset === "month") {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(toLocalDateStr(start));
      setEndDate(toLocalDateStr(now));
    } else if (preset === "prev_month") {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      setStartDate(toLocalDateStr(start));
      setEndDate(toLocalDateStr(end));
    } else if (preset === "all") {
      setStartDate("");
      setEndDate("");
    }
  };

  const applyMonthFilter = (ym: string) => {
    if (!ym) {
      applyPreset("all");
      return;
    }
    const [yStr, mStr] = ym.split("-");
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    if (!Number.isFinite(year) || !Number.isFinite(monthIdx) || monthIdx < 0 || monthIdx > 11) return;
    const start = new Date(year, monthIdx, 1);
    const end = new Date(year, monthIdx + 1, 0);
    setPeriodPreset("custom");
    setStartDate(toLocalDateStr(start));
    setEndDate(toLocalDateStr(end));
  };

  const selectedMonthValue = useMemo(() => {
    if (!startDate || !endDate) return "";
    const [sy, sm, sd] = startDate.split("-").map(Number);
    const [ey, em, ed] = endDate.split("-").map(Number);
    if (sy === ey && sm === em && sd === 1) {
      const lastDay = new Date(sy, sm, 0).getDate();
      if (ed === lastDay || (sy === new Date().getFullYear() && sm === new Date().getMonth() + 1 && ed === new Date().getDate())) {
        return `${String(sy).padStart(4, "0")}-${String(sm).padStart(2, "0")}`;
      }
    }
    return "";
  }, [startDate, endDate]);

  const fetchSeqRef = useRef<number>(0);

  const fetchData = useCallback(async (silent: boolean = false) => {
    if (role !== "owner") return;
    const seq = ++fetchSeqRef.current;
    if (!silent) setIsLoading(true);
    setSyncError(null);
    try {
      // Konversi batas tanggal WIB (+07:00) ke ISO UTC agar selaras penuh dengan timestamptz DB & Laporan Utama.
      const startIso = startDate ? new Date(`${startDate}T00:00:00+07:00`).toISOString() : "";
      const endIso = endDate ? new Date(`${endDate}T23:59:59.999+07:00`).toISOString() : "";

      const [prodRows, salesRows, movementRows] = await Promise.all([
        fetchAllPages<HppProductRecord>((from, to) => {
          let prodQuery = supabase
            .from("products")
            .select(
              "id, product_code, barcode, name, brand, type, color, sku, cost_price, price_regular, price_gold, price_vip, stock_global, min_stock, expiry_date, category_id, branch_id, categories(name)"
            )
            .is("deleted_at", null)
            .order("name")
            .range(from, to);

          if (!scopeAllBranches && activeBranch?.id) {
            prodQuery = prodQuery.or(`branch_id.eq.${activeBranch.id},branch_id.is.null`);
          }
          return prodQuery as any;
        }),
        fetchAllPages<HppSaleRecord>((from, to) => {
          let salesQuery = supabase
            .from("sales")
            .select(
              `id, receipt_number, invoice_number, status, branch_id, subtotal, discount, discount_amount, total_amount, created_at,
               sale_items(
                 id, product_id, qty, price, price_at_sale, cost_at_sale, discount_item, subtotal,
                 products(id, product_code, barcode, name, brand, type, color, sku, cost_price, price_regular, price_gold, price_vip, stock_global, min_stock, expiry_date, categories(name))
               )`
            )
            .order("created_at", { ascending: false })
            .range(from, to);

          if (!scopeAllBranches && activeBranch?.id) {
            salesQuery = salesQuery.eq("branch_id", activeBranch.id);
          }
          if (startIso) {
            salesQuery = salesQuery.gte("created_at", startIso);
          }
          if (endIso) {
            salesQuery = salesQuery.lte("created_at", endIso);
          }
          return salesQuery as any;
        }),
        fetchAllPages<HppStockMovementRecord>((from, to) => {
          let movQuery = supabase
            .from("stock_movements")
            .select(
              `id, product_id, movement_type, qty_change, reference_table, reference_id, notes, branch_id, created_at,
               products(id, product_code, barcode, name, brand, type, color, sku, cost_price, price_regular, price_gold, price_vip, stock_global, min_stock, expiry_date, categories(name))`
            )
            .in("movement_type", ["SALE", "SALE_CANCEL", "SALE_DELETE"])
            .order("created_at", { ascending: false })
            .range(from, to);

          if (!scopeAllBranches && activeBranch?.id) {
            movQuery = movQuery.or(`branch_id.eq.${activeBranch.id},branch_id.is.null`);
          }
          if (startIso) {
            movQuery = movQuery.gte("created_at", startIso);
          }
          if (endIso) {
            movQuery = movQuery.lte("created_at", endIso);
          }
          return movQuery as any;
        }),
      ]);

      if (seq !== fetchSeqRef.current) return;

      setProducts(prodRows);
      setSales(salesRows);
      setStockMovements(movementRows);
      setLastSyncedAt(new Date());
    } catch (err: any) {
      if (seq !== fetchSeqRef.current) return;
      console.error("Gagal memuat laporan HPP:", err);
      setSyncError(err?.message || "Gagal menyinkronkan data dari server.");
    } finally {
      if (seq === fetchSeqRef.current && !silent) setIsLoading(false);
    }
  }, [role, scopeAllBranches, activeBranch?.id, startDate, endDate]);

  useEffect(() => {
    if (!authLoading && role === "owner") {
      fetchData(false);
    }
  }, [authLoading, role, fetchData]);

  // Sinkronisasi otomatis saat kembali ke tab/halaman atau saat modul lain (POS/Produk/Pembelian) mengubah data
  useEffect(() => {
    if (authLoading || role !== "owner") return;

    const handleFocus = () => fetchData(true);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") fetchData(true);
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    const unsubscribeSync = subscribeErpDataChanges(() => fetchData(true));

    const channel = supabase
      .channel("laporan-hpp-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "sales" }, () => fetchData(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "sale_items" }, () => fetchData(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "stock_movements" }, () => fetchData(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => fetchData(true))
      .subscribe();

    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      unsubscribeSync();
      supabase.removeChannel(channel);
    };
  }, [authLoading, role, fetchData]);

  const productMap = useMemo(() => {
    const map = new Map<string, HppProductRecord>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const { combinedSales, archivedTrxCount, archivedItemCount } = useMemo(() => {
    const rec = reconstructArchivedSalesFromMovements(stockMovements, sales, productMap);
    return {
      combinedSales: [...sales, ...rec.archivedSales],
      archivedTrxCount: rec.archivedTrxCount,
      archivedItemCount: rec.archivedItemCount,
    };
  }, [sales, stockMovements, productMap]);

  const rawSalesRows = useMemo(
    () => aggregateSalesByProduct(combinedSales, productMap),
    [combinedSales, productMap]
  );

  const allSalesRows = useMemo(
    () => (groupByProduct ? groupHppSalesRowsByProduct(rawSalesRows) : rawSalesRows),
    [rawSalesRows, groupByProduct]
  );

  const allCatalogRows = useMemo(
    () => buildCatalogHppRows(products),
    [products]
  );

  const categoriesList = useMemo(() => {
    const set = new Set<string>();
    for (const p of allCatalogRows) if (p.categoryName) set.add(p.categoryName);
    for (const s of allSalesRows) if (s.categoryName) set.add(s.categoryName);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allCatalogRows, allSalesRows]);

  const filteredSalesRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allSalesRows.filter((row) => {
      if (selectedCategory !== "ALL" && row.categoryName !== selectedCategory) return false;
      if (!q) return true;
      return (
        row.productCode.toLowerCase().includes(q) ||
        (row.barcode || "").toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        (row.variantSummary || "").toLowerCase().includes(q) ||
        row.categoryName.toLowerCase().includes(q) ||
        row.brand.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q)
      );
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === "name") return dir * a.name.localeCompare(b.name);
      if (sortBy === "qty") return dir * (a.qtySold - b.qtySold);
      if (sortBy === "modal") return dir * (a.modalHpp - b.modalHpp);
      if (sortBy === "laba") return dir * (a.laba - b.laba);
      if (sortBy === "margin") return dir * (a.marginPercent - b.marginPercent);
      if (sortBy === "stock") return dir * (a.stockGlobal - b.stockGlobal);
      return dir * (a.penjualan - b.penjualan);
    });
  }, [allSalesRows, selectedCategory, search, sortBy, sortDir]);

  const filteredCatalogRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allCatalogRows.filter((row) => {
      if (selectedCategory !== "ALL" && row.categoryName !== selectedCategory) return false;
      if (catalogFilter === "ZERO_HPP" && !row.hasZeroHpp) return false;
      if (catalogFilter === "LOW_MARGIN" && (row.hasZeroHpp || row.marginRegPercent >= 15)) return false;
      if (!q) return true;
      return (
        row.productCode.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.categoryName.toLowerCase().includes(q) ||
        row.brand.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q)
      );
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === "modal") return dir * (a.unitHpp - b.unitHpp);
      if (sortBy === "laba") return dir * (a.marginRegRp - b.marginRegRp);
      if (sortBy === "margin") return dir * (a.marginRegPercent - b.marginRegPercent);
      if (sortBy === "stock") return dir * (a.stockGlobal - b.stockGlobal);
      if (sortBy === "penjualan") return dir * (a.stockAssetHpp - b.stockAssetHpp);
      return dir * a.name.localeCompare(b.name);
    });
  }, [allCatalogRows, selectedCategory, catalogFilter, search, sortBy, sortDir]);

  const salesSummary = useMemo(
    () => summarizeHppSalesRows(filteredSalesRows),
    [filteredSalesRows]
  );

  const catalogSummary = useMemo(
    () => summarizeCatalogHppRows(filteredCatalogRows),
    [filteredCatalogRows]
  );

  const globalCatalogSummary = useMemo(
    () => summarizeCatalogHppRows(allCatalogRows),
    [allCatalogRows]
  );

  const toggleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(field);
      setSortDir(field === "name" ? "asc" : "desc");
    }
  };

  const openDetailFromSale = (row: HppSalesProductRow) => {
    setDetailModalData({
      productCode: row.productCode,
      name: row.name,
      categoryName: row.categoryName,
      brand: row.brand,
      type: row.type,
      color: row.color,
      sku: row.sku,
      expiryDate: row.expiryDate,
      stockGlobal: row.stockGlobal,
      minStock: row.minStock,
      unitHpp: row.unitHppCurrent || row.avgUnitHppSold,
      priceRegular: row.priceRegular || row.avgSellPrice,
      priceGold: row.priceGold,
      priceVip: row.priceVip,
      salesRow: row,
    });
  };

  const openDetailFromCatalog = (row: HppCatalogProductRow) => {
    const matchedSale =
      rawSalesRows.find((s) => s.productId === row.id) ||
      allSalesRows.find((s) => s.productId === row.id);
    setDetailModalData({
      productCode: row.productCode,
      name: row.name,
      categoryName: row.categoryName,
      brand: row.brand,
      type: row.type,
      color: row.color,
      sku: row.sku,
      expiryDate: row.expiryDate,
      stockGlobal: row.stockGlobal,
      minStock: row.minStock,
      unitHpp: row.unitHpp,
      priceRegular: row.priceRegular,
      priceGold: row.priceGold,
      priceVip: row.priceVip,
      salesRow: matchedSale,
    });
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const salesSheetData = filteredSalesRows.map((r) => ({
      Kode: r.productCode,
      "Nama Barang": r.name,
      Kategori: r.categoryName,
      Brand: r.brand || "-",
      SKU: r.sku || "-",
      "Stok Saat Ini": r.stockGlobal,
      "Qty Terjual": r.qtySold,
      "HPP / Unit": Math.round(r.avgUnitHppSold),
      Penjualan: Math.round(r.penjualan),
      "Modal (HPP)": Math.round(r.modalHpp),
      Diskon: Math.round(r.diskon),
      Laba: Math.round(r.laba),
      "Margin (%)": Number(r.marginPercent.toFixed(2)),
    }));
    salesSheetData.push({
      Kode: "TOTAL",
      "Nama Barang": `${salesSummary.totalSku} Produk`,
      Kategori: "-",
      Brand: "-",
      SKU: "-",
      "Stok Saat Ini": 0,
      "Qty Terjual": salesSummary.totalQty,
      "HPP / Unit": 0,
      Penjualan: Math.round(salesSummary.totalPenjualan),
      "Modal (HPP)": Math.round(salesSummary.totalModal),
      Diskon: Math.round(salesSummary.totalDiskon),
      Laba: Math.round(salesSummary.totalLaba),
      "Margin (%)": Number(salesSummary.avgMarginPercent.toFixed(2)),
    });

    const catalogSheetData = filteredCatalogRows.map((r) => ({
      Kode: r.productCode,
      "Nama Produk": r.name,
      Kategori: r.categoryName,
      Brand: r.brand || "-",
      SKU: r.sku || "-",
      Stok: r.stockGlobal,
      "HPP / Modal": r.unitHpp,
      "Harga Reguler": r.priceRegular,
      "Harga Gold": r.priceGold,
      "Harga VIP": r.priceVip,
      "Laba / Unit (Reg)": r.marginRegRp,
      "Margin Reg (%)": Number(r.marginRegPercent.toFixed(2)),
      "Nilai Aset HPP": r.stockAssetHpp,
    }));

    const wsSales = XLSX.utils.json_to_sheet(salesSheetData);
    const wsCatalog = XLSX.utils.json_to_sheet(catalogSheetData);
    XLSX.utils.book_append_sheet(wb, wsSales, "Penjualan & HPP");
    XLSX.utils.book_append_sheet(wb, wsCatalog, "Master HPP Produk");
    XLSX.writeFile(wb, `laporan-hpp-owner-${toLocalDateStr(new Date())}.xlsx`);
  };

  if (authLoading || role !== "owner") {
    return null;
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-14">
      {/* Header Banner (Khusus Owner) */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[11px] font-bold">
              <ShieldCheck className="h-3.5 w-3.5" /> Khusus Owner • Rahasia HPP &amp; Laba
            </div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              {lastSyncedAt
                ? `Tersinkron otomatis • ${lastSyncedAt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
                : "Menyinkronkan data..."}
            </div>
          </div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 tracking-normal">
            Laporan HPP &amp; Laba Produk
          </h1>
          <p className="text-gray-500 dark:text-gray-400 text-sm mt-0.5">
            Pantau harga modal (HPP), omzet penjualan, diskon, laba bersih per barang, dan nilai aset stok secara real-time.
          </p>
          {syncError && (
            <p className="text-xs font-semibold text-rose-600 mt-1">
              Peringatan sinkronisasi: {syncError}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
          <div className="inline-flex rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#13151a] p-1">
            <button
              type="button"
              onClick={() => setScopeAllBranches(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                scopeAllBranches
                  ? "bg-slate-900 text-white"
                  : "text-gray-600 dark:text-gray-400 hover:text-gray-900"
              }`}
            >
              Semua Cabang
            </button>
            <button
              type="button"
              onClick={() => setScopeAllBranches(false)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                !scopeAllBranches
                  ? "bg-slate-900 text-white"
                  : "text-gray-600 dark:text-gray-400 hover:text-gray-900"
              }`}
            >
              {activeBranch?.name || "Cabang Aktif"}
            </button>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={() => fetchData(false)}
            disabled={isLoading}
            className="font-semibold h-10"
          >
            <RefreshCw className={`h-4 w-4 mr-1.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>

          <Button
            type="button"
            onClick={handleExportExcel}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm h-10"
          >
            <Download className="h-4 w-4 mr-1.5" /> Export Excel
          </Button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="rounded-xl border border-gray-200 dark:border-gray-800 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Total Omzet Bersih</span>
            <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
            {formatRp(salesSummary.totalPenjualan - salesSummary.totalDiskon)}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            <span className="font-bold text-gray-700 dark:text-gray-200">{formatNumber(salesSummary.totalQty)} pcs</span> terjual ({salesSummary.totalSku} SKU)
          </p>
        </Card>

        <Card className="rounded-xl border border-gray-200 dark:border-gray-800 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Total Modal (HPP)</span>
            <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600">
              <Calculator className="h-4 w-4" />
            </div>
          </div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
            {formatRp(salesSummary.totalModal)}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Diskon periode:{" "}
            <span className="font-bold text-rose-600">{formatRp(salesSummary.totalDiskon)}</span>
          </p>
        </Card>

        <Card className="rounded-xl border border-gray-200 dark:border-gray-800 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Total Laba Barang</span>
            <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600">
              <Wallet className="h-4 w-4" />
            </div>
          </div>
          <div className={`text-xl font-bold tabular-nums ${salesSummary.totalLaba < 0 ? "text-rose-600" : "text-emerald-600"}`}>
            {formatRp(salesSummary.totalLaba)}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Rata-rata margin bersih:{" "}
            <span className="font-bold text-emerald-600">{salesSummary.avgMarginPercent.toFixed(1)}%</span>
          </p>
        </Card>

        <Card className="rounded-xl border border-gray-200 dark:border-gray-800 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Nilai Aset Stok (HPP)</span>
            <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-600">
              <Package className="h-4 w-4" />
            </div>
          </div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
            {formatRp(globalCatalogSummary.totalAssetHpp)}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {formatNumber(globalCatalogSummary.totalStock)} pcs ({globalCatalogSummary.totalSku} SKU)
            {globalCatalogSummary.zeroHppCount > 0 && (
              <span className="text-amber-600 font-bold ml-1.5">
                • {globalCatalogSummary.zeroHppCount} HPP Rp 0
              </span>
            )}
          </p>
        </Card>
      </div>

      {/* Main Content Container */}
      <div className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl shadow-xs overflow-hidden">
        {/* Tabs + Filter Toolbar */}
        <div className="p-4 border-b border-gray-100 dark:border-gray-800 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* Switch Tabs */}
            <div className="inline-flex bg-gray-100 dark:bg-[#1e2329] p-1 rounded-xl border border-gray-200 dark:border-gray-800 self-start">
              <button
                type="button"
                onClick={() => setActiveTab("sales")}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
                  activeTab === "sales"
                    ? "bg-white dark:bg-[#13151a] text-slate-900 dark:text-white shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Penjualan &amp; HPP Barang ({filteredSalesRows.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("catalog")}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
                  activeTab === "catalog"
                    ? "bg-white dark:bg-[#13151a] text-slate-900 dark:text-white shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                }`}
              >
                <Tag className="h-3.5 w-3.5" />
                Daftar HPP Master Produk ({filteredCatalogRows.length})
              </button>
            </div>

            {/* Period Presets (for Sales Tab) or Quick Catalog Filters */}
            {activeTab === "sales" ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGroupByProduct((prev) => !prev)}
                  title="Gabungkan semua ukuran minus/warna milik 1 produk menjadi 1 baris ringkas"
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                    groupByProduct
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-gray-50 dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800 hover:bg-gray-100"
                  }`}
                >
                  {groupByProduct ? "✓ Gabung 1 Produk" : "Per Varian/Minus"}
                </button>
                {(
                  [
                    { key: "all", label: "Semua Periode" },
                    { key: "today", label: "Hari Ini" },
                    { key: "7d", label: "7 Hari" },
                    { key: "30d", label: "30 Hari" },
                    { key: "month", label: "Bulan Ini" },
                    { key: "prev_month", label: "Bulan Lalu" },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => applyPreset(p.key)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      periodPreset === p.key
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-gray-50 dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800 hover:bg-gray-100"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCatalogFilter("ALL")}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                    catalogFilter === "ALL"
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-gray-50 dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800"
                  }`}
                >
                  Semua SKU ({allCatalogRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogFilter("ZERO_HPP")}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                    catalogFilter === "ZERO_HPP"
                      ? "bg-amber-600 text-white border-amber-600"
                      : "bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
                  }`}
                >
                  HPP Rp 0 ({globalCatalogSummary.zeroHppCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogFilter("LOW_MARGIN")}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                    catalogFilter === "LOW_MARGIN"
                      ? "bg-rose-600 text-white border-rose-600"
                      : "bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800"
                  }`}
                >
                  Margin &lt; 15% ({globalCatalogSummary.lowMarginCount})
                </button>
              </div>
            )}
          </div>

          {/* Search, Category & Date Range Controls */}
          <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari kode barang, nama produk, brand, atau SKU..."
                className="w-full pl-9 pr-8 py-2 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="py-2 px-3 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm font-medium text-gray-700 dark:text-gray-200"
            >
              <option value="ALL">Semua Kategori</option>
              {categoriesList.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            {activeTab === "sales" && (
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="month"
                  value={selectedMonthValue}
                  onChange={(e) => applyMonthFilter(e.target.value)}
                  className="px-2.5 py-2 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-xs font-medium"
                  aria-label="Pilih Bulan"
                  title="Pilih Bulan Cepat"
                />
                <div className="relative flex items-center">
                  <Calendar className="h-3.5 w-3.5 text-gray-400 absolute left-2.5 pointer-events-none" />
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      setPeriodPreset("custom");
                      setStartDate(e.target.value);
                    }}
                    className="pl-8 pr-2 py-2 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-xs font-medium"
                    aria-label="Dari Tanggal"
                  />
                </div>
                <span className="text-xs text-gray-400">s/d</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setPeriodPreset("custom");
                    setEndDate(e.target.value);
                  }}
                  className="px-2.5 py-2 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-xs font-medium"
                  aria-label="Sampai Tanggal"
                />
              </div>
            )}
          </div>

          {activeTab === "sales" && archivedTrxCount > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
              <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Periode ini menyertakan <strong>{archivedTrxCount} transaksi arsip ({archivedItemCount} item)</strong> yang dipulihkan otomatis dari{" "}
                <strong>Mutasi Stok</strong> (karena pembatasan 100 transaksi lama pada tabel penjualan; saat ini batas tersebut sudah dihapus untuk seluruh transaksi baru). Nilai arsip dihitung menggunakan harga reguler &amp; HPP produk saat ini.
              </span>
            </div>
          )}
        </div>

        {/* TAB 1: PENJUALAN & HPP BARANG (SID RETAIL STYLE + PRODUCT INFO) */}
        {activeTab === "sales" && (
          <>
            <div className="w-full overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-gray-50/80 dark:bg-[#1a1f26] border-b border-gray-200 dark:border-gray-800 text-xs">
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 whitespace-nowrap">Kode</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3">
                      <button type="button" onClick={() => toggleSort("name")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        Nama Barang &amp; Info <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 whitespace-nowrap">Kategori</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-center whitespace-nowrap">Stok</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort("qty")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        Qty <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort("penjualan")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        Penjualan <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort("modal")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        Modal (HPP) <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">Diskon</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort("laba")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        Laba &amp; Margin <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-center whitespace-nowrap">Info</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-12 text-gray-500">
                        Memuat data HPP &amp; penjualan...
                      </TableCell>
                    </TableRow>
                  ) : filteredSalesRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-12 text-gray-500">
                        Belum ada data penjualan produk pada filter/periode ini.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredSalesRows.map((row) => (
                      <TableRow
                        key={row.key}
                        onClick={() => openDetailFromSale(row)}
                        className="border-b border-gray-100 dark:border-gray-800/60 hover:bg-blue-50/40 dark:hover:bg-[#1e2329] cursor-pointer transition-colors text-xs"
                      >
                        <TableCell className="px-3 py-2.5 font-mono font-semibold text-gray-600 dark:text-gray-400 whitespace-nowrap">
                          {row.productCode}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 min-w-[200px]">
                          <div className="font-bold text-gray-900 dark:text-gray-100 leading-snug">
                            {row.name}
                          </div>
                          {row.variantSummary && (
                            <div className="text-[10px] font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/60 rounded px-1.5 py-0.5 mt-1 leading-snug">
                              Varian terjual: {row.variantSummary}
                            </div>
                          )}
                          <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>HPP/pcs: <strong className="text-gray-700 dark:text-gray-300">{formatRp(row.avgUnitHppSold)}</strong></span>
                            <span>• Jual/pcs: {formatRp(row.avgSellPrice)}</span>
                            {row.brand && <span>• {row.brand}</span>}
                            {row.color && <span>• {row.color}</span>}
                          </div>
                        </TableCell>
                        <TableCell className="px-3 py-2.5 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-semibold text-[11px]">
                            {row.categoryName}
                          </span>
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex items-center justify-center min-w-[26px] px-1.5 py-0.5 rounded-full font-bold text-[11px] ${
                              row.stockGlobal <= 0
                                ? "bg-rose-100 text-rose-700"
                                : row.stockGlobal <= 5
                                ? "bg-amber-100 text-amber-700"
                                : "bg-emerald-100 text-emerald-700"
                            }`}
                          >
                            {row.stockGlobal}
                          </span>
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right font-bold tabular-nums text-gray-800 dark:text-gray-200 whitespace-nowrap">
                          {formatNumber(row.qtySold)}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-100 whitespace-nowrap">
                          {formatNumber(row.penjualan)}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right font-semibold tabular-nums text-amber-700 dark:text-amber-400 whitespace-nowrap">
                          {row.hasZeroHpp ? (
                            <span className="inline-flex items-center gap-1 text-rose-600" title="HPP produk belum diisi (Rp 0)">
                              <AlertTriangle className="h-3 w-3" /> 0
                            </span>
                          ) : (
                            formatNumber(row.modalHpp)
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right tabular-nums text-gray-600 dark:text-gray-400 whitespace-nowrap">
                          {formatNumber(row.diskon)}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                          <div className={`font-bold ${row.laba < 0 ? "text-rose-600" : "text-emerald-600 dark:text-emerald-400"}`}>
                            {formatNumber(row.laba)}
                          </div>
                          <div className="text-[10px] text-gray-500">
                            {row.marginPercent.toFixed(1)}%
                          </div>
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDetailFromSale(row);
                            }}
                            title="Lihat Detail Produk & HPP"
                            className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-100 dark:hover:bg-blue-950/50 transition-colors"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {/* Summary Footer Bar (persis seperti contoh SID Retail) */}
            <div className="bg-blue-50/90 dark:bg-blue-950/40 border-t border-blue-200 dark:border-blue-900 px-4 py-3 text-xs font-bold text-blue-950 dark:text-blue-100 flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <span>
                Total Qty : <span className="tabular-nums">{formatNumber(salesSummary.totalQty)}</span>
              </span>
              <span>
                Total Penjualan : <span className="tabular-nums">{formatNumber(salesSummary.totalPenjualan)}</span>
              </span>
              <span>
                Total Modal (HPP) : <span className="tabular-nums text-amber-800 dark:text-amber-300">{formatNumber(salesSummary.totalModal)}</span>
              </span>
              <span>
                Total Diskon : <span className="tabular-nums">{formatNumber(salesSummary.totalDiskon)}</span>
              </span>
              <span>
                Total Laba :{" "}
                <span className={`tabular-nums ${salesSummary.totalLaba < 0 ? "text-rose-600" : "text-emerald-700 dark:text-emerald-300"}`}>
                  {formatNumber(salesSummary.totalLaba)} ({salesSummary.avgMarginPercent.toFixed(1)}%)
                </span>
              </span>
            </div>
          </>
        )}

        {/* TAB 2: DAFTAR HPP MASTER PRODUK (SEMUA SKU AKTIF) */}
        {activeTab === "catalog" && (
          <>
            <div className="w-full overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-gray-50/80 dark:bg-[#1a1f26] border-b border-gray-200 dark:border-gray-800 text-xs">
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 whitespace-nowrap">Kode</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3">
                      <button type="button" onClick={() => toggleSort("name")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        Nama Produk &amp; Spesifikasi <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 whitespace-nowrap">Kategori</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-center whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort("stock")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        Stok <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort("modal")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        HPP / Modal <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">Harga Reguler</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">Gold / VIP</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => toggleSort("margin")} className="inline-flex items-center gap-1 hover:text-gray-900">
                        Laba &amp; Margin <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-right whitespace-nowrap">Nilai Aset HPP</TableHead>
                    <TableHead className="font-bold text-gray-600 dark:text-gray-300 py-3 px-3 text-center whitespace-nowrap">Detail</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-12 text-gray-500">
                        Memuat katalog HPP produk...
                      </TableCell>
                    </TableRow>
                  ) : filteredCatalogRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-12 text-gray-500">
                        Tidak ada produk yang cocok dengan filter ini.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredCatalogRows.map((row) => (
                      <TableRow
                        key={row.id}
                        onClick={() => openDetailFromCatalog(row)}
                        className="border-b border-gray-100 dark:border-gray-800/60 hover:bg-blue-50/40 dark:hover:bg-[#1e2329] cursor-pointer transition-colors text-xs"
                      >
                        <TableCell className="px-3 py-2.5 font-mono font-semibold text-gray-600 dark:text-gray-400 whitespace-nowrap">
                          {row.productCode}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 min-w-[200px]">
                          <div className="font-bold text-gray-900 dark:text-gray-100 leading-snug">{row.name}</div>
                          {(row.type || row.color || row.sku) && (
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 flex flex-wrap gap-x-2">
                              {row.type && <span>Tipe: {row.type}</span>}
                              {row.color && <span>Warna: {row.color}</span>}
                              {row.sku && <span>Ukuran: {row.sku}</span>}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-semibold text-[11px]">
                            {row.categoryName}
                          </span>
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex items-center justify-center min-w-[26px] px-1.5 py-0.5 rounded-full font-bold text-[11px] ${
                              row.stockGlobal <= 0
                                ? "bg-rose-100 text-rose-700"
                                : row.stockGlobal <= 5
                                ? "bg-amber-100 text-amber-700"
                                : "bg-emerald-100 text-emerald-700"
                            }`}
                          >
                            {row.stockGlobal}
                          </span>
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right font-bold tabular-nums whitespace-nowrap">
                          {row.hasZeroHpp ? (
                            <span className="inline-flex items-center gap-1 text-amber-600 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded font-bold">
                              <AlertTriangle className="h-3 w-3" /> Rp 0
                            </span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400">{formatRp(row.unitHpp)}</span>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap text-gray-900 dark:text-gray-100">
                          {formatRp(row.priceRegular)}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap text-[11px] text-gray-600 dark:text-gray-400">
                          <div>G: {formatNumber(row.priceGold || row.priceRegular)}</div>
                          <div>V: {formatNumber(row.priceVip || row.priceRegular)}</div>
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                          <div className={`font-bold ${row.marginRegRp < 0 ? "text-rose-600" : "text-emerald-600 dark:text-emerald-400"}`}>
                            {formatNumber(row.marginRegRp)}
                          </div>
                          <div className="text-[10px] text-gray-500">{row.marginRegPercent.toFixed(1)}%</div>
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-right font-bold tabular-nums whitespace-nowrap text-gray-900 dark:text-gray-100">
                          {formatRp(row.stockAssetHpp)}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDetailFromCatalog(row);
                            }}
                            title="Lihat Detail Produk & HPP"
                            className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-100 dark:hover:bg-blue-950/50 transition-colors"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="bg-blue-50/90 dark:bg-blue-950/40 border-t border-blue-200 dark:border-blue-900 px-4 py-3 text-xs font-bold text-blue-950 dark:text-blue-100 flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <span>
                Total SKU : <span className="tabular-nums">{catalogSummary.totalSku}</span>
              </span>
              <span>
                Total Stok : <span className="tabular-nums">{formatNumber(catalogSummary.totalStock)} pcs</span>
              </span>
              <span>
                Total Nilai Aset HPP : <span className="tabular-nums text-amber-800 dark:text-amber-300">{formatRp(catalogSummary.totalAssetHpp)}</span>
              </span>
              <span>
                Potensi Omzet (Reguler) : <span className="tabular-nums text-emerald-700 dark:text-emerald-300">{formatRp(catalogSummary.totalPotentialRevenue)}</span>
              </span>
            </div>
          </>
        )}
      </div>

      {/* Modal Detail Informasi Produk & HPP (Owner) */}
      <Dialog open={!!detailModalData} onOpenChange={(open) => !open && setDetailModalData(null)}>
        <DialogContent className="w-[95vw] sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Package className="h-5 w-5 text-blue-600" />
              Detail Informasi Produk &amp; HPP
            </DialogTitle>
          </DialogHeader>

          {detailModalData && (() => {
            const d = detailModalData;
            const goldPrice = d.priceGold > 0 ? d.priceGold : d.priceRegular;
            const vipPrice = d.priceVip > 0 ? d.priceVip : d.priceRegular;
            const regMargin = d.priceRegular - d.unitHpp;
            const goldMargin = goldPrice - d.unitHpp;
            const vipMargin = vipPrice - d.unitHpp;
            const regPct = d.priceRegular > 0 ? (regMargin / d.priceRegular) * 100 : 0;
            const goldPct = goldPrice > 0 ? (goldMargin / goldPrice) * 100 : 0;
            const vipPct = vipPrice > 0 ? (vipMargin / vipPrice) * 100 : 0;

            return (
              <div className="space-y-4 pt-2 text-xs">
                {/* Identitas Produk */}
                <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300">
                        {d.productCode}
                      </span>
                      <h3 className="text-base font-bold text-gray-900 dark:text-gray-100 mt-1.5">
                        {d.name}
                      </h3>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 font-bold text-[11px]">
                      {d.categoryName}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-gray-200/70 dark:border-gray-800 text-[11px]">
                    <div>
                      <span className="text-gray-400 block">Tipe Produk</span>
                      <span className="font-semibold text-gray-800 dark:text-gray-200">{d.type || "-"}</span>
                    </div>
                    <div>
                      <span className="text-gray-400 block">Warna / Motif</span>
                      <span className="font-semibold text-gray-800 dark:text-gray-200">{d.color || "-"}</span>
                    </div>
                    <div>
                      <span className="text-gray-400 block">Ukuran / Minus</span>
                      <span className="font-semibold text-gray-800 dark:text-gray-200">{d.sku || "-"}</span>
                    </div>
                    <div>
                      <span className="text-gray-400 block">Stok Tersedia</span>
                      <span className="font-bold text-gray-900 dark:text-gray-100">{d.stockGlobal} pcs</span>
                    </div>
                    <div>
                      <span className="text-gray-400 block">Min. Stok</span>
                      <span className="font-semibold text-gray-800 dark:text-gray-200">{d.minStock} pcs</span>
                    </div>
                    <div>
                      <span className="text-gray-400 block">Kadaluarsa</span>
                      <span className="font-semibold text-gray-800 dark:text-gray-200">
                        {d.expiryDate ? new Date(d.expiryDate).toLocaleDateString("id-ID") : "-"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Struktur HPP & Harga Jual per Level */}
                <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-900 dark:text-amber-200">HPP / Harga Modal Satuan</span>
                    <span className="text-base font-extrabold text-amber-700 dark:text-amber-300 tabular-nums">
                      {formatRp(d.unitHpp)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-amber-800 dark:text-amber-300 border-t border-amber-200/70 dark:border-amber-800/50 pt-2">
                    <span>Total Nilai Aset Stok ({d.stockGlobal} pcs × HPP)</span>
                    <span className="font-bold tabular-nums">{formatRp(Math.max(0, d.stockGlobal) * d.unitHpp)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="p-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#13151a]">
                    <span className="text-[10px] font-bold text-gray-400 uppercase block">Reguler</span>
                    <div className="font-bold text-sm text-gray-900 dark:text-gray-100 mt-0.5 tabular-nums">{formatRp(d.priceRegular)}</div>
                    <div className={`text-[11px] font-semibold mt-1 tabular-nums ${regMargin < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                      Laba: {formatRp(regMargin)} ({regPct.toFixed(1)}%)
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20">
                    <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400 uppercase block">Gold</span>
                    <div className="font-bold text-sm text-gray-900 dark:text-gray-100 mt-0.5 tabular-nums">{formatRp(goldPrice)}</div>
                    <div className={`text-[11px] font-semibold mt-1 tabular-nums ${goldMargin < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                      Laba: {formatRp(goldMargin)} ({goldPct.toFixed(1)}%)
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-950/20">
                    <span className="text-[10px] font-bold text-purple-700 dark:text-purple-400 uppercase block">VIP</span>
                    <div className="font-bold text-sm text-gray-900 dark:text-gray-100 mt-0.5 tabular-nums">{formatRp(vipPrice)}</div>
                    <div className={`text-[11px] font-semibold mt-1 tabular-nums ${vipMargin < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                      Laba: {formatRp(vipMargin)} ({vipPct.toFixed(1)}%)
                    </div>
                  </div>
                </div>

                {/* Performa Penjualan Periode Aktif */}
                {d.salesRow && (
                  <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2">
                    <div className="font-bold text-emerald-900 dark:text-emerald-200">
                      Ringkasan Penjualan Produk (Periode Aktif)
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                      <div>
                        <span className="text-gray-500 block">Transaksi / Qty</span>
                        <span className="font-bold text-gray-900 dark:text-gray-100">
                          {d.salesRow.transactionCount} trx • {d.salesRow.qtySold} pcs
                        </span>
                      </div>
                      <div>
                        <span className="text-gray-500 block">Penjualan</span>
                        <span className="font-bold text-gray-900 dark:text-gray-100 tabular-nums">{formatRp(d.salesRow.penjualan)}</span>
                      </div>
                      <div>
                        <span className="text-gray-500 block">Modal (HPP)</span>
                        <span className="font-bold text-amber-700 dark:text-amber-300 tabular-nums">{formatRp(d.salesRow.modalHpp)}</span>
                      </div>
                      <div>
                        <span className="text-gray-500 block">Diskon</span>
                        <span className="font-bold text-gray-800 dark:text-gray-200 tabular-nums">{formatRp(d.salesRow.diskon)}</span>
                      </div>
                      <div>
                        <span className="text-gray-500 block">Laba Bersih</span>
                        <span className={`font-extrabold tabular-nums ${d.salesRow.laba < 0 ? "text-rose-600" : "text-emerald-700 dark:text-emerald-300"}`}>
                          {formatRp(d.salesRow.laba)} ({d.salesRow.marginPercent.toFixed(1)}%)
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div className="pt-2 flex justify-end">
                  <Button type="button" variant="outline" onClick={() => setDetailModalData(null)}>
                    Tutup
                  </Button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
