-- Menghapus pembatasan 100 baris pada tabel public.sales agar seluruh riwayat transaksi
-- penjualan dan laporan HPP per bulan (Oktober, November, Desember, dst.) tersimpan permanen.
DROP TRIGGER IF EXISTS trg_limit_sales ON public.sales;
DROP FUNCTION IF EXISTS public.limit_sales();
