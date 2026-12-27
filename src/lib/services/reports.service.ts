// ==============================================================================
// FILE: src/lib/services/reports.service.ts
// DESCRIPTION: Reports, Financial Aggregations & AI Restock Service Layer
// ==============================================================================

import { supabase } from '@/lib/supabase/client';
import { fetchAllPages } from '@/lib/supabase/db';
import { HppSaleRecord, HppStockMovementRecord } from '@/lib/hpp-report';
import {
  calculateProfitLossStatement,
  ProfitLossCashFlowRecord,
  ProfitLossSaleRecord,
  ProfitLossStatement,
} from '@/lib/profit-loss';

export interface FullDashboardMetrics {
  gross_sales: number;
  raw_gross_sales: number;
  total_discount: number;
  cogs: number;
  gross_profit: number;
  operating_expenses: number;
  net_profit: number;
  is_loss: boolean;
  total_transactions: number;
  active_transactions: number;
  archived_transactions: number;
  avg_basket_size: number;
  total_items_sold: number;
  cash_collected: number;
  non_cash_collected: number;
  statement: ProfitLossStatement;
}

export const reportsService = {
  /**
   * Mengambil metrik ringkasan omzet, HPP, beban operasional, dan laba rugi bersih otomatis.
   * Menggabungkan tabel sales + arsip stock_movements + cash_flows (OUT) agar 100% sinkron antar modul & WA.
   */
  async getDashboardMetrics(options?: {
    startDate?: string;
    endDate?: string;
    branchId?: string | null;
  }): Promise<FullDashboardMetrics> {
    try {
      const startIso = options?.startDate
        ? new Date(`${options.startDate}T00:00:00+07:00`).toISOString()
        : '';
      const endIso = options?.endDate
        ? new Date(`${options.endDate}T23:59:59.999+07:00`).toISOString()
        : '';

      const [salesRows, movementRows, cashFlowRows] = await Promise.all([
        fetchAllPages<ProfitLossSaleRecord>((from, to) => {
          let query = supabase
            .from('sales')
            .select(
              `id, status, branch_id, subtotal, discount, discount_amount, total_amount, payment_method, created_at,
               sale_payments(payment_method, amount),
               sale_items(
                 id, product_id, qty, price, price_at_sale, cost_at_sale, discount_item, subtotal,
                 products(id, product_code, name, cost_price, price_regular, price_gold, price_vip, stock_global, min_stock, categories(name))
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
        }),
        fetchAllPages<HppStockMovementRecord>((from, to) => {
          let movQuery = supabase
            .from('stock_movements')
            .select(
              `id, product_id, movement_type, qty_change, reference_table, reference_id, notes, branch_id, created_at,
               products(id, product_code, name, cost_price, price_regular, price_gold, price_vip, stock_global, min_stock, categories(name))`
            )
            .in('movement_type', ['SALE', 'SALE_CANCEL', 'SALE_DELETE'])
            .order('created_at', { ascending: false })
            .range(from, to);

          if (options?.branchId) {
            movQuery = movQuery.or(`branch_id.eq.${options.branchId},branch_id.is.null`);
          }
          if (startIso) {
            movQuery = movQuery.gte('created_at', startIso);
          }
          if (endIso) {
            movQuery = movQuery.lte('created_at', endIso);
          }
          return movQuery as any;
        }),
        fetchAllPages<ProfitLossCashFlowRecord>((from, to) => {
          let cfQuery = supabase
            .from('cash_flows')
            .select('id, flow_type, category, amount, description, branch_id, created_at')
            .order('created_at', { ascending: false })
            .range(from, to);

          if (options?.branchId) {
            cfQuery = cfQuery.or(`branch_id.eq.${options.branchId},branch_id.is.null`);
          }
          if (startIso) {
            cfQuery = cfQuery.gte('created_at', startIso);
          }
          if (endIso) {
            cfQuery = cfQuery.lte('created_at', endIso);
          }
          return cfQuery as any;
        }),
      ]);

      const statement = calculateProfitLossStatement({
        sales: salesRows,
        archivedMovements: movementRows,
        cashFlows: cashFlowRows,
      });

      const cash_collected = statement.paymentBreakdown.tunai;
      const non_cash_collected =
        statement.paymentBreakdown.qris +
        statement.paymentBreakdown.transfer +
        statement.paymentBreakdown.lainnya;

      return {
        gross_sales: statement.netSales,
        raw_gross_sales: statement.grossSales,
        total_discount: statement.totalDiscount,
        cogs: statement.cogs,
        gross_profit: statement.grossProfit,
        operating_expenses: statement.operatingExpenses,
        net_profit: statement.netProfit,
        is_loss: statement.isLoss,
        total_transactions: statement.totalTransactions,
        active_transactions: statement.activeTransactions,
        archived_transactions: statement.archivedTransactions,
        avg_basket_size:
          statement.totalTransactions > 0 ? statement.netSales / statement.totalTransactions : 0,
        total_items_sold: statement.totalQtySold,
        cash_collected,
        non_cash_collected,
        statement,
      };
    } catch (err: any) {
      console.error('getDashboardMetrics exception:', err);
      const emptyStmt = calculateProfitLossStatement({ sales: [], archivedMovements: [], cashFlows: [] });
      return {
        gross_sales: 0,
        raw_gross_sales: 0,
        total_discount: 0,
        cogs: 0,
        gross_profit: 0,
        operating_expenses: 0,
        net_profit: 0,
        is_loss: false,
        total_transactions: 0,
        active_transactions: 0,
        archived_transactions: 0,
        avg_basket_size: 0,
        total_items_sold: 0,
        cash_collected: 0,
        non_cash_collected: 0,
        statement: emptyStmt,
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
   * Mengambil rekomendasi restock & daftar barang habis/menipis langsung dari tabel products + penjualan 30 hari
   * (mencakup sales + arsip stock_movements, serta info tipe/warna/sku).
   */
  async getAiRestockRecommendations() {
    try {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const startIso = thirtyDaysAgo.toISOString();

      const [prods, salesRows, movementRows] = await Promise.all([
        fetchAllPages<any>((from, to) =>
          supabase
            .from('products')
            .select('id, product_code, name, type, color, sku, cost_price, price_regular, stock_global, min_stock, categories(name)')
            .is('deleted_at', null)
            .order('stock_global', { ascending: true })
            .range(from, to) as any
        ),
        fetchAllPages<any>((from, to) =>
          supabase
            .from('sales')
            .select('id, status, sale_items(product_id, qty)')
            .gte('created_at', startIso)
            .range(from, to) as any
        ),
        fetchAllPages<any>((from, to) =>
          supabase
            .from('stock_movements')
            .select('product_id, movement_type, qty_change, reference_table, reference_id')
            .in('movement_type', ['SALE', 'SALE_CANCEL', 'SALE_DELETE'])
            .gte('created_at', startIso)
            .range(from, to) as any
        ),
      ]);

      const soldMap = new Map<string, number>();
      const activeSaleIds = new Set<string>();
      for (const s of salesRows) {
        const st = (s.status || 'COMPLETED').toUpperCase();
        if (['CANCELLED', 'VOID', 'RETURNED', 'REFUNDED', 'FAILED', 'HOLD', 'PENDING'].includes(st)) continue;
        activeSaleIds.add(s.id);
        for (const it of s.sale_items || []) {
          if (it.product_id) {
            soldMap.set(it.product_id, (soldMap.get(it.product_id) || 0) + (Number(it.qty) || 0));
          }
        }
      }
      const cancelledIds = new Set<string>();
      for (const m of movementRows) {
        if ((m.movement_type === 'SALE_CANCEL' || m.movement_type === 'SALE_DELETE') && m.reference_id) {
          cancelledIds.add(m.reference_id);
        }
      }
      for (const m of movementRows) {
        if (m.movement_type !== 'SALE' || !m.product_id) continue;
        if (m.reference_id && (activeSaleIds.has(m.reference_id) || cancelledIds.has(m.reference_id))) continue;
        soldMap.set(m.product_id, (soldMap.get(m.product_id) || 0) + Math.abs(Number(m.qty_change) || 0));
      }

      return prods
        .map((p: any) => {
          const stock = Number(p.stock_global) || 0;
          const minStock = p.min_stock != null ? Number(p.min_stock) : 5;
          const sold30 = soldMap.get(p.id) || 0;
          const suggested = Math.max(minStock * 2 - stock, sold30 - stock, 0);
          return {
            product_id: p.id,
            product_code: p.product_code,
            product_name: p.name,
            type: p.type || '',
            color: p.color || '',
            sku: p.sku || '',
            category_name: p.categories?.name || 'Umum',
            current_stock: stock,
            min_stock: minStock,
            sold_last_30_days: sold30,
            suggested_order_qty: stock <= minStock ? Math.max(5, suggested) : suggested,
            priority: stock <= 0 ? 'HABIS' : stock <= minStock ? 'KRITIS' : 'AMAN',
          };
        })
        .sort((a: any, b: any) => a.current_stock - b.current_stock || b.sold_last_30_days - a.sold_last_30_days);
    } catch (err) {
      console.error('Error fetching restock recommendations:', err);
      return [];
    }
  },

  /**
   * Mengambil produk slow moving (minim pergerakan dalam N hari) dari data riil
   */
  async getSlowMovingProducts(days: number = 30) {
    try {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      const cutoffMs = cutoff.getTime();

      const [prods, salesRows, movementRows] = await Promise.all([
        fetchAllPages<any>((from, to) =>
          supabase
            .from('products')
            .select('id, product_code, name, type, color, cost_price, stock_global')
            .is('deleted_at', null)
            .gt('stock_global', 0)
            .range(from, to) as any
        ),
        fetchAllPages<any>((from, to) =>
          supabase
            .from('sales')
            .select('id, status, created_at, sale_items(product_id)')
            .order('created_at', { ascending: false })
            .range(from, to) as any
        ),
        fetchAllPages<any>((from, to) =>
          supabase
            .from('stock_movements')
            .select('product_id, movement_type, created_at')
            .eq('movement_type', 'SALE')
            .order('created_at', { ascending: false })
            .range(from, to) as any
        ),
      ]);

      const lastSoldMap = new Map<string, number>();
      for (const s of salesRows) {
        const st = (s.status || 'COMPLETED').toUpperCase();
        if (['CANCELLED', 'VOID', 'RETURNED', 'REFUNDED', 'FAILED', 'HOLD', 'PENDING'].includes(st)) continue;
        const ts = new Date(s.created_at).getTime();
        for (const it of s.sale_items || []) {
          if (it.product_id && ts > (lastSoldMap.get(it.product_id) || 0)) {
            lastSoldMap.set(it.product_id, ts);
          }
        }
      }
      for (const m of movementRows) {
        const ts = new Date(m.created_at).getTime();
        if (m.product_id && ts > (lastSoldMap.get(m.product_id) || 0)) {
          lastSoldMap.set(m.product_id, ts);
        }
      }

      const nowMs = Date.now();
      return prods
        .filter((p: any) => {
          const last = lastSoldMap.get(p.id);
          return !last || last < cutoffMs;
        })
        .map((p: any) => {
          const last = lastSoldMap.get(p.id);
          const daysSince = last ? Math.floor((nowMs - last) / 86400000) : days + 30;
          const stock = Number(p.stock_global) || 0;
          const cost = Number(p.cost_price) || 0;
          return {
            product_id: p.id,
            code: p.product_code || '-',
            name: [p.name, p.color].filter(Boolean).join(' • '),
            stock,
            days_since_last_sale: daysSince,
            last_sale_date: last ? new Date(last).toISOString() : null,
            trapped_cost: stock * cost,
          };
        })
        .sort((a: any, b: any) => b.days_since_last_sale - a.days_since_last_sale || b.trapped_cost - a.trapped_cost);
    } catch (err) {
      console.error('Error fetching slow moving:', err);
      return [];
    }
  }
};
