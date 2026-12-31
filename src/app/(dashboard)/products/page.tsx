"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Search, UploadCloud, Edit2, Trash2, Printer, X, CheckCircle2, AlertCircle, Sparkles, RefreshCw, FileSpreadsheet, Zap, MoreHorizontal, ScanBarcode, QrCode, Type, Calculator, Copy, Layers, Palette } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useAuth } from "@/components/providers/auth-provider";
import { unwrap, scopeBranch, withBranch, friendlyError, getActiveProfileId, notifyErpDataChanged, fetchAllPages, subscribeErpDataChanges } from "@/lib/supabase/db";
import { auditService } from "@/lib/services/audit.service";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import * as XLSX from "xlsx";
import Barcode from 'react-barcode';
import { QRCodeSVG } from "qrcode.react";
import useSWR, { mutate as globalMutate } from "swr";
import { printProductLabel, LabelPaperSize } from "@/lib/receipt";
import { calculateAutoMemberPrices } from "@/lib/pricing";
import { formatBarcodeRenderValue, generateRetailBarcode, normalizeScanCode } from "@/lib/barcode";
import { extractBaseProductName } from "@/lib/sales-history";
import {
  buildStockOutChecklistText,
  buildVariantName,
  buildVariantProductCode,
  inferProductTypeSchemaKey,
  PRODUCT_TYPE_SCHEMA_LIST,
  PRODUCT_TYPE_SCHEMAS,
  type ProductTypeSchemaKey,
  type VariantDraftRow,
} from "@/lib/product-variants";

type Product = {
  id: string;
  product_code: string;
  barcode?: string | null;
  name: string;
  type?: string | null;
  color?: string | null;
  sku?: string | null;
  cost_price: number;
  price_regular: number;
  price_gold: number;
  price_vip: number;
  stock_global: number;
  min_stock?: number | null;
  category_id?: string | null;
  expiry_date?: string | null;
  is_active?: boolean;
  categories?: { name: string } | null;
};

function getCategoryPrefix(categoryName: string, existingProductsInCat: { product_code?: string }[] = []): string {
  // 1. Cek apakah di kategori ini sudah ada produk yang memiliki format prefix yang konsisten (cth: "sf", "ey", "sfm", "ak")
  if (existingProductsInCat.length > 0) {
    const prefixes: Record<string, number> = {};
    for (const p of existingProductsInCat) {
      const match = (p.product_code || '').trim().match(/^([a-z0-9]+)[-_]/i);
      if (match) {
        const pref = match[1].toLowerCase();
        prefixes[pref] = (prefixes[pref] || 0) + 1;
      }
    }
    let topPref = '';
    let maxCount = 0;
    for (const pref in prefixes) {
      if (prefixes[pref] > maxCount) {
        maxCount = prefixes[pref];
        topPref = pref;
      }
    }
    if (topPref) return topPref;
  }

  if (!categoryName || !categoryName.trim()) return "pr";

  const cleanCat = categoryName.trim().replace(/[^a-zA-Z0-9\s]/g, '');
  const words = cleanCat.split(/\s+/).filter(Boolean);

  if (words.length >= 2) {
    // Ambil huruf pertama dari 2 kata pertama, cth: "Lem Eyelash" -> "le", "Softlens Tool" -> "st"
    return (words[0][0] + words[1][0]).toLowerCase();
  } else if (words.length === 1) {
    // 1 kata, ambil 2 huruf pertama, cth: "Eyelash" -> "ey", "Nails" -> "na"
    return words[0].slice(0, 2).toLowerCase();
  }

  return "pr";
}

function parseIndoNumber(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const str = String(val).trim().replace(/[^0-9.,]/g, '');
  if (!str) return 0;
  // Format ribuan koma Inggris: e.g. "45,000"
  if (str.includes(',') && !str.includes('.')) {
    if (/^\d{1,3}(,\d{3})+$/.test(str)) {
      return parseInt(str.replace(/,/g, ''), 10) || 0;
    }
  }
  // Format titik Indonesia: e.g. "45.000"
  if (str.includes('.') && !str.includes(',')) {
    if (/^\d{1,3}(\.\d{3})+$/.test(str)) {
      return parseInt(str.replace(/\./g, ''), 10) || 0;
    }
    const parts = str.split('.');
    if (parts.length === 2 && parts[1].length === 3) {
      return parseInt(parts.join(''), 10) || 0;
    }
  }
  const cleaned = str.replace(/\./g, '').replace(',', '.');
  return parseFloat(cleaned) || 0;
}

function generateProductCode(
  name: string, 
  categoryName: string, 
  existingProducts: { product_code?: string; id?: string; categories?: { name: string } | null; category_id?: string | null }[] = [], 
  currentEditingId?: string | null,
  categoryId?: string | null
): string {
  // Generate kode jika ada nama atau kategori yang dimasukkan
  if (!name?.trim() && !categoryName?.trim()) return "";

  const otherProducts = existingProducts.filter(p => !currentEditingId || p.id !== currentEditingId);
  const existingSet = new Set(otherProducts.map(p => (p.product_code || '').trim().toLowerCase()));

  // Filter produk dalam kategori yang sama untuk mendeteksi prefix dan gaya penomoran
  const prodsInCat = otherProducts.filter(p => {
    if (categoryId && p.category_id === categoryId) return true;
    if (categoryName && p.categories?.name?.trim().toLowerCase() === categoryName.trim().toLowerCase()) return true;
    return false;
  });

  const prefix = getCategoryPrefix(categoryName, prodsInCat);

  // Cek preferensi digit padding kategori ini (3 digit cth: 001-999, atau 4 digit cth: 0001-9999)
  let padLength = 4;
  const regexPrefix = new RegExp(`^${prefix}[-_]?(\\d+)$`, 'i');
  let hasThreeDigits = false;
  let hasFourDigits = false;

  for (const p of otherProducts) {
    const code = (p.product_code || '').trim();
    const match = code.match(regexPrefix);
    if (match) {
      if (match[1].length === 3) hasThreeDigits = true;
      if (match[1].length >= 4) hasFourDigits = true;
    }
  }

  // Jika produk di kategori ini sudah konsisten 3 digit dan belum ada 4 digit, gunakan 3 digit (001-999)
  if (hasThreeDigits && !hasFourDigits) {
    padLength = 3;
  }

  // Mencari nomor urut berikutnya dari 1 sampai 999 (dan seterusnya hingga 99999 tanpa batas 30)
  let seq = 1;
  while (seq <= 99999) {
    const candPad = `${prefix}-${String(seq).padStart(padLength, '0')}`;
    const cand3 = `${prefix}-${String(seq).padStart(3, '0')}`;
    const cand4 = `${prefix}-${String(seq).padStart(4, '0')}`;

    // Pastikan tidak bentrok baik dengan format 3 digit maupun 4 digit
    const isTaken = 
      existingSet.has(candPad.toLowerCase()) || 
      existingSet.has(cand3.toLowerCase()) || 
      existingSet.has(cand4.toLowerCase());

    if (!isTaken) {
      return candPad;
    }
    seq++;
  }

  return `${prefix}-${String(seq).padStart(padLength, '0')}`;
}

function getStandardColumnKey(rawHeader: string): string {
  const h = rawHeader.toLowerCase().trim();
  // 1. Prioritaskan kolom Member & Diskon Khusus sebelum Jual/Normal
  if (h.includes('gold') || h.includes('reseller') || h.includes('member 1') || h.includes('grosir 1')) return 'Harga Gold';
  if (h.includes('vip') || h.includes('agen') || h.includes('member 2') || h.includes('grosir 2')) return 'Harga VIP';
  if (h.includes('beli') || h.includes('hpp') || h.includes('modal') || h.includes('pokok')) return 'HPP';
  if (h.includes('normal') || h.includes('jual') || h.includes('reguler') || h.includes('ecer') || h.includes('retail') || h === 'harga' || h === 'price') return 'Normal';
  
  if (h.includes('barcode')) return 'Barcode';
  if (h.includes('kode') || h === 'code') return 'Kode';
  if (h.includes('tipe') || h.includes('jenis') || h === 'type') return 'Tipe';
  if (h.includes('warna') || h.includes('color') || h.includes('shade') || h.includes('motif')) return 'Warna';
  if (h.includes('minus') || h.includes('ukuran') || h.includes('size') || h.includes('power') || h === 'sku' || h.includes('varian')) return 'Ukuran/SKU';
  if (h.includes('nama') || h.includes('name') || h.includes('produk') || h.includes('barang') || h.includes('item')) return 'Nama';
  if (h.includes('kategori') || h.includes('category')) return 'Kategori';
  if (h.includes('min') && h.includes('stok')) return 'Min Stok';
  if (h.includes('stok') || h.includes('stock') || h.includes('qty') || h.includes('jumlah')) return 'Stok';
  if (h.includes('kadaluarsa') || h.includes('kedaluwarsa') || h.includes('expired') || h.includes('exp')) return 'Expired';
  return rawHeader.trim();
}

interface ParsedProductRow {
  code: string;
  name: string;
  category: string;
  productType: string;
  color: string;
  sku: string;
  cost: number;
  regular: number;
  gold: number;
  vip: number;
  stock: number;
  minStock: number;
  expiryDate?: string;
  raw: any;
}

function extractProductFromRow(row: any, discountGold = 3000, discountVip = 5000): ParsedProductRow {
  const keys = Object.keys(row || {});
  
  const getVal = (regex: RegExp, excludeRegex?: RegExp) => {
    for (const k of keys) {
      const cleanK = k.trim();
      if (regex.test(cleanK) && (!excludeRegex || !excludeRegex.test(cleanK))) {
        const v = row[k];
        if (v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== '#REF!') {
          return v;
        }
      }
    }
    return null;
  };

  // Kode / Barcode
  const rawCode = getVal(/^kode/i) ?? getVal(/^code/i) ?? getVal(/^sku/i) ?? getVal(/^barcode/i) ?? getVal(/(kode|sku|barcode|code)/i);
  const code = String(rawCode || '').trim();

  // Nama Produk
  const rawName = getVal(/^(nama|name|produk|barang|item)/i) ?? getVal(/(nama|name|produk|barang|item)/i);
  const name = String(rawName || '').trim();

  // Kategori
  const rawCat = getVal(/^(kategori|category)/i) ?? getVal(/(kategori|category)/i);
  const category = String(rawCat || 'Umum').trim();

  // Tipe Produk, Warna, Ukuran/Minus/SKU
  const rawType = getVal(/^(tipe|jenis|type)/i) ?? getVal(/(tipe|jenis|type)/i);
  const productType = String(rawType || '').trim();

  const rawColor = getVal(/^(warna|color|shade|motif)/i) ?? getVal(/(warna|color|shade|motif)/i);
  const color = String(rawColor || '').trim();

  const rawSku = getVal(/^(ukuran|minus|power|size|sku|varian)/i) ?? getVal(/(ukuran|minus|power|size|varian)/i);
  const sku = String(rawSku || '').trim();

  const rawMinStock = getVal(/min.*stok|min.*stock/i);
  const minStock = rawMinStock !== null ? (parseInt(String(rawMinStock).replace(/[^0-9]/g, ''), 10) || 5) : 5;

  // HPP / Modal
  const cost = parseIndoNumber(getVal(/(modal|beli|hpp|pokok|cost)/i));

  // Harga Normal / Reguler
  const regular = parseIndoNumber(
    getVal(/(normal|reguler|jual|ecer|retail|harga\s*jual|harga)/i, /(gold|vip|reseller|agen|modal|beli|hpp|pokok)/i)
  );

  // Harga Gold (Prioritaskan Gold, Reseller, Member Gold, Grosir 1. Jika kosong otomatis potongan dari harga jual)
  const rawGold = parseIndoNumber(getVal(/(gold|reseller|member\s*gold|member\s*1|grosir\s*1)/i));
  const gold = rawGold > 0 ? rawGold : (regular > discountGold ? regular - discountGold : 0);

  // Harga VIP (Prioritaskan VIP, Agen, Member VIP, Grosir 2. Jika kosong otomatis potongan dari harga jual)
  const rawVip = parseIndoNumber(getVal(/(vip|agen|member\s*vip|member\s*2|grosir\s*2)/i));
  const vip = rawVip > 0 ? rawVip : (regular > discountVip ? regular - discountVip : 0);

  // Stok
  const rawStock = getVal(/(stok|stock|qty|jumlah)/i);
  const stock = rawStock !== null ? (parseInt(String(rawStock).replace(/[^0-9]/g, ''), 10) || 0) : 0;

  // Tanggal Kedaluwarsa
  let expiryDate: string | undefined = undefined;
  const rawExp = getVal(/(kadaluarsa|kedaluwarsa|expired|exp)/i);
  if (rawExp) {
    if (typeof rawExp === 'number') {
      const d = new Date(Math.round((rawExp - 25569) * 864e5));
      expiryDate = d.toISOString().split('T')[0];
    } else if (typeof rawExp === 'string') {
      try { expiryDate = new Date(rawExp).toISOString().split('T')[0]; } catch (e) {}
    }
  }

  return { code, name, category, productType, color, sku, cost, regular, gold, vip, stock, minStock, expiryDate, raw: row };
}

export default function ProductsPage() {
  const { role } = useAuth();
  const isOwner = role === "owner";
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSourceProduct, setEditingSourceProduct] = useState<Product | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form Fields
  const [productCode, setProductCode] = useState("");
  const [sharedBarcode, setSharedBarcode] = useState("");
  const [isCodeManual, setIsCodeManual] = useState(false);
  const [name, setName] = useState("");
  const [costPrice, setCostPrice] = useState("0");
  const [priceRegular, setPriceRegular] = useState("0");
  const [priceGold, setPriceGold] = useState("0");
  const [priceVip, setPriceVip] = useState("0");
  const [isGoldManual, setIsGoldManual] = useState(false);
  const [isVipManual, setIsVipManual] = useState(false);

  // Nilai potongan harga member dari Pengaturan (default 3000 & 5000)
  const [memberDiscountGold, setMemberDiscountGold] = useState<number>(3000);
  const [memberDiscountVip, setMemberDiscountVip] = useState<number>(5000);

  // Validation & Toast State
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [openActionRowId, setOpenActionRowId] = useState<string | null>(null);

  // Input Produk Sesuai Tipe & Multi-Varian (Warna / Ukuran / Minus) - Bukan per Merek
  const [schemaKey, setSchemaKey] = useState<ProductTypeSchemaKey>("softlens_normal");
  const [entryMode, setEntryMode] = useState<"multi" | "single">("multi");
  const [selectedPrimaryPresets, setSelectedPrimaryPresets] = useState<string[]>([]);
  const [selectedSecondaryPresets, setSelectedSecondaryPresets] = useState<string[]>([]);
  const [customPrimaryInput, setCustomPrimaryInput] = useState("");
  const [customSecondaryInput, setCustomSecondaryInput] = useState("");
  const [variantRows, setVariantRows] = useState<VariantDraftRow[]>([]);
  const [splitSourceProduct, setSplitSourceProduct] = useState<Product | null>(null);
  const [deductFromParentStock, setDeductFromParentStock] = useState(true);
  const [isStockCheckModalOpen, setIsStockCheckModalOpen] = useState(false);
  const [stockCheckModalTab, setStockCheckModalTab] = useState<"HABIS" | "HABIS_DAN_MENIPIS" | "PERLU_WARNA">("HABIS_DAN_MENIPIS");

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const formatDiscountLabel = (amount: number) => {
    if (amount <= 0) return "Rp 0";
    if (amount % 1000 === 0) return `${amount / 1000}k`;
    return `Rp ${amount.toLocaleString('id-ID')}`;
  };
  const [stock, setStock] = useState("0");
  const [minStock, setMinStock] = useState("5");
  const [productType, setProductType] = useState("");
  const [color, setColor] = useState("");
  const [skuSpec, setSkuSpec] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [excelMatchedInfo, setExcelMatchedInfo] = useState<string | null>(null);

  // Excel Import Dialog State
  const [importModalData, setImportModalData] = useState<{
    fileName: string;
    rows: ParsedProductRow[];
    totalCount: number;
    goldCount: number;
    vipCount: number;
    regCount: number;
    headerRowIdx: number;
  } | null>(null);
  const [isBulkImporting, setIsBulkImporting] = useState(false);
  const [bulkImportProgress, setBulkImportProgress] = useState({ current: 0, total: 0, status: "" });

  // Sync Member Prices Dialog State
  const [isSyncMemberModalOpen, setIsSyncMemberModalOpen] = useState(false);
  const [isSyncingMemberPrices, setIsSyncingMemberPrices] = useState(false);
  const [matchedExcelRowForEdit, setMatchedExcelRowForEdit] = useState<ParsedProductRow | null>(null);

  // Koreksi Stok Modal
  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
  const [adjustQty, setAdjustQty] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [isAdjusting, setIsAdjusting] = useState(false);

  // Histori Stok Modal
  const [historyProduct, setHistoryProduct] = useState<Product | null>(null);
  const { data: stockHistory = [], isValidating: isHistoryLoading } = useSWR(historyProduct ? `history_${historyProduct.id}` : null, async () => {
    const { data } = await supabase.from('stock_movements').select('*').eq('product_id', historyProduct!.id).order('created_at', { ascending: false }).limit(50);
    return data || [];
  });

  // Cetak Label Modal & Code Display Preference
  const [printProduct, setPrintProduct] = useState<Product | null>(null);
  const [labelFormat, setLabelFormat] = useState<"barcode" | "qr" | "code">("barcode");
  const [labelSize, setLabelSize] = useState<LabelPaperSize>("33x15");
  const [labelCopies, setLabelCopies] = useState<number>(1);
  const [tableCodeMode, setTableCodeMode] = useState<"code" | "barcode">("code");

  useEffect(() => {
    const savedLabelFmt = localStorage.getItem("septy_label_format");
    if (savedLabelFmt === "barcode" || savedLabelFmt === "qr" || savedLabelFmt === "code") {
      setLabelFormat(savedLabelFmt);
    }
    const savedLabelSize = localStorage.getItem("septy_label_size");
    if (savedLabelSize === "33x15" || savedLabelSize === "40x30" || savedLabelSize === "58x42") {
      setLabelSize(savedLabelSize);
    }
    const savedTableMode = localStorage.getItem("septy_products_code_display");
    if (savedTableMode === "code" || savedTableMode === "barcode") {
      setTableCodeMode(savedTableMode);
    }
  }, []);

  const handleLabelFormatChange = (fmt: "barcode" | "qr" | "code") => {
    setLabelFormat(fmt);
    localStorage.setItem("septy_label_format", fmt);
  };

  const handleLabelSizeChange = (size: LabelPaperSize) => {
    setLabelSize(size);
    localStorage.setItem("septy_label_size", size);
  };

  const handleTableCodeModeChange = (mode: "code" | "barcode") => {
    setTableCodeMode(mode);
    localStorage.setItem("septy_products_code_display", mode);
  };

  const { data: categories = [], mutate: mutateCategories } = useSWR('categories_for_products', async () => {
    const { data } = await supabase.from('categories').select('id, name');
    return data || [];
  });

  const { data: products = [], mutate, isValidating } = useSWR('products_list', async () => {
    return await fetchAllPages<Product>((from, to) =>
      scopeBranch(
        supabase.from('products').select('*, categories(name)').is('deleted_at', null) as any
      )
        .order('created_at', { ascending: false })
        .range(from, to) as any
    );
  });
  const loading = !products.length && isValidating;

  useEffect(() => {
    const onFocus = () => mutate();
    window.addEventListener('focus', onFocus);
    const unsub = subscribeErpDataChanges(() => mutate());
    return () => {
      window.removeEventListener('focus', onFocus);
      unsub();
    };
  }, [mutate]);

  // Search & Filter State
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedTypeFilter, setSelectedTypeFilter] = useState("");
  const [selectedColorFilter, setSelectedColorFilter] = useState("");
  const [stockStatusFilter, setStockStatusFilter] = useState<"ALL" | "HABIS" | "MENIPIS" | "AMAN" | "NO_VARIANT">("ALL");

  const productNeedsVariantSpec = (p: any) => !(p.color?.trim() || p.sku?.trim());

  const stockCounts = useMemo(() => {
    let habis = 0;
    let menipis = 0;
    let aman = 0;
    let needsVariant = 0;
    for (const p of products as any[]) {
      const st = Number(p.stock_global || 0);
      const minSt = p.min_stock != null ? Number(p.min_stock) : 5;
      if (st <= 0) habis += 1;
      else if (st <= minSt) menipis += 1;
      else aman += 1;
      if (productNeedsVariantSpec(p)) needsVariant += 1;
    }
    return { habis, menipis, aman, needsVariant };
  }, [products]);

  const activeSchema = PRODUCT_TYPE_SCHEMAS[schemaKey];

  const distinctTypes = useMemo(() => {
    const set = new Set<string>();
    for (const p of products as any[]) if (p.type?.trim()) set.add(p.type.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const distinctColors = useMemo(() => {
    const set = new Set<string>();
    for (const p of products as any[]) if (p.color?.trim()) set.add(p.color.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p: any) => {
      // Category filter
      if (selectedCategory) {
        const catName = (p.categories?.name || 'Umum').toLowerCase();
        if (catName !== selectedCategory.toLowerCase()) {
          return false;
        }
      }

      if (selectedTypeFilter && (p.type || '').trim().toLowerCase() !== selectedTypeFilter.toLowerCase()) {
        return false;
      }

      if (selectedColorFilter && (p.color || '').trim().toLowerCase() !== selectedColorFilter.toLowerCase()) {
        return false;
      }

      const st = Number(p.stock_global || 0);
      const minSt = p.min_stock != null ? Number(p.min_stock) : 5;
      if (stockStatusFilter === "HABIS" && st > 0) return false;
      if (stockStatusFilter === "MENIPIS" && (st <= 0 || st > minSt)) return false;
      if (stockStatusFilter === "AMAN" && st <= minSt) return false;
      if (stockStatusFilter === "NO_VARIANT" && !productNeedsVariantSpec(p)) return false;

      if (!q) return true;

      const matchName = (p.name || "").toLowerCase().includes(q);
      const matchCode = (p.product_code || "").toLowerCase().includes(q);
      const matchBarcode = (p.barcode || "").toLowerCase().includes(q);
      const matchCat = (p.categories?.name || "").toLowerCase().includes(q);
      const matchType = (p.type || "").toLowerCase().includes(q);
      const matchColor = (p.color || "").toLowerCase().includes(q);
      const matchSku = (p.sku || "").toLowerCase().includes(q);

      return matchName || matchCode || matchBarcode || matchCat || matchType || matchColor || matchSku;
    });
  }, [products, search, selectedCategory, selectedTypeFilter, selectedColorFilter, stockStatusFilter]);

  useEffect(() => {
    // 1. Ambil dari localStorage terlebih dahulu
    try {
      const cached = localStorage.getItem('septy_member_discounts');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.gold !== undefined) setMemberDiscountGold(Number(parsed.gold) || 3000);
        if (parsed.vip !== undefined) setMemberDiscountVip(Number(parsed.vip) || 5000);
      }
    } catch (e) {}

    // 2. Ambil dari Supabase store_settings
    (async () => {
      try {
        const { data } = await supabase
          .from('store_settings')
          .select('discount_member_gold, discount_member_vip, role_permissions')
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (data) {
          const g = data.discount_member_gold !== undefined && data.discount_member_gold !== null
            ? Number(data.discount_member_gold)
            : (data.role_permissions as any)?.member_discounts?.gold ?? 3000;
          const v = data.discount_member_vip !== undefined && data.discount_member_vip !== null
            ? Number(data.discount_member_vip)
            : (data.role_permissions as any)?.member_discounts?.vip ?? 5000;

          const finalG = isNaN(g) ? 3000 : g;
          const finalV = isNaN(v) ? 5000 : v;
          setMemberDiscountGold(finalG);
          setMemberDiscountVip(finalV);
          localStorage.setItem('septy_member_discounts', JSON.stringify({ gold: finalG, vip: finalV }));
        }
      } catch (e) {}
    })();

    // 3. Listen ke event update jika setting diubah di halaman Settings
    const handleDiscountsUpdate = () => {
      try {
        const cached = localStorage.getItem('septy_member_discounts');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed.gold !== undefined) setMemberDiscountGold(Number(parsed.gold) || 3000);
          if (parsed.vip !== undefined) setMemberDiscountVip(Number(parsed.vip) || 5000);
        }
      } catch (e) {}
    };
    window.addEventListener('septy_member_discounts_updated', handleDiscountsUpdate);
    return () => window.removeEventListener('septy_member_discounts_updated', handleDiscountsUpdate);
  }, []);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];

        const rawRows = XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][];
        if (!rawRows || rawRows.length === 0) {
          alert("File Excel kosong.");
          return;
        }

        const keywords = ['kode', 'nama', 'barang', 'kategori', 'category', 'harga', 'price', 'normal', 'stok', 'stock', 'hpp', 'beli', 'jual', 'gold', 'vip', 'member', 'reseller'];
        let bestIdx = -1;
        let maxScore = 0;

        for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
          const row = rawRows[i] || [];
          const nonEmptyCells = row.filter(cell => cell !== null && cell !== undefined && String(cell).trim() !== '');
          if (nonEmptyCells.length < 2) continue;

          let score = 0;
          for (const cell of nonEmptyCells) {
            const text = String(cell).toLowerCase().trim();
            if (keywords.some(k => text === k || text.startsWith(k) || text.includes(k))) {
              score += 2;
            }
          }

          if (score > maxScore) {
            maxScore = score;
            bestIdx = i;
          }
        }

        const headerIdx = bestIdx >= 0 ? bestIdx : 0;
        const rawHeaders = (rawRows[headerIdx] || []).map(h => String(h || '').trim());
        const dataRows = rawRows.slice(headerIdx + 1);

        const parsedProducts: ParsedProductRow[] = [];
        const rawObjects: any[] = [];

        dataRows.forEach(row => {
          const rowObj: any = {};
          rawHeaders.forEach((h, colIdx) => {
            if (h) {
              let val = row[colIdx];
              if (val === '#REF!' || val === undefined || val === null) val = '';
              rowObj[h] = val;
              const stdKey = getStandardColumnKey(h);
              if (stdKey && !rowObj[stdKey]) {
                rowObj[stdKey] = val;
              }
            }
          });

          if (Object.values(rowObj).some(v => v !== undefined && v !== null && String(v).trim() !== '')) {
            const parsed = extractProductFromRow(rowObj);
            if (parsed.name.trim() || parsed.code.trim()) {
              parsedProducts.push(parsed);
              rawObjects.push(rowObj);
            }
          }
        });

        if (parsedProducts.length === 0) {
          alert("Tidak ditemukan baris data produk yang valid di file Excel.");
          return;
        }

        // Simpan ke localStorage untuk form auto-fill
        localStorage.setItem('excel_catalog', JSON.stringify(rawObjects));
        catalogRef.current = rawObjects;

        const goldCount = parsedProducts.filter(p => p.gold > 0).length;
        const vipCount = parsedProducts.filter(p => p.vip > 0).length;
        const regCount = parsedProducts.filter(p => p.regular > 0).length;

        // Buka Modal Konfirmasi Impor Otomatis
        setImportModalData({
          fileName: file.name,
          rows: parsedProducts,
          totalCount: parsedProducts.length,
          goldCount,
          vipCount,
          regCount,
          headerRowIdx: headerIdx + 1,
        });

      } catch (err) {
        console.error("Gagal membaca Excel:", err);
        alert("Gagal membaca file Excel. Pastikan formatnya benar.");
      }
    };
    reader.readAsBinaryString(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleBulkImportToDatabase = async (parsedList: ParsedProductRow[]) => {
    if (!parsedList || parsedList.length === 0) return;
    setIsBulkImporting(true);
    setBulkImportProgress({ current: 0, total: parsedList.length, status: "Menyiapkan kategori & data produk..." });

    try {
      // 1. Identifikasi dan sinkronisasi kategori
      const catMap = new Map<string, string>();
      categories.forEach((c: any) => {
        if (c?.name && c?.id) catMap.set(c.name.trim().toLowerCase(), c.id);
      });

      const uniqueCats = Array.from(new Set(parsedList.map(p => p.category.trim()).filter(Boolean)));
      for (const catName of uniqueCats) {
        const lower = catName.toLowerCase();
        if (!catMap.has(lower) && lower !== 'umum') {
          try {
            const { data: newCat } = await supabase.from('categories').insert(withBranch({ name: catName })).select().single();
            if (newCat?.id) {
              catMap.set(lower, newCat.id);
            }
          } catch (e) {
            console.warn("Gagal membuat kategori baru:", catName, e);
          }
        }
      }
      await mutateCategories();

      // 2. Query data produk yang sudah ada di database saat ini
      const currentDbProducts = await fetchAllPages<any>((from, to) =>
        scopeBranch(
          supabase
            .from('products')
            .select('id, product_code, name, type, color, sku, cost_price, price_regular, price_gold, price_vip, stock_global, min_stock, category_id')
            .is('deleted_at', null) as any
        ).range(from, to) as any
      );

      const existingByCode = new Map<string, any>();
      const existingByName = new Map<string, any>();

      (currentDbProducts || []).forEach((p: any) => {
        if (p.product_code) existingByCode.set(p.product_code.trim().toLowerCase().replace(/\s+/g, ''), p);
        if (p.name) existingByName.set(p.name.trim().toLowerCase(), p);
      });

      let updatedCount = 0;
      let insertedCount = 0;
      let goldUpdatedCount = 0;
      let vipUpdatedCount = 0;

      // 3. Proses perulangan untuk insert / update
      for (let i = 0; i < parsedList.length; i++) {
        const item = parsedList[i];
        if (i % 5 === 0 || i === parsedList.length - 1) {
          setBulkImportProgress({
            current: i + 1,
            total: parsedList.length,
            status: `Menyinkronkan ${item.name || item.code} (${i + 1}/${parsedList.length})...`
          });
        }

        const catId = catMap.get(item.category.toLowerCase()) || null;
        const cleanCode = item.code.trim().toLowerCase().replace(/\s+/g, '');
        const cleanName = item.name.trim().toLowerCase();

        const existing = (cleanCode ? existingByCode.get(cleanCode) : null) || (cleanName ? existingByName.get(cleanName) : null);

        if (existing) {
          // Update produk yang sudah ada
          const updatePayload: any = {};
          if (item.name && item.name !== existing.name) updatePayload.name = item.name;
          if (item.productType) updatePayload.type = item.productType;
          if (item.color) updatePayload.color = item.color;
          if (item.sku) updatePayload.sku = item.sku;
          if (item.regular > 0) updatePayload.price_regular = item.regular;
          if (item.cost > 0) updatePayload.cost_price = item.cost;
          if (item.gold > 0) {
            updatePayload.price_gold = item.gold;
            goldUpdatedCount++;
          }
          if (item.vip > 0) {
            updatePayload.price_vip = item.vip;
            vipUpdatedCount++;
          }
          if (catId && catId !== existing.category_id) updatePayload.category_id = catId;
          if (item.stock > 0 && (existing.stock_global === 0 || existing.stock_global === null)) {
            updatePayload.stock_global = item.stock;
          }

          if (Object.keys(updatePayload).length > 0) {
            unwrap(await supabase.from('products').update(updatePayload).eq('id', existing.id));
            updatedCount++;
          }
        } else {
          // Insert produk baru
          let finalCode = item.code.trim();
          if (!finalCode) {
            finalCode = generateProductCode(item.name, item.category, currentDbProducts || []);
          }

          const insertPayload: any = {
            product_code: finalCode,
            name: item.name || finalCode,
            type: item.productType || null,
            color: item.color || null,
            sku: item.sku || null,
            cost_price: item.cost || 0,
            price_regular: item.regular || 0,
            price_gold: item.gold || 0,
            price_vip: item.vip || 0,
            stock_global: item.stock || 0,
            min_stock: item.minStock || 5,
            category_id: catId,
            expiry_date: item.expiryDate || null,
          };

          if (item.gold > 0) goldUpdatedCount++;
          if (item.vip > 0) vipUpdatedCount++;

          const created = unwrap(await supabase.from('products').insert(withBranch(insertPayload)).select('id').single());
          if (created?.id) {
            insertedCount++;
            if (item.stock > 0) {
              try {
                unwrap(await supabase.from('stock_movements').insert(withBranch({
                  product_id: created.id,
                  movement_type: 'INITIAL',
                  qty_change: item.stock,
                  qty_after: item.stock,
                  reference_table: 'products',
                  notes: 'Impor awal dari Excel',
                  created_by: getActiveProfileId(),
                })));
              } catch (e) {}
            }
          }
        }
      }

      auditService.log("IMPORT_EXCEL", {
        tableName: "products",
        after: {
          total: parsedList.length,
          updated: updatedCount,
          inserted: insertedCount,
          goldCount: goldUpdatedCount,
          vipCount: vipUpdatedCount
        }
      });

      await mutate();
      setImportModalData(null);
      alert(`✅ Berhasil menyinkronkan data Excel ke Database!\n\n• Total Produk: ${parsedList.length}\n• Diperbarui: ${updatedCount} produk\n• Ditambahkan Baru: ${insertedCount} produk\n• Harga Gold Aktif: ${goldUpdatedCount} produk\n• Harga VIP Aktif: ${vipUpdatedCount} produk\n\nHarga member Gold dan VIP kini langsung aktif saat transaksi di POS.`);
    } catch (err: any) {
      alert(`Gagal mengimpor ke database: ${friendlyError(err)}`);
    } finally {
      setIsBulkImporting(false);
    }
  };

  const handleAutoGenerateMissingMemberPrices = async () => {
    const zeroProducts = products.filter((p: any) => 
      (!p.price_gold || Number(p.price_gold) === 0) || 
      (!p.price_vip || Number(p.price_vip) === 0)
    );

    if (zeroProducts.length === 0) {
      alert("Semua produk sudah memiliki Harga Gold dan VIP!");
      return;
    }

    if (!confirm(`Ditemukan ${zeroProducts.length} produk yang belum memiliki Harga Gold & VIP.\n\nApakah Anda ingin mengisi otomatis harga member (Gold diskon ~5%, VIP diskon ~10%) dari harga reguler sekarang?`)) {
      return;
    }

    setIsSyncingMemberPrices(true);
    try {
      let count = 0;
      for (const p of zeroProducts) {
        const reg = Number(p.price_regular || 0);
        if (reg <= 0) continue;

        const currentGold = Number(p.price_gold || 0);
        const currentVip = Number(p.price_vip || 0);

        const newGold = currentGold > 0 ? currentGold : Math.max(0, reg - memberDiscountGold);
        const newVip = currentVip > 0 ? currentVip : Math.max(0, reg - memberDiscountVip);

        unwrap(await supabase.from('products').update({
          price_gold: newGold,
          price_vip: newVip
        }).eq('id', p.id));
        count++;
      }

      await mutate();
      alert(`✅ Sukses memperbarui Harga Member untuk ${count} produk!`);
      setIsSyncMemberModalOpen(false);
    } catch (err: any) {
      alert(`Gagal memperbarui harga member: ${friendlyError(err)}`);
    } finally {
      setIsSyncingMemberPrices(false);
    }
  };

  const handleAutoCalculateMemberPrices = () => {
    const reg = parseFloat(priceRegular) || 0;
    if (reg <= 0) {
      alert("Masukkan Harga Reguler / Jual terlebih dahulu untuk menghitung Harga Member.");
      return;
    }
    const goldCalc = Math.max(0, reg - memberDiscountGold);
    const vipCalc = Math.max(0, reg - memberDiscountVip);
    setPriceGold(String(goldCalc));
    setPriceVip(String(vipCalc));
    setIsGoldManual(false);
    setIsVipManual(false);
  };

  const handlePriceRegularChange = (val: string) => {
    setPriceRegular(val);
    const reg = parseFloat(val) || 0;
    // Potongan harga otomatis dari Pengaturan saat menambahkan produk
    if (!editingId || !isGoldManual) {
      setPriceGold(reg > 0 ? String(Math.max(0, reg - memberDiscountGold)) : "0");
    }
    if (!editingId || !isVipManual) {
      setPriceVip(reg > 0 ? String(Math.max(0, reg - memberDiscountVip)) : "0");
    }
  };

  const handlePriceGoldChange = (val: string) => {
    setPriceGold(val);
    setIsGoldManual(true);
  };

  const handlePriceVipChange = (val: string) => {
    setPriceVip(val);
    setIsVipManual(true);
  };

  const fetchProducts = async () => {
    await mutate();
  };

  const resetVariantBuilder = (nextSchemaKey: ProductTypeSchemaKey, defaultType?: string) => {
    setSchemaKey(nextSchemaKey);
    setProductType(defaultType ?? PRODUCT_TYPE_SCHEMAS[nextSchemaKey].typeValue);
    setSelectedPrimaryPresets([]);
    setSelectedSecondaryPresets([]);
    setCustomPrimaryInput("");
    setCustomSecondaryInput("");
    setVariantRows([]);
  };

  const togglePresetSelection = (
    _list: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    value: string
  ) => {
    setter((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]
    );
  };

  const generateVariantRowsFromPresets = () => {
    const cleanBase = name.trim();
    if (!cleanBase) {
      setFormErrors((prev) => ({ ...prev, name: "Isi dulu Nama Seri / Model Dasar sebelum membuat daftar varian." }));
      return;
    }

    const customPrimaries = customPrimaryInput
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const primaries = Array.from(new Set([...selectedPrimaryPresets, ...customPrimaries]));

    const customSecondaries = customSecondaryInput
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const secondaries = Array.from(new Set([...selectedSecondaryPresets, ...customSecondaries]));

    if (primaries.length === 0 && secondaries.length === 0) {
      showToast(`Pilih minimal 1 ${activeSchema.primaryLabel} atau ${activeSchema.secondaryLabel}.`);
      return;
    }

    const usedCodes = new Set<string>(
      (products as any[]).map((p) => String(p.product_code || "").trim().toLowerCase()).filter(Boolean)
    );
    variantRows.forEach((r) => {
      if (r.productCode.trim()) usedCodes.add(r.productCode.trim().toLowerCase());
    });

    const pList = primaries.length > 0 ? primaries : [""];
    const sList = secondaries.length > 0 ? secondaries : [""];

    const baseCode = productCode.trim() || getCategoryPrefix(
      categories.find((c: any) => c.id === categoryId)?.name || activeSchema.typeValue,
      products as any[]
    );
    if (!sharedBarcode.trim()) {
      setSharedBarcode(baseCode);
    }
    const defaultMin = minStock.trim() || "5";

    const created: VariantDraftRow[] = [];
    for (const pVal of pList) {
      for (const sVal of sList) {
        const duplicate = variantRows.some(
          (r) => r.primaryValue.toLowerCase() === pVal.toLowerCase() && r.secondaryValue.toLowerCase() === sVal.toLowerCase()
        );
        if (duplicate) continue;
        created.push({
          tempId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: buildVariantName(cleanBase, pVal, sVal),
          primaryValue: pVal,
          secondaryValue: sVal,
          productCode: buildVariantProductCode(baseCode, pVal, sVal, usedCodes),
          stock: "0",
          minStock: defaultMin,
        });
      }
    }

    if (created.length === 0) {
      showToast("Semua kombinasi varian yang dipilih sudah ada di daftar.");
      return;
    }

    setVariantRows((prev) => [...prev, ...created]);
    setFormErrors((prev) => ({ ...prev, variants: "" }));
  };

  const handleAddEmptyVariantRow = () => {
    const cleanBase = name.trim() || "Produk";
    const usedCodes = new Set<string>(
      [...(products as any[]).map((p) => p.product_code), ...variantRows.map((v) => v.productCode)]
        .map((c) => String(c || "").trim().toLowerCase())
        .filter(Boolean)
    );
    const baseCode = productCode.trim() || "PRD";
    setVariantRows((prev) => [
      ...prev,
      {
        tempId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: cleanBase,
        primaryValue: "",
        secondaryValue: "",
        productCode: buildVariantProductCode(baseCode, `V${prev.length + 1}`, "", usedCodes),
        stock: "0",
        minStock: minStock.trim() || "5",
      },
    ]);
  };

  const handleOpenAddModal = () => {
    setEditingId(null);
    setEditingSourceProduct(null);
    setSplitSourceProduct(null);
    setDeductFromParentStock(true);
    setEntryMode("multi");
    resetVariantBuilder("softlens_normal", PRODUCT_TYPE_SCHEMAS.softlens_normal.typeValue);
    setProductCode("");
    setSharedBarcode("");
    setIsCodeManual(false);
    setName("");
    setCostPrice("");
    setPriceRegular("");
    setPriceGold("");
    setPriceVip("");
    setIsGoldManual(false);
    setIsVipManual(false);
    setStock("0");
    setMinStock("5");
    setColor("");
    setSkuSpec("");
    setCategoryId("");
    setExpiryDate("");
    setExcelMatchedInfo(null);
    setMatchedExcelRowForEdit(null);
    setFormErrors({});
    setIsModalOpen(true);
  };

  const handleOpenSplitVariantModal = (p: any) => {
    const catName = p.categories?.name || "";
    const inferredKey = inferProductTypeSchemaKey(catName, p.type);
    setEditingId(null);
    setEditingSourceProduct(null);
    setSplitSourceProduct(p);
    setDeductFromParentStock(true);
    setEntryMode("multi");
    resetVariantBuilder(inferredKey, p.type || PRODUCT_TYPE_SCHEMAS[inferredKey].typeValue);
    setProductCode(p.product_code || "");
    setSharedBarcode(p.barcode || p.product_code || "");
    setIsCodeManual(true);
    setName(extractBaseProductName(p.name, p.color, p.sku));
    setCostPrice(String(p.cost_price || 0));
    setPriceRegular(String(p.price_regular || 0));
    setPriceGold(String(p.price_gold || 0));
    setPriceVip(String(p.price_vip || 0));
    setIsGoldManual(true);
    setIsVipManual(true);
    setStock("0");
    setMinStock(String(p.min_stock ?? 5));
    setColor("");
    setSkuSpec("");
    let cId = p.category_id || "";
    if (!cId && catName && categories.length > 0) {
      const match = categories.find((c: any) => c.name === catName);
      if (match) cId = match.id;
    }
    setCategoryId(cId);
    setExpiryDate(p.expiry_date ? p.expiry_date.split("T")[0] : "");
    setExcelMatchedInfo(null);
    setMatchedExcelRowForEdit(null);
    setFormErrors({});
    setIsModalOpen(true);
  };

  // Fetch local catalog on modal open
  const catalogRef = useRef<any[]>([]);
  useEffect(() => {
    if (isModalOpen) {
      const saved = localStorage.getItem('excel_catalog');
      if (saved) {
        try {
          catalogRef.current = JSON.parse(saved);
        } catch (e) { }
      }
    }
  }, [isModalOpen]);

  const fillDataFromExcelMatch = async (match: any, overwriteCode = true) => {
    const parsed = extractProductFromRow(match);

    if (overwriteCode && parsed.code && parsed.code.toLowerCase() !== '#ref!') {
      setProductCode(parsed.code);
    }

    if (parsed.name && parsed.name.toLowerCase() !== 'nama') {
      setName(parsed.name);
    }
    if (parsed.productType) setProductType(parsed.productType);
    if (parsed.color) setColor(parsed.color);
    if (parsed.sku) setSkuSpec(parsed.sku);

    // Regular / Normal Price
    if (parsed.regular > 0) {
      setPriceRegular(String(parsed.regular));
    }

    // Cost Price / HPP
    if (parsed.cost > 0) {
      setCostPrice(String(parsed.cost));
    }

    // Gold Price (Otomatis dari Excel atau potongan dari harga reguler)
    if (parsed.gold > 0) {
      setPriceGold(String(parsed.gold));
      setIsGoldManual(false);
    } else if (parsed.regular > memberDiscountGold) {
      setPriceGold(String(parsed.regular - memberDiscountGold));
      setIsGoldManual(false);
    }

    // VIP Price (Otomatis dari Excel atau potongan dari harga reguler)
    if (parsed.vip > 0) {
      setPriceVip(String(parsed.vip));
      setIsVipManual(false);
    } else if (parsed.regular > memberDiscountVip) {
      setPriceVip(String(parsed.regular - memberDiscountVip));
      setIsVipManual(false);
    }

    // Stock
    if (parsed.stock > 0) {
      setStock(String(parsed.stock));
    }

    // Category
    if (parsed.category && parsed.category.toLowerCase() !== 'kategori' && parsed.category.toLowerCase() !== 'umum') {
      let foundCat = categories.find((c: any) => c.name.toLowerCase() === parsed.category.toLowerCase());
      if (foundCat) {
        setCategoryId(foundCat.id);
      } else {
        try {
          const { data: newCat } = await supabase.from('categories').insert(withBranch({ name: parsed.category })).select().single();
          if (newCat) {
            mutateCategories();
            setCategoryId(newCat.id);
          }
        } catch (e) {
          console.warn("Gagal auto-create category:", e);
        }
      }
    }

    // Expiry
    if (parsed.expiryDate) {
      setExpiryDate(parsed.expiryDate);
    }

    if (parsed.name) {
      const details = [
        `Normal: Rp ${parsed.regular.toLocaleString('id-ID')}`,
        parsed.gold > 0 ? `Gold: Rp ${parsed.gold.toLocaleString('id-ID')}` : null,
        parsed.vip > 0 ? `VIP: Rp ${parsed.vip.toLocaleString('id-ID')}` : null,
      ].filter(Boolean).join(' | ');
      setExcelMatchedInfo(`✨ Data Excel: ${parsed.name} (${details})`);
    }
  };

  const applyAutofillOrCode = (newName: string, newCatId: string, forceRegenerate = false) => {
    const catObj = categories.find((c: any) => c.id === newCatId);
    const catName = catObj?.name || "";

    // 1. Cek apakah ada di Excel catalog lokal berdasarkan Nama (hanya untuk barang baru)
    if (!editingId && catalogRef.current.length > 0 && newName.trim()) {
      const cleanVal = newName.trim().toLowerCase();
      const match = catalogRef.current.find((row: any) => {
        const parsed = extractProductFromRow(row);
        const rowName = (parsed.name || '').trim().toLowerCase();
        return rowName && rowName === cleanVal;
      });

      if (match) {
        fillDataFromExcelMatch(match, !isCodeManual || forceRegenerate);
        return;
      }
    }

    // 2. Auto-generate kode produk dari nama & kategori (berlaku baik tambah baru maupun edit)
    if (!isCodeManual || forceRegenerate) {
      if (newName.trim() || catName.trim()) {
        const autoCode = generateProductCode(newName, catName, products, editingId, newCatId);
        setProductCode(autoCode);
      } else {
        setProductCode("");
      }
    }
  };

  const handleCodeChange = (val: string) => {
    setProductCode(val);
    setIsCodeManual(true);
    setExcelMatchedInfo(null);

    const cleanVal = val.trim().toLowerCase().replace(/\s+/g, '');
    if (!cleanVal || cleanVal === '#ref!') return;

    // 1. Cek di catalog Excel berdasarkan Kode
    if (catalogRef.current.length > 0) {
      const match = catalogRef.current.find((row: any) => {
        const parsed = extractProductFromRow(row);
        const rowCode = (parsed.code || '').trim().toLowerCase().replace(/\s+/g, '');
        return rowCode && rowCode === cleanVal;
      });

      if (match) {
        fillDataFromExcelMatch(match, false);
        return;
      }
    }

    // 2. Cek di database produk yang sudah ada (jika mode tambah baru)
    if (!editingId && products.length > 0) {
      const existing = products.find(p => (p.product_code || '').trim().toLowerCase().replace(/\s+/g, '') === cleanVal);
      if (existing) {
        setName(existing.name || "");
        setPriceRegular(String(existing.price_regular || 0));
        setCostPrice(String(existing.cost_price || 0));
        setPriceGold(String(existing.price_gold || 0));
        setPriceVip(String(existing.price_vip || 0));
        if (existing.category_id) setCategoryId(existing.category_id);
        if (existing.expiry_date) setExpiryDate(existing.expiry_date.split('T')[0]);
        setExcelMatchedInfo(`Produk tersimpan: ${existing.name}`);
      }
    }
  };

  const handleNameChange = (val: string) => {
    setName(val);
    setExcelMatchedInfo(null);

    const cleanVal = val.trim().toLowerCase();
    if (catalogRef.current.length > 0 && cleanVal) {
      const match = catalogRef.current.find((row: any) => {
        const parsed = extractProductFromRow(row);
        const rowName = (parsed.name || '').trim().toLowerCase();
        return rowName && rowName === cleanVal;
      });

      if (match) {
        fillDataFromExcelMatch(match, !isCodeManual);
        return;
      }
    }

    applyAutofillOrCode(val, categoryId);
  };

  const handleCategoryChange = (catId: string) => {
    setCategoryId(catId);
    setIsCodeManual(false);
    applyAutofillOrCode(name, catId, true);
    const cat = categories.find((c: any) => c.id === catId);
    if (cat?.name) {
      const inferred = inferProductTypeSchemaKey(cat.name, productType);
      setSchemaKey(inferred);
      if (!productType.trim() || PRODUCT_TYPE_SCHEMA_LIST.some((s) => s.typeValue === productType.trim())) {
        setProductType(PRODUCT_TYPE_SCHEMAS[inferred].typeValue);
      }
    }
  };

  const handleRegenerateCode = () => {
    setIsCodeManual(false);
    applyAutofillOrCode(name, categoryId, true);
  };

  const handleGenerateRetailBarcode = () => {
    const newBarcode = generateRetailBarcode(products.map((p: any) => p.product_code || ""));
    setProductCode(newBarcode);
    setIsCodeManual(true);
    setFormErrors(prev => ({ ...prev, productCode: "" }));
  };

  const handleOpenEditModal = (p: any) => {
    setEditingId(p.id);
    setEditingSourceProduct(p);
    setSplitSourceProduct(null);
    setEntryMode("single");
    const catName = p.categories?.name || "";
    setSchemaKey(inferProductTypeSchemaKey(catName, p.type));
    setProductCode(p.product_code || "");
    setSharedBarcode(p.barcode || p.product_code || "");
    setIsCodeManual(false);
    setName(p.name);
    setCostPrice((p.cost_price || 0).toString());
    setPriceRegular((p.price_regular || 0).toString());
    setPriceGold((p.price_gold || 0).toString());
    setPriceVip((p.price_vip || 0).toString());
    setIsGoldManual(true);
    setIsVipManual(true);
    setStock((p.stock_global || 0).toString());
    setMinStock((p.min_stock ?? 5).toString());
    setProductType(p.type || "");
    setColor(p.color || "");
    setSkuSpec(p.sku || "");
    setExpiryDate(p.expiry_date ? p.expiry_date.split('T')[0] : "");
    setExcelMatchedInfo(null);
    setMatchedExcelRowForEdit(null);
    
    let cId = p.category_id || "";
    if (!cId && p.categories?.name && categories.length > 0) {
      const match = categories.find((c: any) => c.name === p.categories?.name);
      if (match) cId = match.id;
    }
    setCategoryId(cId);

    // Cek apakah ada data di catalog Excel yang cocok dengan produk ini
    if (catalogRef.current.length > 0) {
      const cleanPCode = (p.product_code || '').trim().toLowerCase().replace(/\s+/g, '');
      const cleanPName = (p.name || '').trim().toLowerCase();
      const match = catalogRef.current.find((row: any) => {
        const parsed = extractProductFromRow(row);
        const rowCode = (parsed.code || '').trim().toLowerCase().replace(/\s+/g, '');
        const rowName = (parsed.name || '').trim().toLowerCase();
        return (rowCode && cleanPCode && rowCode === cleanPCode) || (rowName && cleanPName && rowName === cleanPName);
      });

      if (match) {
        const parsed = extractProductFromRow(match);
        setMatchedExcelRowForEdit(parsed);
        const details = [
          `Reguler: Rp ${parsed.regular.toLocaleString('id-ID')}`,
          parsed.gold > 0 ? `Gold: Rp ${parsed.gold.toLocaleString('id-ID')}` : null,
          parsed.vip > 0 ? `VIP: Rp ${parsed.vip.toLocaleString('id-ID')}` : null,
        ].filter(Boolean).join(' | ');
        setExcelMatchedInfo(`Data Excel Ditemukan: ${details}`);
      }
    }

    setIsModalOpen(true);
  };

  // Soft delete: products referenced by past sales cannot be physically removed,
  // and reports must keep showing their names.
  const handleDelete = async (id: string) => {
    if (!confirm("Hapus barang ini?")) return;
    try {
      const prodToDelete = products.find((p: any) => p.id === id);
      const freedCode = prodToDelete?.product_code 
        ? `${prodToDelete.product_code}__del_${id.slice(0, 8)}` 
        : undefined;
      const payload: any = { deleted_at: new Date().toISOString() };
      if (freedCode) payload.product_code = freedCode;

      unwrap(await supabase.from('products').update(payload).eq('id', id));
      auditService.log("HAPUS_BARANG", { tableName: "products", recordId: id });
      fetchProducts();
      notifyErpDataChanged('products');
    } catch (err) {
      alert(friendlyError(err));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    const isMultiCreate = !editingId && entryMode === "multi";
    const cleanName = name.trim();
    const cleanCode = productCode.trim();
    const parsedStock = stock === "" ? 0 : parseInt(stock, 10);
    const parsedMinStock = minStock === "" ? 5 : parseInt(minStock, 10);
    const parsedCost = parseFloat(costPrice);
    const parsedReg = parseFloat(priceRegular);

    if (!cleanName) errors.name = "Nama seri / produk wajib diisi.";
    if (!categoryId) errors.categoryId = "Kategori barang wajib dipilih.";
    if (!isMultiCreate) {
      if (!cleanCode) errors.productCode = "Kode barang wajib diisi.";
      if (isNaN(parsedStock) || parsedStock < 0) errors.stock = "Stok awal tidak boleh kurang dari 0.";
      if (isNaN(parsedMinStock) || parsedMinStock < 0) errors.minStock = "Min. stok tidak boleh negatif.";
    } else {
      if (variantRows.length === 0) {
        errors.variants = `Buat minimal 1 daftar varian (${activeSchema.primaryLabel} / ${activeSchema.secondaryLabel}) sebelum menyimpan.`;
      } else {
        const hasInvalidRow = variantRows.some(
          (r) => !r.name.trim() || !r.productCode.trim() || Number(r.stock || 0) < 0 || Number(r.minStock || 0) < 0
        );
        if (hasInvalidRow) {
          errors.variants = "Pastikan semua baris varian memiliki nama, kode unik, dan stok ≥ 0.";
        }
      }
    }

    if (!costPrice.trim() || isNaN(parsedCost) || parsedCost <= 0) {
      errors.costPrice = "HPP / Modal tidak boleh 0 atau kosong.";
    }
    if (!priceRegular.trim() || isNaN(parsedReg) || parsedReg <= 0) {
      errors.priceRegular = "Harga Jual harus lebih dari Rp 0.";
    }

    const autoPrices = calculateAutoMemberPrices(
      isNaN(parsedReg) ? 0 : parsedReg,
      memberDiscountGold,
      memberDiscountVip
    );
    const parsedGold = priceGold.trim() === "" ? autoPrices.priceGold : parseFloat(priceGold);
    const parsedVip = priceVip.trim() === "" ? autoPrices.priceVip : parseFloat(priceVip);

    if (isNaN(parsedGold) || parsedGold < 0) {
      errors.priceGold = "Harga Gold tidak boleh negatif.";
    }
    if (isNaN(parsedVip) || parsedVip < 0) {
      errors.priceVip = "Harga VIP tidak boleh negatif.";
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }
    setFormErrors({});

    setIsSubmitting(true);
    try {
      if (isMultiCreate) {
        const cleanType = productType.trim() || activeSchema.typeValue;
        const resolvedSharedBarcode = sharedBarcode.trim() || cleanCode || null;
        const insertPayloads = variantRows.map((row) => ({
          ...withBranch({
            product_code: row.productCode.trim(),
            barcode: resolvedSharedBarcode || row.productCode.trim(),
            name: row.name.trim(),
            type: cleanType,
            color: row.primaryValue.trim() || null,
            sku: row.secondaryValue.trim() || null,
            cost_price: parsedCost,
            price_regular: parsedReg,
            price_gold: Math.max(0, parsedGold),
            price_vip: Math.max(0, parsedVip),
            stock_global: Math.max(0, parseInt(row.stock || "0", 10) || 0),
            min_stock: Math.max(0, parseInt(row.minStock || "5", 10) || 0),
            expiry_date: expiryDate ? expiryDate : null,
            category_id: categoryId,
          }),
        }));

        const createdRows = unwrap(
          await supabase.from('products').insert(insertPayloads).select('id, stock_global, product_code, name')
        );

        const movementPayloads = (createdRows || [])
          .filter((r: any) => Number(r.stock_global || 0) > 0)
          .map((r: any) =>
            withBranch({
              product_id: r.id,
              movement_type: 'INITIAL',
              qty_change: Number(r.stock_global),
              qty_after: Number(r.stock_global),
              reference_table: 'products',
              notes: splitSourceProduct
                ? `Pecah varian dari ${splitSourceProduct.name}`
                : 'Stok awal varian baru',
              created_by: getActiveProfileId(),
            })
          );
        if (movementPayloads.length > 0) {
          unwrap(await supabase.from('stock_movements').insert(movementPayloads));
        }

        // Jika hasil memecah produk lama (mis. per merek -> per warna), kurangi stok produk induk agar stok total akurat
        if (splitSourceProduct && deductFromParentStock) {
          const totalAllocated = insertPayloads.reduce((acc, it) => acc + Number(it.stock_global || 0), 0);
          if (totalAllocated > 0) {
            const oldStock = Number(splitSourceProduct.stock_global || 0);
            const nextParentStock = Math.max(0, oldStock - totalAllocated);
            const diffParent = nextParentStock - oldStock;
            unwrap(await supabase.from('products').update({ stock_global: nextParentStock }).eq('id', splitSourceProduct.id));
            if (diffParent !== 0) {
              unwrap(await supabase.from('stock_movements').insert(withBranch({
                product_id: splitSourceProduct.id,
                movement_type: 'ADJUSTMENT',
                qty_change: diffParent,
                qty_after: nextParentStock,
                reference_table: 'products',
                notes: `Dipindahkan ke ${insertPayloads.length} varian warna/ukuran`,
                created_by: getActiveProfileId(),
              })));
            }
          }
        }

        auditService.log("TAMBAH_BARANG", {
          tableName: "products",
          after: { mode: "multi_variant", type: cleanType, count: insertPayloads.length },
        });

        setIsModalOpen(false);
        await fetchProducts();
        await globalMutate('pos_products');
        notifyErpDataChanged('products');
        showToast(`${insertPayloads.length} varian produk berhasil disimpan!`);
        return;
      }

      const newStock = Math.max(0, parsedStock);
      const resolvedBarcode = sharedBarcode.trim() || cleanCode;
      const payload: any = {
        product_code: cleanCode,
        barcode: resolvedBarcode,
        name: cleanName,
        type: productType.trim() || null,
        color: color.trim() || null,
        sku: skuSpec.trim() || null,
        cost_price: parsedCost,
        price_regular: parsedReg,
        price_gold: Math.max(0, parsedGold),
        price_vip: Math.max(0, parsedVip),
        stock_global: newStock,
        min_stock: Math.max(0, parsedMinStock),
        expiry_date: expiryDate ? expiryDate : null,
        category_id: categoryId,
      };

      if (editingId) {
        const before = products.find((p: any) => p.id === editingId);
        unwrap(await supabase.from('products').update(payload).eq('id', editingId));
        const diff = newStock - (before?.stock_global ?? newStock);
        if (diff !== 0) {
          unwrap(await supabase.from('stock_movements').insert(withBranch({
            product_id: editingId, movement_type: 'ADJUSTMENT', qty_change: diff, qty_after: newStock,
            reference_table: 'products', notes: 'Koreksi stok dari Master Barang', created_by: getActiveProfileId(),
          })));
        }
        auditService.log("UBAH_BARANG", { tableName: "products", recordId: editingId, before, after: payload });
      } else {
        const created = unwrap(await supabase.from('products').insert(withBranch(payload)).select('id').single());
        if (created?.id) {
          if (newStock > 0) {
            unwrap(await supabase.from('stock_movements').insert(withBranch({
              product_id: created.id, movement_type: 'INITIAL', qty_change: newStock, qty_after: newStock,
              reference_table: 'products', notes: 'Stok awal', created_by: getActiveProfileId(),
            })));
          }
          auditService.log("TAMBAH_BARANG", { tableName: "products", recordId: created.id, after: payload });
        }
      }

      setIsModalOpen(false);
      await fetchProducts();
      await globalMutate('pos_products');
      notifyErpDataChanged('products');
      showToast("Barang berhasil disimpan");
    } catch (err: any) {
      alert(friendlyError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustProduct || !adjustQty) return;
    const diff = parseInt(adjustQty);
    if (isNaN(diff) || diff === 0) return alert("Kuantitas harus diisi dan tidak boleh 0");
    
    setIsAdjusting(true);
    try {
      const qtyAfter = (adjustProduct.stock_global || 0) + diff;
      unwrap(await supabase.from('products').update({ stock_global: qtyAfter }).eq('id', adjustProduct.id));
      unwrap(await supabase.from('stock_movements').insert(withBranch({
        product_id: adjustProduct.id, 
        movement_type: 'ADJUSTMENT', 
        qty_change: diff, 
        qty_after: qtyAfter,
        reference_table: 'products', 
        notes: adjustNote || 'Koreksi stok manual', 
        created_by: getActiveProfileId(),
      })));
      
      auditService.log("UBAH_BARANG", { tableName: "products", recordId: adjustProduct.id, before: { stock_global: adjustProduct.stock_global }, after: { stock_global: qtyAfter } });
      setAdjustProduct(null);
      setAdjustQty("");
      setAdjustNote("");
      fetchProducts();
      notifyErpDataChanged('products');
    } catch (err: any) {
      alert(friendlyError(err));
    } finally {
      setIsAdjusting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-10">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100 tracking-normal">Master Barang</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">Kelola data stok dan harga produk softlens.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto">
          <Button onClick={handleOpenAddModal} className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm h-11 flex-1 sm:flex-none justify-center">
            <Plus className="h-4 w-4 mr-2" /> Tambah Produk / Warna
          </Button>
          <Button
            type="button"
            onClick={() => {
              setStockCheckModalTab("HABIS_DAN_MENIPIS");
              setIsStockCheckModalOpen(true);
            }}
            variant="outline"
            className="border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold shadow-sm h-11 flex-1 sm:flex-none justify-center"
            title="Cek barang habis & menipis per tipe/warna langsung dari web"
          >
            <Layers className="h-4 w-4 mr-1.5 text-rose-600" /> Cek Barang Habis ({stockCounts.habis})
          </Button>
          <input 
            type="file" 
            accept=".xlsx, .xls" 
            ref={fileInputRef} 
            onChange={handleFileUpload} 
            className="hidden" 
          />
          <Button 
            onClick={() => fileInputRef.current?.click()}
            className="bg-slate-900 hover:bg-slate-800 text-white font-semibold shadow-sm h-11 flex-1 sm:flex-none justify-center"
          >
            <UploadCloud className="h-4 w-4 mr-2" /> Upload Excel
          </Button>
          <Button 
            onClick={() => setIsSyncMemberModalOpen(true)}
            variant="outline"
            className="border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 font-semibold shadow-sm h-11 flex-1 sm:flex-none justify-center"
            title="Kelola & sinkronkan harga member Gold dan VIP"
          >
            <Zap className="h-4 w-4 mr-1.5 text-amber-500" /> Sinkron Harga Member
          </Button>
          {isOwner && (
            <Link href="/laporan-hpp" className="flex-1 sm:flex-none">
              <Button
                type="button"
                variant="outline"
                className="w-full border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 font-semibold shadow-sm h-11 justify-center"
                title="Buka Laporan HPP & Laba Khusus Owner"
              >
                <Calculator className="h-4 w-4 mr-1.5 text-blue-600" /> Lihat HPP Owner
              </Button>
            </Link>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-xl shadow-sm overflow-hidden p-1">
        {/* Cek Cepat Barang Habis & Menipis */}
        <div className="px-3 sm:px-4 pt-3 pb-2 border-b border-gray-100 dark:border-gray-800/50 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-[#1a1f26]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStockStatusFilter("ALL")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                stockStatusFilter === "ALL"
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white dark:bg-[#13151a] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800"
              }`}
            >
              Semua ({products.length})
            </button>
            <button
              type="button"
              onClick={() => setStockStatusFilter("HABIS")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                stockStatusFilter === "HABIS"
                  ? "bg-rose-600 text-white border-rose-600"
                  : "bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800"
              }`}
            >
              Stok Habis ({stockCounts.habis})
            </button>
            <button
              type="button"
              onClick={() => setStockStatusFilter("MENIPIS")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                stockStatusFilter === "MENIPIS"
                  ? "bg-amber-600 text-white border-amber-600"
                  : "bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
              }`}
            >
              Stok Menipis ({stockCounts.menipis})
            </button>
            <button
              type="button"
              onClick={() => setStockStatusFilter("AMAN")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                stockStatusFilter === "AMAN"
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
              }`}
            >
              Stok Aman ({stockCounts.aman})
            </button>
            <button
              type="button"
              onClick={() => setStockStatusFilter("NO_VARIANT")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                stockStatusFilter === "NO_VARIANT"
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "bg-indigo-50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800"
              }`}
              title="Produk yang masih diinput per merek tanpa keterangan warna/ukuran"
            >
              Perlu Warna/Ukuran ({stockCounts.needsVariant})
            </button>
          </div>

          <button
            type="button"
            onClick={async () => {
              const checklistText = buildStockOutChecklistText(products as any[], "HABIS_DAN_MENIPIS");
              try {
                await navigator.clipboard.writeText(checklistText);
                showToast(`Daftar cek barang habis & menipis tersalin untuk WA/order!`);
              } catch {
                showToast(`${stockCounts.habis + stockCounts.menipis} barang perlu restock.`);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#13151a] text-gray-700 dark:text-gray-200 hover:bg-gray-50"
          >
            <Copy className="h-3.5 w-3.5 text-rose-600" />
            Salin Daftar Habis / Menipis ({stockCounts.habis + stockCounts.menipis})
          </button>
        </div>

        <div className="p-3 sm:p-4 border-b border-gray-100 dark:border-gray-800/50 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 w-full md:flex-1">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
              <input 
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, tipe, warna, ukuran/minus, atau kode..."
                autoComplete="off"
                autoCorrect="off"
                spellCheck="false"
                className="w-full pl-9 pr-9 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
              />
              {search && (
                <button 
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  aria-label="Hapus pencarian"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="py-2.5 px-3 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-xs font-semibold text-gray-700 dark:text-gray-200"
            >
              <option value="">Semua Kategori</option>
              {categories.map((c: any) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>

            {distinctTypes.length > 0 && (
              <select
                value={selectedTypeFilter}
                onChange={(e) => setSelectedTypeFilter(e.target.value)}
                className="py-2.5 px-3 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-xs font-semibold text-gray-700 dark:text-gray-200"
              >
                <option value="">Semua Tipe</option>
                {distinctTypes.map((tp) => (
                  <option key={tp} value={tp}>{tp}</option>
                ))}
              </select>
            )}

            {distinctColors.length > 0 && (
              <select
                value={selectedColorFilter}
                onChange={(e) => setSelectedColorFilter(e.target.value)}
                className="py-2.5 px-3 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-xs font-semibold text-gray-700 dark:text-gray-200"
              >
                <option value="">Semua Warna</option>
                {distinctColors.map((cl) => (
                  <option key={cl} value={cl}>{cl}</option>
                ))}
              </select>
            )}

            <div className="inline-flex items-center bg-gray-100 dark:bg-[#1e2329] p-1 rounded-xl border border-gray-200 dark:border-gray-800 shrink-0 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => handleTableCodeModeChange("code")}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  tableCodeMode === "code"
                    ? "bg-white dark:bg-[#13151a] text-slate-900 dark:text-white shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                }`}
              >
                Kode Biasa
              </button>
              <button
                type="button"
                onClick={() => handleTableCodeModeChange("barcode")}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  tableCodeMode === "barcode"
                    ? "bg-white dark:bg-[#13151a] text-blue-600 dark:text-blue-400 shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                }`}
              >
                <ScanBarcode className="h-3.5 w-3.5" />
                Barcode
              </button>
            </div>
          </div>

          <div className="text-xs text-gray-500 dark:text-gray-400 flex items-center justify-between md:justify-end gap-2 px-1">
            <span>
              Menampilkan <span className="font-semibold text-gray-900 dark:text-white">{filteredProducts.length}</span> dari {products.length} barang
            </span>
            {(search || selectedCategory || selectedTypeFilter || selectedColorFilter || stockStatusFilter !== "ALL") && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setSelectedCategory("");
                  setSelectedTypeFilter("");
                  setSelectedColorFilter("");
                  setStockStatusFilter("ALL");
                }}
                className="text-blue-600 hover:text-blue-700 dark:text-blue-400 font-semibold underline text-xs ml-1"
              >
                Reset Filter
              </button>
            )}
          </div>
        </div>
        
        <div className="w-full overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="bg-white dark:bg-[#13151a] hover:bg-white dark:bg-[#13151a] border-b-0">
              <TableHead className="font-bold text-gray-600 dark:text-gray-400 py-3.5 px-3 whitespace-nowrap">Kode</TableHead>
              <TableHead className="font-bold text-gray-600 dark:text-gray-400 py-3.5 px-3">Nama Produk</TableHead>
              <TableHead className="font-bold text-gray-600 dark:text-gray-400 py-3.5 px-3 whitespace-nowrap">Kategori</TableHead>
              <TableHead className="font-bold text-gray-600 dark:text-gray-400 py-3.5 px-3">Harga (Reguler / Member)</TableHead>
              <TableHead className="font-bold text-gray-600 dark:text-gray-400 py-3.5 px-3 text-center whitespace-nowrap">Stok</TableHead>
              <TableHead className="font-bold text-gray-600 dark:text-gray-400 py-3.5 px-3 text-right whitespace-nowrap">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={6} className="text-center py-10">Memuat...</TableCell></TableRow>
            ) : products.length === 0 ? (
              <TableRow><TableCell colSpan={6} className="text-center py-16 text-gray-500 dark:text-gray-400">Belum ada data barang.</TableCell></TableRow>
            ) : filteredProducts.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-14 text-gray-500 dark:text-gray-400">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <p className="font-medium text-gray-700 dark:text-gray-200">
                      Tidak ada barang yang cocok dengan pencarian "{search || selectedCategory}"
                    </p>
                    <button
                      type="button"
                      onClick={() => { setSearch(""); setSelectedCategory(""); }}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                    >
                      Hapus Filter Pencarian
                    </button>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              filteredProducts.map((p: any) => (
                <TableRow key={p.id} className="border-b border-gray-50 hover:bg-gray-50 dark:hover:bg-[#2a303c] dark:bg-[#1e2329]/50">
                  <TableCell className="px-3 py-3 font-semibold text-gray-500 dark:text-gray-400 text-xs whitespace-nowrap">
                    {(() => {
                      const barcodeVal = (p.barcode || p.product_code || "").trim();
                      if (tableCodeMode === "barcode" && barcodeVal && /^[\x20-\x7E]+$/.test(formatBarcodeRenderValue(barcodeVal))) {
                        return (
                          <button
                            type="button"
                            onClick={() => setPrintProduct(p)}
                            title={`Barcode bersama: ${barcodeVal} (Klik untuk cetak label)`}
                            className="bg-white px-2 py-1 rounded border border-gray-200 hover:border-blue-400 transition-colors inline-flex items-center"
                          >
                            <Barcode
                              value={formatBarcodeRenderValue(barcodeVal)}
                              format="CODE128"
                              width={1.1}
                              height={24}
                              fontSize={9}
                              margin={1}
                              background="transparent"
                            />
                          </button>
                        );
                      }
                      return (
                        <div className="space-y-0.5">
                          <div className="font-mono">{p.product_code}</div>
                          {p.barcode && p.barcode !== p.product_code && (
                            <div className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                              BC: {p.barcode}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </TableCell>
                  <TableCell className="px-3 py-3 min-w-[160px]">
                    <div className="font-bold text-gray-900 dark:text-gray-100 leading-snug">{p.name}</div>
                    {(p.type || p.color || p.sku) ? (
                      <div className="flex flex-wrap items-center gap-1 mt-1 text-[10px]">
                        {p.type && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold border border-indigo-200 dark:border-indigo-800">
                            Tipe: {p.type}
                          </span>
                        )}
                        {p.color && (
                          <span className="px-1.5 py-0.5 rounded bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 font-semibold border border-pink-200 dark:border-pink-800">
                            Warna: {p.color}
                          </span>
                        )}
                        {p.sku && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                            {p.sku}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="mt-1">
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 text-[10px] font-semibold border border-amber-200 dark:border-amber-800">
                          Belum ada info warna/ukuran
                        </span>
                      </div>
                    )}
                    {p.is_active === false && (
                      <span className="inline-block mt-1 px-1.5 py-0.5 bg-red-100 text-red-600 text-[10px] font-bold rounded-sm uppercase tracking-wider">Nonaktif</span>
                    )}
                  </TableCell>
                  <TableCell className="px-3 py-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 text-xs font-semibold rounded-md">
                      {p.categories?.name || 'Umum'}
                    </span>
                  </TableCell>
                  <TableCell className="px-3 py-3">
                    <div className="font-bold text-gray-900 dark:text-gray-100 whitespace-nowrap">
                      Rp {Number(p.price_regular || 0).toLocaleString('id-ID')}
                    </div>
                    {isOwner && (
                      <div className="mt-1">
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${
                          Number(p.cost_price || 0) > 0
                            ? "bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800"
                            : "bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 border-rose-200 dark:border-rose-800"
                        }`}>
                          HPP: Rp {Number(p.cost_price || 0).toLocaleString('id-ID')}
                        </span>
                      </div>
                    )}
                    {(Number(p.price_gold || 0) > 0 || Number(p.price_vip || 0) > 0) ? (
                      <div className="flex flex-wrap items-center gap-1 mt-1 text-[10px]">
                        {Number(p.price_gold || 0) > 0 && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 whitespace-nowrap">
                            Gold: Rp {Number(p.price_gold).toLocaleString('id-ID')}
                          </span>
                        )}
                        {Number(p.price_vip || 0) > 0 && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded font-semibold bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 whitespace-nowrap">
                            VIP: Rp {Number(p.price_vip).toLocaleString('id-ID')}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] text-gray-400 dark:text-gray-500 block mt-0.5">
                        Member: sama dgn reguler
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="px-3 py-3 text-center whitespace-nowrap">
                    <div className={`inline-flex items-center justify-center min-w-[28px] h-7 px-2 font-bold text-xs rounded-full ${
                      Number(p.stock_global || 0) <= 0
                        ? "bg-rose-100 text-rose-600"
                        : Number(p.stock_global || 0) <= 5
                        ? "bg-amber-100 text-amber-700"
                        : "bg-emerald-100 text-emerald-600"
                    }`}>
                      {p.stock_global}
                    </div>
                  </TableCell>
                  <TableCell className="px-3 py-3 text-right whitespace-nowrap relative">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenSplitVariantModal(p)}
                        className="text-[11px] font-bold px-2 py-1 rounded-md text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-colors whitespace-nowrap"
                        title="Pecah atau tambah varian warna/ukuran/minus dari produk ini"
                      >
                        + Warna
                      </button>
                      <button onClick={() => handleOpenEditModal(p)} className="text-[11px] font-bold px-2 py-1 rounded-md text-blue-600 bg-blue-100 hover:bg-blue-200 transition-colors whitespace-nowrap">
                        Edit
                      </button>
                      <button onClick={() => { setAdjustProduct(p); setAdjustQty(""); setAdjustNote(""); }} className="text-[11px] font-bold px-2 py-1 rounded-md text-amber-700 bg-amber-100 hover:bg-amber-200 transition-colors whitespace-nowrap">
                        Stok
                      </button>
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setOpenActionRowId(openActionRowId === p.id ? null : p.id)}
                          aria-label={`Aksi lainnya ${p.name}`}
                          className="p-1.5 rounded-md text-gray-600 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 transition-colors"
                          title="Cetak Label, Histori Stok, Hapus"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        {openActionRowId === p.id && (
                          <div className="absolute right-0 mt-1 w-44 bg-white dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg z-30 py-1 text-left">
                            <button
                              type="button"
                              onClick={() => { setOpenActionRowId(null); handleOpenSplitVariantModal(p); }}
                              className="w-full px-3 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 flex items-center gap-2"
                            >
                              <Palette className="h-3.5 w-3.5" /> Pecah Varian / Warna
                            </button>
                            <button
                              type="button"
                              onClick={() => { setPrintProduct(p); setOpenActionRowId(null); }}
                              className="w-full px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#2a303c] flex items-center gap-2"
                            >
                              <Printer className="h-3.5 w-3.5 text-gray-500" /> Cetak Label
                            </button>
                            <button
                              type="button"
                              onClick={() => { setHistoryProduct(p); setOpenActionRowId(null); }}
                              className="w-full px-3 py-2 text-xs font-semibold text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/30 flex items-center gap-2"
                            >
                              <RefreshCw className="h-3.5 w-3.5" /> Histori Stok
                            </button>
                            <button
                              type="button"
                              onClick={() => { setOpenActionRowId(null); handleDelete(p.id); }}
                              className="w-full px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-2"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Hapus Barang
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        </div>
      </div>

      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className={!editingId && entryMode === "multi" ? "sm:max-w-[780px]" : "sm:max-w-[540px]"}>
          <DialogHeader>
            <DialogTitle>
              {editingId
                ? "Edit Barang"
                : splitSourceProduct
                ? `Pecah Varian Warna / Ukuran: ${splitSourceProduct.name}`
                : "Tambah Produk Sesuai Tipe & Varian"}
            </DialogTitle>
          </DialogHeader>
          <form noValidate onSubmit={handleSubmit} className="space-y-4 pt-3 max-h-[75vh] overflow-y-auto px-1">
            {splitSourceProduct && (
              <div className="p-3 bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs space-y-1.5">
                <div className="font-bold text-indigo-900 dark:text-indigo-200">
                  Memecah stok produk induk ({splitSourceProduct.product_code} — Stok Induk saat ini: {splitSourceProduct.stock_global} pcs) ke varian per warna / ukuran.
                </div>
                <label className="inline-flex items-center gap-2 text-indigo-800 dark:text-indigo-300 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={deductFromParentStock}
                    onChange={(e) => setDeductFromParentStock(e.target.checked)}
                    className="rounded border-indigo-300"
                  />
                  Kurangi stok produk induk otomatis sejumlah total stok varian yang dibuat (agar stok tidak dobel)
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-slate-100 dark:bg-[#1a1f26]">
              <span className="text-xs font-bold text-gray-700 dark:text-gray-300 px-1">Mode Input:</span>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (editingId && editingSourceProduct) {
                      handleOpenSplitVariantModal(editingSourceProduct);
                    } else {
                      setEntryMode("multi");
                    }
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    entryMode === "multi"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-gray-600 dark:text-gray-300 hover:bg-white/70 dark:hover:bg-white/5"
                  }`}
                >
                  Banyak Warna &amp; Minus Sekaligus
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!editingId && editingSourceProduct) {
                      handleOpenEditModal(editingSourceProduct);
                    } else {
                      setEntryMode("single");
                    }
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    entryMode === "single"
                      ? "bg-slate-900 text-white shadow-xs"
                      : "text-gray-600 dark:text-gray-300 hover:bg-white/70 dark:hover:bg-white/5"
                  }`}
                >
                  1 Varian Tunggal
                </button>
              </div>
            </div>

            {matchedExcelRowForEdit && (
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg flex items-center justify-between text-xs">
                <div>
                  <span className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                    <Sparkles className="h-3.5 w-3.5" /> Ditemukan di File Excel
                  </span>
                  <div className="text-emerald-700 dark:text-emerald-400 mt-0.5">
                    Reguler: Rp {matchedExcelRowForEdit.regular.toLocaleString('id-ID')} | Gold: Rp {matchedExcelRowForEdit.gold.toLocaleString('id-ID')} | VIP: Rp {matchedExcelRowForEdit.vip.toLocaleString('id-ID')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => fillDataFromExcelMatch(matchedExcelRowForEdit.raw || matchedExcelRowForEdit, false)}
                  className="px-2.5 py-1 bg-emerald-600 text-white font-bold rounded hover:bg-emerald-700 transition-colors shadow-xs"
                >
                  Terapkan
                </button>
              </div>
            )}

            {/* Pilih Tipe Produk terlebih dahulu (bukan berdasarkan merek) */}
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-gray-800 dark:text-gray-200">
                  1. Pilih Tipe Produk (menyesuaikan kolom warna / minus / ukuran)
                </label>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {PRODUCT_TYPE_SCHEMA_LIST.map((sch) => (
                  <button
                    key={sch.key}
                    type="button"
                    onClick={() => {
                      setSchemaKey(sch.key);
                      setProductType(sch.typeValue);
                      setSelectedPrimaryPresets([]);
                      setSelectedSecondaryPresets([]);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-left border transition-colors ${
                      schemaKey === sch.key
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white dark:bg-[#13151a] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-blue-50/60"
                    }`}
                  >
                    {sch.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">
                  {entryMode === "multi" && !editingId ? "Nama Seri / Model Dasar *" : "Nama Produk & Varian *"}
                </label>
                <input 
                  type="text" 
                  placeholder={activeSchema.baseNamePlaceholder}
                  value={name} 
                  onChange={(e) => { handleNameChange(e.target.value); setFormErrors(prev => ({ ...prev, name: "" })); }} 
                  className={`w-full px-3 py-2 border rounded-lg ${formErrors.name ? 'border-red-500 ring-1 ring-red-400' : ''}`} 
                />
                {formErrors.name && <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.name}</p>}
              </div>
              <div>
                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Kategori *</label>
                <select 
                  value={categoryId} 
                  onChange={(e) => { handleCategoryChange(e.target.value); setFormErrors(prev => ({ ...prev, categoryId: "" })); }} 
                  className={`w-full px-3 py-2 border rounded-lg bg-white dark:bg-[#1e2329] ${formErrors.categoryId ? 'border-red-500 ring-1 ring-red-400' : ''}`}
                >
                  <option value="">-- Pilih Kategori --</option>
                  {categories.map((c: any) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                {formErrors.categoryId && <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.categoryId}</p>}
              </div>
            </div>

            {!editingId && entryMode === "multi" ? (
              <div className="p-3.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-blue-900 dark:text-blue-200">
                    2. Pilih {activeSchema.primaryLabel} &amp; {activeSchema.secondaryLabel} ({activeSchema.typeValue})
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-gray-500">Prefix Kode:</span>
                    <input
                      type="text"
                      value={productCode}
                      onChange={(e) => { setProductCode(e.target.value); setIsCodeManual(true); }}
                      placeholder="sf-0014"
                      className="w-24 px-2 py-1 border rounded bg-white dark:bg-[#1e2329] text-xs font-mono"
                    />
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">Barcode Bersama:</span>
                    <input
                      type="text"
                      value={sharedBarcode}
                      onChange={(e) => setSharedBarcode(e.target.value)}
                      placeholder="Sama semua varian"
                      title="1 barcode dipakai bersama semua minus & warna produk ini"
                      className="w-32 px-2 py-1 border border-emerald-300 dark:border-emerald-800 rounded bg-white dark:bg-[#1e2329] text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setSharedBarcode(generateRetailBarcode(products.map((p: any) => p.barcode || p.product_code || "")))}
                      className="text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline font-semibold"
                    >
                      899
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-blue-800/80 dark:text-blue-300/80">{activeSchema.helperText}</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="bg-white dark:bg-[#13151a] p-2.5 rounded-lg border border-blue-100 dark:border-blue-900/50 space-y-2">
                    <div className="text-xs font-bold text-gray-800 dark:text-gray-200">{activeSchema.primaryLabel}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeSchema.primaryPresets.map((preset) => {
                        const active = selectedPrimaryPresets.includes(preset);
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => togglePresetSelection(selectedPrimaryPresets, setSelectedPrimaryPresets, preset)}
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                              active
                                ? "bg-pink-600 text-white border-pink-600"
                                : "bg-slate-50 dark:bg-[#1e2329] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                            }`}
                          >
                            {preset}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={customPrimaryInput}
                      onChange={(e) => setCustomPrimaryInput(e.target.value)}
                      placeholder={`Custom (${activeSchema.primaryPlaceholder}), pisahkan koma`}
                      className="w-full px-2.5 py-1.5 border rounded-md text-xs bg-white dark:bg-[#1e2329]"
                    />
                  </div>

                  <div className="bg-white dark:bg-[#13151a] p-2.5 rounded-lg border border-blue-100 dark:border-blue-900/50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-gray-800 dark:text-gray-200">{activeSchema.secondaryLabel} (Opsional)</div>
                      {schemaKey === "softlens_normal" && (
                        <button
                          type="button"
                          onClick={() => {
                            setSchemaKey("softlens_minus");
                            setProductType(PRODUCT_TYPE_SCHEMAS.softlens_minus.typeValue);
                          }}
                          className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          + Pilih Minus (-0.50 s/d -4.00)
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {activeSchema.secondaryPresets.map((preset) => {
                        const active = selectedSecondaryPresets.includes(preset);
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => togglePresetSelection(selectedSecondaryPresets, setSelectedSecondaryPresets, preset)}
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                              active
                                ? "bg-indigo-600 text-white border-indigo-600"
                                : "bg-slate-50 dark:bg-[#1e2329] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                            }`}
                          >
                            {preset}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={customSecondaryInput}
                      onChange={(e) => setCustomSecondaryInput(e.target.value)}
                      placeholder={`Custom (${activeSchema.secondaryPlaceholder}), pisahkan koma`}
                      className="w-full px-2.5 py-1.5 border rounded-md text-xs bg-white dark:bg-[#1e2329]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      onClick={generateVariantRowsFromPresets}
                      className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold h-8 px-3"
                    >
                      <Sparkles className="h-3.5 w-3.5 mr-1.5" /> Buat Daftar Varian
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleAddEmptyVariantRow}
                      className="text-xs font-bold h-8 px-2.5"
                    >
                      + Baris Manual
                    </Button>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-gray-600 dark:text-gray-400">Default Min. Stok:</span>
                    <input
                      type="number"
                      min="0"
                      value={minStock}
                      onChange={(e) => setMinStock(e.target.value)}
                      className="w-16 px-2 py-1 border rounded bg-white dark:bg-[#1e2329] text-xs"
                    />
                  </div>
                </div>

                {formErrors.variants && (
                  <p className="text-[11px] text-red-600 font-semibold">{formErrors.variants}</p>
                )}

                {variantRows.length > 0 && (
                  <div className="overflow-x-auto bg-white dark:bg-[#13151a] border border-blue-200 dark:border-blue-900 rounded-lg">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-[#1a1f26] border-b text-gray-600 dark:text-gray-300">
                          <th className="p-2 text-left">Nama Produk &amp; Varian</th>
                          <th className="p-2 text-left">{activeSchema.primaryLabel}</th>
                          <th className="p-2 text-left">{activeSchema.secondaryLabel}</th>
                          <th className="p-2 text-left">Kode</th>
                          <th className="p-2 text-center w-16">Stok</th>
                          <th className="p-2 text-center w-14">Min</th>
                          <th className="p-2 text-center w-8"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {variantRows.map((row, idx) => (
                          <tr key={row.tempId} className="border-b last:border-b-0">
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={row.name}
                                onChange={(e) => {
                                  const next = [...variantRows];
                                  next[idx] = { ...row, name: e.target.value };
                                  setVariantRows(next);
                                }}
                                className="w-full min-w-[140px] px-2 py-1 border rounded text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={row.primaryValue}
                                onChange={(e) => {
                                  const next = [...variantRows];
                                  next[idx] = { ...row, primaryValue: e.target.value };
                                  setVariantRows(next);
                                }}
                                className="w-full min-w-[85px] px-2 py-1 border rounded text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={row.secondaryValue}
                                onChange={(e) => {
                                  const next = [...variantRows];
                                  next[idx] = { ...row, secondaryValue: e.target.value };
                                  setVariantRows(next);
                                }}
                                className="w-full min-w-[85px] px-2 py-1 border rounded text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={row.productCode}
                                onChange={(e) => {
                                  const next = [...variantRows];
                                  next[idx] = { ...row, productCode: e.target.value };
                                  setVariantRows(next);
                                }}
                                className="w-full min-w-[95px] px-2 py-1 border rounded font-mono text-[11px]"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                min="0"
                                value={row.stock}
                                onChange={(e) => {
                                  const next = [...variantRows];
                                  next[idx] = { ...row, stock: e.target.value };
                                  setVariantRows(next);
                                }}
                                className="w-16 px-1.5 py-1 border rounded text-center text-xs font-bold"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                min="0"
                                value={row.minStock}
                                onChange={(e) => {
                                  const next = [...variantRows];
                                  next[idx] = { ...row, minStock: e.target.value };
                                  setVariantRows(next);
                                }}
                                className="w-14 px-1.5 py-1 border rounded text-center text-xs"
                              />
                            </td>
                            <td className="p-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => setVariantRows(variantRows.filter((v) => v.tempId !== row.tempId))}
                                className="text-red-500 hover:text-red-700 p-1"
                                title="Hapus varian"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Detail Spesifikasi Produk per Tipe, Warna & Ukuran (bukan per merek) */}
                <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/70 dark:border-blue-800/60 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-bold text-blue-900 dark:text-blue-200">
                      Spesifikasi Tipe &amp; Varian Produk (cek barang habis per warna/ukuran, bukan per merek)
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (editingId && editingSourceProduct) {
                          handleOpenSplitVariantModal(editingSourceProduct);
                        } else {
                          setEntryMode("multi");
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold shadow-2xs transition-colors"
                    >
                      + Isi Banyak Warna &amp; Minus
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Tipe / Jenis</label>
                      <input
                        type="text"
                        placeholder={activeSchema.typeValue}
                        value={productType}
                        onChange={(e) => setProductType(e.target.value)}
                        className="w-full px-3 py-2 border rounded-lg bg-white dark:bg-[#1e2329] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">{activeSchema.primaryLabel}</label>
                      <input
                        type="text"
                        placeholder={activeSchema.primaryPlaceholder}
                        value={color}
                        onChange={(e) => setColor(e.target.value)}
                        className="w-full px-3 py-2 border rounded-lg bg-white dark:bg-[#1e2329] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">{activeSchema.secondaryLabel}</label>
                      <input
                        type="text"
                        placeholder={activeSchema.secondaryPlaceholder}
                        value={skuSpec}
                        onChange={(e) => setSkuSpec(e.target.value)}
                        className="w-full px-3 py-2 border rounded-lg bg-white dark:bg-[#1e2329] text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {activeSchema.primaryPresets.slice(0, 7).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setColor(preset)}
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          color.toLowerCase() === preset.toLowerCase()
                            ? "bg-pink-600 text-white border-pink-600"
                            : "bg-white dark:bg-[#13151a] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-sm font-bold text-gray-700 dark:text-gray-300">Kode Barang *</label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleRegenerateCode}
                          className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                          title="Generate kode kategori seperti biasanya (cth: sf-0014)"
                        >
                          Auto Kode
                        </button>
                        <span className="text-gray-300 dark:text-gray-700 text-[10px]">|</span>
                        <button
                          type="button"
                          onClick={handleGenerateRetailBarcode}
                          className="text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline font-semibold"
                          title="Generate barcode 13 digit (899...) agar mudah terbaca semua scanner"
                        >
                          Barcode 899
                        </button>
                      </div>
                    </div>
                    <input 
                      type="text" 
                      placeholder="Ketik/scan barcode atau pakai Auto Kode..."
                      value={productCode} 
                      onChange={(e) => { handleCodeChange(e.target.value); setFormErrors(prev => ({ ...prev, productCode: "" })); }} 
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                        }
                      }}
                      className={`w-full px-3 py-2 border rounded-lg bg-gray-50/50 dark:bg-[#1e2329] font-mono text-sm ${formErrors.productCode ? 'border-red-500 ring-1 ring-red-400' : ''}`} 
                    />
                    {formErrors.productCode && <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.productCode}</p>}
                    <div className="mt-2">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                          Barcode Bersama (Sama walau Minus/Warna beda)
                        </label>
                        <button
                          type="button"
                          onClick={() => setSharedBarcode(generateRetailBarcode(products.map((p: any) => p.barcode || p.product_code || "")))}
                          className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline font-semibold"
                        >
                          Generate 899
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="Kosong = ikut Kode Barang / scan barcode produk..."
                        value={sharedBarcode}
                        onChange={(e) => setSharedBarcode(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                          }
                        }}
                        className="w-full px-3 py-1.5 border border-emerald-200 dark:border-emerald-800/70 rounded-lg bg-emerald-50/40 dark:bg-[#1e2329] font-mono text-xs"
                      />
                    </div>
                    {excelMatchedInfo && (
                      <p className="text-[11px] text-emerald-600 font-semibold mt-1 flex items-center">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5 inline-block animate-pulse"></span>
                        {excelMatchedInfo}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Stok Awal *</label>
                    <input type="number" min="0" value={stock} onChange={(e) => { setStock(e.target.value); setFormErrors(prev => ({ ...prev, stock: "" })); }} className={`w-full px-3 py-2 border rounded-lg ${formErrors.stock ? 'border-red-500 ring-1 ring-red-400' : ''}`} />
                    {formErrors.stock && <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.stock}</p>}
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Min. Stok / Kadaluarsa</label>
                    <div className="grid grid-cols-5 gap-1.5">
                      <input type="number" min="0" value={minStock} onChange={(e) => { setMinStock(e.target.value); setFormErrors(prev => ({ ...prev, minStock: "" })); }} title="Batas minimal stok sebelum ditandai menipis" placeholder="Min" className="col-span-2 px-2 py-2 border rounded-lg text-sm" />
                      <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="col-span-3 px-2 py-2 border rounded-lg text-xs" />
                    </div>
                    {formErrors.minStock && <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.minStock}</p>}
                  </div>
                </div>
              </>
            )}
            <div>
              <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Harga Pokok (HPP) / Modal *</label>
              <input type="number" min="1" value={costPrice} onChange={(e) => { setCostPrice(e.target.value); setFormErrors(prev => ({ ...prev, costPrice: "" })); }} className={`w-full px-3 py-2 border rounded-lg bg-gray-50 dark:bg-[#1e2329] ${formErrors.costPrice ? 'border-red-500 ring-1 ring-red-400' : ''}`} placeholder="Contoh: 25000" />
              {formErrors.costPrice ? (
                <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.costPrice}</p>
              ) : (costPrice === "0" && (
                <p className="text-[11px] text-amber-600 font-semibold mt-1">⚠️ HPP bernilai 0. Masukkan harga modal yang valid sebelum menyimpan.</p>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-4 pt-2 border-t">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Harga Jual / Reguler *</label>
                <input type="number" min="1" value={priceRegular} onChange={(e) => { handlePriceRegularChange(e.target.value); setFormErrors(prev => ({ ...prev, priceRegular: "" })); }} className={`w-full px-3 py-2 border rounded-lg ${formErrors.priceRegular ? 'border-red-500 ring-1 ring-red-400' : 'border-slate-200 dark:border-slate-800'}`} placeholder="Contoh: 40000" />
                {formErrors.priceRegular && <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.priceRegular}</p>}
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-amber-700 dark:text-amber-400">Harga Gold</label>
                  <span className="text-[10px] text-amber-600 dark:text-amber-500 font-semibold">
                    {isGoldManual ? "(Manual)" : `(-${formatDiscountLabel(memberDiscountGold)} Otomatis)`}
                  </span>
                </div>
                <input type="number" min="0" value={priceGold} onChange={(e) => { handlePriceGoldChange(e.target.value); setFormErrors(prev => ({ ...prev, priceGold: "" })); }} className="w-full px-3 py-2 border rounded-lg border-amber-300 bg-amber-50/20" placeholder="Otomatis" />
                {formErrors.priceGold && <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.priceGold}</p>}
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-purple-700 dark:text-purple-400">Harga VIP</label>
                  <span className="text-[10px] text-purple-600 dark:text-purple-500 font-semibold">
                    {isVipManual ? "(Manual)" : `(-${formatDiscountLabel(memberDiscountVip)} Otomatis)`}
                  </span>
                </div>
                <input type="number" min="0" value={priceVip} onChange={(e) => { handlePriceVipChange(e.target.value); setFormErrors(prev => ({ ...prev, priceVip: "" })); }} className="w-full px-3 py-2 border rounded-lg border-purple-300 bg-purple-50/20" placeholder="Otomatis" />
                {formErrors.priceVip && <p className="text-[11px] text-red-600 font-semibold mt-1">{formErrors.priceVip}</p>}
              </div>
            </div>

            <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-900/50 p-2.5 rounded-lg border text-xs">
              <span className="text-gray-600 dark:text-gray-400">
                💡 Harga Gold otomatis -Rp {memberDiscountGold.toLocaleString('id-ID')} dan VIP -Rp {memberDiscountVip.toLocaleString('id-ID')} dari Harga Jual (dapat diubah di Pengaturan). Anda tetap bisa menyesuaikannya secara manual.
              </span>
              <button
                type="button"
                onClick={handleAutoCalculateMemberPrices}
                className="font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 shrink-0 ml-2"
                title={`Hitung ulang otomatis: Gold (-${formatDiscountLabel(memberDiscountGold)}) dan VIP (-${formatDiscountLabel(memberDiscountVip)}) dari harga reguler`}
              >
                <Sparkles className="h-3.5 w-3.5" /> Hitung Ulang (-{formatDiscountLabel(memberDiscountGold)} / -{formatDiscountLabel(memberDiscountVip)})
              </button>
            </div>
            
            <DialogFooter className="pt-4 mt-4 border-t">
              <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>Batal</Button>
              <Button type="submit" className="bg-slate-900 hover:bg-slate-800 text-white" disabled={isSubmitting}>
                {isSubmitting ? "Menyimpan..." : "Simpan Barang"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal Koreksi Stok */}
      <Dialog open={!!adjustProduct} onOpenChange={(o) => !o && setAdjustProduct(null)}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Koreksi Stok: {adjustProduct?.name}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleAdjustStock} className="space-y-4 pt-4">
            <div>
              <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Stok Saat Ini</label>
              <div className="px-3 py-2 bg-gray-50 border rounded-lg text-gray-500 font-semibold">{adjustProduct?.stock_global || 0}</div>
            </div>
            <div>
              <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Perubahan (+/-)</label>
              <input required type="number" value={adjustQty} onChange={(e) => setAdjustQty(e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="Contoh: -5 atau 10" />
              <p className="text-xs text-gray-400 mt-1">Gunakan minus (-) untuk mengurangi stok.</p>
            </div>
            <div>
              <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Catatan</label>
              <input type="text" value={adjustNote} onChange={(e) => setAdjustNote(e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="Alasan koreksi..." />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjustProduct(null)}>Batal</Button>
              <Button type="submit" className="bg-amber-600 hover:bg-amber-700 text-white" disabled={isAdjusting}>Simpan</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal Histori Stok */}
      <Dialog open={!!historyProduct} onOpenChange={(o) => !o && setHistoryProduct(null)}>
        <DialogContent className="sm:max-w-[600px] max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Histori Stok: {historyProduct?.name}</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto mt-4 pr-1">
            {isHistoryLoading ? (
              <div className="text-center py-10">Memuat histori...</div>
            ) : stockHistory.length === 0 ? (
              <div className="text-center py-10 text-gray-500">Belum ada riwayat pergerakan stok.</div>
            ) : (
              <div className="space-y-3">
                {stockHistory.map((h: any) => (
                  <div key={h.id} className="flex justify-between items-center p-3 border rounded-lg bg-gray-50 dark:bg-[#1e2329]">
                    <div>
                      <div className="font-bold text-sm text-gray-800 dark:text-gray-200">{h.movement_type}</div>
                      <div className="text-xs text-gray-500">{new Date(h.created_at).toLocaleString('id-ID')}</div>
                      <div className="text-xs text-gray-600 mt-1">{h.notes}</div>
                    </div>
                    <div className="text-right">
                      <div className={`font-bold ${h.qty_change > 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                        {h.qty_change > 0 ? '+' : ''}{h.qty_change}
                      </div>
                      <div className="text-xs text-gray-400">Sisa: {h.qty_after}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal Cetak Label Produk (Pilihan Barcode / QR Code / Kode Biasa & Ukuran Stiker) */}
      <Dialog open={!!printProduct} onOpenChange={(o) => { if (!o) { setPrintProduct(null); setLabelCopies(1); } }}>
        <DialogContent className="sm:max-w-[450px]">
          <DialogHeader>
            <DialogTitle>Cetak Label Produk</DialogTitle>
          </DialogHeader>

          <div className="space-y-2.5">
            {/* Pilih Format Kode */}
            <div className="grid grid-cols-3 gap-1.5 bg-gray-100 dark:bg-[#1a1d24] p-1 rounded-xl border border-gray-200 dark:border-gray-800">
              <button
                type="button"
                onClick={() => handleLabelFormatChange("barcode")}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-bold transition-all ${
                  labelFormat === "barcode"
                    ? "bg-white dark:bg-[#13151a] text-blue-600 dark:text-blue-400 shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                }`}
              >
                <ScanBarcode className="h-3.5 w-3.5" />
                Barcode
              </button>
              <button
                type="button"
                onClick={() => handleLabelFormatChange("qr")}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-bold transition-all ${
                  labelFormat === "qr"
                    ? "bg-white dark:bg-[#13151a] text-emerald-600 dark:text-emerald-400 shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                QR Code
              </button>
              <button
                type="button"
                onClick={() => handleLabelFormatChange("code")}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-bold transition-all ${
                  labelFormat === "code"
                    ? "bg-white dark:bg-[#13151a] text-slate-900 dark:text-white shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                }`}
              >
                <Type className="h-3.5 w-3.5" />
                Kode Biasa
              </button>
            </div>

            {/* Pilih Ukuran Kertas Stiker & Jumlah Copy */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center bg-gray-100 dark:bg-[#1a1d24] p-1 rounded-xl border border-gray-200 dark:border-gray-800 text-[11px]">
                {([
                  { id: "33x15", label: "33 × 15 mm" },
                  { id: "40x30", label: "40 × 30 mm" },
                  { id: "58x42", label: "58 × 42 mm" },
                ] as const).map((sz) => (
                  <button
                    key={sz.id}
                    type="button"
                    onClick={() => handleLabelSizeChange(sz.id)}
                    className={`px-2.5 py-1 rounded-lg font-bold transition-all whitespace-nowrap ${
                      labelSize === sz.id
                        ? "bg-white dark:bg-[#13151a] text-slate-900 dark:text-white shadow-xs"
                        : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                    }`}
                  >
                    {sz.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1.5 bg-gray-100 dark:bg-[#1a1d24] px-2 py-1 rounded-xl border border-gray-200 dark:border-gray-800 text-xs">
                <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">Qty:</span>
                <button
                  type="button"
                  onClick={() => setLabelCopies((c) => Math.max(1, c - 1))}
                  className="w-5 h-5 rounded bg-white dark:bg-[#13151a] font-bold text-slate-800 dark:text-white hover:bg-gray-50 flex items-center justify-center"
                >
                  -
                </button>
                <span className="w-6 text-center font-bold tabular-nums">{labelCopies}</span>
                <button
                  type="button"
                  onClick={() => setLabelCopies((c) => Math.min(50, c + 1))}
                  className="w-5 h-5 rounded bg-white dark:bg-[#13151a] font-bold text-slate-800 dark:text-white hover:bg-gray-50 flex items-center justify-center"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center p-4 bg-slate-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl my-2">
            {(() => {
              const activePrintBarcode = (printProduct?.barcode || printProduct?.product_code || "").trim();
              if (labelSize === "33x15") {
                return (
              <div
                id="barcode-preview-area"
                className="bg-white rounded-md shadow-sm border-2 border-dashed border-slate-300 px-2.5 py-1.5 flex items-center justify-center overflow-hidden"
                style={{ width: "264px", height: "120px" }}
              >
                {activePrintBarcode && printProduct && (
                  labelFormat === "qr" ? (
                    <div className="flex items-center gap-3 w-full h-full">
                      <div className="shrink-0 bg-white flex items-center justify-center">
                        <QRCodeSVG
                          value={normalizeScanCode(activePrintBarcode)}
                          size={88}
                          level="M"
                          bgColor="#ffffff"
                          fgColor="#000000"
                        />
                      </div>
                      <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5 text-left">
                        <p className="font-bold text-gray-900 text-xs leading-tight line-clamp-2">{printProduct.name}</p>
                        <p className="text-sm font-extrabold text-gray-900">Rp {(printProduct.price_regular || 0).toLocaleString('id-ID')}</p>
                        <p className="font-mono text-[11px] font-bold text-gray-700 uppercase truncate">{normalizeScanCode(activePrintBarcode)}</p>
                      </div>
                    </div>
                  ) : labelFormat === "code" ? (
                    <div className="flex flex-col items-center justify-center gap-2 w-full text-center">
                      <p className="font-bold text-gray-900 text-xs leading-tight line-clamp-1 max-w-full">{printProduct.name}</p>
                      <div className="flex items-center justify-center gap-2.5">
                        <span className="px-2.5 py-0.5 border-2 border-slate-900 rounded font-mono font-extrabold text-sm text-slate-900 uppercase">
                          {normalizeScanCode(activePrintBarcode)}
                        </span>
                        <span className="text-sm font-extrabold text-gray-900">Rp {(printProduct.price_regular || 0).toLocaleString('id-ID')}</span>
                      </div>
                    </div>
                  ) : /^[\x20-\x7E]+$/.test(formatBarcodeRenderValue(activePrintBarcode)) ? (
                    <div className="flex flex-col justify-between items-center w-full h-full py-0.5">
                      <div className="flex items-baseline justify-between gap-2 w-full">
                        <p className="font-bold text-gray-900 text-[11px] truncate text-left flex-1">{printProduct.name}</p>
                        <p className="text-xs font-extrabold text-gray-900 shrink-0">Rp {(printProduct.price_regular || 0).toLocaleString('id-ID')}</p>
                      </div>
                      <div className="w-full flex justify-center overflow-hidden">
                        <Barcode
                          value={formatBarcodeRenderValue(activePrintBarcode)}
                          format="CODE128"
                          width={1.35}
                          height={46}
                          margin={2}
                          displayValue={false}
                          background="transparent"
                        />
                      </div>
                      <span className="font-mono text-[11px] font-bold text-gray-800 uppercase tracking-wider leading-none">
                        {normalizeScanCode(activePrintBarcode)}
                      </span>
                    </div>
                  ) : (
                    <div className="px-2 py-1 text-xs text-amber-800 font-semibold text-center">
                      Gunakan QR Code atau Kode Biasa.
                    </div>
                  )
                )}
              </div>
                );
              }
              return (
              <div className="bg-white p-4 rounded-lg shadow-sm border border-gray-200 flex flex-col items-center max-w-[270px] w-full" id="barcode-preview-area">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Septy Softlens</span>
                <p className="font-bold text-center text-gray-900 text-sm mb-1 leading-tight line-clamp-2">{printProduct?.name}</p>
                <p className="text-sm font-extrabold text-blue-600 mb-2">Rp {(printProduct?.price_regular || 0).toLocaleString('id-ID')}</p>
                {activePrintBarcode && printProduct && (
                  labelFormat === "code" ? (
                    <div className="px-3.5 py-1.5 border-2 border-slate-900 rounded-md font-mono font-extrabold text-base tracking-wider text-slate-900 uppercase">
                      {normalizeScanCode(activePrintBarcode)}
                    </div>
                  ) : labelFormat === "qr" ? (
                    <div className="flex flex-col items-center gap-1.5">
                      <QRCodeSVG
                        value={normalizeScanCode(activePrintBarcode)}
                        size={88}
                        level="M"
                        bgColor="#ffffff"
                        fgColor="#000000"
                      />
                      <span className="font-mono text-xs font-bold text-gray-800 tracking-wider uppercase">
                        {normalizeScanCode(activePrintBarcode)}
                      </span>
                    </div>
                  ) : /^[\x20-\x7E]+$/.test(formatBarcodeRenderValue(activePrintBarcode)) ? (
                    <div className="w-full flex justify-center overflow-x-auto">
                      <Barcode
                        value={formatBarcodeRenderValue(activePrintBarcode)}
                        format="CODE128"
                        width={1.55}
                        height={46}
                        fontSize={12}
                        margin={4}
                        background="transparent"
                      />
                    </div>
                  ) : (
                    <div className="px-3 py-1.5 border border-amber-300 bg-amber-50 rounded text-xs text-amber-800 font-semibold text-center">
                      Kode mengandung karakter non-ASCII. Gunakan mode QR Code atau Kode Biasa.
                    </div>
                  )
                )}
              </div>
              );
            })()}
            <p className="text-[11px] text-gray-500 dark:text-gray-400 text-center mt-2.5 leading-snug">
              {labelSize === "33x15"
                ? "Layout khusus stiker 33×15 mm: pas 1 stiker tanpa terpotong ke stiker berikutnya."
                : "Tips: Untuk stiker kecil 33×15 mm, pilih ukuran 33 × 15 mm di atas agar pas."}
            </p>
          </div>

          <DialogFooter className="mt-2 pt-3 border-t">
            <Button type="button" variant="outline" onClick={() => setPrintProduct(null)}>Tutup</Button>
            <Button 
              type="button" 
              onClick={() => {
                if (!printProduct) return;
                const svgElem = document.querySelector('#barcode-preview-area svg');
                const svgHtml = svgElem ? svgElem.outerHTML : '';
                printProductLabel({
                  name: printProduct.name,
                  price: printProduct.price_regular || 0,
                  code: printProduct.barcode || printProduct.product_code,
                  storeName: "Septy Softlens",
                  codeFormat: labelFormat,
                  labelSize,
                  copies: labelCopies,
                }, svgHtml);
              }} 
              className="bg-slate-900 hover:bg-slate-800 text-white font-bold"
            >
              <Printer className="h-4 w-4 mr-2" /> Cetak {labelCopies > 1 ? `(${labelCopies} Label)` : "Label"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Konfirmasi Impor Excel */}
      <Dialog open={!!importModalData} onOpenChange={(o) => { if (!o && !isBulkImporting) setImportModalData(null); }}>
        <DialogContent className="sm:max-w-[720px] max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
              Konfirmasi Impor Data Excel
            </DialogTitle>
          </DialogHeader>

          {importModalData && (
            <div className="flex-1 overflow-y-auto space-y-4 pt-2 pr-1">
              {/* Ringkasan file */}
              <div className="p-3 bg-slate-50 dark:bg-[#1e2329] border rounded-xl flex items-center justify-between text-xs sm:text-sm">
                <div>
                  <div className="font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-1.5">
                    <span className="truncate max-w-[280px]">{importModalData.fileName}</span>
                  </div>
                  <div className="text-gray-500 text-xs mt-0.5">
                    Header terdeteksi pada Baris ke-{importModalData.headerRowIdx}
                  </div>
                </div>
                <div className="px-2.5 py-1 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 rounded-full font-bold text-xs">
                  {importModalData.totalCount} Produk Ditemukan
                </div>
              </div>

              {/* Status Deteksi Harga */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded-lg text-center">
                  <div className="text-xs text-blue-600 dark:text-blue-400 font-medium">Total Produk</div>
                  <div className="text-lg font-bold text-blue-900 dark:text-blue-200 mt-0.5">{importModalData.totalCount}</div>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800 rounded-lg text-center">
                  <div className="text-xs text-gray-600 dark:text-gray-400 font-medium">Harga Normal</div>
                  <div className="text-lg font-bold text-gray-900 dark:text-gray-100 mt-0.5">{importModalData.regCount}</div>
                </div>
                <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg text-center">
                  <div className="text-xs text-amber-700 dark:text-amber-400 font-medium">Harga Gold (Member)</div>
                  <div className="text-lg font-bold text-amber-800 dark:text-amber-200 mt-0.5">
                    {importModalData.goldCount} <span className="text-[10px] text-emerald-600 font-bold">✓ Otomatis</span>
                  </div>
                </div>
                <div className="p-3 bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-900 rounded-lg text-center">
                  <div className="text-xs text-purple-700 dark:text-purple-400 font-medium">Harga VIP (Member)</div>
                  <div className="text-lg font-bold text-purple-800 dark:text-purple-200 mt-0.5">
                    {importModalData.vipCount} <span className="text-[10px] text-emerald-600 font-bold">✓ Otomatis</span>
                  </div>
                </div>
              </div>

              {/* Progress Bar jika sedang mengimpor */}
              {isBulkImporting && (
                <div className="p-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 rounded-xl space-y-2">
                  <div className="flex justify-between text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                    <span className="flex items-center gap-1.5">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" /> {bulkImportProgress.status}
                    </span>
                    <span>{Math.round((bulkImportProgress.current / (bulkImportProgress.total || 1)) * 100)}%</span>
                  </div>
                  <div className="w-full h-2 bg-emerald-100 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${(bulkImportProgress.current / (bulkImportProgress.total || 1)) * 100}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Pratinjau Data Pertama */}
              <div>
                <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">
                  Pratinjau Data (5 Produk Pertama):
                </div>
                <div className="border rounded-lg overflow-x-auto text-xs">
                  <table className="w-full border-collapse min-w-[500px]">
                    <thead className="bg-gray-50 dark:bg-[#1e2329] text-gray-700 dark:text-gray-300">
                      <tr>
                        <th className="p-2 text-left font-semibold border-b">Kode</th>
                        <th className="p-2 text-left font-semibold border-b">Nama</th>
                        <th className="p-2 text-left font-semibold border-b">Kategori</th>
                        <th className="p-2 text-right font-semibold border-b">Reguler</th>
                        <th className="p-2 text-right font-semibold border-b text-amber-700 bg-amber-50/50">Gold</th>
                        <th className="p-2 text-right font-semibold border-b text-purple-700 bg-purple-50/50">VIP</th>
                        <th className="p-2 text-center font-semibold border-b">Stok</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importModalData.rows.slice(0, 5).map((row, idx) => (
                        <tr key={idx} className="border-b hover:bg-slate-50 dark:hover:bg-[#1e2329]/50">
                          <td className="p-2 font-mono text-[11px] text-gray-600">{row.code || '-'}</td>
                          <td className="p-2 font-semibold text-gray-800 dark:text-gray-200">{row.name}</td>
                          <td className="p-2 text-gray-500">{row.category}</td>
                          <td className="p-2 text-right font-medium">Rp {row.regular.toLocaleString('id-ID')}</td>
                          <td className="p-2 text-right font-bold text-amber-700 dark:text-amber-400 bg-amber-50/30">
                            {row.gold > 0 ? `Rp ${row.gold.toLocaleString('id-ID')}` : '-'}
                          </td>
                          <td className="p-2 text-right font-bold text-purple-700 dark:text-purple-400 bg-purple-50/30">
                            {row.vip > 0 ? `Rp ${row.vip.toLocaleString('id-ID')}` : '-'}
                          </td>
                          <td className="p-2 text-center text-gray-600">{row.stock}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="mt-4 pt-3 border-t flex flex-col sm:flex-row gap-2">
            <Button 
              type="button" 
              variant="outline" 
              onClick={() => setImportModalData(null)}
              disabled={isBulkImporting}
              className="text-gray-600"
            >
              Simpan di Memori Saja
            </Button>
            <Button 
              type="button" 
              onClick={() => importModalData && handleBulkImportToDatabase(importModalData.rows)} 
              disabled={isBulkImporting}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex-1 sm:flex-none justify-center"
            >
              {isBulkImporting ? (
                <>
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" /> Menyinkronkan...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-2" /> Impor & Sinkronkan Semua ke Database Sekarang
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Sinkronisasi Harga Member untuk Data Eksisting */}
      <Dialog open={isSyncMemberModalOpen} onOpenChange={setIsSyncMemberModalOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-amber-500" />
              Sinkronisasi Harga Member (Gold & VIP)
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl text-sm text-amber-900 dark:text-amber-200">
              <p className="font-semibold mb-1">Status Harga Member di Database:</p>
              <div className="text-xs space-y-1">
                <div>• Total Produk: <span className="font-bold">{products.length}</span></div>
                <div>• Sudah punya Harga Gold: <span className="font-bold text-emerald-700">{products.filter((p: any) => Number(p.price_gold) > 0).length}</span></div>
                <div>• Sudah punya Harga VIP: <span className="font-bold text-emerald-700">{products.filter((p: any) => Number(p.price_vip) > 0).length}</span></div>
                <div>• Belum punya Harga Member: <span className="font-bold text-red-600">{products.filter((p: any) => !p.price_gold || Number(p.price_gold) === 0 || !p.price_vip || Number(p.price_vip) === 0).length}</span></div>
              </div>
            </div>

            <p className="text-xs text-gray-600 dark:text-gray-400">
              Pilih cara untuk mengisi harga member secara otomatis:
            </p>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  setIsSyncMemberModalOpen(false);
                  fileInputRef.current?.click();
                }}
                className="w-full p-3 border rounded-xl text-left hover:bg-slate-50 dark:hover:bg-[#1e2329] transition-all flex items-start gap-3"
              >
                <div className="p-2 bg-blue-100 dark:bg-blue-900/40 text-blue-700 rounded-lg shrink-0 mt-0.5">
                  <UploadCloud className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-bold text-sm text-gray-900 dark:text-gray-100">Upload File Excel Katalog</div>
                  <div className="text-xs text-gray-500 mt-0.5">
                    Impor kolom Harga Gold dan Harga VIP langsung dari file Excel Anda.
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={handleAutoGenerateMissingMemberPrices}
                disabled={isSyncingMemberPrices}
                className="w-full p-3 border border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 rounded-xl text-left hover:bg-amber-100/50 transition-all flex items-start gap-3"
              >
                <div className="p-2 bg-amber-200 dark:bg-amber-900/60 text-amber-800 rounded-lg shrink-0 mt-0.5">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-bold text-sm text-amber-900 dark:text-amber-200">
                    {isSyncingMemberPrices ? "Sedang Menghitung & Menyimpan..." : "Hitung Otomatis dari Harga Reguler"}
                  </div>
                  <div className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                    Otomatis atur diskon: Gold diskon 5% & VIP diskon 10% (dibulatkan ke kelipatan 500) untuk semua produk yang masih kosong.
                  </div>
                </div>
              </button>
            </div>
          </div>

          <DialogFooter className="mt-4 pt-2 border-t">
            <Button type="button" variant="outline" onClick={() => setIsSyncMemberModalOpen(false)}>
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Cek Barang Habis & Menipis di Web (Dikelompokkan per Tipe & Warna, Bukan Merek) */}
      <Dialog open={isStockCheckModalOpen} onOpenChange={setIsStockCheckModalOpen}>
        <DialogContent className="sm:max-w-[780px] max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-rose-600" />
              Cek Barang Habis &amp; Menipis (Per Tipe, Warna &amp; Ukuran)
            </DialogTitle>
          </DialogHeader>

          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setStockCheckModalTab("HABIS_DAN_MENIPIS")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                  stockCheckModalTab === "HABIS_DAN_MENIPIS"
                    ? "bg-rose-600 text-white border-rose-600"
                    : "bg-white dark:bg-[#13151a] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                }`}
              >
                Habis &amp; Menipis ({stockCounts.habis + stockCounts.menipis})
              </button>
              <button
                type="button"
                onClick={() => setStockCheckModalTab("HABIS")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                  stockCheckModalTab === "HABIS"
                    ? "bg-red-700 text-white border-red-700"
                    : "bg-white dark:bg-[#13151a] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                }`}
              >
                Hanya Stok Habis / 0 ({stockCounts.habis})
              </button>
              <button
                type="button"
                onClick={() => setStockCheckModalTab("PERLU_WARNA")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                  stockCheckModalTab === "PERLU_WARNA"
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-white dark:bg-[#13151a] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                }`}
              >
                Belum Ada Warna/Ukuran ({stockCounts.needsVariant})
              </button>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                const txt = buildStockOutChecklistText(
                  products as any[],
                  stockCheckModalTab === "HABIS" ? "HABIS" : "HABIS_DAN_MENIPIS"
                );
                try {
                  await navigator.clipboard.writeText(txt);
                  showToast("Checklist barang habis & menipis disalin untuk WA!");
                } catch {
                  showToast("Checklist siap.");
                }
              }}
              className="text-xs font-bold h-8"
            >
              <Copy className="h-3.5 w-3.5 mr-1.5 text-rose-600" /> Salin Checklist WA
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2 py-2 pr-1">
            {(() => {
              const items = (products as any[]).filter((p) => {
                const st = Number(p.stock_global || 0);
                const min = p.min_stock != null ? Number(p.min_stock) : 5;
                if (stockCheckModalTab === "HABIS") return st <= 0;
                if (stockCheckModalTab === "PERLU_WARNA") return productNeedsVariantSpec(p);
                return st <= min;
              });

              if (items.length === 0) {
                return (
                  <div className="text-center py-12 text-sm text-gray-500">
                    Tidak ada item pada daftar ini.
                  </div>
                );
              }

              return items.map((p: any) => {
                const st = Number(p.stock_global || 0);
                const min = p.min_stock != null ? Number(p.min_stock) : 5;
                const needsColor = productNeedsVariantSpec(p);
                return (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-gray-200 dark:border-gray-800 bg-slate-50/70 dark:bg-[#1a1f26]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-bold text-gray-500">{p.product_code}</span>
                        <span className="font-bold text-xs text-gray-900 dark:text-gray-100">{p.name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-gray-200/70 dark:bg-gray-800 text-[10px] font-semibold text-gray-700 dark:text-gray-300">
                          {p.type || p.categories?.name || "Umum"}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                        {p.color ? (
                          <span className="px-1.5 py-0.5 rounded bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 font-semibold border border-pink-200 dark:border-pink-800">
                            Warna: {p.color}
                          </span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-300 font-semibold">
                            • Warna belum dipecah
                          </span>
                        )}
                        {p.sku && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                            Ukuran/Minus: {p.sku}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          st <= 0
                            ? "bg-rose-100 text-rose-700"
                            : st <= min
                            ? "bg-amber-100 text-amber-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {st <= 0 ? "HABIS (0)" : `Sisa ${st}/${min}`}
                      </span>
                      {needsColor && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsStockCheckModalOpen(false);
                            handleOpenSplitVariantModal(p);
                          }}
                          className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white"
                        >
                          + Pecah Warna
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsStockCheckModalOpen(false);
                          setAdjustProduct(p);
                          setAdjustQty("");
                          setAdjustNote("Restock barang habis");
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 hover:bg-amber-200 text-amber-800"
                      >
                        + Stok
                      </button>
                    </div>
                  </div>
                );
              });
            })()}
          </div>

          <DialogFooter className="pt-2 border-t">
            <Button type="button" variant="outline" onClick={() => setIsStockCheckModalOpen(false)}>
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-6 right-6 z-[100] bg-emerald-600 text-white px-4 py-3 rounded-xl shadow-xl flex items-center gap-2.5 text-sm font-bold animate-in fade-in slide-in-from-top-3 duration-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
