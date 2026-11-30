import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getEffectiveUnitPrice,
  calculateCartSummary,
  calculateAutoMemberPrices,
} from '../pricing.ts';

const sampleProducts = [
  { id: 'p1', name: 'Adelio', price_regular: 40000, price_gold: 37000, price_vip: 35000 },
  { id: 'p2', name: 'Adore vol II', price_regular: 40000, price_gold: 37000, price_vip: 35000 },
  { id: 'p3', name: 'Acne Patch', price_regular: 4000, price_gold: 2000, price_vip: 1000 },
];

test('Reguler customer: uses price_regular, 0 member savings, upselling off for 1 qty', () => {
  const res = calculateCartSummary([{ ...sampleProducts[0], qty: 1 }], 'REGULER', 0, {
    hasCustomerSelected: true,
    manualUpsellingFlag: false,
  });
  assert.equal(res.subtotalRegular, 40000);
  assert.equal(res.subtotalEffective, 40000);
  assert.equal(res.memberSavings, 0);
  assert.equal(res.totalAkhir, 40000);
  assert.equal(res.pointsEarned, 4);
  assert.equal(res.isUpselling, false);
});

test('Gold customer + 2 items: applies Gold price once without double discount and marks upselling', () => {
  const res = calculateCartSummary(
    [
      { ...sampleProducts[0], qty: 1 },
      { ...sampleProducts[1], qty: 1 },
    ],
    'GOLD',
    0,
    { hasCustomerSelected: true, manualUpsellingFlag: false }
  );
  assert.equal(res.subtotalRegular, 80000);
  assert.equal(res.subtotalEffective, 74000);
  assert.equal(res.memberSavings, 6000);
  assert.equal(res.totalAkhir, 74000);
  assert.equal(res.subtotalRegular - res.memberSavings, res.totalAkhir);
  assert.equal(res.pointsEarned, 7);
  assert.equal(res.isUpselling, true);
});

test('VIP customer + 2 items (Bug #5 scenario): Subtotal 80.000 - Potongan VIP 10.000 = Total Akhir 70.000', () => {
  const res = calculateCartSummary(
    [
      { ...sampleProducts[0], qty: 1 },
      { ...sampleProducts[1], qty: 1 },
    ],
    'VIP',
    0,
    { hasCustomerSelected: true, manualUpsellingFlag: false }
  );
  assert.equal(res.subtotalRegular, 80000);
  assert.equal(res.subtotalEffective, 70000);
  assert.equal(res.memberSavings, 10000);
  assert.equal(res.totalAkhir, 70000);
  assert.equal(res.pointsEarned, 7);
  assert.equal(res.isUpselling, true);
});

test('VIP customer + manual discount + upselling manual toggle: combines cleanly without double-counting', () => {
  const res = calculateCartSummary(
    [{ ...sampleProducts[0], qty: 1 }],
    'VIP',
    5000,
    { hasCustomerSelected: true, manualUpsellingFlag: true }
  );
  assert.equal(res.subtotalRegular, 40000);
  assert.equal(res.memberSavings, 5000);
  assert.equal(res.manualDiscount, 5000);
  assert.equal(res.totalAkhir, 30000);
  assert.equal(res.pointsEarned, 3);
  assert.equal(res.isUpselling, true);
});

test('Manual discount exceeding subtotal is clamped so totalAkhir never goes negative', () => {
  const res = calculateCartSummary([{ ...sampleProducts[0], qty: 1 }], 'GOLD', 100000, {
    hasCustomerSelected: false,
  });
  assert.equal(res.manualDiscount, 37000);
  assert.equal(res.totalAkhir, 0);
  assert.equal(res.pointsEarned, 0);
});

test('Umum (no customer selected): earns 0 loyalty points and falls back to regular price', () => {
  const u = getEffectiveUnitPrice(sampleProducts[0], null);
  assert.equal(u.price, 40000);
  assert.equal(u.isMemberPrice, false);
  const res = calculateCartSummary([{ ...sampleProducts[0], qty: 2 }], null, 0, {
    hasCustomerSelected: false,
  });
  assert.equal(res.totalAkhir, 80000);
  assert.equal(res.pointsEarned, 0);
  assert.equal(res.isUpselling, true);
});

test('calculateAutoMemberPrices computes Gold -3k / VIP -5k and clamps to >= 0', () => {
  assert.deepEqual(calculateAutoMemberPrices(40000, 3000, 5000), {
    priceGold: 37000,
    priceVip: 35000,
  });
  assert.deepEqual(calculateAutoMemberPrices(3000, 3000, 5000), {
    priceGold: 0,
    priceVip: 0,
  });
  assert.deepEqual(calculateAutoMemberPrices(40000, 4000, 7500), {
    priceGold: 36000,
    priceVip: 32500,
  });
});
