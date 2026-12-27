-- Synchronize ALL financial, stock, HPP, and cash-drawer calculations across DB RPCs
-- 1. create_sale & cancel_sale: record ONLY net retained revenue (never tendered change) in cash_registers & cash_flows
-- 2. receive_purchase: guard weighted-average HPP against negative stock & preserve store_id/branch_id on ledger
-- 3. get_comprehensive_report & get_owner_dashboard_metrics: include archived stock_movements, WIB timezone, and real operational expenses

CREATE OR REPLACE FUNCTION public.create_sale(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_store_id UUID;
  v_idempotency_key TEXT;
  v_existing_sale JSONB;
  v_invoice_number TEXT;
  v_sale_id UUID;
  v_branch_id UUID;
  v_customer_id UUID;
  v_cashier_id UUID;
  v_sales_channel TEXT;
  v_notes TEXT;

  v_item JSONB;
  v_variant_id UUID;
  v_product_id UUID;
  v_qty INTEGER;
  v_current_stock INTEGER;
  v_cost_price NUMERIC(15,2);
  v_sell_price NUMERIC(15,2);
  v_item_subtotal NUMERIC(15,2);
  v_calculated_subtotal NUMERIC(15,2) := 0.00;
  v_total_cost NUMERIC(15,2) := 0.00;

  v_discount_amount NUMERIC(15,2);
  v_tax_amount NUMERIC(15,2) := 0.00;
  v_total_amount NUMERIC(15,2);

  v_payments JSONB;
  v_payment JSONB;
  v_pay_method TEXT;
  v_pay_amount NUMERIC(15,2);
  v_net_cash NUMERIC(15,2);
  v_remaining_due NUMERIC(15,2);
  v_total_paid NUMERIC(15,2) := 0.00;
  v_cash_register_id UUID;
  v_points_earned INTEGER := 0;
BEGIN
  v_store_id := (p_payload->>'store_id')::UUID;
  v_cashier_id := COALESCE((p_payload->>'cashier_id')::UUID, auth.uid());

  IF v_store_id IS NULL THEN
    SELECT store_id INTO v_store_id FROM public.profiles WHERE id = v_cashier_id;
  END IF;

  v_idempotency_key := p_payload->>'idempotency_key';
  IF v_idempotency_key IS NOT NULL AND v_idempotency_key <> '' THEN
    SELECT jsonb_build_object(
      'success', true,
      'is_duplicate', true,
      'sale_id', id,
      'invoice_number', invoice_number,
      'total_amount', total_amount,
      'created_at', created_at
    ) INTO v_existing_sale
    FROM public.sales
    WHERE idempotency_key = v_idempotency_key AND store_id = v_store_id;

    IF v_existing_sale IS NOT NULL THEN
      RETURN v_existing_sale;
    END IF;
  END IF;

  v_branch_id := (p_payload->>'branch_id')::UUID;
  v_customer_id := (p_payload->>'customer_id')::UUID;
  v_sales_channel := COALESCE(p_payload->>'sales_channel', 'Toko');
  v_notes := p_payload->>'notes';
  v_discount_amount := COALESCE((p_payload->>'discount_amount')::NUMERIC, 0.00);

  IF jsonb_array_length(p_payload->'items') = 0 THEN
    RAISE EXCEPTION 'KERANJANG_KOSONG: Transaksi harus memiliki minimal satu barang.';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items')
  LOOP
    v_variant_id := (v_item->>'variant_id')::UUID;
    v_qty := (v_item->>'qty')::INTEGER;

    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'QTY_TIDAK_VALID: Jumlah barang harus lebih dari 0.';
    END IF;

    SELECT product_id, stock, cost_price, price_regular
    INTO v_product_id, v_current_stock, v_cost_price, v_sell_price
    FROM public.product_variants
    WHERE id = v_variant_id AND store_id = v_store_id
    FOR UPDATE;

    IF NOT FOUND THEN
      SELECT id, stock_global, cost_price, price_regular
      INTO v_product_id, v_current_stock, v_cost_price, v_sell_price
      FROM public.products
      WHERE id = v_variant_id AND store_id = v_store_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'BARANG_TIDAK_DITEMUKAN: Barang dengan ID % tidak ditemukan di sistem.', v_variant_id;
      END IF;
      v_variant_id := NULL;
    END IF;

    IF v_current_stock < v_qty THEN
      RAISE EXCEPTION 'STOK_TIDAK_CUKUP: Stok barang tidak mencukupi (Tersisa: %, Diminta: %).', v_current_stock, v_qty;
    END IF;

    IF (v_item->>'price_at_sale') IS NOT NULL AND (v_item->>'price_at_sale')::NUMERIC > 0 THEN
      v_sell_price := (v_item->>'price_at_sale')::NUMERIC;
    END IF;

    v_item_subtotal := v_sell_price * v_qty;
    v_calculated_subtotal := v_calculated_subtotal + v_item_subtotal;
    v_total_cost := v_total_cost + (COALESCE(v_cost_price, 0.00) * v_qty);
  END LOOP;

  v_total_amount := GREATEST(0.00, v_calculated_subtotal - v_discount_amount + v_tax_amount);

  v_payments := p_payload->'payments';
  IF v_payments IS NULL OR jsonb_array_length(v_payments) = 0 THEN
    v_pay_amount := COALESCE((p_payload->>'pay_amount')::NUMERIC, v_total_amount);
    v_pay_method := COALESCE(p_payload->>'payment_method', 'TUNAI');
    v_total_paid := v_pay_amount;
  ELSE
    FOR v_payment IN SELECT * FROM jsonb_array_elements(v_payments)
    LOOP
      v_pay_amount := (v_payment->>'amount')::NUMERIC;
      v_total_paid := v_total_paid + v_pay_amount;
    END LOOP;
  END IF;

  IF v_total_paid < v_total_amount THEN
    RAISE EXCEPTION 'PEMBAYARAN_KURANG: Total pembayaran (Rp %) kurang dari total belanja (Rp %).', v_total_paid, v_total_amount;
  END IF;

  v_pay_method := COALESCE(p_payload->>'payment_method', p_payload->'payments'->0->>'payment_method', p_payload->'payments'->0->>'method', 'TUNAI');

  v_invoice_number := 'INV-' || to_char(NOW() AT TIME ZONE 'Asia/Jakarta', 'YYMMDD') || '-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 4));
  v_sale_id := gen_random_uuid();

  INSERT INTO public.sales (
    id, store_id, invoice_number, receipt_number, branch_id, customer_id, cashier_id,
    sales_channel, subtotal, discount, discount_amount, tax_amount,
    total_amount, total_cost, payment_method, payment_status,
    status, idempotency_key, notes, created_at
  ) VALUES (
    v_sale_id, v_store_id, v_invoice_number, v_invoice_number, v_branch_id, v_customer_id, v_cashier_id,
    v_sales_channel, v_calculated_subtotal, v_discount_amount, v_discount_amount, v_tax_amount,
    v_total_amount, v_total_cost,
    CASE WHEN v_payments IS NOT NULL AND jsonb_array_length(v_payments) > 1 THEN 'SPLIT' ELSE COALESCE(v_pay_method, 'TUNAI') END,
    'PAID', 'COMPLETED', v_idempotency_key, v_notes, NOW()
  );

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items')
  LOOP
    v_variant_id := (v_item->>'variant_id')::UUID;
    v_qty := (v_item->>'qty')::INTEGER;

    SELECT product_id, stock, cost_price, price_regular
    INTO v_product_id, v_current_stock, v_cost_price, v_sell_price
    FROM public.product_variants
    WHERE id = v_variant_id AND store_id = v_store_id;

    IF NOT FOUND THEN
      SELECT id, stock_global, cost_price, price_regular
      INTO v_product_id, v_current_stock, v_cost_price, v_sell_price
      FROM public.products
      WHERE id = v_variant_id AND store_id = v_store_id;
      v_variant_id := NULL;
    END IF;

    IF (v_item->>'price_at_sale') IS NOT NULL AND (v_item->>'price_at_sale')::NUMERIC > 0 THEN
      v_sell_price := (v_item->>'price_at_sale')::NUMERIC;
    END IF;
    v_item_subtotal := v_sell_price * v_qty;

    INSERT INTO public.sale_items (
      sale_id, store_id, product_id, variant_id, qty, price,
      price_at_sale, cost_at_sale, discount_item, subtotal
    ) VALUES (
      v_sale_id, v_store_id, v_product_id, v_variant_id, v_qty, v_sell_price,
      v_sell_price, COALESCE(v_cost_price, 0.00), 0.00, v_item_subtotal
    );

    IF v_variant_id IS NOT NULL THEN
      UPDATE public.product_variants
      SET stock = stock - v_qty
      WHERE id = v_variant_id AND store_id = v_store_id;
    ELSE
      UPDATE public.products
      SET stock_global = GREATEST(0, stock_global - v_qty)
      WHERE id = v_product_id AND store_id = v_store_id;
    END IF;

    INSERT INTO public.stock_movements (
      store_id, branch_id, product_id, variant_id, movement_type, qty_change,
      qty_after, reference_table, reference_id, notes, created_by
    ) VALUES (
      v_store_id, v_branch_id, v_product_id, v_variant_id, 'SALE', -v_qty,
      GREATEST(0, v_current_stock - v_qty), 'sales', v_sale_id,
      'Penjualan kasir Struk ' || v_invoice_number, v_cashier_id
    );
  END LOOP;

  -- Record payments & net cash retained (excluding tendered change) into cash_registers + cash_flows
  v_remaining_due := v_total_amount;
  IF v_payments IS NOT NULL THEN
    FOR v_payment IN SELECT * FROM jsonb_array_elements(v_payments)
    LOOP
      v_pay_method := COALESCE(v_payment->>'payment_method', v_payment->>'method');
      v_pay_amount := (v_payment->>'amount')::NUMERIC;
      v_cash_register_id := (v_payment->>'cash_register_id')::UUID;
      v_net_cash := GREATEST(0.00, LEAST(v_pay_amount, v_remaining_due));
      v_remaining_due := GREATEST(0.00, v_remaining_due - v_net_cash);

      INSERT INTO public.sale_payments (
        sale_id, store_id, payment_method, amount, cash_register_id,
        reference_number, created_at
      ) VALUES (
        v_sale_id, v_store_id, v_pay_method, v_pay_amount, v_cash_register_id,
        v_payment->>'reference_number', NOW()
      );

      IF v_cash_register_id IS NOT NULL AND v_net_cash > 0 THEN
        UPDATE public.cash_registers SET balance = balance + v_net_cash WHERE id = v_cash_register_id AND store_id = v_store_id;
        INSERT INTO public.cash_flows (
          store_id, branch_id, cash_register_id, flow_type, category, amount,
          reference_table, reference_id, description, created_by
        ) VALUES (
          v_store_id, v_branch_id, v_cash_register_id, 'IN', 'PENJUALAN', v_net_cash,
          'sales', v_sale_id, 'Penerimaan Penjualan ' || v_invoice_number, v_cashier_id
        );
      END IF;
    END LOOP;
  ELSE
    v_cash_register_id := (p_payload->>'cash_register_id')::UUID;
    INSERT INTO public.sale_payments (
      sale_id, store_id, payment_method, amount, cash_register_id, created_at
    ) VALUES (
      v_sale_id, v_store_id, v_pay_method, v_total_amount, v_cash_register_id, NOW()
    );

    IF v_cash_register_id IS NOT NULL AND v_total_amount > 0 THEN
      UPDATE public.cash_registers SET balance = balance + v_total_amount WHERE id = v_cash_register_id AND store_id = v_store_id;
      INSERT INTO public.cash_flows (
        store_id, branch_id, cash_register_id, flow_type, category, amount,
        reference_table, reference_id, description, created_by
      ) VALUES (
        v_store_id, v_branch_id, v_cash_register_id, 'IN', 'PENJUALAN', v_total_amount,
        'sales', v_sale_id, 'Penerimaan Penjualan ' || v_invoice_number, v_cashier_id
      );
    END IF;
  END IF;

  IF v_customer_id IS NOT NULL THEN
    v_points_earned := FLOOR(v_total_amount / 10000.00)::INTEGER;

    UPDATE public.customers
    SET total_spend = total_spend + v_total_amount,
        points = points + v_points_earned
    WHERE id = v_customer_id AND store_id = v_store_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'sale_id', v_sale_id,
    'invoice_number', v_invoice_number,
    'total_amount', v_total_amount,
    'points_earned', v_points_earned
  );
END;
$function$;


CREATE OR REPLACE FUNCTION public.cancel_sale(p_sale_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_sale RECORD;
  v_item RECORD;
  v_payment RECORD;
  v_user_role TEXT;
  v_remaining_rev NUMERIC(15,2);
  v_rev_amt NUMERIC(15,2);
BEGIN
  v_user_role := current_user_role();
  IF v_user_role NOT IN ('OWNER', 'ADMIN') THEN
    RAISE EXCEPTION 'TIDAK_BERHAK: Hanya Owner atau Admin yang diizinkan membatalkan transaksi penjualan.';
  END IF;

  SELECT * INTO v_sale FROM public.sales WHERE id = p_sale_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRANSAKSI_TIDAK_DITEMUKAN: Penjualan tidak ditemukan.';
  END IF;

  IF v_sale.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'SUDAH_DIBATALKAN: Transaksi ini sudah pernah dibatalkan.';
  END IF;

  FOR v_item IN SELECT * FROM public.sale_items WHERE sale_id = p_sale_id
  LOOP
    IF v_item.variant_id IS NOT NULL THEN
      UPDATE public.product_variants SET stock = stock + v_item.qty WHERE id = v_item.variant_id;
    END IF;
    IF v_item.product_id IS NOT NULL THEN
      UPDATE public.products SET stock_global = stock_global + v_item.qty WHERE id = v_item.product_id;
    END IF;

    INSERT INTO public.stock_movements (
      store_id, branch_id, product_id, variant_id, movement_type, qty_change,
      qty_after, reference_table, reference_id, notes, created_by
    ) VALUES (
      v_sale.store_id, v_sale.branch_id, v_item.product_id, v_item.variant_id, 'SALE_CANCEL', v_item.qty,
      COALESCE(
        (SELECT stock FROM public.product_variants WHERE id = v_item.variant_id),
        (SELECT stock_global FROM public.products WHERE id = v_item.product_id),
        0
      ),
      'sales', p_sale_id, 'Pembatalan transaksi Struk ' || v_sale.invoice_number || ': ' || p_reason,
      auth.uid()
    );
  END LOOP;

  -- Reverse only the net cash originally received (capped at sale total_amount)
  v_remaining_rev := COALESCE(v_sale.total_amount, 0.00);
  FOR v_payment IN SELECT * FROM public.sale_payments WHERE sale_id = p_sale_id ORDER BY created_at
  LOOP
    v_rev_amt := GREATEST(0.00, LEAST(COALESCE(v_payment.amount, 0.00), v_remaining_rev));
    v_remaining_rev := GREATEST(0.00, v_remaining_rev - v_rev_amt);

    IF v_payment.cash_register_id IS NOT NULL AND v_rev_amt > 0 THEN
      UPDATE public.cash_registers SET balance = balance - v_rev_amt WHERE id = v_payment.cash_register_id;
      INSERT INTO public.cash_flows (
        store_id, branch_id, cash_register_id, flow_type, category, amount,
        reference_table, reference_id, description, created_by
      ) VALUES (
        v_sale.store_id, v_sale.branch_id, v_payment.cash_register_id, 'OUT', 'BATAL PENJUALAN', v_rev_amt,
        'sales', p_sale_id, 'Pembatalan struk ' || v_sale.invoice_number || ': ' || p_reason, auth.uid()
      );
    END IF;
  END LOOP;

  IF v_sale.customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET total_spend = GREATEST(0.00, total_spend - v_sale.total_amount),
        points = GREATEST(0, points - FLOOR(v_sale.total_amount / 10000.00)::INTEGER)
    WHERE id = v_sale.customer_id;
  END IF;

  UPDATE public.sales
  SET status = 'CANCELLED', notes = COALESCE(notes, '') || ' [DIBATALKAN: ' || p_reason || ']'
  WHERE id = p_sale_id;

  INSERT INTO public.audit_logs (
    store_id, branch_id, user_id, activity, table_name, record_id, reason
  ) VALUES (
    v_sale.store_id, v_sale.branch_id, auth.uid(), 'CANCEL_SALE', 'sales', p_sale_id, p_reason
  );

  RETURN jsonb_build_object('success', true, 'message', 'Transaksi berhasil dibatalkan dan stok telah dikembalikan.');
END;
$function$;


CREATE OR REPLACE FUNCTION public.receive_purchase(p_purchase_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_po RECORD;
  v_item RECORD;
  v_old_stock INTEGER;
  v_old_cost NUMERIC(15,2);
  v_new_cost NUMERIC(15,2);
  v_cost_method TEXT;
BEGIN
  SELECT * INTO v_po FROM public.purchases WHERE id = p_purchase_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PO_TIDAK_DITEMUKAN: Surat pesanan pembelian tidak ditemukan.';
  END IF;

  IF v_po.status = 'RECEIVED' THEN
    RAISE EXCEPTION 'PO_SUDAH_DITERIMA: PO ini sudah pernah diterima sebelumnya.';
  END IF;

  SELECT inventory_cost_method INTO v_cost_method FROM public.store_settings LIMIT 1;
  v_cost_method := COALESCE(v_cost_method, 'WEIGHTED_AVG');

  FOR v_item IN SELECT * FROM public.purchase_items WHERE purchase_id = p_purchase_id
  LOOP
    SELECT stock, cost_price INTO v_old_stock, v_old_cost
    FROM public.product_variants WHERE id = v_item.variant_id;

    IF NOT FOUND THEN
      SELECT stock_global, cost_price INTO v_old_stock, v_old_cost
      FROM public.products WHERE id = v_item.product_id;
    END IF;

    v_old_stock := GREATEST(0, COALESCE(v_old_stock, 0));
    v_old_cost := GREATEST(0.00, COALESCE(v_old_cost, 0.00));

    IF v_cost_method = 'WEIGHTED_AVG' AND (v_old_stock + v_item.qty) > 0 THEN
      v_new_cost := ((v_old_stock * v_old_cost) + (v_item.qty * v_item.cost_per_unit)) / (v_old_stock + v_item.qty);
    ELSE
      v_new_cost := v_item.cost_per_unit;
    END IF;

    IF v_item.variant_id IS NOT NULL THEN
      UPDATE public.product_variants
      SET stock = stock + v_item.qty, cost_price = v_new_cost
      WHERE id = v_item.variant_id;
    END IF;

    IF v_item.product_id IS NOT NULL THEN
      UPDATE public.products
      SET stock_global = GREATEST(0, stock_global) + v_item.qty, cost_price = v_new_cost
      WHERE id = v_item.product_id;
    END IF;

    INSERT INTO public.stock_movements (
      store_id, branch_id, product_id, variant_id, movement_type, qty_change,
      qty_after, reference_table, reference_id, notes, created_by
    ) VALUES (
      v_po.store_id, v_po.branch_id, v_item.product_id, v_item.variant_id, 'PURCHASE', v_item.qty,
      (v_old_stock + v_item.qty), 'purchases', p_purchase_id,
      'Penerimaan stok dari PO ' || v_po.po_number, auth.uid()
    );
  END LOOP;

  IF v_po.payment_status = 'UTANG' AND v_po.debt_balance > 0 THEN
    UPDATE public.suppliers
    SET total_debt = total_debt + v_po.debt_balance
    WHERE id = v_po.supplier_id;
  END IF;

  UPDATE public.purchases SET status = 'RECEIVED' WHERE id = p_purchase_id;

  RETURN jsonb_build_object('success', true, 'message', 'Stok PO berhasil diterima dan HPP telah disesuaikan.');
END;
$function$;


CREATE OR REPLACE FUNCTION public.get_comprehensive_report(
  p_start_date timestamp with time zone DEFAULT (date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'),
  p_end_date timestamp with time zone DEFAULT now(),
  p_branch_id uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_store_id uuid;
  v_omzet numeric(15,2) := 0;
  v_hpp numeric(15,2) := 0;
  v_laba_kotor numeric(15,2) := 0;
  v_pengeluaran numeric(15,2) := 0;
  v_laba_bersih numeric(15,2) := 0;
  v_total_trx integer := 0;
  v_total_pcs integer := 0;
  v_kas_saldo numeric(15,2) := 0;
BEGIN
  v_store_id := COALESCE(
    (SELECT b.store_id FROM public.branches b WHERE b.id = p_branch_id LIMIT 1),
    (SELECT pr.store_id FROM public.profiles pr WHERE pr.id = auth.uid() LIMIT 1)
  );

  WITH active_sales AS (
    SELECT
      COALESCE(s.total_amount, 0) AS total_amount,
      COALESCE(
        (SELECT SUM(si.qty * COALESCE(NULLIF(si.cost_at_sale, 0), p.cost_price, 0))
         FROM public.sale_items si
         LEFT JOIN public.products p ON p.id = si.product_id
         WHERE si.sale_id = s.id),
        0
      ) AS total_hpp,
      COALESCE((SELECT SUM(si.qty) FROM public.sale_items si WHERE si.sale_id = s.id), 0) AS total_qty
    FROM public.sales s
    WHERE (v_store_id IS NULL OR s.store_id = v_store_id)
      AND (p_branch_id IS NULL OR s.branch_id = p_branch_id)
      AND UPPER(COALESCE(s.status, 'COMPLETED')) NOT IN ('CANCELLED','VOID','RETURNED','REFUNDED','FAILED','HOLD','PENDING')
      AND s.created_at BETWEEN p_start_date AND p_end_date
  ),
  cancelled_sm AS (
    SELECT DISTINCT sm.reference_id
    FROM public.stock_movements sm
    WHERE sm.reference_id IS NOT NULL
      AND UPPER(COALESCE(sm.movement_type, '')) IN ('SALE_CANCEL', 'SALE_DELETE')
  ),
  archived_sales AS (
    SELECT
      COALESCE(SUM(ABS(sm.qty_change) * COALESCE(p.price_regular, 0)), 0) AS total_amount,
      COALESCE(SUM(ABS(sm.qty_change) * COALESCE(p.cost_price, 0)), 0) AS total_hpp,
      COALESCE(SUM(ABS(sm.qty_change)), 0) AS total_qty
    FROM public.stock_movements sm
    LEFT JOIN public.products p ON p.id = sm.product_id
    WHERE (v_store_id IS NULL OR sm.store_id = v_store_id)
      AND (p_branch_id IS NULL OR sm.branch_id = p_branch_id OR sm.branch_id IS NULL)
      AND UPPER(COALESCE(sm.movement_type, '')) = 'SALE'
      AND (sm.reference_table IS NULL OR sm.reference_table = 'sales')
      AND sm.created_at BETWEEN p_start_date AND p_end_date
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sm.reference_id))
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM cancelled_sm c WHERE c.reference_id = sm.reference_id))
    GROUP BY COALESCE(sm.reference_id, sm.id)
  ),
  merged AS (
    SELECT * FROM active_sales
    UNION ALL
    SELECT * FROM archived_sales
  )
  SELECT
    COALESCE(SUM(total_amount), 0.00),
    COALESCE(SUM(total_hpp), 0.00),
    COUNT(*)::integer,
    COALESCE(SUM(total_qty), 0)::integer
  INTO v_omzet, v_hpp, v_total_trx, v_total_pcs
  FROM merged;

  v_laba_kotor := v_omzet - v_hpp;

  SELECT COALESCE(SUM(amount), 0.00)
  INTO v_pengeluaran
  FROM public.cash_flows
  WHERE flow_type = 'OUT'
    AND (v_store_id IS NULL OR store_id = v_store_id)
    AND (p_branch_id IS NULL OR branch_id = p_branch_id OR branch_id IS NULL)
    AND UPPER(COALESCE(category, '')) NOT IN (
      'MUTASI KELUAR', 'MODAL KAS PENGELUARAN', 'BATAL PENJUALAN', 'TRANSFER KAS',
      'BAYAR UTANG SUPPLIER', 'PEMBELIAN STOK', 'PURCHASE', 'RETUR PENJUALAN', 'REFUND PENJUALAN'
    )
    AND created_at BETWEEN p_start_date AND p_end_date;

  v_laba_bersih := v_laba_kotor - v_pengeluaran;

  SELECT COALESCE(SUM(balance), 0.00)
  INTO v_kas_saldo
  FROM public.cash_registers
  WHERE is_active = true
    AND (v_store_id IS NULL OR store_id = v_store_id)
    AND (p_branch_id IS NULL OR branch_id = p_branch_id OR branch_id IS NULL);

  RETURN jsonb_build_object(
    'omzet', v_omzet,
    'hpp', v_hpp,
    'laba_kotor', v_laba_kotor,
    'pengeluaran', v_pengeluaran,
    'laba_bersih', v_laba_bersih,
    'total_transaksi', v_total_trx,
    'total_pcs', v_total_pcs,
    'saldo_kas', v_kas_saldo
  );
END;
$function$;


CREATE OR REPLACE FUNCTION public.get_owner_dashboard_metrics()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_store_id uuid;
  v_start_date timestamptz;
  v_omzet numeric(15,2) := 0;
  v_laba_kotor numeric(15,2) := 0;
  v_pengeluaran numeric(15,2) := 0;
  v_aset_stok numeric(15,2) := 0;
  v_saldo_kas numeric(15,2) := 0;
  v_total_trx integer := 0;
  v_total_pcs integer := 0;
BEGIN
  SELECT pr.store_id INTO v_store_id FROM public.profiles pr WHERE pr.id = auth.uid() LIMIT 1;
  v_start_date := date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta';

  WITH active_sales AS (
    SELECT
      COALESCE(s.total_amount, 0) AS total_amount,
      COALESCE(
        (SELECT SUM(si.qty * COALESCE(NULLIF(si.cost_at_sale, 0), p.cost_price, 0))
         FROM public.sale_items si
         LEFT JOIN public.products p ON p.id = si.product_id
         WHERE si.sale_id = s.id),
        0
      ) AS total_hpp,
      COALESCE((SELECT SUM(si.qty) FROM public.sale_items si WHERE si.sale_id = s.id), 0) AS total_qty
    FROM public.sales s
    WHERE (v_store_id IS NULL OR s.store_id = v_store_id)
      AND UPPER(COALESCE(s.status, 'COMPLETED')) NOT IN ('CANCELLED','VOID','RETURNED','REFUNDED','FAILED','HOLD','PENDING')
      AND s.created_at >= v_start_date
  ),
  cancelled_sm AS (
    SELECT DISTINCT sm.reference_id
    FROM public.stock_movements sm
    WHERE sm.reference_id IS NOT NULL
      AND UPPER(COALESCE(sm.movement_type, '')) IN ('SALE_CANCEL', 'SALE_DELETE')
  ),
  archived_sales AS (
    SELECT
      COALESCE(SUM(ABS(sm.qty_change) * COALESCE(p.price_regular, 0)), 0) AS total_amount,
      COALESCE(SUM(ABS(sm.qty_change) * COALESCE(p.cost_price, 0)), 0) AS total_hpp,
      COALESCE(SUM(ABS(sm.qty_change)), 0) AS total_qty
    FROM public.stock_movements sm
    LEFT JOIN public.products p ON p.id = sm.product_id
    WHERE (v_store_id IS NULL OR sm.store_id = v_store_id)
      AND UPPER(COALESCE(sm.movement_type, '')) = 'SALE'
      AND (sm.reference_table IS NULL OR sm.reference_table = 'sales')
      AND sm.created_at >= v_start_date
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sm.reference_id))
      AND (sm.reference_id IS NULL OR NOT EXISTS (SELECT 1 FROM cancelled_sm c WHERE c.reference_id = sm.reference_id))
    GROUP BY COALESCE(sm.reference_id, sm.id)
  ),
  merged AS (
    SELECT * FROM active_sales
    UNION ALL
    SELECT * FROM archived_sales
  )
  SELECT
    COALESCE(SUM(total_amount), 0.00),
    COALESCE(SUM(total_amount - total_hpp), 0.00),
    COUNT(*)::integer,
    COALESCE(SUM(total_qty), 0)::integer
  INTO v_omzet, v_laba_kotor, v_total_trx, v_total_pcs
  FROM merged;

  SELECT COALESCE(SUM(amount), 0.00)
  INTO v_pengeluaran
  FROM public.cash_flows
  WHERE flow_type = 'OUT'
    AND (v_store_id IS NULL OR store_id = v_store_id)
    AND UPPER(COALESCE(category, '')) NOT IN (
      'MUTASI KELUAR', 'MODAL KAS PENGELUARAN', 'BATAL PENJUALAN', 'TRANSFER KAS',
      'BAYAR UTANG SUPPLIER', 'PEMBELIAN STOK', 'PURCHASE', 'RETUR PENJUALAN', 'REFUND PENJUALAN'
    )
    AND created_at >= v_start_date;

  SELECT COALESCE(SUM(COALESCE(cost_price, 0) * GREATEST(0, stock_global)), 0.00)
  INTO v_aset_stok
  FROM public.products
  WHERE deleted_at IS NULL
    AND (v_store_id IS NULL OR store_id = v_store_id);

  SELECT COALESCE(SUM(balance), 0.00)
  INTO v_saldo_kas
  FROM public.cash_registers
  WHERE is_active = true
    AND (v_store_id IS NULL OR store_id = v_store_id);

  RETURN jsonb_build_object(
    'total_omzet', v_omzet,
    'total_laba', v_laba_kotor,
    'pengeluaran', v_pengeluaran,
    'laba_bersih', v_laba_kotor - v_pengeluaran,
    'aset_stok', v_aset_stok,
    'saldo_kas', v_saldo_kas,
    'total_transaksi', v_total_trx,
    'total_pcs', v_total_pcs
  );
END;
$function$;
