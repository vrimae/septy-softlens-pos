// ==============================================================================
// FILE: src/lib/services/reports.service.ts
// DESCRIPTION: Reports, Financial Aggregations & AI Restock Service Layer
// ==============================================================================

import { supabase } from '@/lib/supabase/client';
import { fetchAllPages } from '@/lib/supabase/db';
import { aggregateSalesByProduct, HppSaleRecord, summarizeHppSalesRows } from '@/lib/hpp-report';

export const reportsService = {
  /**
   * Mengambil metrik ringkasan dashboard owner (omzet, profit, transaksi)
   * Dihitung dari tabel sales & sale_items (terisolasi RLS per toko) agar 100% sinkron dengan Laporan HPP.
   */
  async getDashboardMetrics(options?: {
    startDate?: string;
    endDate?: string;
    branchId?: string | null;
  }) {
    try {
      const startIso = options?.startDate
        ? new Date(`${options.startDate}T00:00:00`).toISOString()
        : '';
      const endIso = options?.endDate
        ? new Date(`${options.endDate}T23:59:59.999`).toISOString()
        : '';

      const salesRows = await fetchAllPages<
        HppSaleRecord & { payment_method?: string | null; branch_id?: string | null }
      >((from, to) => {
        let query = supabase
          .from('sales')
          .select(
            `id, status, branch_id, subtotal, discount, discount_amount, total_amount, payment_method, created_at,
             sale_items(
               id, product_id, qty, price, price_at_sale, cost_at_sale, discount_item, subtotal,
               products(id, product_code, name, cost_price, price_regular, price_gold, price_vip, stock_global, min_stock)
             )`
          )
          .order('created_at', { ascending: false })
          .range(from, to);

        if (options?.branchId) {
          query = query.eq('branch_id', options.branchId);
        }
        if (startIso) {
          query = query.gte('created_at', startIso);
        }
        if (endIso) {
          query = query.lte('created_at', endIso);
        }
        return query as any;
      });

      const validSales = salesRows.filter((s) => {
        const st = (s.status || 'COMPLETED').toUpperCase();
        return !['CANCELLED', 'VOID', 'RETURNED', 'REFUNDED', 'FAILED', 'HOLD', 'PENDING'].includes(st);
      });

      const productRows = aggregateSalesByProduct(validSales);
      const summary = summarizeHppSalesRows(productRows);

      const gross_sales = summary.totalPenjualan - summary.totalDiskon;
      const cogs = summary.totalModal;
      const gross_profit = summary.totalLaba;
      const total_transactions = validSales.length;

      let cash_collected = 0;
      let non_cash_collected = 0;
      for (const s of validSales) {
        const amt = Number(s.total_amount || 0);
        if ((s.payment_method || 'TUNAI').toUpperCase() === 'TUNAI') {
          cash_collected += amt;
        } else {
          non_cash_collected += amt;
        }
      }

      return {
        gross_sales,
        cogs,
        gross_profit,
        operating_expenses: 0,
        net_profit: gross_profit,
        total_transactions,
        avg_basket_size: total_transactions > 0 ? gross_sales / total_transactions : 0,
        total_items_sold: summary.totalQty,
        cash_collected,
        non_cash_collected,
      };
    } catch (err: any) {
      console.error('getDashboardMetrics exception:', err);
      return {
        gross_sales: 0,
        cogs: 0,
        gross_profit: 0,
        operating_expenses: 0,
        net_profit: 0,
        total_transactions: 0,
        avg_basket_size: 0,
        total_items_sold: 0,
        cash_collected: 0,
        non_cash_collected: 0,
      };
    }
  },

  /**
   * Mengambil laporan komprehensif (Penjualan, Laba Bersih, Arus Kas)
   */
  async getComprehensiveReport(startDate?: string, endDate?: string, branchId?: string) {
    const params: any = {};
    if (startDate) params.p_start_date = startDate;
    if (endDate) params.p_end_date = endDate;
    if (branchId) params.p_branch_id = branchId;

    const { data, error } = await supabase.rpc('get_comprehensive_report', params);
    if (error) {
      console.error('Error fetching comprehensive report:', error);
      throw new Error(error.message);
    }
    return data;
  },

  /**
   * Mengambil rekomendasi restock berbasis analitik AI
   */
  async getAiRestockRecommendations() {
    const { data, error } = await supabase.rpc('get_ai_restock_recommendations');
    if (error) {
      console.error('Error fetching AI restock:', error);
      // Fallback query to low stock products
      const { data: prods } = await supabase
        .from('products')
        .select('*')
        .filter('stock_global', 'lte', 'min_stock');
      return (prods || []).map(p => ({
        product_code: p.product_code,
        product_name: p.name,
        current_stock: p.stock_global,
        min_stock: p.min_stock,
        sold_last_30_days: 0,
        suggested_order_qty: Math.max(10, p.min_stock * 2 - p.stock_global),
        priority: p.stock_global <= 0 ? 'HABIS' : 'KRITIS',
      }));
    }
    return data || [];
  },

  /**
   * Mengambil produk slow moving (minim pergerakan dalam N hari)
   */
  async getSlowMovingProducts(days: number = 30) {
    const { data, error } = await supabase.rpc('get_slow_moving_products', {
      p_days: days,
    });
    if (error) {
      console.error('Error fetching slow moving:', error);
      return [];
    }
    return data || [];
  }
};
