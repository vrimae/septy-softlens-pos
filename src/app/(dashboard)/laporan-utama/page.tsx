"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  Download,
  Filter,
  RefreshCw,
  Copy,
  Check,
  MessageCircle,
  TrendingUp,
  TrendingDown,
  Wallet,
  Calculator,
  Calendar,
  Info,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { fetchAllPages, subscribeErpDataChanges } from "@/lib/supabase/db";
import { reportsService } from "@/lib/services";
import type { FullDashboardMetrics } from "@/lib/services/reports.service";
import { useAuth } from "@/components/providers/auth-provider";
import { buildWhatsappReportText } from "@/lib/profit-loss";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";

type PeriodPreset = "all" | "today" | "7d" | "month" | "prev_month" | "custom";

function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatRp(val: number): string {
  const num = Math.round(Number(val) || 0);
  const abs = Math.abs(num).toLocaleString("id-ID");
  return num < 0 ? `-Rp ${abs}` : `Rp ${abs}`;
}

export default function LaporanUtamaPage() {
  const { role, activeBranch } = useAuth();
  const isOwner = role === "owner";

  const [metrics, setMetrics] = useState<FullDashboardMetrics | null>(null);
  const [saldoKas, setSaldoKas] = useState(0);
  const [storeName, setStoreName] = useState("Septy Softlens");
  const [loading, setLoading] = useState(true);
  const [copiedWa, setCopiedWa] = useState(false);

  // Period & Branch Filter
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>("month");
  const [filterStartDate, setFilterStartDate] = useState(() => {
    const now = new Date();
    return toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [filterEndDate, setFilterEndDate] = useState(() => toLocalDateStr(new Date()));
  const [scopeAllBranches, setScopeAllBranches] = useState(true);
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);

  const applyPreset = (preset: PeriodPreset) => {
    setPeriodPreset(preset);
    const now = new Date();
    if (preset === "today") {
      const t = toLocalDateStr(now);
      setFilterStartDate(t);
      setFilterEndDate(t);
    } else if (preset === "7d") {
      const s = new Date(now);
      s.setDate(s.getDate() - 6);
      setFilterStartDate(toLocalDateStr(s));
      setFilterEndDate(toLocalDateStr(now));
    } else if (preset === "month") {
      setFilterStartDate(toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1)));
      setFilterEndDate(toLocalDateStr(now));
    } else if (preset === "prev_month") {
      setFilterStartDate(toLocalDateStr(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
      setFilterEndDate(toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 0)));
    } else if (preset === "all") {
      setFilterStartDate("");
      setFilterEndDate("");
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
    setPeriodPreset("custom");
    setFilterStartDate(toLocalDateStr(new Date(year, monthIdx, 1)));
    setFilterEndDate(toLocalDateStr(new Date(year, monthIdx + 1, 0)));
  };

  const selectedMonthValue = useMemo(() => {
    if (!filterStartDate || !filterEndDate) return "";
    const [sy, sm, sd] = filterStartDate.split("-").map(Number);
    const [ey, em, ed] = filterEndDate.split("-").map(Number);
    if (sy === ey && sm === em && sd === 1) {
      const lastDay = new Date(sy, sm, 0).getDate();
      if (
        ed === lastDay ||
        (sy === new Date().getFullYear() &&
          sm === new Date().getMonth() + 1 &&
          ed === new Date().getDate())
      ) {
        return `${String(sy).padStart(4, "0")}-${String(sm).padStart(2, "0")}`;
      }
    }
    return "";
  }, [filterStartDate, filterEndDate]);

  const fetchReportData = useCallback(async () => {
    setLoading(true);
    try {
      const branchFilter = !scopeAllBranches && activeBranch?.id ? activeBranch.id : null;
      const [m, kasRows, storeRes] = await Promise.all([
        reportsService.getDashboardMetrics({
          startDate: filterStartDate || undefined,
          endDate: filterEndDate || undefined,
          branchId: branchFilter,
        }),
        fetchAllPages<{ balance: number | null; branch_id: string | null }>((from, to) => {
          let q = supabase.from("cash_registers").select("balance, branch_id").range(from, to);
          if (branchFilter) q = q.or(`branch_id.eq.${branchFilter},branch_id.is.null`);
          return q as any;
        }),
        supabase.from("store_settings").select("store_name").limit(1).maybeSingle(),
      ]);

      setMetrics(m);
      setSaldoKas(kasRows.reduce((acc, curr) => acc + (Number(curr.balance) || 0), 0));
      if (storeRes.data?.store_name) setStoreName(storeRes.data.store_name);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [filterStartDate, filterEndDate, scopeAllBranches, activeBranch?.id]);

  useEffect(() => {
    fetchReportData();
    const onFocus = () => fetchReportData();
    window.addEventListener("focus", onFocus);
    const unsub = subscribeErpDataChanges(() => fetchReportData());
    return () => {
      window.removeEventListener("focus", onFocus);
      unsub();
    };
  }, [fetchReportData]);

  const stmt = metrics?.statement;
  const omzetBersih = metrics?.gross_sales || 0;
  const omzetKotor = metrics?.raw_gross_sales || 0;
  const totalDiskon = metrics?.total_discount || 0;
  const modalHpp = metrics?.cogs || 0;
  const labaKotor = metrics?.gross_profit || 0;
  const bebanOperasional = metrics?.operating_expenses || 0;
  const labaBersih = metrics?.net_profit || 0;
  const isLoss = metrics?.is_loss || false;
  const jmlTransaksi = metrics?.total_transactions || 0;
  const jmlPcs = metrics?.total_items_sold || 0;

  const periodLabel = useMemo(() => {
    if (!filterStartDate && !filterEndDate) return "Semua Periode";
    if (filterStartDate === filterEndDate) return filterStartDate;
    return `${filterStartDate || "..."} s/d ${filterEndDate || "..."}`;
  }, [filterStartDate, filterEndDate]);

  const waReportText = useMemo(() => {
    if (!stmt) return "";
    return buildWhatsappReportText({
      storeName,
      branchName: scopeAllBranches ? "Semua Cabang" : activeBranch?.name || "Pusat",
      periodLabel,
      statement: stmt,
      includeProfitLoss: isOwner,
      cashBalance: saldoKas,
    });
  }, [stmt, storeName, scopeAllBranches, activeBranch?.name, periodLabel, isOwner, saldoKas]);

  const handleCopyWa = async () => {
    if (!waReportText) return;
    try {
      await navigator.clipboard.writeText(waReportText);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = waReportText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopiedWa(true);
    setTimeout(() => setCopiedWa(false), 2000);
  };

  const handleOpenWa = () => {
    if (!waReportText) return;
    window.open(`https://wa.me/?text=${encodeURIComponent(waReportText)}`, "_blank", "noopener,noreferrer");
  };

  const handleExportCSV = () => {
    const branchLabel = scopeAllBranches ? "Semua Cabang" : activeBranch?.name || "Pusat";
    const lines = [
      `Laporan Laba Rugi & Penjualan - ${storeName}`,
      `Tanggal Cetak,${new Date().toLocaleDateString("id-ID")}`,
      `Periode,${periodLabel}`,
      `Cabang,${branchLabel}`,
      "",
      "Ringkasan Penjualan",
      `Omzet Kotor,${Math.round(omzetKotor)}`,
      `Potongan / Diskon,${Math.round(totalDiskon)}`,
      `Omzet Bersih,${Math.round(omzetBersih)}`,
      `Jumlah Transaksi,${jmlTransaksi} struk`,
      `Jumlah Pcs Terjual,${jmlPcs} pcs`,
      `Tunai,${Math.round(stmt?.paymentBreakdown.tunai || 0)}`,
      `QRIS,${Math.round(stmt?.paymentBreakdown.qris || 0)}`,
      `Transfer,${Math.round(stmt?.paymentBreakdown.transfer || 0)}`,
      `Arsip Mutasi Stok,${Math.round(stmt?.paymentBreakdown.arsip || 0)}`,
      "",
      ...(isOwner
        ? [
            "Laba Rugi Otomatis",
            `Omzet Bersih,${Math.round(omzetBersih)}`,
            `Harga Pokok Penjualan (HPP),${Math.round(modalHpp)}`,
            `Laba Kotor,${Math.round(labaKotor)}`,
            `Beban Operasional,${Math.round(bebanOperasional)}`,
            `${isLoss ? "Rugi Bersih" : "Laba Bersih"},${Math.round(labaBersih)}`,
            "",
          ]
        : [
            "Pengeluaran & Saldo Kas",
            `Beban Operasional,${Math.round(bebanOperasional)}`,
            "",
          ]),
      `Total Saldo Kas Saat Ini,${Math.round(saldoKas)}`,
    ];

    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `laporan-laba-rugi-${toLocalDateStr(new Date())}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-col lg:flex-row justify-between lg:items-center gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100 tracking-normal">
            Laporan Utama &amp; Laba Rugi Otomatis
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">
            Omzet, HPP, beban operasional, laba rugi bersih, dan format laporan WhatsApp terhitung otomatis &amp; sinkron.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#13151a] p-1">
            <button
              type="button"
              onClick={() => setScopeAllBranches(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                scopeAllBranches ? "bg-slate-900 text-white" : "text-gray-600 dark:text-gray-400"
              }`}
            >
              Semua Cabang
            </button>
            <button
              type="button"
              onClick={() => setScopeAllBranches(false)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                !scopeAllBranches ? "bg-slate-900 text-white" : "text-gray-600 dark:text-gray-400"
              }`}
            >
              {activeBranch?.name || "Cabang Aktif"}
            </button>
          </div>

          <Button
            type="button"
            onClick={() => setIsFilterModalOpen(true)}
            variant="outline"
            className="font-bold text-xs h-10"
          >
            <Filter className="h-3.5 w-3.5 mr-1.5" /> Filter Tanggal
          </Button>
          <Button
            type="button"
            onClick={handleCopyWa}
            variant="outline"
            disabled={!waReportText}
            className="font-bold text-xs h-10 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
          >
            {copiedWa ? <Check className="h-3.5 w-3.5 mr-1.5" /> : <Copy className="h-3.5 w-3.5 mr-1.5" />}
            {copiedWa ? "Tersalin!" : "Salin Laporan WA"}
          </Button>
          <Button
            type="button"
            onClick={handleOpenWa}
            disabled={!waReportText}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs h-10"
          >
            <MessageCircle className="h-3.5 w-3.5 mr-1.5" /> Kirim WA
          </Button>
          <Button
            type="button"
            onClick={handleExportCSV}
            variant="outline"
            className="font-bold text-xs h-10"
          >
            <Download className="h-3.5 w-3.5 mr-1.5" /> Export CSV
          </Button>
        </div>
      </div>

      {/* Period Quick Bar */}
      <div className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: "today", label: "Hari Ini" },
              { key: "7d", label: "7 Hari" },
              { key: "month", label: "Bulan Ini" },
              { key: "prev_month", label: "Bulan Lalu" },
              { key: "all", label: "Semua Periode" },
            ] as const
          ).map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => applyPreset(p.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                periodPreset === p.key
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-gray-50 dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800 hover:bg-gray-100"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="month"
            value={selectedMonthValue}
            onChange={(e) => applyMonthFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-lg text-xs font-medium"
            aria-label="Pilih Bulan"
          />
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-gray-400" />
            <input
              type="date"
              value={filterStartDate}
              onChange={(e) => {
                setPeriodPreset("custom");
                setFilterStartDate(e.target.value);
              }}
              className="px-2 py-1.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-lg text-xs font-medium"
            />
            <span className="text-gray-400">s/d</span>
            <input
              type="date"
              value={filterEndDate}
              onChange={(e) => {
                setPeriodPreset("custom");
                setFilterEndDate(e.target.value);
              }}
              className="px-2 py-1.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-lg text-xs font-medium"
            />
          </div>
          <button
            type="button"
            onClick={fetchReportData}
            className="p-2 rounded-lg border border-gray-200 dark:border-gray-800 text-gray-500 hover:text-gray-800"
            title="Muat Ulang Data"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {(metrics?.archived_transactions || 0) > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            Periode <strong>{periodLabel}</strong> mencakup <strong>{metrics?.active_transactions} transaksi aktif</strong> dan{" "}
            <strong>{metrics?.archived_transactions} transaksi arsip</strong> (dipulihkan dari Mutasi Stok), sehingga angka di Web &amp; Laporan WA 100% sinkron.
          </span>
        </div>
      )}

      {/* 1. Penjualan & Metode Pembayaran */}
      <section className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl shadow-sm p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-blue-600" />
            1. Ringkasan Penjualan ({periodLabel})
          </h2>
          <span className="text-xs font-semibold text-gray-500">
            {jmlTransaksi.toLocaleString("id-ID")} struk • {jmlPcs.toLocaleString("id-ID")} pcs terjual
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#f0f4ff] dark:bg-blue-900/20 rounded-xl p-4">
            <p className="text-xs font-bold text-blue-900 dark:text-blue-200 mb-1">Total Omzet Bersih</p>
            <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{formatRp(omzetBersih)}</div>
            {totalDiskon > 0 && (
              <p className="text-[11px] text-gray-500 mt-1">Kotor {formatRp(omzetKotor)} - Diskon {formatRp(totalDiskon)}</p>
            )}
          </div>

          <div className="bg-emerald-50 dark:bg-emerald-950/20 rounded-xl p-4">
            <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300 mb-1">Tunai</p>
            <div className="text-xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
              {formatRp(stmt?.paymentBreakdown.tunai || 0)}
            </div>
            <p className="text-[11px] text-emerald-600/80 mt-1">QRIS: {formatRp(stmt?.paymentBreakdown.qris || 0)}</p>
          </div>

          <div className="bg-slate-50 dark:bg-[#1e2329] rounded-xl p-4 border border-gray-100 dark:border-gray-800">
            <p className="text-xs font-bold text-gray-600 dark:text-gray-300 mb-1">Transfer &amp; Arsip</p>
            <div className="text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
              {formatRp((stmt?.paymentBreakdown.transfer || 0) + (stmt?.paymentBreakdown.arsip || 0))}
            </div>
            <p className="text-[11px] text-gray-500 mt-1">
              TF {formatRp(stmt?.paymentBreakdown.transfer || 0)} • Arsip {formatRp(stmt?.paymentBreakdown.arsip || 0)}
            </p>
          </div>

          <div className="bg-purple-50 dark:bg-purple-950/20 rounded-xl p-4">
            <p className="text-xs font-bold text-purple-700 dark:text-purple-300 mb-1">Total Saldo Kas Aktif</p>
            <div className="text-xl font-bold text-purple-800 dark:text-purple-200 tabular-nums">{formatRp(saldoKas)}</div>
            <p className="text-[11px] text-purple-600/80 mt-1">Realtime seluruh kantong kas</p>
          </div>
        </div>
      </section>

      {/* 2. Laporan Laba Rugi Otomatis + Preview WA */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl shadow-sm p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
              {isLoss ? (
                <TrendingDown className="h-5 w-5 text-rose-600" />
              ) : (
                <Calculator className="h-5 w-5 text-emerald-600" />
              )}
              2. Laporan Laba Rugi Otomatis ({periodLabel})
            </h2>
            {isOwner && (
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                  isLoss ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"
                }`}
              >
                {isLoss ? "RUGI BERSIH" : "LABA BERSIH"} • {(stmt?.netMarginPercent || 0).toFixed(1)}%
              </span>
            )}
          </div>

          <div className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
            <div className="py-2.5 flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Pendapatan Penjualan Kotor</span>
              <span className="font-semibold tabular-nums">{formatRp(omzetKotor)}</span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Potongan / Diskon Penjualan</span>
              <span className="font-semibold text-rose-600 tabular-nums">- {formatRp(totalDiskon)}</span>
            </div>
            <div className="py-2.5 flex justify-between font-bold text-slate-900 dark:text-white bg-slate-50/80 dark:bg-[#1e2329] px-2.5 rounded-lg">
              <span>Pendapatan Penjualan Bersih (Omzet)</span>
              <span className="tabular-nums">{formatRp(omzetBersih)}</span>
            </div>

            {isOwner && (
              <>
                <div className="py-2.5 flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Harga Pokok Penjualan / Modal Barang (HPP)</span>
                  <span className="font-semibold text-amber-700 dark:text-amber-400 tabular-nums">- {formatRp(modalHpp)}</span>
                </div>
                <div className="py-2.5 flex justify-between font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20 px-2.5 rounded-lg">
                  <span>Laba Kotor (Gross Profit • {(stmt?.grossMarginPercent || 0).toFixed(1)}%)</span>
                  <span className="tabular-nums">{formatRp(labaKotor)}</span>
                </div>
              </>
            )}

            <div className="py-2.5 space-y-1.5">
              <div className="flex justify-between font-semibold">
                <span className="text-gray-700 dark:text-gray-300">
                  Beban Operasional / Pengeluaran Kas ({stmt?.expenseCount || 0} transaksi)
                </span>
                <span className="text-rose-600 tabular-nums">- {formatRp(bebanOperasional)}</span>
              </div>
              {(stmt?.expenseByCategory || []).length > 0 && (
                <div className="pl-3 space-y-1 text-xs text-gray-500 dark:text-gray-400">
                  {stmt!.expenseByCategory.map((cat) => (
                    <div key={cat.category} className="flex justify-between">
                      <span>• {cat.category} ({cat.count}x)</span>
                      <span className="tabular-nums">{formatRp(cat.total)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {isOwner && (
              <div
                className={`mt-2 p-3.5 rounded-xl flex justify-between items-center text-base font-extrabold ${
                  isLoss
                    ? "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800"
                    : "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800"
                }`}
              >
                <span>{isLoss ? "RUGI BERSIH (NET LOSS)" : "LABA BERSIH (NET PROFIT)"}</span>
                <span className="tabular-nums text-lg">{formatRp(labaBersih)}</span>
              </div>
            )}
          </div>
        </section>

        {/* 3. Format Laporan WhatsApp Sinkron */}
        <section className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl shadow-sm p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
              <Wallet className="h-4 w-4 text-emerald-600" />
              Preview Laporan WhatsApp
            </h2>
            <p className="text-xs text-gray-500">
              Angka pada teks laporan WA ini diambil langsung dari perhitungan sistem agar tidak ada selisih.
            </p>
            <pre className="p-3.5 rounded-xl bg-gray-50 dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 text-[11px] font-mono whitespace-pre-wrap leading-relaxed text-gray-800 dark:text-gray-200 max-h-72 overflow-y-auto">
              {waReportText || "Memuat laporan..."}
            </pre>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" onClick={handleCopyWa} className="text-xs font-bold">
              {copiedWa ? <Check className="h-3.5 w-3.5 mr-1" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
              {copiedWa ? "Tersalin" : "Salin Teks"}
            </Button>
            <Button type="button" onClick={handleOpenWa} className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
              <MessageCircle className="h-3.5 w-3.5 mr-1" /> Kirim WA
            </Button>
          </div>
        </section>
      </div>

      {/* Modal Filter Lanjut */}
      <Dialog open={isFilterModalOpen} onOpenChange={setIsFilterModalOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Filter Lanjut Laporan</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-3">
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Cakupan Cabang</label>
              <select
                value={scopeAllBranches ? "ALL" : "ACTIVE"}
                onChange={(e) => setScopeAllBranches(e.target.value === "ALL")}
                className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm font-medium"
              >
                <option value="ALL">Semua Cabang (Global)</option>
                <option value="ACTIVE">{activeBranch?.name || "Cabang Aktif"}</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Dari Tanggal</label>
                <input
                  type="date"
                  value={filterStartDate}
                  onChange={(e) => {
                    setPeriodPreset("custom");
                    setFilterStartDate(e.target.value);
                  }}
                  className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Sampai Tanggal</label>
                <input
                  type="date"
                  value={filterEndDate}
                  onChange={(e) => {
                    setPeriodPreset("custom");
                    setFilterEndDate(e.target.value);
                  }}
                  className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm"
                />
              </div>
            </div>
            <DialogFooter className="pt-3 border-t">
              <Button type="button" variant="outline" onClick={() => setIsFilterModalOpen(false)}>
                Tutup
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setIsFilterModalOpen(false);
                  fetchReportData();
                }}
                className="bg-slate-900 hover:bg-slate-800 text-white font-bold"
              >
                Terapkan Filter
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
