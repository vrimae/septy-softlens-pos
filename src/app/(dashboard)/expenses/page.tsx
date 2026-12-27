"use client";

import { useState, useEffect, useMemo } from "react";
import { supabase } from "@/lib/supabase/client";
import { fetchAllPages, friendlyError, getActiveProfileId, notifyErpDataChanged, scopeBranch, subscribeErpDataChanges, unwrap, withBranch } from "@/lib/supabase/db";
import { isOperationalExpenseFlow } from "@/lib/profit-loss";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card, CardContent } from "@/components/ui/card";
import { Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { auditService } from "@/lib/services/audit.service";

type ExpenseFlow = {
  id: string;
  category: string;
  amount: number;
  created_at: string;
  description: string;
  cash_register_id?: string | null;
  cash_registers?: { name: string } | null;
};

export default function ExpensesPage() {
  const [expenses, setExpenses] = useState<ExpenseFlow[]>([]);
  const [registers, setRegisters] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [filterDate, setFilterDate] = useState("");
  const [formData, setFormData] = useState({
    category: "PENGELUARAN KASIR",
    amount: "",
    cash_register_id: "",
    description: "",
  });
  const [submitting, setSubmitting] = useState(false);

  const fetchExpenses = async () => {
    setLoading(true);
    try {
      const [flows, regs] = await Promise.all([
        fetchAllPages<any>((from, to) =>
          scopeBranch(
            supabase
              .from("cash_flows")
              .select("id, flow_type, category, amount, description, cash_register_id, created_at, cash_registers(name)")
              .eq("flow_type", "OUT")
              .order("created_at", { ascending: false }) as any
          ).range(from, to) as any
        ),
        scopeBranch(supabase.from("cash_registers").select("*").order("name") as any),
      ]);

      const operational = (flows || [])
        .filter((cf: any) => isOperationalExpenseFlow(cf))
        .map((cf: any) => ({
          id: cf.id,
          category: cf.category || "OPERASIONAL",
          amount: Number(cf.amount) || 0,
          created_at: cf.created_at,
          description: cf.description || "-",
          cash_register_id: cf.cash_register_id,
          cash_registers: cf.cash_registers,
        }));

      setExpenses(operational);
      const regList = regs.data || [];
      setRegisters(regList);
      if (!formData.cash_register_id && regList.length > 0) {
        const expReg = regList.find((r: any) => r.is_expense_fund) || regList[0];
        if (expReg?.id) setFormData((prev) => ({ ...prev, cash_register_id: expReg.id }));
      }
    } catch (err) {
      console.error("Gagal memuat pengeluaran:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchExpenses();
    const unsub = subscribeErpDataChanges(() => fetchExpenses());
    return () => unsub();
  }, []);

  const filteredExpenses = useMemo(() => {
    if (!filterDate) return expenses;
    return expenses.filter((e) => {
      const d = new Date(e.created_at);
      const localKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return localKey === filterDate;
    });
  }, [expenses, filterDate]);

  const totalFiltered = useMemo(
    () => filteredExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0),
    [filteredExpenses]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmount = Number(formData.amount);
    if (!numAmount || numAmount <= 0) {
      alert("Jumlah pengeluaran harus lebih dari Rp 0.");
      return;
    }
    if (!formData.cash_register_id) {
      alert("Pilih kantong kas sumber pengeluaran.");
      return;
    }

    setSubmitting(true);
    try {
      const selectedReg = registers.find((r: any) => r.id === formData.cash_register_id);
      if (selectedReg) {
        const nextBalance = Number(selectedReg.balance || 0) - numAmount;
        unwrap(await supabase.from("cash_registers").update({ balance: nextBalance }).eq("id", selectedReg.id));
      }

      const payload = withBranch({
        cash_register_id: formData.cash_register_id,
        flow_type: "OUT",
        category: formData.category.trim().toUpperCase() || "PENGELUARAN KASIR",
        amount: numAmount,
        description: formData.description.trim() || "Biaya operasional",
        created_by: getActiveProfileId(),
      });
      unwrap(await supabase.from("cash_flows").insert(payload));
      auditService.log("PENGELUARAN_OPERASIONAL", { tableName: "cash_flows", after: payload });

      setIsFormOpen(false);
      setFormData((prev) => ({ ...prev, amount: "", description: "" }));
      await fetchExpenses();
      notifyErpDataChanged("cashflow");
    } catch (error: any) {
      alert("Gagal menyimpan pengeluaran: " + friendlyError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (row: ExpenseFlow) => {
    if (!confirm(`Hapus pengeluaran "${row.description}" (Rp ${row.amount.toLocaleString("id-ID")})? Saldo kas akan dikembalikan.`)) {
      return;
    }
    try {
      if (row.cash_register_id) {
        const reg = registers.find((r: any) => r.id === row.cash_register_id);
        if (reg) {
          await supabase.from("cash_registers").update({ balance: Number(reg.balance || 0) + row.amount }).eq("id", reg.id);
        }
      }
      unwrap(await supabase.from("cash_flows").delete().eq("id", row.id));
      await fetchExpenses();
      notifyErpDataChanged("cashflow");
    } catch (err: any) {
      alert("Gagal menghapus: " + friendlyError(err));
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-10">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Pengeluaran Operasional</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Tersinkron langsung ke Buku Kas &amp; otomatis mengurangi Laba Bersih pada Laporan Laba Rugi.
          </p>
        </div>
        <Button onClick={() => setIsFormOpen(true)} className="bg-teal-600 hover:bg-teal-700 text-white font-semibold">
          <Plus className="h-4 w-4 mr-2" /> Tambah Pengeluaran
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#13151a] p-4 rounded-xl border border-gray-200 dark:border-gray-800 shadow-xs">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-gray-600 dark:text-gray-300">Filter Tanggal:</span>
          <input
            type="date"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border text-xs bg-white dark:bg-[#1e2329]"
          />
          {filterDate && (
            <button type="button" onClick={() => setFilterDate("")} className="text-xs text-blue-600 font-semibold underline">
              Semua Tanggal
            </button>
          )}
        </div>
        <div className="text-sm font-bold text-rose-600">
          Total ({filteredExpenses.length} transaksi): Rp {totalFiltered.toLocaleString("id-ID")}
        </div>
      </div>

      <Card>
        <CardContent className="pt-4 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tanggal</TableHead>
                <TableHead>Kategori</TableHead>
                <TableHead>Kantong Kas</TableHead>
                <TableHead>Keterangan</TableHead>
                <TableHead className="text-right">Jumlah (Rp)</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={6} className="text-center py-8">Memuat...</TableCell></TableRow>
              ) : filteredExpenses.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-8 text-gray-500 dark:text-gray-400">Belum ada data pengeluaran operasional.</TableCell></TableRow>
              ) : (
                filteredExpenses.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap text-xs">
                      {new Date(e.created_at).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })}
                    </TableCell>
                    <TableCell className="font-semibold text-xs">{e.category}</TableCell>
                    <TableCell className="text-xs text-gray-500">{e.cash_registers?.name || "-"}</TableCell>
                    <TableCell className="text-xs">{e.description || "-"}</TableCell>
                    <TableCell className="text-right font-bold text-rose-600 whitespace-nowrap">
                      Rp {e.amount.toLocaleString("id-ID")}
                    </TableCell>
                    <TableCell className="text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(e)}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                        title="Hapus & kembalikan saldo"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent>
          <form onSubmit={handleSubmit}>
            <DialogHeader>
              <DialogTitle>Tambah Pengeluaran Operasional</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="reg">Ambil Dari Kantong Kas *</Label>
                <select
                  id="reg"
                  required
                  value={formData.cash_register_id}
                  onChange={(e) => setFormData({ ...formData, cash_register_id: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg text-sm bg-white dark:bg-[#1e2329]"
                >
                  <option value="">-- Pilih Kantong Kas --</option>
                  {registers.map((r: any) => (
                    <option key={r.id} value={r.id}>
                      {r.name} (Saldo: Rp {Number(r.balance || 0).toLocaleString("id-ID")})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="category">Kategori Beban *</Label>
                <Input
                  id="category"
                  required
                  placeholder="PENGELUARAN KASIR / LISTRIK / GAJI / ONGKIR"
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="amount">Jumlah (Rp) *</Label>
                <Input
                  id="amount"
                  type="number"
                  min="1"
                  required
                  placeholder="Contoh: 25000"
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="desc">Keterangan *</Label>
                <Input
                  id="desc"
                  required
                  placeholder="Cth: Beli galon air / Ongkir ekspedisi"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsFormOpen(false)}>Batal</Button>
              <Button type="submit" disabled={submitting} className="bg-teal-600 hover:bg-teal-700 text-white">
                {submitting ? "Menyimpan..." : "Simpan Pengeluaran"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
