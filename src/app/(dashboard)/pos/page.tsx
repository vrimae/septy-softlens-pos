"use client";

import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Search, ShoppingCart, Trash2, CheckCircle2, Plus, DollarSign, UserPlus, Printer, X, Zap, Download, Sparkles, TrendingUp, UserCheck, Heart, Award, History, Clock, ShoppingBag, Eye, User, ScanBarcode, Camera, Type } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { salesService, cashflowService, customersService } from "@/lib/services";
import { useAuth } from "@/components/providers/auth-provider";
import { scopeBranch, friendlyError, unwrap, withBranch, getActiveBranchId, getActiveProfileId, notifyErpDataChanged, fetchAllPages } from "@/lib/supabase/db";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import useSWR, { mutate as globalMutate } from "swr";
import { QRCodeSVG } from "qrcode.react";
import Barcode from "react-barcode";
import { buildDynamicQris } from "@/lib/qris";
import { buildReceiptHtml, printReceipt, printReceiptSmartUsb, printReceiptViaBluetooth, ReceiptData, PaperWidth } from "@/lib/receipt";
import { ReceiptTextPreview } from "@/components/receipt-text-preview";
import { getEffectiveUnitPrice, calculateCartSummary } from "@/lib/pricing";
import { findAllMatchingProducts, formatBarcodeRenderValue, normalizeScanCode } from "@/lib/barcode";
import { groupProductsForPosCatalog, PosProductGroup } from "@/lib/pos-variants";

type Product = {
  id: string;
  product_code: string;
  barcode?: string | null;
  name: string;
  type?: string | null;
  color?: string | null;
  price_regular: number;
  price_gold?: number | null;
  price_vip?: number | null;
  stock_global: number;
  category_id?: string | null;
  sku?: string | null;
};

type CartItem = Product & {
  qty: number;
};

type Customer = {
  id: string;
  name: string;
  phone: string;
  customer_level?: string | null;
  points?: number | null;
  total_spend?: number | null;
};

// Helper: Menghitung harga efektif berdasarkan level member pelanggan (REGULER, GOLD, VIP)
const getEffectivePrice = getEffectiveUnitPrice;

export default function PosPage() {
  const { activeProfile, activeBranch, role } = useAuth();
  const isOwner = role === 'owner' || activeProfile?.role?.toLowerCase() === 'owner';
  const checkoutKeyRef = useRef<string | null>(null);
  const scannerBufferRef = useRef<string>("");
  const lastKeyTimeRef = useRef<number>(0);
  const feedbackTimerRef = useRef<NodeJS.Timeout | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const [search, setSearch] = useState("");
  const [scanMode, setScanMode] = useState<"code" | "barcode">("code");
  const [codeDisplayMode, setCodeDisplayMode] = useState<"code" | "barcode">("code");
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [discount, setDiscount] = useState<number>(0);
  const [salesChannel, setSalesChannel] = useState<"Toko" | "WhatsApp" | "Marketplace">("Toko");
  const [scanFeedback, setScanFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  
  // Persist cart & scan display preferences to localStorage
  useEffect(() => {
    const savedCart = localStorage.getItem('septy_pos_cart');
    if (savedCart) {
      try {
        setCart(JSON.parse(savedCart));
      } catch (e) {
        console.error("Failed to parse saved cart");
      }
    }
    const savedScanMode = localStorage.getItem('septy_pos_scan_mode');
    if (savedScanMode === 'code' || savedScanMode === 'barcode') {
      setScanMode(savedScanMode);
    }
    const savedDisplayMode = localStorage.getItem('septy_pos_code_display');
    if (savedDisplayMode === 'code' || savedDisplayMode === 'barcode') {
      setCodeDisplayMode(savedDisplayMode);
    }
  }, []);

  const handleScanModeChange = (mode: "code" | "barcode") => {
    setScanMode(mode);
    localStorage.setItem('septy_pos_scan_mode', mode);
    if (mode === "barcode") {
      setTimeout(() => scanInputRef.current?.focus(), 40);
    }
  };

  const handleCodeDisplayChange = (mode: "code" | "barcode") => {
    setCodeDisplayMode(mode);
    localStorage.setItem('septy_pos_code_display', mode);
  };

  useEffect(() => {
    localStorage.setItem('septy_pos_cart', JSON.stringify(cart));
    checkoutKeyRef.current = null;
  }, [cart]);
  
  // Customer selection & Search States
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const [customerSearchQuery, setCustomerSearchQuery] = useState<string>("");
  const [isCustomerSearchOpen, setIsCustomerSearchOpen] = useState<boolean>(false);
  const [isCustomerDetailOpen, setIsCustomerDetailOpen] = useState<boolean>(false);
  const [customerDetailTab, setCustomerDetailTab] = useState<'history' | 'products' | 'points'>('history');
  const [newCustLevel, setNewCustLevel] = useState<string>("REGULER");
  
  // Payment states
  const [paymentMode, setPaymentMode] = useState<"TUNAI" | "QRIS" | "TRANSFER" | "SPLIT">("TUNAI");
  const [isQrisModalOpen, setIsQrisModalOpen] = useState<boolean>(false);
  const [qrisPayStatus, setQrisPayStatus] = useState<"waiting" | "success">("waiting");
  const [payTunai, setPayTunai] = useState<number>(0);
  const [payTransfer, setPayTransfer] = useState<number>(0);
  const [payQris, setPayQris] = useState<number>(0);
  const { data: storeInfo = {} as any } = useSWR("store_info_pos", async () => {
    const { data } = await supabase.from("store_settings").select("store_name, address, phone, receipt_footer, qris_raw_data").order("updated_at", { ascending: false }).limit(1).maybeSingle();
    return (data || {}) as any;
  });
  const qrisRaw: string = storeInfo.qris_raw_data || "";
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [paper, setPaper] = useState<PaperWidth>(58);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isBluetoothPrinting, setIsBluetoothPrinting] = useState(false);
  const [isSerialPrinting, setIsSerialPrinting] = useState(false);
  const [receiptViewMode, setReceiptViewMode] = useState<"html" | "text">("html");
  const [autoPrint, setAutoPrint] = useState(false);
  const [isKioskModalOpen, setIsKioskModalOpen] = useState(false);

  // Tombol upselling manual: dikontrol langsung oleh kasir (tidak otomatis aktif sendiri)
  const [isUpselling, setIsUpselling] = useState<boolean>(false);
  const [activeVariantGroup, setActiveVariantGroup] = useState<{
    group: PosProductGroup<Product>;
    replaceCartItemId?: string | null;
    titleHint?: string;
  } | null>(null);
  const [selectedVariantColor, setSelectedVariantColor] = useState<string>("ALL");
  const [selectedVariantMinusFilter, setSelectedVariantMinusFilter] = useState<string>("ALL");
  const totalItemQty = cart.reduce((acc, it) => acc + (it.qty || 1), 0);

  useEffect(() => {
    setAutoPrint(localStorage.getItem("septy_auto_print") === "true");
  }, []);

  const toggleAutoPrint = (val: boolean) => {
    setAutoPrint(val);
    localStorage.setItem("septy_auto_print", String(val));
  };

  const handlePrintReceipt = (customReceipt?: ReceiptData) => {
    const toPrint = customReceipt || receipt;
    if (isPrinting || !toPrint) return;
    setIsPrinting(true);
    printReceipt(toPrint, paper);
    setTimeout(() => setIsPrinting(false), 2000);
  };

  const handlePrintSerial = async (customReceipt?: ReceiptData) => {
    const toPrint = customReceipt || receipt;
    if (isSerialPrinting || !toPrint) return;
    setIsSerialPrinting(true);
    try {
      const res = await printReceiptSmartUsb(toPrint, paper);
      if (!res.success) {
        alert(res.message);
      }
    } catch (e: any) {
      alert(`Error USB Langsung: ${e.message}`);
    } finally {
      setIsSerialPrinting(false);
    }
  };

  const handlePrintBluetooth = async (customReceipt?: ReceiptData) => {
    const toPrint = customReceipt || receipt;
    if (isBluetoothPrinting || !toPrint) return;
    setIsBluetoothPrinting(true);
    try {
      const res = await printReceiptViaBluetooth(toPrint, paper);
      if (!res.success) {
        alert(res.message);
      }
    } catch (e: any) {
      alert(`Error Bluetooth: ${e.message}`);
    } finally {
      setIsBluetoothPrinting(false);
    }
  };

  const downloadKioskBat = () => {
    const posUrl = typeof window !== "undefined" ? `${window.location.origin}/pos` : "https://erp-ss.vrimae.com/pos";
    const batText = `@echo off\r\necho Membuka Septy POS dalam Mode Langsung Cetak (Kiosk Print)...\r\nstart chrome.exe --kiosk-printing ${posUrl}\r\nexit\r\n`;
    const blob = new Blob([batText], { type: "application/x-bat" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Buka-Kasir-Langsung-Cetak.bat";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    const saved = localStorage.getItem("septy_paper");
    if (saved === "80") setPaper(80);
    if (saved === "104") setPaper(104);
  }, []);

  const [isProcessing, setIsProcessing] = useState(false);

  // Modals
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseDesc, setExpenseDesc] = useState("");
  const [expenseRegisterId, setExpenseRegisterId] = useState("");
  const [isSavingExpense, setIsSavingExpense] = useState(false);

  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [newCustName, setNewCustName] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");

  const { data: cashRegisters = [], mutate: fetchCashRegisters } = useSWR('pos_cash_registers', async () => {
    const query = scopeBranch(
      supabase.from('cash_registers').select('id, name, balance, is_expense_fund, store_id, branch_id') as any
    ).eq('is_active', true).order('name');
    const { data } = await query;
    return (data || []) as { id: string; name: string; balance: number; is_expense_fund?: boolean; store_id?: string; branch_id?: string }[];
  });

  useEffect(() => {
    if (!expenseRegisterId && cashRegisters.length > 0) {
      const def = cashRegisters.find((r) => r.is_expense_fund) || cashRegisters[0];
      if (def) setExpenseRegisterId(def.id);
    }
  }, [cashRegisters, expenseRegisterId]);

  const { data: products = [], mutate: fetchProducts } = useSWR('pos_products', async () => {
    return await fetchAllPages<Product>((from, to) =>
      scopeBranch(
        supabase.from('products').select('*').is('deleted_at', null) as any
      )
        .order('name')
        .range(from, to) as any
    );
  });

  const { data: customers = [], mutate: fetchCustomers } = useSWR('pos_customers', async () => {
    const { data } = await scopeBranch(
      supabase.from('customers').select('*').is('deleted_at', null)
    ).order('name');
    return data as Customer[] || [];
  });

  const currentCustomer = (customers || []).find((c: any) => c.id === selectedCustomerId);

  // Ambil data transaksi riil pelanggan untuk menampilkan riwayat, produk pernah dibeli, produk favorit, & histori poin
  const { data: customerSales = [], isValidating: loadingHistory } = useSWR(
    selectedCustomerId ? `pos_cust_sales_${selectedCustomerId}` : null,
    async () => {
      const { data, error } = await supabase
        .from('sales')
        .select(`
          id,
          invoice_number,
          receipt_number,
          created_at,
          total_amount,
          status,
          payment_method,
          sale_items (
            id,
            qty,
            price_at_sale,
            products (
              id,
              name,
              product_code
            )
          )
        `)
        .eq('customer_id', selectedCustomerId)
        .order('created_at', { ascending: false });
      if (error) {
        console.warn("Fetch customer sales error:", error);
        return [];
      }
      return data || [];
    }
  );

  // Metrik Analitik Pelanggan
  const calculatedSpend = customerSales.reduce((acc: number, s: any) => acc + Number(s.total_amount || 0), 0);
  const totalCustomerSpend = Math.max(calculatedSpend, Number(currentCustomer?.total_spend || 0));
  const customerTrxCount = customerSales.length;
  const lastCustomerTrx = customerSales.length > 0 && customerSales[0].created_at
    ? new Date(customerSales[0].created_at).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : "Belum ada transaksi";

  // Agregasi Produk Pernah Dibeli & Penentuan Produk Favorit
  const customerProductMap: Record<string, { name: string; code: string; totalQty: number; lastBought: string }> = {};
  for (const sale of customerSales as any[]) {
    for (const it of (sale.sale_items || []) as any[]) {
      const prod = Array.isArray(it.products) ? it.products[0] : it.products;
      const pName = prod?.name || "Produk Softlens";
      const pCode = prod?.product_code || "";
      if (!customerProductMap[pName]) {
        customerProductMap[pName] = { name: pName, code: pCode, totalQty: 0, lastBought: sale.created_at };
      }
      customerProductMap[pName].totalQty += (Number(it.qty) || 1);
    }
  }
  const productsEverBought = Object.values(customerProductMap).sort((a, b) => b.totalQty - a.totalQty);
  const favoriteProduct = productsEverBought.length > 0 ? productsEverBought[0] : null;

  // Total Poin & Riwayat Poin
  const totalCustomerPoints = currentCustomer?.points ?? 0;
  const customerPointsHistory = customerSales.map((s: any) => ({
    id: s.id,
    invoice: s.receipt_number || s.invoice_number,
    date: s.created_at,
    total: Number(s.total_amount || 0),
    earnedPoints: Math.floor(Number(s.total_amount || 0) / 10000)
  }));

  const { data: categories = [] } = useSWR('pos_categories', async () => {
    const { data } = await supabase.from('categories').select('id, name').is('deleted_at', null).order('name');
    return (data || []) as { id: string; name: string }[];
  });

  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");

  // Sound feedback for scanner and POS actions
  const playBeepSound = (success = true) => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (success) {
        osc.type = "sine";
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1200, ctx.currentTime + 0.08);
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.12);
      } else {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(220, ctx.currentTime);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.25);
      }
    } catch {
      // Audio might be blocked until user gesture, safely ignore
    }
  };

  const showFeedback = (type: 'success' | 'error', text: string) => {
    setScanFeedback({ type, text });
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setScanFeedback(null);
    }, 3000);
  };

  const addToCart = (product: Product) => {
    setCart(prev => {
      const existing = prev.find(item => item.id === product.id);
      const priceInfo = getEffectivePrice(product, currentCustomer?.customer_level);
      const priceLabel = priceInfo.isMemberPrice ? ` (Harga Member ${priceInfo.level}: Rp ${priceInfo.price.toLocaleString('id-ID')})` : '';

      if (existing) {
        if (existing.qty >= product.stock_global) {
          playBeepSound(false);
          showFeedback('error', `Stok "${product.name}" tidak mencukupi! (Sisa: ${product.stock_global})`);
          return prev;
        }
        playBeepSound(true);
        showFeedback('success', `+1 ${product.name}${priceLabel} (Total di keranjang: ${existing.qty + 1})`);
        return prev.map(item => item.id === product.id ? { ...item, qty: item.qty + 1 } : item);
      }
      if (product.stock_global <= 0) {
        playBeepSound(false);
        showFeedback('error', `Stok "${product.name}" habis!`);
        return prev;
      }
      playBeepSound(true);
      showFeedback('success', `✓ "${product.name}"${priceLabel} berhasil ditambahkan ke keranjang`);
      return [...prev, { ...product, qty: 1 }];
    });
  };

  const removeFromCart = (id: string) => {
    setCart(prev => prev.filter(item => item.id !== id));
  };

  const updateQty = (id: string, newQty: number) => {
    if (newQty < 1) return removeFromCart(id);
    const product = products.find(p => p.id === id);
    if (product && newQty > product.stock_global) {
      playBeepSound(false);
      showFeedback('error', `Stok tidak mencukupi! (Maks: ${product.stock_global})`);
      return;
    }
    setCart(prev => prev.map(item => item.id === id ? { ...item, qty: newQty } : item));
  };

  const findProductsByBarcode = (scannedCode: string): Product[] => {
    return findAllMatchingProducts(products, scannedCode);
  };

  const openVariantPicker = (
    group: PosProductGroup<Product>,
    replaceCartItemId: string | null = null,
    titleHint: string = ""
  ) => {
    setSelectedVariantColor("ALL");
    setSelectedVariantMinusFilter("ALL");
    setActiveVariantGroup({ group, replaceCartItemId, titleHint });
  };

  const replaceCartItemWithVariant = (oldItemId: string, nextVariant: Product) => {
    if (nextVariant.stock_global <= 0) {
      playBeepSound(false);
      showFeedback('error', `Stok "${nextVariant.name}" habis!`);
      return;
    }
    setCart((prev) => {
      const oldItem = prev.find((item) => item.id === oldItemId);
      const oldQty = oldItem?.qty || 1;
      if (oldItemId === nextVariant.id) return prev;
      const withoutOld = prev.filter((item) => item.id !== oldItemId);
      const existingNext = withoutOld.find((item) => item.id === nextVariant.id);
      if (existingNext) {
        const mergedQty = Math.min(nextVariant.stock_global, existingNext.qty + oldQty);
        return withoutOld.map((item) =>
          item.id === nextVariant.id ? { ...item, qty: mergedQty } : item
        );
      }
      const nextQty = Math.min(nextVariant.stock_global, oldQty);
      return [...withoutOld, { ...nextVariant, qty: nextQty }];
    });
    playBeepSound(true);
    showFeedback('success', `✓ Varian dipilih: "${nextVariant.name}"`);
  };

  const findCustomerByBarcode = (scannedCode: string): Customer | undefined => {
    const code = normalizeScanCode(scannedCode).toLowerCase();
    if (!code || code.length < 2) return undefined;
    const cleanDigits = code.replace(/[^0-9]/g, '');

    return (customers || []).find((c: any) => {
      if (c.id && c.id.toLowerCase() === code) return true;
      if (c.phone) {
        const cPhoneClean = c.phone.replace(/[^0-9]/g, '');
        if (cPhoneClean && cleanDigits && (cPhoneClean === cleanDigits || cPhoneClean.endsWith(cleanDigits) || cleanDigits.endsWith(cPhoneClean))) {
          return true;
        }
      }
      if (c.name && c.name.trim().toLowerCase() === code) return true;
      return false;
    });
  };

  const processBarcode = (code: string) => {
    const trimmed = normalizeScanCode(code);
    if (!trimmed) return;

    // 1. Prioritas Scanner: Cek apakah barcode yang discan adalah kartu/identitas member pelanggan
    const matchedCustomer = findCustomerByBarcode(trimmed);
    if (matchedCustomer) {
      setSelectedCustomerId(matchedCustomer.id);
      playBeepSound(true);
      const level = matchedCustomer.customer_level || "REGULER";
      showFeedback('success', `✓ Member Terdeteksi: ${matchedCustomer.name} (${level}) - Harga Member Aktif!`);
      return;
    }

    // 2. Cek produk barang di katalog (dukung 1 barcode untuk banyak varian/minus)
    const matches = findProductsByBarcode(trimmed);
    if (matches.length === 1) {
      addToCart(matches[0]);
    } else if (matches.length > 1) {
      playBeepSound(true);
      const matchedGroups = groupProductsForPosCatalog(matches);
      const group =
        matchedGroups.length === 1
          ? matchedGroups[0]
          : groupProductsForPosCatalog(
              matches.map((m) => ({ ...m, barcode: trimmed }))
            )[0];
      if (group) {
        openVariantPicker(group, null, trimmed);
      }
    } else {
      playBeepSound(false);
      showFeedback('error', `Produk / Member dengan kode "${trimmed}" tidak ditemukan.`);
    }
  };

  const processBarcodeRef = useRef(processBarcode);
  processBarcodeRef.current = processBarcode;

  const handleScanInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const isScanSubmitKey = e.key === "Enter" || (scanMode === "barcode" && e.key === "Tab");
    if (!isScanSubmitKey) return;

    const currentVal = normalizeScanCode(search);
    if (!currentVal) return;

    const hasMatch = Boolean(findCustomerByBarcode(currentVal) || findProductsByBarcode(currentVal).length > 0);
    if (scanMode === "barcode" || (e.key === "Enter" && hasMatch)) {
      e.preventDefault();
      e.stopPropagation();
      scannerBufferRef.current = "";
      setSearch("");
      processBarcode(currentVal);
    }
  };

  // Global barcode scanner listener: captures automatic scans from connected USB/Bluetooth scanners
  // anywhere on the POS page completely automatically without needing any input field!
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Do not intercept modifier keys
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Escape'].includes(e.key)) {
        return;
      }

      // Do not intercept if modal is open
      if (isExpenseModalOpen || isCustomerModalOpen || isCameraScannerOpen || !!receipt || !!activeVariantGroup) {
        return;
      }

      const activeEl = document.activeElement;
      if (activeEl === scanInputRef.current) {
        // Dedicated POS scan/search box handles Enter/Tab cleanly via handleScanInputKeyDown regardless of scanner speed
        return;
      }

      const isInput = activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;

      const now = Date.now();
      const elapsed = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      // Toleransi jeda lebih longgar agar scanner Bluetooth/USB yang agak lambat tetap terbaca utuh
      const maxInterval = isInput ? 140 : 320;
      if (elapsed > maxInterval) {
        scannerBufferRef.current = "";
      }

      if (e.key === "Enter" || (e.key === "Tab" && scannerBufferRef.current.trim().length >= 3)) {
        const buffer = normalizeScanCode(scannerBufferRef.current);

        // If buffer has collected a barcode (>= 2 chars)
        if (buffer.length >= 2) {
          e.preventDefault();
          e.stopPropagation();
          scannerBufferRef.current = "";

          // If scanner typed into another input, revert that text
          if (isInput && activeEl) {
            const inputEl = activeEl as HTMLInputElement;
            if (inputEl.value && inputEl.value.endsWith(buffer)) {
              inputEl.value = inputEl.value.slice(0, -buffer.length);
            }
          }

          processBarcodeRef.current(buffer);
          return;
        }

        scannerBufferRef.current = "";
        return;
      }

      if (e.key === "Tab") return;

      // Buffer single printable characters
      if (e.key.length === 1) {
        scannerBufferRef.current += e.key;
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown, true);
    };
  }, [isExpenseModalOpen, isCustomerModalOpen, isCameraScannerOpen, receipt]);

  // Camera barcode/QR scanner lifecycle when camera modal is open
  useEffect(() => {
    if (!isCameraScannerOpen) {
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((t) => t.stop());
        cameraStreamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;
    setCameraError(null);

    const startCameraScan = async () => {
      const DetectorCtor = (window as any).BarcodeDetector;
      if (!DetectorCtor) {
        setCameraError("Browser ini belum mendukung scan kamera otomatis (BarcodeDetector). Gunakan scanner USB/Bluetooth atau ketik kode lalu tekan Enter.");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Kamera tidak tersedia atau akses HTTPS ditolak browser.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        cameraStreamRef.current = stream;
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream;
          await cameraVideoRef.current.play();
        }
        const detector = new DetectorCtor({
          formats: ["ean_13", "ean_8", "code_128", "code_39", "upc_a", "upc_e", "qr_code"],
        });
        const tick = async () => {
          if (cancelled) return;
          try {
            if (cameraVideoRef.current && cameraVideoRef.current.readyState >= 2) {
              const codes = await detector.detect(cameraVideoRef.current);
              if (codes && codes.length > 0 && codes[0]?.rawValue) {
                const scanned = normalizeScanCode(codes[0].rawValue);
                if (scanned) {
                  setIsCameraScannerOpen(false);
                  processBarcodeRef.current(scanned);
                  return;
                }
              }
            }
          } catch {}
          if (!cancelled) {
            timerId = window.setTimeout(tick, 220);
          }
        };
        timerId = window.setTimeout(tick, 300);
      } catch (err: any) {
        setCameraError(`Gagal membuka kamera: ${err?.message || "Izin kamera ditolak"}`);
      }
    };

    startCameraScan();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((t) => t.stop());
        cameraStreamRef.current = null;
      }
    };
  }, [isCameraScannerOpen]);

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) return;
    try {
      const data = await customersService.createCustomer({
        name: newCustName.trim(),
        phone: newCustPhone.trim() || "-",
        customer_level: newCustLevel,
      });

      if (data?.id) {
        setSelectedCustomerId(data.id);
      }
      setIsCustomerModalOpen(false);
      setNewCustName("");
      setNewCustPhone("");
      setNewCustLevel("REGULER");
      fetchCustomers();
    } catch (err: any) {
      alert(`Gagal menambahkan pelanggan: ${err.message || 'Terjadi kesalahan'}`);
    }
  };

  const handleRecordExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expenseAmount || !expenseDesc.trim() || isSavingExpense) return;
    const amt = parseFloat(expenseAmount) || 0;
    if (amt <= 0) {
      alert("Nominal pengeluaran harus lebih dari 0.");
      return;
    }

    setIsSavingExpense(true);
    try {
      const branchId = activeBranch?.id || getActiveBranchId();
      const profileId = activeProfile?.id || getActiveProfileId();

      // Tentukan kantong kas target (prioritas: pilihan kasir -> kas pengeluaran kasir -> kas aktif pertama)
      let targetRegId =
        expenseRegisterId ||
        cashRegisters.find((r) => r.is_expense_fund)?.id ||
        cashRegisters[0]?.id ||
        null;

      if (!targetRegId) {
        const { data: fallbackRegs } = await scopeBranch(
          supabase.from("cash_registers").select("id, is_expense_fund") as any
        ).eq("is_active", true);
        const picked = (fallbackRegs || []).find((r: any) => r.is_expense_fund) || (fallbackRegs || [])[0];
        targetRegId = picked?.id || null;
      }

      if (!targetRegId) {
        alert("Belum ada kantong kas aktif. Silakan buat kantong kas terlebih dahulu di menu Buku Kas.");
        return;
      }

      let success = false;
      let lastError: any = null;

      // 1. Catat langsung ke Buku Kas via RPC record_cash_flow (tanpa perlu approval Owner)
      try {
        const res = await supabase.rpc("record_cash_flow", {
          p_payload: {
            branch_id: branchId || undefined,
            cash_register_id: targetRegId,
            flow_type: "OUT",
            category: "PENGELUARAN KASIR",
            amount: amt,
            description: expenseDesc.trim(),
            created_by: profileId || undefined,
          },
        });
        if (!res.error) {
          success = true;
        } else {
          lastError = res.error;
        }
      } catch (rpcErr) {
        lastError = rpcErr;
      }

      // 2. Fallback langsung jika RPC error (kecuali error saldo tidak cukup)
      if (!success) {
        if (lastError?.message && /SALDO_TIDAK_CUKUP/i.test(lastError.message)) {
          throw lastError;
        }
        const { data: reg, error: regErr } = await supabase
          .from("cash_registers")
          .select("id, name, balance, store_id, branch_id")
          .eq("id", targetRegId)
          .single();

        if (regErr || !reg) {
          throw new Error(lastError ? friendlyError(lastError) : "Kantong kas tidak ditemukan.");
        }

        const currentBalance = Number(reg.balance) || 0;
        if (currentBalance < amt) {
          throw new Error(
            `Saldo kas saat ini (Rp ${currentBalance.toLocaleString("id-ID")}) tidak cukup untuk pengeluaran Rp ${amt.toLocaleString("id-ID")}.`
          );
        }

        const { error: updErr } = await supabase
          .from("cash_registers")
          .update({ balance: currentBalance - amt })
          .eq("id", targetRegId);
        if (updErr) throw updErr;

        const flowInsert: any = {
          cash_register_id: targetRegId,
          flow_type: "OUT",
          category: "PENGELUARAN KASIR",
          amount: amt,
          description: expenseDesc.trim(),
          created_by: profileId || null,
        };
        if (branchId || reg.branch_id) flowInsert.branch_id = branchId || reg.branch_id;
        if (reg.store_id) flowInsert.store_id = reg.store_id;

        const { error: insErr } = await supabase.from("cash_flows").insert(flowInsert);
        if (insErr) throw insErr;
      }

      await fetchCashRegisters();
      notifyErpDataChanged('cashflow');
      const targetName = cashRegisters.find((r) => r.id === targetRegId)?.name;
      alert(
        `Pengeluaran sebesar Rp ${amt.toLocaleString("id-ID")} berhasil langsung dicatat ke Buku Kas${targetName ? ` (${targetName})` : ""}!`
      );
      setIsExpenseModalOpen(false);
      setExpenseAmount("");
      setExpenseDesc("");
    } catch (err: any) {
      alert(`Gagal mencatat pengeluaran: ${friendlyError(err)}`);
    } finally {
      setIsSavingExpense(false);
    }
  };

  // Perhitungan ringkasan keranjang konsisten (Subtotal Reguler - Potongan Member - Diskon Manual = Total Akhir)
  const cartSummary = calculateCartSummary(cart, currentCustomer?.customer_level, discount, {
    hasCustomerSelected: Boolean(selectedCustomerId),
    manualUpsellingFlag: isUpselling,
  });
  const subtotalRegular = cartSummary.subtotalRegular;
  const subtotal = cartSummary.subtotalEffective;
  const totalMemberSavings = cartSummary.memberSavings;
  const effectiveManualDiscount = cartSummary.manualDiscount;
  const totalAkhir = cartSummary.totalAkhir;
  const totalBayar = payTunai + payTransfer + payQris;
  const dynamicQris = qrisRaw && (payQris > 0 || (paymentMode === "QRIS" && totalAkhir > 0))
    ? buildDynamicQris(qrisRaw, payQris > 0 ? payQris : totalAkhir)
    : null;

  // Sinkronkan nominal otomatis ketika metode QRIS / Transfer dipilih atau totalAkhir berubah
  useEffect(() => {
    if (paymentMode === "QRIS") {
      setPayQris(totalAkhir);
      setPayTunai(0);
      setPayTransfer(0);
    } else if (paymentMode === "TRANSFER") {
      setPayTransfer(totalAkhir);
      setPayTunai(0);
      setPayQris(0);
    }
  }, [paymentMode, totalAkhir]);

  const selectPaymentMode = (mode: "TUNAI" | "QRIS" | "TRANSFER" | "SPLIT") => {
    setPaymentMode(mode);
    if (mode === "TUNAI") {
      setPayTransfer(0);
      setPayQris(0);
    } else if (mode === "QRIS") {
      setPayTunai(0);
      setPayTransfer(0);
      setPayQris(totalAkhir);
    } else if (mode === "TRANSFER") {
      setPayTunai(0);
      setPayQris(0);
      setPayTransfer(totalAkhir);
    }
  };

  const handleCheckout = async (overridePayments?: { payment_method: 'TUNAI' | 'TRANSFER' | 'QRIS'; amount: number }[]) => {
    if (cart.length === 0) return alert("Keranjang kosong!");
    const usedPaid = overridePayments
      ? overridePayments.reduce((acc, p) => acc + p.amount, 0)
      : totalBayar;
    if (usedPaid < totalAkhir) return alert("Pembayaran kurang!");
    
    setIsProcessing(true);
    try {
      const payments = overridePayments || [];
      if (!overridePayments) {
        if (payTunai > 0) payments.push({ payment_method: 'TUNAI' as const, amount: payTunai });
        if (payTransfer > 0) payments.push({ payment_method: 'TRANSFER' as const, amount: payTransfer });
        if (payQris > 0) payments.push({ payment_method: 'QRIS' as const, amount: payQris });
      }

      // One key per cart: retrying after a timeout returns the same invoice instead of a duplicate sale.
      if (!checkoutKeyRef.current) {
        checkoutKeyRef.current = `POS-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      }

      const upsellingNote = isUpselling ? "[UPSELLING]" : "";
      const payload = {
        branch_id: activeBranch?.id,
        customer_id: selectedCustomerId || null,
        cashier_id: activeProfile?.id || null,
        sales_channel: salesChannel,
        discount_amount: effectiveManualDiscount,
        notes: upsellingNote || undefined,
        idempotency_key: checkoutKeyRef.current,
        items: cart.map(item => {
          const eff = getEffectiveUnitPrice(item, currentCustomer?.customer_level);
          return {
            variant_id: item.id,
            qty: item.qty,
            price_at_sale: eff.price
          };
        }),
        payments,
      };

      const result = await salesService.createSale(payload) as any;
      checkoutKeyRef.current = null;

      if (isUpselling && result.sale_id) {
        try {
          await supabase.from("sales").update({ notes: "[UPSELLING]" }).eq("id", result.sale_id);
        } catch (e) {
          console.warn("Update upselling notes error:", e);
        }
      }

      // Siapkan data struk lengkap & tampilkan dialog cetak
      const custName = customers.find((c: any) => c.id === selectedCustomerId)?.name || "Umum";
      const custLevel = (currentCustomer?.customer_level || "REGULER").toUpperCase();
      const payLabels = payments.map((p) => ({
        label: p.payment_method === 'TUNAI' ? 'Tunai' : p.payment_method === 'TRANSFER' ? 'Transfer' : 'QRIS',
        amount: p.amount,
      }));

      const realTotal = Number(result.total_amount ?? totalAkhir);
      const calculatedChange = Math.max(0, usedPaid - realTotal);
      const finalChange = calculatedChange > 0 ? calculatedChange : Number(result.change_amount || 0);
      const pointsEarned = Number(result.points_earned ?? cartSummary.pointsEarned);

      const newReceipt: ReceiptData = {
        storeName: storeInfo.store_name || "Septy Softlens",
        address: storeInfo.address || "",
        phone: storeInfo.phone || "",
        footer: storeInfo.receipt_footer || "",
        branchName: activeBranch?.name || "Pusat",
        cashier: activeProfile?.full_name || "Kasir",
        customer: custName || "Umum",
        customerLevel: custLevel,
        invoice: String(result.invoice_number),
        date: new Date().toLocaleString("id-ID"),
        items: cart.map((i) => {
          const eff = getEffectiveUnitPrice(i, currentCustomer?.customer_level);
          return {
            name: i.name,
            qty: i.qty,
            price: eff.price,
            regularPrice: eff.regularPrice,
          };
        }),
        subtotal: subtotalRegular,
        memberDiscount: totalMemberSavings,
        discount: effectiveManualDiscount,
        total: realTotal,
        paymentMethodLabel: payLabels.map((p) => p.label).join(" + "),
        payments: payLabels,
        amountPaid: usedPaid,
        change: finalChange,
        pointsEarned,
      };

      setReceipt(newReceipt);

      // Jika Auto-Print aktif, otomatis langsung cetak struk tanpa perlu tekan tombol lagi
      if (localStorage.getItem("septy_auto_print") === "true") {
        setTimeout(() => {
          handlePrintReceipt(newReceipt);
        }, 250);
      }

      setCart([]);
      setDiscount(0);
      setPayTunai(0);
      setPayTransfer(0);
      setPayQris(0);
      setPaymentMode("TUNAI");
      setSelectedCustomerId("");
      setIsUpselling(false);
      setIsQrisModalOpen(false);
      await fetchProducts();
      await globalMutate('products_list');
      await globalMutate('sales_history');
      notifyErpDataChanged('sales');

    } catch (err: any) {
      console.error(err);
      alert(`Gagal memproses transaksi: ${friendlyError(err)}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const filteredProducts = products.filter(p => {
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || 
      p.name.toLowerCase().includes(q) || 
      p.product_code.toLowerCase().includes(q) ||
      (p.barcode || "").toLowerCase().includes(q) ||
      (p.type || "").toLowerCase().includes(q) ||
      (p.color || "").toLowerCase().includes(q) ||
      (p.sku || "").toLowerCase().includes(q);
    const matchesCategory = selectedCategory === "ALL" || p.category_id === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  const allProductGroups = groupProductsForPosCatalog(products);
  const groupedCatalog = groupProductsForPosCatalog(filteredProducts);

  return (
    <div className="flex flex-col md:flex-row gap-4 max-w-full pb-10">
      {/* Left Area (Product List) */}
      <div className="flex-1 min-w-0 space-y-4">
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-gray-900 dark:text-gray-100 tracking-normal">Mesin Kasir (POS)</h1>
            <p className="text-gray-500 dark:text-gray-400 text-xs sm:text-sm mt-0.5">Klik produk untuk menambah ke keranjang.</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button 
              onClick={() => setIsExpenseModalOpen(true)}
              variant="outline" 
              className="text-red-500 border-red-200 hover:bg-red-50 hover:text-red-600 font-bold rounded-xl whitespace-nowrap text-xs sm:text-sm h-10 px-3 sm:px-4"
            >
              + Catat Pengeluaran
            </Button>
          </div>
        </div>

        {/* Notifikasi feedback hasil scan barcode */}
        {scanFeedback && (
          <div 
            className={`p-3 rounded-xl text-sm font-semibold flex items-center justify-between transition-all duration-300 shadow-sm ${
              scanFeedback.type === 'success' 
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800' 
                : 'bg-red-50 text-red-800 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {scanFeedback.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              ) : (
                <span className="text-red-500 font-bold shrink-0">⚠️</span>
              )}
              <span>{scanFeedback.text}</span>
            </div>
            <button 
              type="button"
              onClick={() => setScanFeedback(null)} 
              className="text-xs opacity-60 hover:opacity-100 px-2 py-0.5 rounded hover:bg-black/5 dark:hover:bg-white/5"
            >
              ✕
            </button>
          </div>
        )}

        {/* Search & Scan Mode Bar */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Pilihan Mode Input: Kode Biasa vs Scan Barcode */}
            <div className="inline-flex items-center bg-gray-100 dark:bg-[#1a1d24] p-1 rounded-xl border border-gray-200 dark:border-gray-800">
              <button
                type="button"
                onClick={() => handleScanModeChange("code")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  scanMode === "code"
                    ? "bg-white dark:bg-[#13151a] text-slate-900 dark:text-white shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                }`}
              >
                <Type className="h-3.5 w-3.5" />
                Kode / Cari Biasa
              </button>
              <button
                type="button"
                onClick={() => handleScanModeChange("barcode")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  scanMode === "barcode"
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                }`}
              >
                <ScanBarcode className="h-3.5 w-3.5" />
                Scan Barcode
              </button>
            </div>

            <div className="flex items-center gap-2">
              {/* Pilihan Tampilan Kode di Kartu Produk: Kode Teks vs Barcode */}
              <div className="inline-flex items-center bg-gray-100 dark:bg-[#1a1d24] p-1 rounded-xl border border-gray-200 dark:border-gray-800">
                <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 px-2 hidden sm:inline">Tampil:</span>
                <button
                  type="button"
                  onClick={() => handleCodeDisplayChange("code")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    codeDisplayMode === "code"
                      ? "bg-white dark:bg-[#13151a] text-slate-900 dark:text-white shadow-xs"
                      : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                  }`}
                >
                  Kode
                </button>
                <button
                  type="button"
                  onClick={() => handleCodeDisplayChange("barcode")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                    codeDisplayMode === "barcode"
                      ? "bg-white dark:bg-[#13151a] text-blue-600 dark:text-blue-400 shadow-xs"
                      : "text-gray-500 dark:text-gray-400 hover:text-gray-800"
                  }`}
                >
                  Barcode
                </button>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsCameraScannerOpen(true)}
                className="h-8 px-2.5 rounded-xl text-xs font-bold border-gray-200 dark:border-gray-800 gap-1.5"
                title="Scan barcode atau QR produk lewat kamera"
              >
                <Camera className="h-3.5 w-3.5 text-blue-600" />
                <span className="hidden sm:inline">Kamera</span>
              </Button>
            </div>
          </div>

          <div className="relative">
            {scanMode === "barcode" ? (
              <ScanBarcode className="absolute left-3.5 top-3 h-4 w-4 text-blue-600" />
            ) : (
              <Search className="absolute left-3.5 top-3 h-4 w-4 text-gray-400" />
            )}
            <input 
              ref={scanInputRef}
              type="text" 
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={handleScanInputKeyDown}
              autoFocus={scanMode === "barcode"}
              placeholder={
                scanMode === "barcode"
                  ? "Siap scan barcode USB/Bluetooth atau ketik kode lalu tekan Enter..."
                  : "Cari nama atau kode produk (tekan Enter jika kode cocok)..."
              }
              className={`w-full pl-10 pr-24 py-2.5 bg-white dark:bg-[#13151a] border rounded-xl text-sm focus:outline-none shadow-2xs transition-colors ${
                scanMode === "barcode"
                  ? "border-blue-500 ring-2 ring-blue-500/20 font-mono"
                  : "border-gray-200 dark:border-gray-800 focus:ring-1 focus:ring-blue-500"
              }`}
            />
            <div className="absolute right-2 top-1.5 flex items-center gap-1">
              {search && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const code = normalizeScanCode(search);
                      if (!code) return;
                      setSearch("");
                      processBarcode(code);
                    }}
                    className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold"
                  >
                    Scan
                  </button>
                  <button 
                    type="button"
                    onClick={() => setSearch("")}
                    className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                    aria-label="Hapus input"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Kategori Filter Tabs */}
        {categories.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-2 text-xs">
            <button
              type="button"
              onClick={() => setSelectedCategory("ALL")}
              className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-all ${
                selectedCategory === "ALL"
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
                  : "bg-white dark:bg-[#13151a] text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-[#1a1d24]"
              }`}
            >
              Semua ({products.length})
            </button>
            {categories.map((cat: any) => {
              const count = products.filter(p => p.category_id === cat.id).length;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-all ${
                    selectedCategory === cat.id
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
                      : "bg-white dark:bg-[#13151a] text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-[#1a1d24]"
                  }`}
                >
                  {cat.name} ({count})
                </button>
              );
            })}
          </div>
        )}
        
        {/* Products Grid (1 Kartu per Produk; Produk Bervarian Buka Pilihan Warna & Minus) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {groupedCatalog.map(group => {
            const product = group.primaryProduct;
            const cartQty = group.variants.reduce((acc, v) => {
              const found = cart.find(c => c.id === v.id);
              return acc + (found?.qty || 0);
            }, 0);
            const isOutOfStock = group.totalStock <= 0;

            return (
              <div 
                key={group.groupKey} 
                onClick={() => {
                  if (group.hasMultipleVariants) {
                    openVariantPicker(group, null, group.displayBarcode);
                  } else {
                    addToCart(group.variants[0]);
                  }
                }}
                className={`bg-white dark:bg-[#13151a] border border-gray-100 dark:border-gray-800 rounded-xl p-4 sm:p-5 cursor-pointer hover:shadow-md hover:border-gray-300 dark:hover:border-gray-700 transition-all flex flex-col justify-between min-h-[125px] select-none active:scale-[0.98] ${
                  cartQty > 0 ? 'ring-2 ring-blue-500/20 border-blue-500' : ''
                }`}
              >
                <div>
                  {/* Top row: Code or Barcode on Left, Stock Pill on Right */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {(() => {
                        const displayBarcode = (group.displayBarcode || product.product_code || "").trim();
                        if (codeDisplayMode === "barcode" && displayBarcode && /^[\x20-\x7E]+$/.test(formatBarcodeRenderValue(displayBarcode))) {
                          return (
                            <div className="bg-white px-1.5 py-0.5 rounded border border-gray-200 max-w-[175px] overflow-hidden">
                              <Barcode
                                value={formatBarcodeRenderValue(displayBarcode)}
                                format="CODE128"
                                width={1.05}
                                height={22}
                                fontSize={9}
                                margin={1}
                                displayValue={true}
                                background="transparent"
                              />
                            </div>
                          );
                        }
                        return (
                          <span className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider truncate">
                            {displayBarcode || product.product_code}
                          </span>
                        );
                      })()}
                      {cartQty > 0 && (
                        <span className="bg-blue-600 text-white font-bold text-[10px] px-1.5 py-0.2 rounded-full shadow-2xs shrink-0">
                          {cartQty}x
                        </span>
                      )}
                    </div>
                    {isOutOfStock ? (
                      <span className="text-[11px] font-bold text-rose-500 bg-rose-50 dark:bg-rose-950/40 dark:text-rose-400 px-2.5 py-0.5 rounded-full uppercase tracking-wide shrink-0">
                        HABIS
                      </span>
                    ) : (
                      <span className="text-[11px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400 px-2.5 py-0.5 rounded-full uppercase tracking-wide shrink-0">
                        STOK: {group.totalStock}
                      </span>
                    )}
                  </div>

                  {/* Middle: Product Name + Variant Info */}
                  <h3 className="font-bold text-gray-900 dark:text-gray-100 text-base mt-2 mb-1 line-clamp-1">
                    {group.displayName}
                  </h3>
                  {group.hasMultipleVariants ? (
                    <div className="flex flex-wrap items-center gap-1 mb-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold">
                        Pilih Warna / Minus ({group.variants.length} varian)
                      </span>
                      {group.colors.length > 0 && (
                        <span className="text-[10px] text-gray-500 dark:text-gray-400 truncate max-w-[160px]">
                          {group.colors.slice(0, 3).join(", ")}{group.colors.length > 3 ? ` +${group.colors.length - 3}` : ""}
                        </span>
                      )}
                    </div>
                  ) : (product.type || product.color || product.sku) ? (
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3 truncate">
                      {[product.type, product.color, product.sku].filter(Boolean).join(" • ")}
                    </p>
                  ) : (
                    <div className="mb-3" />
                  )}
                </div>

                {/* Bottom row: Price (Harga Member otomatis jika member aktif) */}
                <div>
                  {(() => {
                    const priceInfo = getEffectivePrice(product, currentCustomer?.customer_level);
                    if (priceInfo.isMemberPrice) {
                      return (
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span className="font-bold text-emerald-600 dark:text-emerald-400 text-base sm:text-lg">
                            Rp {priceInfo.price.toLocaleString('id-ID')}
                          </span>
                          <span className="line-through text-xs text-gray-400">
                            Rp {priceInfo.regularPrice.toLocaleString('id-ID')}
                          </span>
                          <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded ${
                            priceInfo.level === 'VIP' ? 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300' :
                            'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          }`}>
                            {priceInfo.level}
                          </span>
                        </div>
                      );
                    }
                    return (
                      <span className="font-bold text-gray-900 dark:text-gray-100 text-base sm:text-lg">
                        Rp {priceInfo.price.toLocaleString('id-ID')}
                      </span>
                    );
                  })()}
                </div>
              </div>
            );
          })}
          {groupedCatalog.length === 0 && (
            <div className="col-span-full py-20 text-center text-gray-400 bg-white dark:bg-[#13151a] rounded-xl border border-dashed border-gray-200 dark:border-gray-800">
              Tidak ada produk ditemukan.
              {(search || selectedCategory !== "ALL") && (
                <div className="mt-2">
                  <button 
                    type="button" 
                    onClick={() => { setSearch(""); setSelectedCategory("ALL"); }}
                    className="text-xs text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                  >
                    Reset Filter
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Area (Cart): Flex column fit viewport, item & opsi scrollable, total + bayar sticky di bawah */}
      <div className="w-full md:w-[340px] lg:w-[375px] xl:w-[400px] shrink-0">
        <div className="bg-[#f8fafc] dark:bg-[#0f1115] rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden flex flex-col max-h-[calc(100vh-3.5rem)] md:h-[calc(100vh-3.5rem)] sticky top-2">
          {/* Cart Header */}
          <div className="shrink-0 px-4 py-3 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-[#13151a] flex justify-between items-center">
            <div className="flex items-center gap-2">
              <ShoppingCart className="h-4 w-4 text-gray-700 dark:text-gray-300" />
              <h2 className="font-bold text-gray-900 dark:text-gray-100 text-sm sm:text-base">Keranjang Belanja</h2>
            </div>
            <div className="bg-slate-900 text-white text-xs font-bold px-2.5 py-0.5 rounded-full whitespace-nowrap">
              {cart.reduce((a, b) => a + b.qty, 0)} item
            </div>
          </div>

          {/* Scrollable Middle Container: Items + Member + Diskon Manual + Upselling */}
          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-2.5 bg-white dark:bg-[#13151a] space-y-3">
            {/* Cart Items List */}
            <div className="divide-y divide-gray-100 dark:divide-gray-800/60">
              {cart.length === 0 ? (
                <div className="flex items-center justify-center py-6">
                  <p className="text-gray-400 font-medium text-xs sm:text-sm">Belum ada barang di keranjang</p>
                </div>
              ) : (
                cart.map(item => {
                  const itemGroup = allProductGroups.find((g) => g.variants.some((v) => v.id === item.id));
                  return (
                  <div key={item.id} className="flex items-center gap-2.5 py-2">
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-xs sm:text-sm text-gray-900 dark:text-gray-100 leading-snug line-clamp-1 break-words">{item.name}</p>
                      {(item.color || item.sku || (itemGroup && itemGroup.hasMultipleVariants)) && (
                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                          {item.color && (
                            <span className="px-1.5 py-0.2 rounded bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 text-[10px] font-bold">
                              {item.color}
                            </span>
                          )}
                          {item.sku && (
                            <span className="px-1.5 py-0.2 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                              {item.sku}
                            </span>
                          )}
                          {itemGroup && itemGroup.hasMultipleVariants && (
                            <button
                              type="button"
                              onClick={() => openVariantPicker(itemGroup, item.id, itemGroup.displayBarcode)}
                              className="px-1.5 py-0.2 rounded bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[10px] font-bold underline"
                            >
                              Pilih / Ganti Warna &amp; Minus
                            </button>
                          )}
                        </div>
                      )}
                      {(() => {
                        const priceInfo = getEffectiveUnitPrice(item, currentCustomer?.customer_level);
                        if (priceInfo.isMemberPrice) {
                          return (
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                Rp {priceInfo.price.toLocaleString("id-ID")}
                              </span>
                              <span className="text-[11px] text-gray-400 line-through">
                                Rp {priceInfo.regularPrice.toLocaleString("id-ID")}
                              </span>
                              <span className={`text-[9px] font-extrabold px-1.5 py-0.2 rounded uppercase tracking-wider ${
                                priceInfo.level === 'VIP' ? 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300' :
                                'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                              }`}>
                                {priceInfo.level}
                              </span>
                            </div>
                          );
                        }
                        return (
                          <p className="text-xs text-slate-600 dark:text-slate-400 font-medium mt-0.5">
                            Rp {priceInfo.price.toLocaleString("id-ID")}
                          </p>
                        );
                      })()}
                    </div>
                    <div className="shrink-0 flex items-center gap-1 bg-gray-50 dark:bg-[#1e2329] rounded-lg p-0.5 border border-gray-100 dark:border-gray-800/50">
                      <button onClick={() => updateQty(item.id, item.qty - 1)} className="w-6 h-6 flex items-center justify-center bg-white dark:bg-[#13151a] rounded shadow-2xs text-gray-600 dark:text-gray-400 font-bold text-xs">-</button>
                      <span className="w-6 text-center text-xs font-bold">{item.qty}</span>
                      <button onClick={() => updateQty(item.id, item.qty + 1)} className="w-6 h-6 flex items-center justify-center bg-white dark:bg-[#13151a] rounded shadow-2xs text-gray-600 dark:text-gray-400 font-bold text-xs">+</button>
                    </div>
                  </div>
                  );
                })
              )}
            </div>

            {/* Pelanggan / Member Selector */}
            <div className="pt-2 border-t border-gray-100 dark:border-gray-800/60">
              <div className="flex justify-between items-center mb-1.5">
                <label className="block text-xs font-bold text-gray-800 dark:text-gray-200 flex items-center gap-1">
                  <span>Pelanggan / Member</span>
                  <span className="text-[10px] font-medium text-gray-400 dark:text-gray-500">(Opsional)</span>
                </label>
                <button
                  type="button"
                  onClick={() => setIsCustomerModalOpen(true)}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-bold flex items-center gap-1"
                >
                  <UserPlus className="h-3.5 w-3.5" /> + Baru
                </button>
              </div>

              {!currentCustomer ? (
                <div className="relative">
                  <div className="relative flex items-center">
                    <Search className="h-3.5 w-3.5 absolute left-3 text-gray-400 pointer-events-none" />
                    <input
                      type="text"
                      value={customerSearchQuery}
                      onChange={(e) => {
                        setCustomerSearchQuery(e.target.value);
                        setIsCustomerSearchOpen(true);
                      }}
                      onFocus={() => setIsCustomerSearchOpen(true)}
                      placeholder="Ketik Nama atau No. WA / Scan..."
                      className="w-full pl-8 pr-8 py-2 bg-gray-50 dark:bg-[#1a1f26] border border-dashed border-blue-400/80 dark:border-blue-600/80 rounded-xl text-xs font-semibold placeholder:text-gray-400 focus:outline-none focus:border-blue-600 focus:border-solid"
                    />
                    {customerSearchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomerSearchQuery("");
                          setIsCustomerSearchOpen(false);
                        }}
                        className="absolute right-2.5 p-1 text-gray-400 hover:text-gray-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {isCustomerSearchOpen && (
                    <div className="absolute z-30 left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-white dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 rounded-xl shadow-xl divide-y divide-gray-100 dark:divide-gray-800">
                      {customers.filter((c: any) => {
                        if (!customerSearchQuery.trim()) return true;
                        const q = customerSearchQuery.toLowerCase().trim();
                        const matchName = (c.name || "").toLowerCase().includes(q);
                        const matchPhone = (c.phone || "").replace(/[^0-9]/g, "").includes(q.replace(/[^0-9]/g, ""));
                        return matchName || matchPhone;
                      }).length === 0 ? (
                        <div className="p-3 text-center text-xs text-gray-400">
                          Pelanggan tidak ditemukan.
                          <div className="mt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setIsCustomerSearchOpen(false);
                                setIsCustomerModalOpen(true);
                              }}
                              className="text-xs font-bold text-blue-600 hover:underline inline-flex items-center gap-1"
                            >
                              <UserPlus className="h-3 w-3" /> Daftarkan Sekarang
                            </button>
                          </div>
                        </div>
                      ) : (
                        customers.filter((c: any) => {
                          if (!customerSearchQuery.trim()) return true;
                          const q = customerSearchQuery.toLowerCase().trim();
                          const matchName = (c.name || "").toLowerCase().includes(q);
                          const matchPhone = (c.phone || "").replace(/[^0-9]/g, "").includes(q.replace(/[^0-9]/g, ""));
                          return matchName || matchPhone;
                        }).map((c: any) => {
                          const level = (c.customer_level || "REGULER").toUpperCase();
                          const levelColor =
                            level === "VIP"
                              ? "bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300"
                              : level === "GOLD"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                              : "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300";

                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedCustomerId(c.id);
                                setIsCustomerSearchOpen(false);
                                setCustomerSearchQuery("");
                                playBeepSound(true);
                                showFeedback('success', `✓ Pelanggan: ${c.name} (${level}) terpilih`);
                              }}
                              className="w-full text-left px-3 py-2 hover:bg-blue-50 dark:hover:bg-blue-950/30 flex items-center justify-between transition-colors"
                            >
                              <div className="min-w-0 pr-2">
                                <p className="font-bold text-xs text-gray-900 dark:text-gray-100 truncate">{c.name}</p>
                                <p className="text-[11px] text-gray-400">{c.phone || "-"}</p>
                              </div>
                              <div className="shrink-0 flex items-center gap-2">
                                <span className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full ${levelColor}`}>
                                  {level}
                                </span>
                                <span className="text-[10px] text-gray-500 font-semibold flex items-center gap-0.5">
                                  <Award className="h-3 w-3 text-amber-500" /> {c.points || 0}
                                </span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-gradient-to-br from-blue-50/60 to-white dark:from-[#171a21] dark:to-[#13151a] border border-blue-200 dark:border-blue-900/60 rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <UserCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        <h4 className="font-bold text-xs text-gray-900 dark:text-gray-100 truncate">{currentCustomer.name}</h4>
                        <span className={`text-[9px] font-extrabold px-1.5 py-0.2 rounded-full uppercase ${
                          (currentCustomer.customer_level || "REGULER") === 'VIP'
                            ? 'bg-purple-100 text-purple-700'
                            : (currentCustomer.customer_level || "REGULER") === 'GOLD'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}>
                          ★ {currentCustomer.customer_level || "REGULER"}
                        </span>
                      </div>
                      <p className="text-[10px] text-gray-500 mt-0.5">
                        {totalCustomerPoints} Poin • {customerTrxCount}x Transaksi
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => { setCustomerDetailTab('history'); setIsCustomerDetailOpen(true); }}
                        className="text-[10px] font-bold text-blue-600 hover:underline px-1.5 py-0.5"
                      >
                        Detail
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSelectedCustomerId(""); setCustomerSearchQuery(""); }}
                        title="Ganti Pelanggan"
                        className="text-gray-400 hover:text-red-500 p-1 rounded"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Diskon Manual & Upselling & Channel */}
            <div className="space-y-2 pt-2 border-t border-gray-100 dark:border-gray-800/60">
              <div className="p-2 bg-gray-50/70 dark:bg-[#1a1f26] border border-gray-200/80 dark:border-gray-800 rounded-xl space-y-1.5">
                <div className="flex justify-between items-center">
                  <label htmlFor="discount-input" className="text-[11px] font-bold text-gray-700 dark:text-gray-300">
                    Potongan Harga Manual
                  </label>
                  {discount > 0 && (
                    <button type="button" onClick={() => setDiscount(0)} className="text-[10px] text-red-500 font-semibold hover:underline">
                      Reset
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-gray-400">Rp</span>
                    <input
                      id="discount-input"
                      type="number"
                      min="0"
                      max={subtotal}
                      value={discount === 0 ? "" : discount}
                      onChange={(e) => setDiscount(Math.max(0, parseFloat(e.target.value) || 0))}
                      placeholder="0"
                      className="w-full pl-8 pr-2 py-1 bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-700 rounded-lg text-xs font-bold"
                    />
                  </div>
                  {[5000, 10000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDiscount(preset)}
                      className={`text-[10px] font-bold px-2 py-1 rounded border shrink-0 ${
                        discount === preset ? "bg-slate-900 text-white border-slate-900" : "bg-white dark:bg-[#13151a] text-gray-600 border-gray-200 dark:border-gray-700"
                      }`}
                    >
                      {preset / 1000}rb
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsUpselling(prev => !prev)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border font-bold text-xs transition-all ${
                  isUpselling || totalItemQty > 1
                    ? "bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700"
                    : "bg-white dark:bg-[#13151a] text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-800"
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className={`h-3.5 w-3.5 ${(isUpselling || totalItemQty > 1) ? "text-amber-500 fill-amber-400" : ""}`} />
                  Upselling {totalItemQty > 1 ? `(${totalItemQty} pcs - Otomatis)` : isUpselling ? "(Aktif)" : "(Manual)"}
                </span>
                <span className="text-[10px] font-extrabold uppercase">
                  {isUpselling || totalItemQty > 1 ? "AKTIF" : "OFF"}
                </span>
              </button>

              <div className="flex bg-gray-100 dark:bg-[#1e2329] rounded-lg p-0.5 gap-1">
                {(["Toko", "WhatsApp", "Marketplace"] as const).map((channel) => (
                  <button
                    key={channel}
                    type="button"
                    onClick={() => setSalesChannel(channel)}
                    className={`flex-1 text-[11px] font-bold py-1 rounded-md transition-all whitespace-nowrap ${
                      salesChannel === channel
                        ? "bg-slate-900 text-white shadow-2xs"
                        : "text-gray-600 dark:text-gray-400 hover:bg-white dark:hover:bg-[#13151a]"
                    }`}
                  >
                    {channel}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* STICKY BOTTOM FOOTER: Ringkasan Total + Metode Bayar + Tombol Bayar (Selalu terlihat tanpa scroll) */}
          <div className="shrink-0 bg-[#f8fafc] dark:bg-[#0f1115] border-t border-gray-200 dark:border-gray-800 px-4 py-3 space-y-2.5">
            {/* Ringkasan Total Pendekatan (a): Subtotal Reguler - Potongan Member - Diskon Manual = Total Akhir */}
            <div className="space-y-1 text-xs">
              <div className="flex justify-between items-center text-gray-600 dark:text-gray-400 font-medium">
                <span>Subtotal{totalMemberSavings > 0 ? " (Reguler)" : ""}</span>
                <span className="font-semibold text-gray-900 dark:text-gray-100">Rp {subtotalRegular.toLocaleString("id-ID")}</span>
              </div>
              {totalMemberSavings > 0 && (
                <div className="flex justify-between items-center text-emerald-600 dark:text-emerald-400 font-bold">
                  <span className="flex items-center gap-1">
                    <Sparkles className="h-3 w-3 shrink-0" /> Potongan Member ({currentCustomer?.customer_level})
                  </span>
                  <span>- Rp {totalMemberSavings.toLocaleString("id-ID")}</span>
                </div>
              )}
              {effectiveManualDiscount > 0 && (
                <div className="flex justify-between items-center text-rose-600 dark:text-rose-400 font-semibold">
                  <span>Diskon Manual</span>
                  <span>- Rp {effectiveManualDiscount.toLocaleString("id-ID")}</span>
                </div>
              )}
              <div className="flex justify-between items-center pt-1.5 border-t border-gray-200 dark:border-gray-800">
                <span className="text-sm font-bold text-slate-900 dark:text-white">Total Akhir</span>
                <span className="text-lg font-extrabold text-slate-900 dark:text-white font-mono">
                  Rp {totalAkhir.toLocaleString("id-ID")}
                </span>
              </div>
            </div>

            {/* Metode Bayar Tabs */}
            <div className="space-y-2">
              <div className="grid grid-cols-4 gap-1 bg-gray-200/70 dark:bg-[#1e2329] p-0.5 rounded-lg">
                {(["TUNAI", "QRIS", "TRANSFER", "SPLIT"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => selectPaymentMode(m)}
                    className={`py-1.5 rounded-md text-[11px] font-bold transition-all whitespace-nowrap ${
                      paymentMode === m
                        ? "bg-slate-900 text-white shadow-2xs"
                        : "text-gray-600 dark:text-gray-300 hover:bg-white/70 dark:hover:bg-[#13151a]"
                    }`}
                  >
                    {m === "SPLIT" ? "Split" : m === "TRANSFER" ? "Transfer" : m}
                  </button>
                ))}
              </div>

              {paymentMode === "TUNAI" && (
                <div className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-lg p-2 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400 whitespace-nowrap">Uang Diterima</span>
                    <div className="relative flex-1 min-w-0">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-gray-400 font-bold">Rp</span>
                      <input
                        id="pay-tunai-input"
                        type="number"
                        min="0"
                        value={payTunai || ""}
                        onChange={(e) => setPayTunai(Math.max(0, Number(e.target.value) || 0))}
                        placeholder="0"
                        className="w-full pl-8 pr-2 py-1 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-700 rounded text-sm text-right font-bold"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPayTunai(totalAkhir)}
                        className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1e2329] hover:bg-slate-200 text-slate-700 dark:text-slate-200 whitespace-nowrap"
                      >
                        Uang Pas
                      </button>
                      {[50000, 100000].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setPayTunai(amt)}
                          className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1e2329] hover:bg-slate-200 text-slate-700 dark:text-slate-200 whitespace-nowrap"
                        >
                          {amt / 1000}rb
                        </button>
                      ))}
                    </div>
                    <span className={`text-[11px] font-bold whitespace-nowrap ${payTunai >= totalAkhir ? "text-emerald-600" : "text-gray-400"}`}>
                      Kembali: Rp {Math.max(0, payTunai - totalAkhir).toLocaleString("id-ID")}
                    </span>
                  </div>
                </div>
              )}

              {paymentMode === "QRIS" && (
                <div className="bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 rounded-lg px-3 py-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-blue-800 dark:text-blue-300">QRIS Otomatis</span>
                  <span className="font-extrabold text-blue-700 dark:text-blue-200">Rp {totalAkhir.toLocaleString("id-ID")}</span>
                </div>
              )}

              {paymentMode === "TRANSFER" && (
                <div className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-lg p-2 flex items-center gap-2">
                  <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400 whitespace-nowrap">Nominal Transfer</span>
                  <input
                    type="number"
                    min="0"
                    value={payTransfer || ""}
                    onChange={(e) => setPayTransfer(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-700 rounded text-sm text-right font-bold"
                  />
                </div>
              )}

              {paymentMode === "SPLIT" && (
                <div className="bg-white dark:bg-[#13151a] border border-gray-200 dark:border-gray-800 rounded-lg p-2 grid grid-cols-3 gap-1.5 text-[11px]">
                  <div>
                    <span className="block text-[10px] font-bold text-gray-500 mb-0.5">Tunai</span>
                    <input type="number" min="0" value={payTunai || ""} onChange={(e) => setPayTunai(Math.max(0, Number(e.target.value) || 0))} placeholder="0" className="w-full px-1.5 py-1 bg-gray-50 dark:bg-[#1e2329] border rounded text-right font-bold" />
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-gray-500 mb-0.5">Transfer</span>
                    <input type="number" min="0" value={payTransfer || ""} onChange={(e) => setPayTransfer(Math.max(0, Number(e.target.value) || 0))} placeholder="0" className="w-full px-1.5 py-1 bg-gray-50 dark:bg-[#1e2329] border rounded text-right font-bold" />
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-gray-500 mb-0.5">QRIS</span>
                    <input type="number" min="0" value={payQris || ""} onChange={(e) => setPayQris(Math.max(0, Number(e.target.value) || 0))} placeholder="0" className="w-full px-1.5 py-1 bg-gray-50 dark:bg-[#1e2329] border rounded text-right font-bold" />
                  </div>
                </div>
              )}
            </div>

            <Button
              id="pos-pay-button"
              onClick={() => {
                if (paymentMode === "QRIS") {
                  setQrisPayStatus("waiting");
                  setIsQrisModalOpen(true);
                } else {
                  handleCheckout();
                }
              }}
              disabled={isProcessing || cart.length === 0 || (paymentMode !== "QRIS" && totalBayar < totalAkhir)}
              className="w-full h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm text-sm whitespace-nowrap shrink-0"
            >
              {isProcessing
                ? "Memproses..."
                : paymentMode === "QRIS"
                ? `Bayar via QRIS (Rp ${totalAkhir.toLocaleString("id-ID")})`
                : `Bayar (Rp ${totalAkhir.toLocaleString("id-ID")})`}
            </Button>
          </div>
        </div>
      </div>

      {/* Modal Pembayaran QRIS */}
      <Dialog open={isQrisModalOpen} onOpenChange={(o) => !isProcessing && setIsQrisModalOpen(o)}>
        <DialogContent className="w-[95vw] sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="text-center">Pembayaran QRIS Dinamis</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3 py-2">
            {qrisPayStatus === "success" ? (
              <div className="w-full py-6 px-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl flex flex-col items-center gap-2 text-center">
                <CheckCircle2 className="h-12 w-12 text-emerald-600 animate-bounce" />
                <p className="text-base font-extrabold text-emerald-700 dark:text-emerald-300">Pembayaran Berhasil</p>
                <p className="text-xs text-emerald-600 dark:text-emerald-400">
                  Nominal Rp {totalAkhir.toLocaleString("id-ID")} telah terverifikasi. Mencetak struk...
                </p>
              </div>
            ) : (
              <>
                <div className="bg-white p-3 rounded-xl border border-gray-200 shadow-sm">
                  <QRCodeSVG
                    value={dynamicQris || `QRIS-SEPTY-SOFTLENS-${totalAkhir}`}
                    size={200}
                    level="M"
                  />
                </div>
                <div className="text-center">
                  <p className="text-xs text-gray-500 font-medium">Scan QRIS menggunakan e-Wallet / m-Banking</p>
                  <p className="text-xl font-extrabold text-blue-700 dark:text-blue-400 mt-0.5">
                    Rp {totalAkhir.toLocaleString("id-ID")}
                  </p>
                </div>
                <div className="w-full pt-2 flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    disabled={isProcessing}
                    onClick={() => setIsQrisModalOpen(false)}
                  >
                    Batal
                  </Button>
                  <Button
                    type="button"
                    id="confirm-qris-paid-btn"
                    disabled={isProcessing}
                    onClick={async () => {
                      setQrisPayStatus("success");
                      await new Promise((r) => setTimeout(r, 900));
                      await handleCheckout([{ payment_method: "QRIS", amount: totalAkhir }]);
                    }}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                  >
                    {isProcessing ? "Menyimpan..." : "Konfirmasi Berhasil"}
                  </Button>
                </div>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal Struk Setelah Pembayaran */}
      <Dialog open={!!receipt} onOpenChange={(o) => !o && setReceipt(null)}>
        <DialogContent className="w-[95vw] sm:max-w-[440px] max-h-[92vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <div className="flex items-center justify-between gap-2 pr-4">
              <DialogTitle className="flex items-center gap-2 text-emerald-600 text-base">
                <CheckCircle2 className="h-5 w-5 shrink-0" /> Pembayaran Berhasil
              </DialogTitle>
              <button
                type="button"
                onClick={() => setIsKioskModalOpen(true)}
                className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 dark:text-blue-400 flex items-center gap-1 bg-blue-50 dark:bg-blue-950/40 px-2 py-1 rounded-md border border-blue-200 dark:border-blue-900 shrink-0"
              >
                <Zap className="h-3 w-3 text-amber-500 fill-amber-500" /> Mode Langsung Cetak
              </button>
            </div>
          </DialogHeader>
          {receipt && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold gap-2 bg-gray-50 dark:bg-[#1a1f26] p-2 rounded-lg">
                <div className="flex items-center gap-1.5">
                  <span className="text-gray-500">Kertas:</span>
                  {([58, 80, 104] as const).map((w) => (
                    <button
                      key={w}
                      onClick={() => { setPaper(w); localStorage.setItem("septy_paper", String(w)); }}
                      className={`px-2 py-0.5 rounded border text-xs ${paper === w ? "bg-slate-900 text-white border-slate-900" : "bg-white dark:bg-[#1e2329] text-gray-600 border-gray-200 dark:border-gray-800"}`}
                    >
                      {w}mm
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1.5 cursor-pointer text-xs select-none">
                  <input
                    type="checkbox"
                    checked={autoPrint}
                    onChange={(e) => toggleAutoPrint(e.target.checked)}
                    className="rounded border-gray-300 text-slate-900 focus:ring-slate-900 h-3.5 w-3.5"
                  />
                  <span className="text-gray-700 dark:text-gray-300">Auto Print</span>
                </label>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setReceiptViewMode("html")}
                    className={`px-2.5 py-1 rounded border text-[11px] ${receiptViewMode === "html" ? "bg-slate-900 text-white border-slate-900" : "bg-white dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800"}`}
                  >
                    Preview Cetak
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptViewMode("text")}
                    className={`px-2.5 py-1 rounded border text-[11px] ${receiptViewMode === "text" ? "bg-slate-900 text-white border-slate-900" : "bg-white dark:bg-[#1e2329] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-800"}`}
                  >
                    Preview Teks (Monospace)
                  </button>
                </div>
              </div>

              {receiptViewMode === "text" ? (
                <ReceiptTextPreview document={{ kind: "sale", ...receipt }} paper={paper} className="max-h-[350px] overflow-y-auto" />
              ) : (
                <div className="bg-gray-100 dark:bg-[#0f1115] rounded-lg p-2 overflow-auto">
                  <iframe
                    id="preview-receipt-iframe"
                    title="Preview Struk"
                    srcDoc={buildReceiptHtml(receipt, paper)}
                    className="bg-white mx-auto block rounded shadow-sm w-full"
                    style={{ maxWidth: paper === 58 ? 260 : paper === 80 ? 340 : 420, height: 350, border: 0 }}
                  />
                </div>
              )}

              {/* Panduan Cetak Rapi 58mm */}
              <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-3 text-xs space-y-1 text-amber-900 dark:text-amber-200">
                <div className="font-bold flex items-center gap-1.5 text-amber-900 dark:text-amber-100">
                  <Zap className="h-4 w-4 text-amber-500 fill-amber-500 shrink-0" />
                  Setelan Cetak Dialog Chrome / Edge (58mm):
                </div>
                <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                  Pilih printer <strong>RONGTA 58mm Series Printer</strong>, Paper size <strong>Printer 58(48) x 210 mm</strong>, Scale <strong>Actual size</strong>, Margins <strong>None</strong>, dan matikan <strong>Headers and footers</strong>.
                </p>
              </div>

              <div className="pt-2 flex flex-col gap-2 w-full">
                <div className="flex flex-wrap gap-2 w-full">
                  <Button 
                    disabled={isBluetoothPrinting}
                    variant="outline"
                    className="flex-1 min-w-[120px] shrink-0 whitespace-nowrap border-blue-500 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950 font-bold text-[11px] px-2.5 h-9" 
                    onClick={() => handlePrintBluetooth()}
                  >
                    <Printer className="h-3.5 w-3.5 mr-1 shrink-0 text-blue-600" /> {isBluetoothPrinting ? "Menghubungkan..." : "1. Bluetooth"}
                  </Button>
                  <Button 
                    disabled={isSerialPrinting}
                    variant="outline"
                    className="flex-1 min-w-[120px] shrink-0 whitespace-nowrap border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950 font-bold text-[11px] px-2.5 h-9" 
                    onClick={() => handlePrintSerial()}
                  >
                    <Printer className="h-3.5 w-3.5 mr-1 shrink-0 text-emerald-600" /> {isSerialPrinting ? "Mencetak..." : "2. USB / COM Direct"}
                  </Button>
                  <Button 
                    disabled={isPrinting}
                    className="flex-1 min-w-[128px] shrink-0 whitespace-nowrap bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] px-2.5 h-9" 
                    onClick={() => handlePrintReceipt()}
                  >
                    <Printer className="h-3.5 w-3.5 mr-1 shrink-0" /> {isPrinting ? "Membuka..." : "3. Dialog Chrome"}
                  </Button>
                </div>
                <Button variant="outline" className="w-full shrink-0 whitespace-nowrap text-xs font-semibold h-9" onClick={() => setReceipt(null)}>
                  Tutup
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal Panduan Mode Langsung Cetak (Kiosk Mode) */}
      <Dialog open={isKioskModalOpen} onOpenChange={setIsKioskModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <Zap className="h-5 w-5 text-amber-500 fill-amber-500" /> Cara Langsung Cetak Tanpa Dialog
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3.5 text-xs text-gray-600 dark:text-gray-300 pt-2 leading-relaxed">
            <p>
              Dengan <strong>Mode Langsung Cetak (Kiosk Printing)</strong>, saat Anda klik tombol <strong>Cetak Struk</strong>, printer kasir akan <strong>langsung mengeluarkan kertas struk</strong> tanpa memunculkan jendela dialog Chrome dan tanpa perlu klik konfirmasi lagi!
            </p>

            <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl space-y-2">
              <div className="font-bold text-amber-900 dark:text-amber-200 text-xs flex items-center gap-1.5">
                <Download className="h-4 w-4" /> Cara 1 (Paling Cepat &amp; Otomatis):
              </div>
              <p className="text-amber-800 dark:text-amber-300 text-[11.5px]">
                Download file pintasan kasir di bawah ini, lalu simpan di <strong>Desktop</strong> laptop kasir:
              </p>
              <Button
                type="button"
                onClick={downloadKioskBat}
                className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold h-9 text-xs flex items-center justify-center gap-2 shadow-sm"
              >
                <Download className="h-4 w-4" /> Download Pintasan Kasir (.bat)
              </Button>
              <ol className="list-decimal list-inside space-y-1 text-amber-900 dark:text-amber-200 text-[11px] pt-1">
                <li>Tutup semua jendela Google Chrome yang sedang terbuka.</li>
                <li>Buka kasir dengan <strong>klik ganda file .bat yang baru didownload</strong> di Desktop.</li>
                <li>Sekarang setiap kali klik &quot;Cetak Struk&quot;, struk <strong>langsung terprint otomatis</strong>!</li>
              </ol>
            </div>

            <div className="p-3 bg-gray-50 dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 rounded-xl space-y-1.5">
              <div className="font-bold text-gray-900 dark:text-gray-100 text-xs">
                Cara 2 (Ubah Shortcut Google Chrome Manual):
              </div>
              <ol className="list-decimal list-inside space-y-1 text-gray-600 dark:text-gray-400 text-[11px]">
                <li>Klik kanan ikon <strong>Google Chrome</strong> di Desktop &rarr; pilih <strong>Properties</strong>.</li>
                <li>Pada kolom <strong>Target</strong>, tambahkan spasi di ujung teks lalu ketik: <code className="bg-gray-200 dark:bg-gray-700 px-1 py-0.5 rounded text-[10px] font-mono">--kiosk-printing</code></li>
                <li>Klik <strong>Apply</strong> &rarr; <strong>OK</strong>.</li>
              </ol>
            </div>

            <div className="p-2.5 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded-lg text-[11px] text-blue-900 dark:text-blue-200">
              💡 <strong>Tips Tambahan:</strong> Pastikan printer kasir Anda sudah dijadikan <em>Default Printer</em> di Windows (Settings &rarr; Printers &rarr; Set as default), dan di jendela cetak set Margin ke <em>None (Tanpa margin)</em>.
            </div>

            <DialogFooter className="pt-2 border-t">
              <Button type="button" onClick={() => setIsKioskModalOpen(false)} className="w-full bg-slate-900 text-white font-bold">
                Mengerti &amp; Tutup
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
      {/* Modal Catat Pengeluaran */}
      <Dialog open={isExpenseModalOpen} onOpenChange={setIsExpenseModalOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Catat Pengeluaran Kasir</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRecordExpense} className="space-y-4 pt-3">
            {cashRegisters.length > 0 && (
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Sumber Kantong Kas</label>
                <select
                  value={expenseRegisterId}
                  onChange={(e) => setExpenseRegisterId(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 font-medium"
                  required
                >
                  {cashRegisters.map((reg) => (
                    <option key={reg.id} value={reg.id}>
                      {reg.name} {reg.is_expense_fund ? "(Kas Pengeluaran)" : ""} — Saldo: Rp {Number(reg.balance || 0).toLocaleString("id-ID")}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Nominal (Rp)</label>
              <input
                type="number"
                min="1"
                placeholder="Contoh: 50000"
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 font-bold"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Keterangan / Keperluan</label>
              <input
                type="text"
                placeholder="Contoh: Beli bensin kurir / galon air"
                value={expenseDesc}
                onChange={(e) => setExpenseDesc(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
                required
              />
            </div>
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-lg px-3 py-2">
              Pengeluaran akan langsung dicatat ke Buku Kas &amp; memotong saldo kas tanpa memerlukan approval Owner.
            </p>
            <DialogFooter className="pt-3 border-t">
              <Button type="button" variant="outline" onClick={() => setIsExpenseModalOpen(false)} disabled={isSavingExpense}>
                Batal
              </Button>
              <Button type="submit" className="bg-red-600 hover:bg-red-700 text-white font-bold" disabled={isSavingExpense}>
                {isSavingExpense ? "Menyimpan..." : "Simpan Pengeluaran"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal Tambah Pelanggan Cepat */}
      <Dialog open={isCustomerModalOpen} onOpenChange={setIsCustomerModalOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-blue-600" /> Daftarkan Pelanggan Baru
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateCustomer} className="space-y-4 pt-3">
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                Nama Lengkap <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                placeholder="Nama pelanggan..."
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 font-semibold"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                Nomor WhatsApp <span className="text-gray-400 font-normal">(Dapat digunakan kasir untuk pencarian)</span>
              </label>
              <input
                type="text"
                placeholder="Contoh: 081234567890"
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                Tingkat Member {!isOwner && <span className="text-[10px] text-amber-600 font-normal">(Khusus Owner)</span>}
              </label>
              {isOwner ? (
                <select
                  value={newCustLevel}
                  onChange={(e) => setNewCustLevel(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-gray-50 dark:bg-[#1e2329] border border-gray-200 dark:border-gray-800 rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 font-semibold"
                >
                  <option value="REGULER">Reguler (Standar Member Baru)</option>
                  <option value="GOLD">Gold (Harga Grosir / Reseller)</option>
                  <option value="VIP">VIP (Harga Khusus VIP)</option>
                </select>
              ) : (
                <div>
                  <input
                    disabled
                    type="text"
                    value="Reguler (Otomatis Member Baru)"
                    className="w-full px-3.5 py-2.5 bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-800 rounded-xl text-sm text-gray-600 dark:text-gray-400 font-semibold cursor-not-allowed"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">
                    Member baru otomatis berstatus Reguler. Perubahan level hanya dapat dilakukan oleh Owner.
                  </p>
                </div>
              )}
            </div>

            <div className="p-2.5 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded-xl text-xs text-blue-800 dark:text-blue-300">
              ℹ️ Membership Septy Softlens tidak memiliki batas waktu (Aktif Permanen).
            </div>

            <DialogFooter className="pt-3 border-t">
              <Button type="button" variant="outline" onClick={() => setIsCustomerModalOpen(false)}>
                Batal
              </Button>
              <Button type="submit" className="bg-slate-900 hover:bg-slate-800 text-white font-bold">
                Daftarkan Pelanggan
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL LENGKAP DETAIL RIWAYAT TRANSAKSI, PRODUK PERNAH DIBELI, & HISTORI POIN */}
      <Dialog open={isCustomerDetailOpen} onOpenChange={setIsCustomerDetailOpen}>
        <DialogContent className="w-[95vw] sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                <UserCheck className="h-5 w-5 text-blue-600" /> Profil & Riwayat Pelanggan
              </span>
              {currentCustomer && (
                <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full uppercase ${
                  (currentCustomer.customer_level || "REGULER") === 'VIP'
                    ? 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300'
                    : (currentCustomer.customer_level || "REGULER") === 'GOLD'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}>
                  {currentCustomer.customer_level || "REGULER"}
                </span>
              )}
            </DialogTitle>
          </DialogHeader>

          {currentCustomer && (
            <div className="space-y-4 pt-1 text-sm">
              {/* Ringkasan Profil Singkat */}
              <div className="p-3.5 bg-gray-50 dark:bg-[#1a1f26] rounded-xl border border-gray-200 dark:border-gray-800 space-y-2">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="font-bold text-base text-gray-900 dark:text-gray-100">{currentCustomer.name}</h3>
                    <p className="text-xs text-gray-500">No. WhatsApp: {currentCustomer.phone || "-"}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-gray-400 block font-semibold">Total Poin Reward:</span>
                    <span className="font-extrabold text-amber-600 text-base flex items-center justify-end gap-1">
                      <Award className="h-4 w-4 fill-amber-400" /> {totalCustomerPoints} Poin
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-gray-200 dark:border-gray-700 text-xs">
                  <div>
                    <span className="text-[10px] text-gray-400 block font-medium">Total Pembelian</span>
                    <span className="font-extrabold text-gray-900 dark:text-gray-100">
                      Rp {totalCustomerSpend.toLocaleString("id-ID")}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 block font-medium">Frekuensi Transaksi</span>
                    <span className="font-extrabold text-blue-600">
                      {customerTrxCount}x Belanja
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 block font-medium">Terakhir Belanja</span>
                    <span className="font-semibold text-gray-700 dark:text-gray-300 text-[10px] line-clamp-1" title={lastCustomerTrx}>
                      {lastCustomerTrx}
                    </span>
                  </div>
                </div>

                {favoriteProduct && (
                  <div className="pt-2 border-t border-gray-200 dark:border-gray-700 text-xs text-rose-700 dark:text-rose-300 font-medium flex items-center gap-1.5">
                    <Heart className="h-3.5 w-3.5 text-rose-500 fill-rose-500 shrink-0" />
                    <span><strong>Produk Terfavorit:</strong> {favoriteProduct.name} (Total {favoriteProduct.totalQty}x dibeli)</span>
                  </div>
                )}
              </div>

              {/* Tab Navigasi Modal */}
              <div className="flex border-b border-gray-200 dark:border-gray-800 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setCustomerDetailTab('history')}
                  className={`flex-1 py-2 text-center border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                    customerDetailTab === 'history'
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <History className="h-3.5 w-3.5" /> Riwayat Transaksi ({customerTrxCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCustomerDetailTab('products')}
                  className={`flex-1 py-2 text-center border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                    customerDetailTab === 'products'
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <ShoppingBag className="h-3.5 w-3.5" /> Produk Pernah Dibeli ({productsEverBought.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCustomerDetailTab('points')}
                  className={`flex-1 py-2 text-center border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                    customerDetailTab === 'points'
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <Award className="h-3.5 w-3.5" /> Histori Poin
                </button>
              </div>

              {/* Konten Tab 1: Riwayat Transaksi */}
              {customerDetailTab === 'history' && (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {customerSales.length === 0 ? (
                    <div className="text-center py-8 text-gray-400 text-xs">
                      Belum ada riwayat transaksi penjualan sebelumnya.
                    </div>
                  ) : (
                    customerSales.map((s: any) => (
                      <div key={s.id} className="p-2.5 bg-white dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 rounded-xl text-xs flex justify-between items-center">
                        <div>
                          <p className="font-bold text-gray-900 dark:text-gray-100">{s.receipt_number || s.invoice_number}</p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {new Date(s.created_at).toLocaleString("id-ID", { dateStyle: 'medium', timeStyle: 'short' })} • {s.payment_method || "TUNAI"}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="font-bold text-emerald-600 dark:text-emerald-400 block">
                            Rp {Number(s.total_amount || 0).toLocaleString("id-ID")}
                          </span>
                          <span className="text-[10px] bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300 font-semibold px-2 py-0.2 rounded-full">
                            {s.status || "COMPLETED"}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Konten Tab 2: Produk yang Pernah Dibeli */}
              {customerDetailTab === 'products' && (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {productsEverBought.length === 0 ? (
                    <div className="text-center py-8 text-gray-400 text-xs">
                      Belum ada daftar produk yang pernah dibeli.
                    </div>
                  ) : (
                    productsEverBought.map((p, idx) => (
                      <div key={idx} className="p-2.5 bg-white dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 rounded-xl text-xs flex justify-between items-center">
                        <div className="min-w-0 pr-2">
                          <p className="font-bold text-gray-900 dark:text-gray-100 truncate">{p.name}</p>
                          <p className="text-[11px] text-gray-400 mt-0.5">Kode: {p.code || "-"}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-extrabold text-blue-600 bg-blue-50 dark:bg-blue-950/40 px-2.5 py-1 rounded-lg">
                            Total: {p.totalQty} pcs
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Konten Tab 3: Histori Poin */}
              {customerDetailTab === 'points' && (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40 rounded-xl text-xs flex justify-between items-center">
                    <span className="font-bold text-amber-900 dark:text-amber-200">Saldo Poin Saat Ini:</span>
                    <span className="font-extrabold text-base text-amber-600">{totalCustomerPoints} Poin</span>
                  </div>
                  {customerPointsHistory.length === 0 ? (
                    <div className="text-center py-8 text-gray-400 text-xs">
                      Belum ada histori transaksi untuk perhitungan poin.
                    </div>
                  ) : (
                    customerPointsHistory.map((ph: any) => (
                      <div key={ph.id} className="p-2.5 bg-white dark:bg-[#1a1f26] border border-gray-200 dark:border-gray-800 rounded-xl text-xs flex justify-between items-center">
                        <div>
                          <p className="font-bold text-gray-900 dark:text-gray-100">{ph.invoice}</p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {new Date(ph.date).toLocaleDateString("id-ID", { dateStyle: 'medium' })} • Belanja Rp {ph.total.toLocaleString("id-ID")}
                          </p>
                        </div>
                        <span className="font-extrabold text-xs text-amber-600 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 rounded-md">
                          +{ph.earnedPoints} Poin
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}

              <DialogFooter className="pt-2 border-t">
                <Button type="button" onClick={() => setIsCustomerDetailOpen(false)} className="w-full bg-slate-900 text-white font-bold text-xs">
                  Tutup
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal Kamera Scan Barcode / QR */}
      <Dialog open={isCameraScannerOpen} onOpenChange={(o) => setIsCameraScannerOpen(o)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Camera className="h-5 w-5 text-blue-600" />
              Scan Barcode / QR lewat Kamera
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {cameraError ? (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                {cameraError}
              </div>
            ) : (
              <div className="relative rounded-xl overflow-hidden bg-black aspect-video flex items-center justify-center">
                <video ref={cameraVideoRef} className="w-full h-full object-cover" muted playsInline />
                <div className="absolute inset-8 border-2 border-emerald-400/80 rounded-xl pointer-events-none shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
              </div>
            )}
            <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
              Arahkan kamera ke barcode atau QR label produk. Produk otomatis masuk keranjang saat terbaca.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsCameraScannerOpen(false)} className="w-full">
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Pilih Warna & Minus saat Klik Produk / Scan Barcode / Ganti di Keranjang */}
      <Dialog
        open={!!activeVariantGroup}
        onOpenChange={(open) => {
          if (!open) {
            setActiveVariantGroup(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-[560px] max-h-[88vh] overflow-y-auto">
          {activeVariantGroup && (() => {
            const { group, replaceCartItemId } = activeVariantGroup;
            const visibleVariants = group.variants.filter((v) => {
              const colorOk =
                selectedVariantColor === "ALL" ||
                (v.color || "").trim().toLowerCase() === selectedVariantColor.toLowerCase();
              const minusOk =
                selectedVariantMinusFilter === "ALL" ||
                (v.sku || "").trim().toLowerCase() === selectedVariantMinusFilter.toLowerCase();
              return colorOk && minusOk;
            });

            return (
              <>
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-base">
                    <ScanBarcode className="h-5 w-5 text-emerald-600 shrink-0" />
                    <span>
                      {replaceCartItemId ? "Ganti Warna & Minus — " : "Pilih Warna & Minus — "}
                      {group.displayName}
                    </span>
                  </DialogTitle>
                </DialogHeader>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
                    <span>
                      Kode / Barcode: <strong className="font-mono text-gray-800 dark:text-gray-200">{group.displayBarcode || "-"}</strong>
                    </span>
                    <span>
                      Total Stok Tersedia: <strong className="text-emerald-600">{group.totalStock} pcs</strong>
                    </span>
                  </div>

                  {/* Filter Pilihan Warna */}
                  {group.colors.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                        1. Pilih Warna:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedVariantColor("ALL")}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                            selectedVariantColor === "ALL"
                              ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900"
                              : "bg-gray-50 dark:bg-[#1a1d24] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                          }`}
                        >
                          Semua Warna ({group.variants.length})
                        </button>
                        {group.colors.map((clr) => (
                          <button
                            key={clr}
                            type="button"
                            onClick={() => setSelectedVariantColor(clr)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                              selectedVariantColor.toLowerCase() === clr.toLowerCase()
                                ? "bg-pink-600 text-white border-pink-600"
                                : "bg-pink-50/70 dark:bg-pink-950/30 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-800 hover:bg-pink-100"
                            }`}
                          >
                            {clr}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Filter Pilihan Minus / Ukuran */}
                  {group.skus.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                        2. Pilih Ukuran / Minus:
                      </p>
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => setSelectedVariantMinusFilter("ALL")}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                            selectedVariantMinusFilter === "ALL"
                              ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900"
                              : "bg-gray-50 dark:bg-[#1a1d24] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                          }`}
                        >
                          Semua
                        </button>
                        {group.skus.map((sk) => (
                          <button
                            key={sk}
                            type="button"
                            onClick={() => setSelectedVariantMinusFilter(sk)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                              selectedVariantMinusFilter.toLowerCase() === sk.toLowerCase()
                                ? "bg-indigo-600 text-white border-indigo-600"
                                : "bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100"
                            }`}
                          >
                            {sk}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Daftar Varian Cocok */}
                  <div className="space-y-2 max-h-[42vh] overflow-y-auto pr-1 pt-1">
                    {visibleVariants.length === 0 ? (
                      <div className="p-6 text-center text-xs text-gray-400 border border-dashed rounded-xl">
                        Tidak ada kombinasi warna &amp; minus yang cocok.
                      </div>
                    ) : (
                      visibleVariants.map((variant) => {
                        const out = Number(variant.stock_global || 0) <= 0;
                        const unitPrice = getEffectiveUnitPrice(variant, currentCustomer?.customer_level).price;
                        const inCartQty = cart.find((c) => c.id === variant.id)?.qty || 0;

                        return (
                          <div
                            key={variant.id}
                            className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                              out
                                ? "opacity-55 bg-gray-50 dark:bg-[#1a1d24] border-gray-200 dark:border-gray-800"
                                : "bg-white dark:bg-[#13151a] border-gray-200 dark:border-gray-800 hover:border-blue-500 hover:bg-blue-50/30 dark:hover:bg-blue-950/20"
                            }`}
                          >
                            <button
                              type="button"
                              disabled={out}
                              onClick={() => {
                                if (replaceCartItemId) {
                                  replaceCartItemWithVariant(replaceCartItemId, variant);
                                } else {
                                  addToCart(variant);
                                }
                                setActiveVariantGroup(null);
                              }}
                              className="flex-1 min-w-0 text-left disabled:cursor-not-allowed cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-bold text-sm text-gray-900 dark:text-gray-100 truncate">
                                  {variant.name}
                                </p>
                                {inCartQty > 0 && (
                                  <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-[10px] font-bold">
                                    Di keranjang: {inCartQty}x
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                                <span className="font-mono text-gray-500">{variant.product_code}</span>
                                {variant.color && (
                                  <span className="px-1.5 py-0.5 rounded bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 font-semibold">
                                    Warna: {variant.color}
                                  </span>
                                )}
                                {variant.sku && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold">
                                    {variant.sku}
                                  </span>
                                )}
                              </div>
                            </button>

                            <div className="flex items-center gap-2 shrink-0">
                              <div className="text-right">
                                <p className="font-bold text-sm text-blue-600 dark:text-blue-400">
                                  Rp {Number(unitPrice || 0).toLocaleString("id-ID")}
                                </p>
                                <span
                                  className={`inline-block mt-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                    out
                                      ? "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                                      : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                  }`}
                                >
                                  {out ? "HABIS" : `Stok: ${variant.stock_global}`}
                                </span>
                              </div>
                              {!replaceCartItemId && !out && (
                                <button
                                  type="button"
                                  onClick={() => addToCart(variant)}
                                  title="Tambah +1 lagi tanpa menutup popup (untuk sepasang beda minus)"
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs whitespace-nowrap"
                                >
                                  +1 Lagi
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setActiveVariantGroup(null)}
                    className="w-full"
                  >
                    Tutup
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}



