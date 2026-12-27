-- ==============================================================================
-- Migrasi Sinkronisasi Laba Rugi, Dashboard Bulanan, Tutup Kas & Audit Trail
-- ==============================================================================

-- 1. Hapus batas 100 baris pada audit_logs agar riwayat audit tidak terhapus otomatis
DROP TRIGGER IF EXISTS trg_limit_audit_logs ON public.audit_logs;
DROP FUNCTION IF EXISTS public.limit_audit_logs();

-- 2. Perbaiki get_current_system_cash agar menghitung uang tunai bersih (LEAST(sp.amount, s.total_amount))
--    bukan uang diterima sebelum kembalian.
CREATE OR REPLACE FUNCTION public.get_current_system_cash(p_cashier_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_system_cash NUMERIC(15,2);
  v_last_closing TIMESTAMP WITH TIME ZONE;
BEGIN
  SELECT COALESCE(MAX(shift_end), '1970-01-01 00:00:00+00') INTO v_last_closing
  FROM public.shift_closings
  WHERE cashier_id = p_cashier_id;

  SELECT COALESCE(SUM(
    CASE
      WHEN s.payment_method = 'TUNAI' THEN LEAST(sp.amount, s.total_amount)
      ELSE sp.amount
    END
  ), 0.00)
  INTO v_system_cash
  FROM public.sale_payments sp
  JOIN public.sales s ON s.id = sp.sale_id
  WHERE upper(sp.payment_method) = 'TUNAI'
    AND s.cashier_id = p_cashier_id
    AND s.created_at > v_last_closing
    AND s.status = 'COMPLETED';

  v_system_cash := v_system_cash - COALESCE(
    (SELECT SUM(amount) FROM public.cash_flows
     WHERE flow_type = 'OUT'
       AND category NOT IN ('MUTASI KELUAR', 'MODAL KAS PENGELUARAN', 'BATAL PENJUALAN')
       AND created_by = p_cashier_id
       AND created_at > v_last_closing),
    0.00
  );

  RETURN GREATEST(0.00, v_system_cash);
END;
$$;

-- 3. Perbaiki close_cash_shift agar menggunakan kalkulasi tunai bersih & menyimpan branch_id/store_id
CREATE OR REPLACE FUNCTION public.close_cash_shift(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cashier_id UUID;
  v_branch_id UUID;
  v_store_id UUID;
  v_actual_cash NUMERIC(15,2);
  v_notes TEXT;
  v_system_cash NUMERIC(15,2);
  v_diff NUMERIC(15,2);
  v_status TEXT;
  v_shift_id UUID;
  v_last_closing TIMESTAMP WITH TIME ZONE;
BEGIN
  v_cashier_id := COALESCE((p_payload->>'cashier_id')::UUID, auth.uid());
  v_branch_id := (p_payload->>'branch_id')::UUID;
  SELECT store_id INTO v_store_id FROM public.profiles WHERE id = v_cashier_id;
  v_actual_cash := (p_payload->>'actual_cash')::NUMERIC;
  v_notes := p_payload->>'notes';

  SELECT COALESCE(MAX(shift_end), '1970-01-01 00:00:00+00') INTO v_last_closing
  FROM public.shift_closings
  WHERE cashier_id = v_cashier_id;

  SELECT COALESCE(SUM(
    CASE
      WHEN s.payment_method = 'TUNAI' THEN LEAST(sp.amount, s.total_amount)
      ELSE sp.amount
    END
  ), 0.00)
  INTO v_system_cash
  FROM public.sale_payments sp
  JOIN public.sales s ON s.id = sp.sale_id
  WHERE upper(sp.payment_method) = 'TUNAI'
    AND s.cashier_id = v_cashier_id
    AND s.created_at > v_last_closing
    AND s.status = 'COMPLETED';

  v_system_cash := v_system_cash - COALESCE(
    (SELECT SUM(amount) FROM public.cash_flows
     WHERE flow_type = 'OUT'
       AND category NOT IN ('MUTASI KELUAR', 'MODAL KAS PENGELUARAN', 'BATAL PENJUALAN')
       AND created_by = v_cashier_id
       AND created_at > v_last_closing),
    0.00
  );

  v_system_cash := GREATEST(0.00, v_system_cash);
  v_diff := v_actual_cash - v_system_cash;

  IF v_diff = 0 THEN
    v_status := 'PAS';
  ELSIF v_diff > 0 THEN
    v_status := 'LEBIH';
  ELSE
    v_status := 'KURANG';
  END IF;

  INSERT INTO public.shift_closings (
    store_id, branch_id, cashier_id, shift_start, shift_end, system_cash,
    actual_cash, difference, status, notes
  ) VALUES (
    v_store_id, v_branch_id, v_cashier_id, v_last_closing, NOW(), v_system_cash,
    v_actual_cash, v_diff, v_status, v_notes
  ) RETURNING id INTO v_shift_id;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Shift kasir berhasil ditutup.',
    'shift_id', v_shift_id,
    'system_cash', v_system_cash,
    'actual_cash', v_actual_cash,
    'difference', v_diff,
    'status', v_status
  );
END;
$$;

-- 4. Perbarui get_dashboard_stats agar mencakup transaksi sales + arsip mutasi stok bulan berjalan
--    sehingga omzet, laba kotor, grafik harian, transaksi, dan upselling 100% sinkron dengan Laporan HPP & WA.
CREATE OR REPLACE FUNCTION public.get_dashboard_stats(p_branch_id uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_store_id uuid;
  v_omzet numeric := 0;
  v_laba numeric := 0;
  v_trx integer := 0;
  v_upselling integer := 0;
  v_chart jsonb := '[]'::jsonb;
  v_rankings jsonb := '[]'::jsonb;
  v_start_date timestamptz;
  v_end_date timestamptz;
BEGIN
  v_store_id := COALESCE(
    (SELECT b.store_id FROM public.branches b WHERE b.id = p_branch_id LIMIT 1),
    (SELECT pr.store_id FROM public.profiles pr WHERE pr.id = auth.uid() LIMIT 1)
  );

  v_start_date := date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta';
  v_end_date := (date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta') + interval '1 month') AT TIME ZONE 'Asia/Jakarta';

  WITH active_sales AS (
    SELECT
      s.id,
      s.cashier_id,
      s.created_at,
      COALESCE(s.total_amount, 0) AS total_amount,
      COALESCE(
        (SELECT SUM(si.qty * COALESCE(NULLIF(si.cost_at_sale, 0), p.cost_price, 0))
         FROM public.sale_items si
         LEFT JOIN public.products p ON p.id = si.product_id
         WHERE si.sale_id = s.id),
        0
      ) AS total_hpp,
      COALESCE(
        (SELECT SUM(si.qty) FROM public.sale_items si WHERE si.sale_id = s.id),
        0
      ) AS item_qty,
      (COALESCE(s.notes, '') LIKE '%[UPSELLING]%'
        OR COALESCE((SELECT SUM(si.qty) FROM public.sale_items si WHERE si.sale_id = s.id), 0) > 1
      ) AS is_upsell
    FROM public.sales s
    WHERE (v_store_id IS NULL OR s.store_id = v_store_id)
      AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
      AND UPPER(COALESCE(s.status, 'COMPLETED')) NOT IN ('CANCELLED','VOID','RETURNED','REFUNDED','FAILED','HOLD','PENDING')
      AND s.created_at >= v_start_date AND s.created_at < v_end_date
  ),
  cancelled_sm AS (
    SELECT DISTINCT sm.reference_id
    FROM public.stock_movements sm
    WHERE sm.reference_id IS NOT NULL
      AND UPPER(COALESCE(sm.movement_type, '')) IN ('SALE_CANCEL', 'SALE_DELETE')
  ),
  archived_sales AS (
    SELECT
      COALESCE(sm.reference_id, sm.id) AS id,
      MAX(sm.created_by::text)::uuid AS cashier_id,
      MIN(sm.created_at) AS created_at,
      COALESCE(SUM(ABS(sm.qty_change) * COALESCE(p.price_regular, 0)), 0) AS total_amount,
      COALESCE(SUM(ABS(sm.qty_change) * COALESCE(p.cost_price, 0)), 0) AS total_hpp,
      COALESCE(SUM(ABS(sm.qty_change)), 0) AS item_qty,
      (COALESCE(SUM(ABS(sm.qty_change)), 0) > 1) AS is_upsell
    FROM public.stock_movements sm
    LEFT JOIN public.products p ON p.id = sm.product_id
    WHERE (v_store_id IS NULL OR sm.store_id = v_store_id)
      AND (p_branch_id IS NULL OR sm.branch_id = p_branch_id OR sm.branch_id IS NULL)
      AND UPPER(COALESCE(sm.movement_type, '')) = 'SALE'
      AND (sm.reference_table IS NULL OR sm.reference_table = 'sales')
      AND sm.created_at >= v_start_date AND sm.created_at < v_end_date
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sm.reference_id))
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM cancelled_sm c WHERE c.reference_id = sm.reference_id))
    GROUP BY COALESCE(sm.reference_id, sm.id)
  ),
  all_month_sales AS (
    SELECT * FROM active_sales
    UNION ALL
    SELECT * FROM archived_sales
  )
  SELECT
    COALESCE(SUM(total_amount), 0),
    COALESCE(SUM(total_amount - total_hpp), 0),
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE is_upsell)::integer
  INTO v_omzet, v_laba, v_trx, v_upselling
  FROM all_month_sales;

  WITH active_sales AS (
    SELECT
      s.id,
      s.cashier_id,
      s.created_at,
      COALESCE(s.total_amount, 0) AS total_amount,
      COALESCE(
        (SELECT SUM(si.qty * COALESCE(NULLIF(si.cost_at_sale, 0), p.cost_price, 0))
         FROM public.sale_items si
         LEFT JOIN public.products p ON p.id = si.product_id
         WHERE si.sale_id = s.id),
        0
      ) AS total_hpp,
      (COALESCE(s.notes, '') LIKE '%[UPSELLING]%'
        OR COALESCE((SELECT SUM(si.qty) FROM public.sale_items si WHERE si.sale_id = s.id), 0) > 1
      ) AS is_upsell
    FROM public.sales s
    WHERE (v_store_id IS NULL OR s.store_id = v_store_id)
      AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
      AND UPPER(COALESCE(s.status, 'COMPLETED')) NOT IN ('CANCELLED','VOID','RETURNED','REFUNDED','FAILED','HOLD','PENDING')
      AND s.created_at >= v_start_date AND s.created_at < v_end_date
  ),
  cancelled_sm AS (
    SELECT DISTINCT sm.reference_id
    FROM public.stock_movements sm
    WHERE sm.reference_id IS NOT NULL
      AND UPPER(COALESCE(sm.movement_type, '')) IN ('SALE_CANCEL', 'SALE_DELETE')
  ),
  archived_sales AS (
    SELECT
      COALESCE(sm.reference_id, sm.id) AS id,
      MAX(sm.created_by::text)::uuid AS cashier_id,
      MIN(sm.created_at) AS created_at,
      COALESCE(SUM(ABS(sm.qty_change) * COALESCE(p.price_regular, 0)), 0) AS total_amount,
      COALESCE(SUM(ABS(sm.qty_change) * COALESCE(p.cost_price, 0)), 0) AS total_hpp,
      (COALESCE(SUM(ABS(sm.qty_change)), 0) > 1) AS is_upsell
    FROM public.stock_movements sm
    LEFT JOIN public.products p ON p.id = sm.product_id
    WHERE (v_store_id IS NULL OR sm.store_id = v_store_id)
      AND (p_branch_id IS NULL OR sm.branch_id = p_branch_id OR sm.branch_id IS NULL)
      AND UPPER(COALESCE(sm.movement_type, '')) = 'SALE'
      AND (sm.reference_table IS NULL OR sm.reference_table = 'sales')
      AND sm.created_at >= v_start_date AND sm.created_at < v_end_date
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sm.reference_id))
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM cancelled_sm c WHERE c.reference_id = sm.reference_id))
    GROUP BY COALESCE(sm.reference_id, sm.id)
  ),
  all_month_sales AS (
    SELECT * FROM active_sales
    UNION ALL
    SELECT * FROM archived_sales
  )
  SELECT jsonb_agg(jsonb_build_object('date', date_str, 'profit', daily_profit))
  INTO v_chart
  FROM (
    SELECT
      to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'DD') AS date_str,
      COALESCE(SUM(total_amount - total_hpp), 0) AS daily_profit
    FROM all_month_sales
    GROUP BY to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'DD')
    ORDER BY date_str ASC
  ) c;

  WITH active_sales AS (
    SELECT
      s.id,
      s.cashier_id,
      (COALESCE(s.notes, '') LIKE '%[UPSELLING]%'
        OR COALESCE((SELECT SUM(si.qty) FROM public.sale_items si WHERE si.sale_id = s.id), 0) > 1
      ) AS is_upsell
    FROM public.sales s
    WHERE (v_store_id IS NULL OR s.store_id = v_store_id)
      AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
      AND UPPER(COALESCE(s.status, 'COMPLETED')) NOT IN ('CANCELLED','VOID','RETURNED','REFUNDED','FAILED','HOLD','PENDING')
      AND s.created_at >= v_start_date AND s.created_at < v_end_date
  ),
  cancelled_sm AS (
    SELECT DISTINCT sm.reference_id
    FROM public.stock_movements sm
    WHERE sm.reference_id IS NOT NULL
      AND UPPER(COALESCE(sm.movement_type, '')) IN ('SALE_CANCEL', 'SALE_DELETE')
  ),
  archived_sales AS (
    SELECT
      COALESCE(sm.reference_id, sm.id) AS id,
      MAX(sm.created_by::text)::uuid AS cashier_id,
      (COALESCE(SUM(ABS(sm.qty_change)), 0) > 1) AS is_upsell
    FROM public.stock_movements sm
    WHERE (v_store_id IS NULL OR sm.store_id = v_store_id)
      AND (p_branch_id IS NULL OR sm.branch_id = p_branch_id OR sm.branch_id IS NULL)
      AND UPPER(COALESCE(sm.movement_type, '')) = 'SALE'
      AND (sm.reference_table IS NULL OR sm.reference_table = 'sales')
      AND sm.created_at >= v_start_date AND sm.created_at < v_end_date
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sm.reference_id))
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM cancelled_sm c WHERE c.reference_id = sm.reference_id))
    GROUP BY COALESCE(sm.reference_id, sm.id)
  ),
  all_month_sales AS (
    SELECT * FROM active_sales
    UNION ALL
    SELECT * FROM archived_sales
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'cashier_id', r.cashier_id,
      'name', pr.full_name,
      'total_transaksi', r.total_trx,
      'upselling', r.total_upselling,
      'target', 0
    )
  )
  INTO v_rankings
  FROM (
    SELECT
      a.cashier_id,
      COUNT(*)::integer AS total_trx,
      COUNT(*) FILTER (WHERE a.is_upsell)::integer AS total_upselling
    FROM all_month_sales a
    WHERE a.cashier_id IS NOT NULL
    GROUP BY a.cashier_id
    ORDER BY total_upselling DESC, total_trx DESC
    LIMIT 10
  ) r
  JOIN public.profiles pr ON pr.id = r.cashier_id;

  RETURN jsonb_build_object(
    'omzet', v_omzet,
    'laba', v_laba,
    'transaksi', v_trx,
    'upselling', v_upselling,
    'chart', COALESCE(v_chart, '[]'::jsonb),
    'rankings', COALESCE(v_rankings, '[]'::jsonb)
  );
END;
$$;
