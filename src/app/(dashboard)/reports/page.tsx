"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { ArrowRight, RefreshCw } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { fetchAllPages, scopeBranch, subscribeErpDataChanges } from "@/lib/supabase/db";
import { reportsService } from "@/lib/services";
import type { FullDashboardMetrics } from "@/lib/services/reports.service";
import { auditService } from "@/lib/services/audit.service";
import { toLocalDateKey } from "@/lib/sales-history";

const fmtRp = (v: number) => {
  const r = Math.round(Number(v) || 0);
  return `${r < 0 ? "-" : ""}Rp ${Math.abs(r).toLocaleString("id-ID")}`;
};

export default function LaporanLamaPage() {
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<FullDashboardMetrics | null>(null);
  const [spRankings, setSpRankings] = useState<any[]>([]);
  const [expiredItems, setExpiredItems] = useState<any[]>([]);
  const [slowItems, setSlowItems] = useState<any[]>([]);
  const [tierCounts, setTierCounts] = useState({ regular: 0, gold: 0, vip: 0 });
  const [audits, setAudits] = useState<any[]>([]);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [registerRows, setRegisterRows] = useState<any[]>([]);
  const [closings, setClosings] = useState<any[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const now = new Date();
      const monthStart = toLocalDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
      const todayKey = toLocalDateKey(now);

      const [
        plRes,
        rpcRes,
        slowRes,
        prodRows,
        tierRows,
        auditRows,
        adjRes,
        regRes,
        cfRows,
        closeRes,
      ] = await Promise.all([
        reportsService.getDashboardMetrics({ startDate: monthStart, endDate: todayKey }),
        supabase.rpc("get_dashboard_stats", { p_branch_id: null }),
        reportsService.getSlowMovingProducts(30),
        fetchAllPages<any>((from, to) =>
          scopeBranch(
            supabase
              .from("products")
              .select("id, product_code, name, stock_global, expiry_date")
              .is("deleted_at", null) as any
          ).range(from, to) as any
        ),
        fetchAllPages<any>((from, to) =>
          supabase
            .from("sale_items")
            .select("qty, price_at_sale, products(price_regular, price_gold, price_vip), sales!inner(created_at, status, customers(customer_level))")
            .gte("sales.created_at", new Date(`${monthStart}T00:00:00+07:00`).toISOString())
            .range(from, to) as any
        ),
        auditService.getLogs(),
        scopeBranch(
          supabase
            .from("stock_movements")
            .select("id, qty_change, qty_after, notes, created_at, products(name)")
            .eq("movement_type", "ADJUSTMENT")
            .order("created_at", { ascending: false })
            .limit(20) as any
        ),
        scopeBranch(supabase.from("cash_registers").select("*").order("name") as any),
        fetchAllPages<any>((from, to) =>
          scopeBranch(
            supabase
              .from("cash_flows")
              .select("id, cash_register_id, flow_type, category, amount, created_at") as any
          ).range(from, to) as any
        ),
        scopeBranch(
          supabase
            .from("shift_closings")
            .select("id, shift_end, system_cash, actual_cash, difference, status, notes")
            .order("shift_end", { ascending: false })
            .limit(10) as any
        ),
      ]);

      setMetrics(plRes);
      setSpRankings((rpcRes.data as any)?.rankings || []);
      setSlowItems(slowRes || []);

      const inThreeMonths = new Date();
      inThreeMonths.setMonth(inThreeMonths.getMonth() + 3);
      const expiring = (prodRows || []).filter((p: any) => {
        if (!p.expiry_date || Number(p.stock_global || 0) <= 0) return false;
        return new Date(p.expiry_date) <= inThreeMonths;
      });
      setExpiredItems(expiring);

      let regular = 0;
      let gold = 0;
      let vip = 0;
      for (const item of tierRows || []) {
        const st = String(item.sales?.status || "COMPLETED").toUpperCase();
        if (["CANCELLED", "VOID", "RETURNED", "REFUNDED", "FAILED"].includes(st)) continue;
        const qty = Number(item.qty || 0);
        const custLvl = String(item.sales?.customers?.customer_level || "").toUpperCase();
        const priceAtSale = Number(item.price_at_sale || 0);
        const vipPrice = Number(item.products?.price_vip || 0);
        const goldPrice = Number(item.products?.price_gold || 0);

        if (custLvl.includes("VIP") || (vipPrice > 0 && priceAtSale === vipPrice)) vip += qty;
        else if (custLvl.includes("GOLD") || (goldPrice > 0 && priceAtSale === goldPrice)) gold += qty;
        else regular += qty;
      }
      setTierCounts({ regular, gold, vip });

      setAudits(auditRows || []);
      setAdjustments(adjRes.data || []);
      setClosings(closeRes.data || []);

      const regs = regRes.data || [];
      const computedRegs = regs.map((reg: any) => {
        const flows = (cfRows || []).filter((cf: any) => cf.cash_register_id === reg.id);
        let kasIn = 0;
        let kasOut = 0;
        let mutIn = 0;
        let mutOut = 0;
        for (const f of flows) {
          const amt = Number(f.amount || 0);
          const cat = String(f.category || "").toUpperCase();
          if (f.flow_type === "IN") {
            if (cat.includes("MUTASI") || cat.includes("MODAL")) mutIn += amt;
            else kasIn += amt;
          } else {
            if (cat.includes("MUTASI") || cat.includes("MODAL")) mutOut += amt;
            else kasOut += amt;
          }
        }
        return {
          id: reg.id,
          name: reg.name,
          kasIn,
          kasOut,
          mutIn,
          mutOut,
          balance: Number(reg.balance || 0),
        };
      });
      setRegisterRows(computedRegs);
    } catch (e) {
      console.error("Failed loading reports overview:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const unsub = subscribeErpDataChanges(() => loadAll());
    return () => unsub();
  }, [loadAll]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100 tracking-normal">Laporan &amp; Kontrol Bisnis (ERP)</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            Ringkasan profit otomatis, kontrol stok, penggunaan tier harga, audit, dan rekonsiliasi kas bulan ini.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={loadAll} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? "animate-spin" : ""}`} /> Sinkronkan
          </Button>
          <Link href="/laporan-utama">
            <Button className="bg-blue-600 hover:bg-blue-700 text-white font-semibold">
              Buka Laba Rugi &amp; Laporan WA <ArrowRight className="h-4 w-4 ml-1.5" />
            </Button>
          </Link>
        </div>
      </div>

      {/* Kontrol Profit (Blue) */}
      <div className="bg-[#4145fe] rounded-xl shadow-sm overflow-hidden text-white">
        <div className="px-6 py-4 border-b border-blue-500/30 flex justify-between items-center">
          <h2 className="text-xl font-bold">Kontrol Profit &amp; Laba Rugi Otomatis (Bulan Ini)</h2>
          <span className="text-xs font-bold bg-white/20 px-3 py-1 rounded-full">
            {metrics ? `${metrics.total_transactions} Struk Sinkron` : "Memuat..."}
          </span>
        </div>
        <div className="bg-white dark:bg-[#13151a] text-gray-900 dark:text-gray-100 p-6">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
            <div className="border border-gray-200 dark:border-gray-800 rounded-xl p-4">
              <p className="text-xs font-bold text-gray-400 mb-1">Omzet Bersih</p>
              <div className="text-xl font-semibold text-gray-900 dark:text-gray-100">{fmtRp(metrics?.gross_sales || 0)}</div>
            </div>
            <div className="border border-amber-200 bg-amber-50/30 rounded-xl p-4">
              <p className="text-xs font-bold text-amber-700 mb-1">Modal Barang (HPP)</p>
              <div className="text-xl font-semibold text-amber-700">{fmtRp(metrics?.cogs || 0)}</div>
            </div>
            <div className="border border-rose-200 bg-rose-50/30 rounded-xl p-4">
              <p className="text-xs font-bold text-rose-600 mb-1">Beban Operasional</p>
              <div className="text-xl font-semibold text-rose-600">{fmtRp(metrics?.operating_expenses || 0)}</div>
            </div>
            <div className={`border rounded-xl p-4 ${metrics?.is_loss ? "border-rose-300 bg-rose-50" : "border-green-200 bg-green-50/40"}`}>
              <p className={`text-xs font-bold mb-1 ${metrics?.is_loss ? "text-rose-700" : "text-green-600"}`}>
                {metrics?.is_loss ? "Rugi Bersih Otomatis" : "Laba Bersih Otomatis"}
              </p>
              <div className={`text-xl font-semibold ${metrics?.is_loss ? "text-rose-700" : "text-green-600"}`}>
                {fmtRp(metrics?.net_profit || 0)}
              </div>
            </div>
          </div>
          <p className="text-center text-xs text-gray-400 font-medium">
            Rumus otomatis: Omzet Bersih − HPP Terjual − Pengeluaran Operasional Kas Keluar. Sinkron dengan Laporan Utama &amp; Laporan WA.
          </p>
        </div>
      </div>

      {/* Laporan Sales Person (Red) */}
      <div className="bg-[#fe3929] rounded-xl shadow-sm overflow-hidden text-white mt-6">
        <div className="px-6 py-4 flex justify-between items-center">
          <h2 className="text-xl font-bold">Laporan Sales Person (SP) (Bulan Ini)</h2>
          <div className="bg-white dark:bg-[#13151a] text-red-500 text-xs font-bold px-3 py-1.5 rounded-lg shadow-sm">
            Data Live
          </div>
        </div>
        <div className="bg-white dark:bg-[#13151a] text-gray-900 dark:text-gray-100 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-white dark:bg-[#13151a] border-b border-gray-100 dark:border-gray-800/50">
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6">Rank</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6">Nama SP</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-center">Transaksi</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-center">Upselling</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-right">Target Item</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {spRankings.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-10 text-gray-500 dark:text-gray-400 font-medium border-b-0">
                    Belum ada data SP bulan ini.
                  </TableCell>
                </TableRow>
              ) : (
                spRankings.map((sp, i) => (
                  <TableRow key={sp.cashier_id || i}>
                    <TableCell className="font-bold px-6">#{i + 1}</TableCell>
                    <TableCell className="font-semibold px-6">{sp.name}</TableCell>
                    <TableCell className="text-center px-6">{sp.total_transaksi} Trx</TableCell>
                    <TableCell className="text-center px-6 font-bold text-emerald-600">{sp.upselling} Trx</TableCell>
                    <TableCell className="text-right px-6">{sp.target || 0}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
        {/* Kontrol Expired (Pink) */}
        <div className="bg-[#e4006c] rounded-xl shadow-sm overflow-hidden text-white">
          <div className="px-6 py-4 flex justify-between items-center">
            <h2 className="text-xl font-bold">Kontrol Expired (&lt; 3 Bulan)</h2>
            <span className="text-xs font-bold bg-white/20 px-2.5 py-0.5 rounded-full">{expiredItems.length} Item</span>
          </div>
          <div className="bg-white dark:bg-[#13151a] p-4 min-h-[120px] max-h-60 overflow-y-auto text-gray-800 dark:text-gray-200">
            {expiredItems.length === 0 ? (
              <p className="text-gray-400 font-medium text-center py-8">Tidak ada barang yang mendekati masa expired.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {expiredItems.slice(0, 10).map((p: any) => (
                  <div key={p.id} className="flex justify-between p-2 rounded-lg bg-pink-50 dark:bg-pink-950/30">
                    <span className="font-semibold">{p.name} ({p.stock_global} pcs)</span>
                    <span className="font-bold text-rose-600">{new Date(p.expiry_date).toLocaleDateString("id-ID")}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Kontrol Barang Mengendap */}
        <div className="bg-[#566072] rounded-xl shadow-sm overflow-hidden text-white flex flex-col">
          <div className="px-6 py-4 flex justify-between items-center">
            <h2 className="text-xl font-bold">Kontrol Barang Mengendap (&gt;30 Hari)</h2>
            <Link href="/slow-moving" className="text-xs font-bold underline">Lihat Semua ({slowItems.length})</Link>
          </div>
          <div className="bg-white dark:bg-[#13151a] flex-1 p-4 max-h-60 overflow-y-auto text-gray-800 dark:text-gray-200">
            {slowItems.length === 0 ? (
              <p className="text-gray-400 font-medium text-center py-8">Perputaran stok lancar, tidak ada barang mengendap.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {slowItems.slice(0, 8).map((s: any, idx: number) => (
                  <div key={s.product_id || idx} className="flex justify-between p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30">
                    <span className="font-semibold">{s.name} ({s.stock} pcs)</span>
                    <span className="font-bold text-amber-700">{s.days_since_last_sale ?? s.days_idle ?? 0} hari idle</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Laporan Penggunaan Level Harga (Green) */}
      <div className="bg-[#0eb27e] rounded-xl shadow-sm overflow-hidden text-white mt-6">
        <div className="px-6 py-4">
          <h2 className="text-xl font-bold">Laporan Penggunaan Level Harga (Bulan Ini)</h2>
        </div>
        <div className="bg-white dark:bg-[#13151a] p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="border border-gray-200 dark:border-gray-800 rounded-xl p-6 text-center">
            <p className="font-bold text-slate-900 dark:text-slate-100 mb-2">Harga 1 (Reguler)</p>
            <div className="text-2xl font-semibold text-slate-900 dark:text-slate-100 mb-1">{tierCounts.regular}</div>
            <p className="text-xs font-medium text-gray-400">Item Terjual</p>
          </div>
          <div className="border border-[#fde8a3] bg-[#fff9e6] rounded-xl p-6 text-center">
            <p className="font-bold text-[#9c6a0c] mb-2">Harga 2 (Gold)</p>
            <div className="text-2xl font-semibold text-[#9c6a0c] mb-1">{tierCounts.gold}</div>
            <p className="text-xs font-medium text-[#9c6a0c]/60">Item Terjual</p>
          </div>
          <div className="border border-purple-200 bg-purple-50/50 rounded-xl p-6 text-center">
            <p className="font-bold text-purple-600 mb-2">Harga 3 (VIP)</p>
            <div className="text-2xl font-semibold text-purple-600 mb-1">{tierCounts.vip}</div>
            <p className="text-xs font-medium text-purple-400">Item Terjual</p>
          </div>
        </div>
      </div>

      {/* Audit Trail */}
      <div className="bg-[#bb081e] rounded-xl shadow-sm overflow-hidden text-white mt-6">
        <div className="px-6 py-4 flex justify-between items-center">
          <h2 className="text-xl font-bold">Audit Trail Terbaru</h2>
          <Link href="/audit-trail" className="text-xs font-bold underline">Buka Audit Trail Lengkap</Link>
        </div>
        <div className="bg-white dark:bg-[#13151a] p-4 max-h-64 overflow-y-auto text-gray-800 dark:text-gray-200 text-xs">
          {audits.length === 0 ? (
            <p className="text-gray-400 font-medium text-center py-6">Belum ada catatan audit.</p>
          ) : (
            <div className="space-y-2">
              {audits.slice(0, 10).map((a: any) => (
                <div key={a.id} className="flex justify-between items-center p-2 border-b last:border-b-0">
                  <div>
                    <span className="font-bold text-rose-700 mr-2">{a.activity || a.action || "AKTIVITAS"}</span>
                    <span className="text-gray-500">{a.table_name}</span>
                  </div>
                  <span className="text-gray-400">{new Date(a.created_at).toLocaleString("id-ID")}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Laporan Koreksi Stok */}
      <div className="bg-[#ff7b02] rounded-xl shadow-sm overflow-hidden text-white mt-6">
        <div className="px-6 py-4">
          <h2 className="text-xl font-bold">Laporan Koreksi Stok Terbaru</h2>
        </div>
        <div className="bg-white dark:bg-[#13151a] text-gray-900 dark:text-gray-100 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-white dark:bg-[#13151a] border-b border-gray-100 dark:border-gray-800/50">
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6">Tanggal &amp; Waktu</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6">Barang</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-center">Koreksi</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-center">Stok Stlh</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6">Alasan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {adjustments.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-gray-500 font-medium">
                    Belum ada riwayat koreksi stok.
                  </TableCell>
                </TableRow>
              ) : (
                adjustments.slice(0, 10).map((adj: any) => (
                  <TableRow key={adj.id}>
                    <TableCell className="px-6 text-xs">{new Date(adj.created_at).toLocaleString("id-ID")}</TableCell>
                    <TableCell className="px-6 text-xs font-semibold">{adj.products?.name || "-"}</TableCell>
                    <TableCell className={`px-6 text-center font-bold text-xs ${Number(adj.qty_change) > 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      {Number(adj.qty_change) > 0 ? "+" : ""}{adj.qty_change}
                    </TableCell>
                    <TableCell className="px-6 text-center text-xs">{adj.qty_after}</TableCell>
                    <TableCell className="px-6 text-xs text-gray-500">{adj.notes || "-"}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Laporan Kas & Rekonsiliasi */}
      <div className="bg-[#0fb082] rounded-xl shadow-sm overflow-hidden text-white mt-6">
        <div className="px-6 py-4">
          <h2 className="text-xl font-bold">Laporan Kas &amp; Rekonsiliasi</h2>
        </div>
        <div className="bg-white dark:bg-[#13151a] text-gray-900 dark:text-gray-100 overflow-x-auto">
          <div className="px-6 py-4 font-bold border-b border-gray-100 dark:border-gray-800/50 text-gray-700 dark:text-gray-300">
            Ringkasan Saldo per Kantong Kas
          </div>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-white dark:bg-[#13151a] border-b border-gray-100 dark:border-gray-800/50">
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6">Kantong Kas</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-center">Kas Masuk</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-center">Kas Keluar</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-center">Mutasi Masuk</TableHead>
                <TableHead className="font-bold text-gray-700 dark:text-gray-300 py-3 px-6 text-center">Mutasi Keluar</TableHead>
                <TableHead className="font-bold text-slate-900 dark:text-slate-100 py-3 px-6 text-right">Saldo Akhir</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {registerRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-gray-400">Belum ada kantong kas.</TableCell>
                </TableRow>
              ) : (
                registerRows.map((reg) => (
                  <TableRow key={reg.id} className="border-b border-gray-50">
                    <TableCell className="font-bold px-6">{reg.name}</TableCell>
                    <TableCell className="text-center text-green-600 font-semibold">{fmtRp(reg.kasIn)}</TableCell>
                    <TableCell className="text-center text-red-500 font-semibold">{fmtRp(reg.kasOut)}</TableCell>
                    <TableCell className="text-center text-blue-600">{fmtRp(reg.mutIn)}</TableCell>
                    <TableCell className="text-center text-orange-500">{fmtRp(reg.mutOut)}</TableCell>
                    <TableCell className="text-right font-bold text-slate-900 dark:text-slate-100 px-6">{fmtRp(reg.balance)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>

          <div className="px-6 py-4 font-bold border-b border-gray-100 dark:border-gray-800/50 text-gray-700 dark:text-gray-300 mt-4">
            Riwayat Rekonsiliasi &amp; Selisih Kas (Tutup Kas)
          </div>
          <div className="p-4">
            {closings.length === 0 ? (
              <p className="text-gray-400 font-medium text-center py-6">Belum ada riwayat tutup kas.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {closings.map((c: any) => (
                  <div key={c.id} className="flex flex-wrap justify-between items-center p-2.5 rounded-lg bg-gray-50 dark:bg-[#1e2329]">
                    <div>
                      <span className="font-bold mr-2">{new Date(c.shift_end).toLocaleString("id-ID")}</span>
                      <span className="text-gray-500">{c.notes || "-"}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span>Sistem: {fmtRp(c.system_cash)}</span>
                      <span>Aktual: {fmtRp(c.actual_cash)}</span>
                      <span className="font-bold text-emerald-700">{c.status}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
