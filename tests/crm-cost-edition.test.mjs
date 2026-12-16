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
