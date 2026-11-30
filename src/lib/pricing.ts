export type CustomerLevel = 'REGULER' | 'GOLD' | 'VIP' | string | null | undefined;

export interface PricedProduct {
  id: string;
  name?: string;
  price_regular?: number | null;
  price_gold?: number | null;
  price_vip?: number | null;
}

export interface CartItemInput extends PricedProduct {
  qty: number;
}

export interface EffectivePriceResult {
  price: number;
  regularPrice: number;
  isMemberPrice: boolean;
  level: string;
}

export interface CartSummaryResult {
  subtotalRegular: number;
  subtotalEffective: number;
  memberSavings: number;
  manualDiscount: number;
  totalAkhir: number;
  totalItemQty: number;
  pointsEarned: number;
  isUpselling: boolean;
}

/**
 * Mengembalikan harga satuan efektif berdasarkan level member pelanggan.
 */
export function getEffectiveUnitPrice(
  product: PricedProduct,
  customerLevel?: CustomerLevel
): EffectivePriceResult {
  const regPrice = Math.max(0, Number(product.price_regular || 0));
  const level = (customerLevel || '').toUpperCase().trim();

  if (level === 'VIP' && product.price_vip != null && Number(product.price_vip) > 0) {
    const vipPrice = Number(product.price_vip);
    return {
      price: vipPrice,
      regularPrice: regPrice,
      isMemberPrice: vipPrice < regPrice,
      level: 'VIP',
    };
  }

  if (level === 'GOLD' && product.price_gold != null && Number(product.price_gold) > 0) {
    const goldPrice = Number(product.price_gold);
    return {
      price: goldPrice,
      regularPrice: regPrice,
      isMemberPrice: goldPrice < regPrice,
      level: 'GOLD',
    };
  }

  return {
    price: regPrice,
    regularPrice: regPrice,
    isMemberPrice: false,
    level: level || 'REGULER',
  };
}

/**
 * Menghitung ringkasan keranjang POS dengan pendekatan konsisten:
 * Subtotal Reguler - Potongan Member - Potongan Harga Manual = Total Akhir.
 * Menjamin potongan member tidak pernah terhitung ganda.
 */
export function calculateCartSummary(
  items: CartItemInput[],
  customerLevel?: CustomerLevel,
  manualDiscountInput: number = 0,
  options?: {
    hasCustomerSelected?: boolean;
    manualUpsellingFlag?: boolean;
    pointRateRp?: number;
  }
): CartSummaryResult {
  const pointRate = options?.pointRateRp && options.pointRateRp > 0 ? options.pointRateRp : 10000;

  let subtotalRegular = 0;
  let subtotalEffective = 0;
  let totalItemQty = 0;

  for (const item of items) {
    const qty = Math.max(0, Number(item.qty || 0));
    if (qty === 0) continue;
    const eff = getEffectiveUnitPrice(item, customerLevel);
    subtotalRegular += eff.regularPrice * qty;
    subtotalEffective += eff.price * qty;
    totalItemQty += qty;
  }

  const memberSavings = Math.max(0, subtotalRegular - subtotalEffective);
  const clampedManualDiscount = Math.min(
    subtotalEffective,
    Math.max(0, Number(manualDiscountInput || 0))
  );
  const totalAkhir = Math.max(0, subtotalEffective - clampedManualDiscount);

  const hasCustomer = Boolean(options?.hasCustomerSelected || (customerLevel && String(customerLevel).trim() !== ''));
  const pointsEarned = hasCustomer ? Math.floor(totalAkhir / pointRate) : 0;
  const isUpselling = Boolean(options?.manualUpsellingFlag) || totalItemQty > 1;

  return {
    subtotalRegular,
    subtotalEffective,
    memberSavings,
    manualDiscount: clampedManualDiscount,
    totalAkhir,
    totalItemQty,
    pointsEarned,
    isUpselling,
  };
}

/**
 * Menghitung otomatis harga member Gold dan VIP dari harga reguler,
 * tidak pernah bernilai negatif.
 */
export function calculateAutoMemberPrices(
  priceRegular: number,
  discountGold: number = 3000,
  discountVip: number = 5000
): { priceGold: number; priceVip: number } {
  const reg = Math.max(0, Number(priceRegular || 0));
  if (reg <= 0) return { priceGold: 0, priceVip: 0 };
  return {
    priceGold: Math.max(0, reg - Math.max(0, Number(discountGold || 0))),
    priceVip: Math.max(0, reg - Math.max(0, Number(discountVip || 0))),
  };
}
