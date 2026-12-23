import test from 'node:test';
import assert from 'node:assert/strict';
import {priceSigSales} from '../sales-site/profit-pricing.mjs';

test('CRM stores the selected DDP edition independently of commission', () => {
  const product = {model:'Sensor', sku:'1', group:'Neo & Micro', cost:1828.5, prices:{A1:[230000]}, customerPrices:{}};
  const catalog = {version:'v', products:[product], historicalPrices:[{...product, revision:'Q3 (ล่าสุด)', cost:1791.4}]};
  const row = [1,'RE','2026-10-28','','','','Sensor','Sigenergy','',1,'pcs',2300,2300];
  const decisions = new Map();
  const calculate = () => priceSigSales({rows:[row]}, '2026-10', catalog, {decisions}).commissionItems[0];
  const initial = calculate();
  assert.equal(initial.baseCents, null);
  assert.deepEqual(initial.costChoices.map(({revision,cost}) => [revision,cost]), [
    ['Q4',1828.5], ['Q3 (ล่าสุด)',1791.4],
  ]);
  for (const edition of initial.costChoices) {
    decisions.set('B:' + initial.lineKey, {choice:edition.choice, reference:'QT123'});
    const confirmed = calculate();
    assert.equal(confirmed.baseCents, Math.round(edition.cost * 100));
    assert.equal(confirmed.costConfirmation.reference, 'QT123');
    assert.equal(confirmed.commissionCents, initial.commissionCents);
  }
  decisions.set('B:' + initial.lineKey, {choice:initial.costChoices[0].choice, reference:'QT123'});
  catalog.products[0].cost = 1950;
  assert.equal(calculate().baseCents, null);
});

test('received Sigenergy voucher restores the profit basis without changing commission', () => {
  const row = [1,'RE2026110114','2026-11-25','','','','Neo BAT 8.0','Sigenergy','',1,'EA',58000,48000];
  const catalog = {version:'v', products:[
    {model:'Neo BAT 8.0', sku:'neo', group:'Neo & Micro', cost:49141.17, prices:{A1:[5800000]}},
  ]};
  const decisions = new Map();
  const calculate = (dashboardRevenue = true) => priceSigSales(
    {rows:[row]}, '2026-11', catalog, {dashboardRevenue, decisions});
  const before = calculate().commissionItems[0];
  assert.equal(before.baseNeedsReview, true);
  assert.equal(before.allocatedDiscountCents, 1000000);
  const key = 'V:' + before.lineKey;
  decisions.set(key, {voucherCents:1000000, reference:'VOUCHER-1'});
  const result = calculate();
  assert.equal(result.sales, 5800000);
  assert.equal(result.voucherTotal, 1000000);
  assert.equal(result.base, 4914117);
  assert.equal(result.sales - result.base, 885883);
  assert.equal(result.commissionItems[0].baseNeedsReview, false);
  assert.equal(result.commissionItems[0].commissionCents, before.commissionCents);
  assert.equal(calculate(false).sales, 4800000);
  row[11] = 57322.03;
  const allocated = calculate().commissionItems[0];
  assert.equal(allocated.allocatedDiscountCents, 932203);
  decisions.set('V:' + allocated.lineKey, {voucherCents:1000000, reference:'VOUCHER-1'});
  assert.equal(calculate().sales, 5800000);
});
