"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { TrendingUp, PackageSearch, Wallet, AlertTriangle, Truck, ArrowUpRight, ArrowDownRight, ShieldCheck } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { fetchAllPages, subscribeErpDataChanges } from "@/lib/supabase/db";
import { reportsService } from "@/lib/services";
import { useAuth } from "@/components/providers/auth-provider";
import { useRouter } from "next/navigation";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { reconstructArchivedSalesFromMovements } from "@/lib/hpp-report";

export default function OwnerDashboardPage() {
  const { role, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && role && role !== "owner") router.push("/pos");
  }, [role, loading, router]);

  const [totalOmzet, setTotalOmzet] = useState(0);
  const [totalLabaKotor, setTotalLabaKotor] = useState(0);
  const [bebanOps, setBebanOps] = useState(0);
  const [labaBersih, setLabaBersih] = useState(0);
  const [asetStok, setAsetStok] = useState(0);
  const [outOfStockCount, setOutOfStockCount] = useState(0);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [saldoKas, setSaldoKas] = useState(0);
  const [slowMovingTotal, setSlowMovingTotal] = useState(0);
  const [slowMovingCount, setSlowMovingCount] = useState(0);
  const [supplierDebtTotal, setSupplierDebtTotal] = useState(0);
  const [supplierDebtInvoices, setSupplierDebtInvoices] = useState(0);
  const [omzetChart7d, setOmzetChart7d] = useState<{ name: string; omzet: number }[]>([]);
  const [topCategories, setTopCategories] = useState<{ name: string; qty: number; revenue: number }[]>([]);

  const fetchMetrics = useCallback(async () => {
    try {
      const now = new Date();
      const start7d = new Date(now);
      start7d.setDate(start7d.getDate() - 6);
      const start7dIso = new Date(
        start7d.getFullYear(),
        start7d.getMonth(),
        start7d.getDate(),
        0,
        0,
        0
      ).toISOString();

      const [metrics, productsData, kasRes, purchasesRes, slowItems, salesAll, movAll] =
        await Promise.all([
          reportsService.getDashboardMetrics(),
          fetchAllPages<any>((from, to) =>
            supabase
              .from("products")
              .select("id, cost_price, price_regular, stock_global, min_stock, categories(name)")
              .is("deleted_at", null)
              .range(from, to) as any
          ),
          supabase.from("cash_registers").select("balance").eq("is_active", true),
          fetchAllPages<any>((from, to) =>
            supabase
              .from("purchases")
              .select("debt_balance, payment_status")
              .gt("debt_balance", 0)
              .range(from, to) as any
          ),
          reportsService.getSlowMovingProducts(30),
          fetchAllPages<any>((from, to) =>
            supabase
              .from("sales")
              .select("id, status, total_amount, created_at, sale_items(product_id, qty, subtotal, products(categories(name)))")
              .range(from, to) as any
          ),
          fetchAllPages<any>((from, to) =>
            supabase
              .from("stock_movements")
              .select("id, product_id, movement_type, qty_change, reference_table, reference_id, notes, created_at, products(id, name, price_regular, cost_price, categories(name))")
              .in("movement_type", ["SALE", "SALE_CANCEL", "SALE_DELETE"])
              .range(from, to) as any
          ),
        ]);

      if (metrics) {
        setTotalOmzet(metrics.gross_sales || 0);
        setTotalLabaKotor(metrics.gross_profit || 0);
        setBebanOps(metrics.operating_expenses || 0);
        setLabaBersih(metrics.net_profit || 0);
      }

      const prodMap = new Map<string, any>();
      let asset = 0;
      let oos = 0;
      let low = 0;
      for (const p of productsData) {
        prodMap.set(p.id, p);
        const st = Number(p.stock_global) || 0;
        const minSt = p.min_stock != null ? Number(p.min_stock) : 5;
        asset += (Number(p.cost_price) || 0) * Math.max(0, st);
        if (st <= 0) oos += 1;
        else if (st <= minSt) low += 1;
      }
      setAsetStok(asset);
      setOutOfStockCount(oos);
      setLowStockCount(low);

      if (kasRes.data) {
        setSaldoKas(kasRes.data.reduce((acc, curr) => acc + (Number(curr.balance) || 0), 0));
      }

      setSupplierDebtTotal(purchasesRes.reduce((acc, p) => acc + (Number(p.debt_balance) || 0), 0));
      setSupplierDebtInvoices(purchasesRes.length);

      setSlowMovingCount(slowItems.length);
      setSlowMovingTotal(slowItems.reduce((acc: number, s: any) => acc + (Number(s.trapped_cost) || 0), 0));

      const validSales = salesAll.filter(
        (s: any) => !["CANCELLED", "VOID", "RETURNED", "REFUNDED", "FAILED", "HOLD", "PENDING"].includes((s.status || "COMPLETED").toUpperCase())
      );
      const { archivedSales } = reconstructArchivedSalesFromMovements(movAll, validSales, prodMap);
      const combinedSales = [...validSales, ...archivedSales];

      const dayBuckets = new Map<string, { label: string; omzet: number }>();
      for (let i = 0; i < 7; i++) {
        const d = new Date(start7d);
        d.setDate(start7d.getDate() + i);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const label = d.toLocaleDateString("id-ID", { weekday: "short", day: "numeric" });
        dayBuckets.set(key, { label, omzet: 0 });
      }

      const catTotals = new Map<string, { qty: number; revenue: number }>();
      const start7dMs = new Date(start7dIso).getTime();

      for (const s of combinedSales) {
        const ts = new Date(s.created_at);
        if (ts.getTime() >= start7dMs) {
          const key = `${ts.getFullYear()}-${String(ts.getMonth() + 1).padStart(2, "0")}-${String(ts.getDate()).padStart(2, "0")}`;
          const b = dayBuckets.get(key);
          if (b) b.omzet += Number(s.total_amount) || 0;
        }
        for (const it of s.sale_items || []) {
          const prod = prodMap.get(it.product_id) || it.products;
          const catName = prod?.categories?.name || "Umum";
          const prev = catTotals.get(catName) || { qty: 0, revenue: 0 };
          prev.qty += Number(it.qty) || 0;
          prev.revenue += Number(it.subtotal) || 0;
          catTotals.set(catName, prev);
        }
      }

      setOmzetChart7d(Array.from(dayBuckets.values()).map((b) => ({ name: b.label, omzet: b.omzet })));
      setTopCategories(
        Array.from(catTotals.entries())
          .map(([name, v]) => ({ name, ...v }))
          .sort((a, b) => b.revenue - a.revenue)
          .slice(0, 5)
      );
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    if (loading || role !== "owner") return;
    fetchMetrics();
    const onFocus = () => fetchMetrics();
    window.addEventListener("focus", onFocus);
    const unsub = subscribeErpDataChanges(() => fetchMetrics());
    return () => {
      window.removeEventListener("focus", onFocus);
      unsub();
    };
  }, [loading, role, fetchMetrics]);

  if (role !== "owner") return null;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-10">
      {/* Banner */}
      <div className="bg-[#2539c3] rounded-2xl p-8 text-white relative overflow-hidden shadow-sm">
        <div className="absolute -right-10 -top-10 opacity-10">
          <ShieldCheck className="w-64 h-64" />
        </div>
        <div className="relative z-10">
          <h1 className="text-3xl font-bold mb-2 tracking-normal">Executive Dashboard (Owner)</h1>
          <p className="text-blue-100 font-medium mb-6 text-sm">
            Pusat kendali komprehensif omzet, laba rugi otomatis, aset stok, dan arus kas seluruh cabang.
          </p>
          <div className="flex flex-wrap gap-2.5">
            <Link
              href="/laporan-utama"
              className="bg-white text-blue-800 hover:bg-blue-50 transition-colors text-xs font-bold px-4 py-2.5 rounded-lg shadow-xs"
            >
              Buka Laba Rugi &amp; Laporan WA &rarr;
            </Link>
            <Link
              href="/laporan-hpp"
              className="bg-white/20 hover:bg-white/30 transition-colors text-white text-xs font-bold px-4 py-2.5 rounded-lg backdrop-blur-sm"
            >
              Rincian HPP Produk
            </Link>
          </div>
        </div>
      </div>

      {/* Primary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <Card className="rounded-2xl border-gray-100 dark:border-gray-800/50 shadow-sm overflow-hidden p-6">
          <div className="w-10 h-10 bg-blue-50 text-blue-500 rounded-lg flex items-center justify-center mb-4">
            <TrendingUp className="h-5 w-5" />
          </div>
          <p className="text-xs font-bold text-gray-500 dark:text-gray-400 mb-1">Total Omzet Keseluruhan</p>
          <h3 className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
            Rp {Math.round(totalOmzet).toLocaleString("id-ID")}
          </h3>
          <p className="text-[11px] text-gray-400 mt-1">Sinkron aktif + arsip mutasi stok</p>
        </Card>

        <Card className="rounded-2xl border-gray-100 dark:border-gray-800/50 shadow-sm overflow-hidden p-6">
          <div className="w-10 h-10 bg-green-50 text-green-500 rounded-lg flex items-center justify-center mb-4">
            <ArrowUpRight className="h-5 w-5" />
          </div>
          <p className="text-xs font-bold text-gray-500 dark:text-gray-400 mb-1">Laba Bersih (Setelah Biaya)</p>
          <h3 className={`text-2xl font-bold tabular-nums ${labaBersih < 0 ? "text-rose-600" : "text-emerald-600"}`}>
            {labaBersih < 0 ? "-" : ""}Rp {Math.abs(Math.round(labaBersih)).toLocaleString("id-ID")}
          </h3>
          <p className="text-[11px] text-gray-400 mt-1">
            Laba Kotor Rp {Math.round(totalLabaKotor).toLocaleString("id-ID")} - Biaya Rp {Math.round(bebanOps).toLocaleString("id-ID")}
          </p>
        </Card>

        <Card className="rounded-2xl border-gray-100 dark:border-gray-800/50 shadow-sm overflow-hidden p-6">
          <div className="w-10 h-10 bg-orange-50 text-orange-500 rounded-lg flex items-center justify-center mb-4">
            <PackageSearch className="h-5 w-5" />
          </div>
          <p className="text-xs font-bold text-gray-500 dark:text-gray-400 mb-1">Nilai Aset Stok (HPP)</p>
          <h3 className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
            Rp {Math.round(asetStok).toLocaleString("id-ID")}
          </h3>
          <Link href="/products" className="inline-block mt-2 text-xs font-bold text-blue-600 hover:underline">
            {outOfStockCount} habis • {lowStockCount} menipis &rarr;
          </Link>
        </Card>

        <Card className="rounded-2xl border-gray-100 dark:border-gray-800/50 shadow-sm overflow-hidden p-6">
          <div className="w-10 h-10 bg-purple-50 text-purple-500 rounded-lg flex items-center justify-center mb-4">
            <Wallet className="h-5 w-5" />
          </div>
          <p className="text-xs font-bold text-gray-500 dark:text-gray-400 mb-1">Saldo Kas Toko Utama</p>
          <h3 className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
            Rp {Math.round(saldoKas).toLocaleString("id-ID")}
          </h3>
          <Link href="/cashflow" className="inline-block mt-2 text-xs font-bold text-purple-600 hover:underline">
            Lihat Buku Kas &rarr;
          </Link>
        </Card>
      </div>

      {/* Warning Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card className="rounded-2xl border-l-4 border-l-red-500 border-gray-100 shadow-sm p-6 relative">
          <AlertTriangle className="absolute top-6 right-6 h-5 w-5 text-red-500" />
          <p className="text-sm font-bold text-gray-700 dark:text-gray-300 mb-2">Stok Mengendap &gt;30 Hari</p>
          <h3 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-1 tabular-nums">
            Rp {Math.round(slowMovingTotal).toLocaleString("id-ID")}
          </h3>
          <p className="text-xs text-gray-400">Terdiri dari {slowMovingCount} jenis barang</p>
        </Card>

        <Card className="rounded-2xl border-l-4 border-l-orange-500 border-gray-100 shadow-sm p-6 relative">
          <Truck className="absolute top-6 right-6 h-5 w-5 text-orange-500" />
          <p className="text-sm font-bold text-gray-700 dark:text-gray-300 mb-2">Total Utang Supplier</p>
          <h3 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-1 tabular-nums">
            Rp {Math.round(supplierDebtTotal).toLocaleString("id-ID")}
          </h3>
          <p className="text-xs text-gray-400">Belum Lunas: {supplierDebtInvoices} Faktur</p>
        </Card>

        <Card className="rounded-2xl border-l-4 border-l-yellow-500 border-gray-100 shadow-sm p-6 relative">
          <ArrowDownRight className="absolute top-6 right-6 h-5 w-5 text-yellow-500" />
          <p className="text-sm font-bold text-gray-700 dark:text-gray-300 mb-2">Beban Operasional (Kas Keluar)</p>
          <h3 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-1 tabular-nums">
            Rp {Math.round(bebanOps).toLocaleString("id-ID")}
          </h3>
          <p className="text-xs text-gray-400">Otomatis terpotong di Laba Bersih</p>
        </Card>
      </div>

      {/* Charts section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="rounded-2xl border border-gray-100 dark:border-gray-800/50 shadow-sm p-6 lg:col-span-2 h-[350px] flex flex-col">
          <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200 mb-6">Tren Omzet (7 Hari Terakhir)</h3>
          <div className="flex-1 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={omzetChart7d} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: "#6b7280" }}
                  axisLine={{ stroke: "#9ca3af" }}
                  tickLine={{ stroke: "#9ca3af" }}
                  tickMargin={12}
                />
                <YAxis
                  tickFormatter={(val) => (val === 0 ? "0" : val >= 1000 ? Math.round(val / 1000) + "k" : val)}
                  tick={{ fontSize: 11, fill: "#6b7280" }}
                  axisLine={{ stroke: "#9ca3af" }}
                  tickLine={{ stroke: "#9ca3af" }}
                  width={50}
                  domain={[0, "auto"]}
                  allowDecimals={false}
                />
                <Tooltip
                  formatter={(value: any) => ["Rp " + Number(value).toLocaleString("id-ID"), "Omzet"]}
                  contentStyle={{ borderRadius: "12px", border: "1px solid #f3f4f6", boxShadow: "0 10px 15px -3px rgb(0 0 0 / 0.05)" }}
                />
                <Area type="monotone" dataKey="omzet" stroke="#3b82f6" strokeWidth={2} fillOpacity={0.12} fill="#3b82f6" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="rounded-2xl border border-gray-100 dark:border-gray-800/50 shadow-sm p-6 h-[350px] flex flex-col">
          <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200 mb-4">Kategori Terlaris (Top 5)</h3>
          {topCategories.length === 0 ? (
            <div className="flex items-center justify-center flex-1 text-gray-400">Belum ada data.</div>
          ) : (
            <div className="space-y-3 flex-1 overflow-y-auto">
              {topCategories.map((c, idx) => (
                <div key={c.name} className="flex items-center justify-between p-2.5 rounded-xl bg-gray-50 dark:bg-[#1e2329]">
                  <div>
                    <p className="text-xs font-bold text-gray-900 dark:text-gray-100">
                      #{idx + 1} {c.name}
                    </p>
                    <p className="text-[11px] text-gray-500">{c.qty.toLocaleString("id-ID")} pcs terjual</p>
                  </div>
                  <span className="text-xs font-bold text-blue-600 tabular-nums">
                    Rp {Math.round(c.revenue).toLocaleString("id-ID")}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
