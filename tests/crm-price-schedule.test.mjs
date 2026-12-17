import test from 'node:test';
import assert from 'node:assert/strict';
import {priceSigSales} from '../sales-site/profit-pricing.mjs';
import {defaultCommissionRule} from '../sales-site/commission-rules.mjs';
import {parseProfitCatalog} from '../server/profit-sources.mjs';

const tier = (level, column, cents, label) => ({level, column, cents, label});
const model = {model:'Sensor', sku:'1', group:'Resi', cost:900, customerPrices:{}};
const current = {...model, prices:{A2:[250000]}};
const q3 = {...model, revision:'Q3 (ล่าสุด)', prices:{C1:[200000], C2:[200000], A1:[210000]},
  priceCells:[tier('C1','J',200000,'Gold'), tier('C2','L',200000,'Certified Dealer'), tier('A1','T',210000,'Installer')]};
const old = {...model, revision:'Q3 (เก่า)', prices:{C1:[190000]}};
const catalog = {version:'20261109', effectiveFrom:'2026-11-30', products:[current], historicalPrices:[old,q3]};
const rule = {...defaultCommissionRule, effectiveFrom:'2026-08-07', specialFrom:'', specialTo:''};

function price(date, value, currentCatalog = catalog, decisions = new Map()) {
  const row = [1,'RE1',date,'Seller','','','Sensor','Sigenergy','',1,'pcs',value,value];
  return priceSigSales({meta:{source:'receipts'},rows:[row]},date.slice(0,7),currentCatalog,{datedPricing:true,rules:[rule],decisions}).commissionItems[0];
}

test('receipt date selects exactly one price edition and the rightmost matching column', () => {
  assert.equal(price('2026-08-06',1900).commissionCents,null);
  assert.equal(price('2026-08-07',1900).priceEdition,'Q3 (เก่า)');
  const match = price('2026-10-09',2000);
  assert.deepEqual(match.groupsAndLevels,['Resi · Certified Dealer']);
  assert.equal(match.commissionCents,1000);
  assert.equal(price('2026-11-29',2000).priceEdition,'Q3 (ล่าสุด)');
  assert.equal(price('2026-11-30',2000).matchedPriceEdition,'Q3 (ล่าสุด)');
  assert.equal(price('2026-11-30',2000).commissionCents,1000);
  assert.equal(price('2026-10-09',2500).matchedPriceEdition,'Q4');
  assert.equal(price('2026-11-30',2500).priceEdition,'Q4');
});

test('changing the start date or replacing prices changes the result on the same receipt', () => {
  const schedule = [{revision:'Q3 (ล่าสุด)',from:'2026-10-09'}, {revision:'Q4',from:'2026-11-20'}];
  assert.equal(price('2026-11-19',2000,{...catalog,priceSchedule:schedule}).commissionCents,1000);
  assert.equal(price('2026-11-20',2000,{...catalog,priceSchedule:schedule}).matchedPriceEdition,'Q3 (ล่าสุด)');
  const replacement = {...model, revision:'December', prices:{C1:[210000], A2:[210000]},
    priceCells:[tier('C1','J',210000,'Gold'),tier('A2','U',210000,'Retail')]};
  const updated = {...catalog,historicalPrices:[old,q3,replacement],priceSchedule:[...schedule,{revision:'December',from:'2026-12-01'}]};
  assert.ok(parseProfitCatalog(updated));
  assert.deepEqual(price('2026-12-01',2100,updated).groupsAndLevels,['Resi · Retail']);
  assert.equal(parseProfitCatalog({...updated,priceSchedule:[...schedule,{revision:'December',from:'2026-11-20'}]}),null);
});

test('a saved receipt Tier leaves unmatched B pending until its effective-edition DDP is confirmed', () => {
  const decisions = new Map();
  const calculate = () => price('2026-12-16', 2400, catalog, decisions);
  const initial = calculate();
  decisions.set(initial.lineKey, {
    group:'Resi', level:'A2', reference:'QT123', pricingContext:initial.pricingContext,
  });
  const tierConfirmed = calculate();
  assert.ok(tierConfirmed.commissionCents != null);
  assert.equal(tierConfirmed.baseCents, null);
  assert.equal(tierConfirmed.baseNeedsReview, true);
  assert.deepEqual(tierConfirmed.costChoices.map(({revision}) => revision), ['Q4']);

  decisions.set('B:' + initial.lineKey, {choice:tierConfirmed.costChoices[0].choice, reference:'QT123'});
  const complete = calculate();
  assert.equal(complete.baseCents, 90000);
  assert.equal(complete.baseNeedsReview, false);
  assert.equal(complete.commissionCents, tierConfirmed.commissionCents);
});

test('looks up each product in the receipt and uses the newest matching alternate edition', () => {
  const extra = {model:'Gateway', sku:'2', group:'Resi', cost:1300, prices:{A2:[190000]}};
  const data = {...catalog, products:[current, extra], historicalPrices:[
    {...old, cost:700, prices:{C1:[200000]}},
    {...q3, cost:800},
  ]};
  const rows = [
    [1,'RE1','2026-12-16','Seller','','','Sensor','Sigenergy','',1,'pcs',2000,2000],
    [1,'RE1','2026-12-16','Seller','','','Gateway','Sigenergy','',1,'pcs',1900,1900],
    [1,'RE1','2026-12-16','Seller','','','Sensor','Sigenergy','',1,'pcs',2400,2400],
  ];
  const {commissionItems:items} = priceSigSales({meta:{source:'receipts'},rows},'2026-12',data,
    {datedPricing:true,rules:[rule]});
  assert.deepEqual(items.map(item => item.matchedPriceEdition), ['Q3 (ล่าสุด)', 'Q4', undefined]);
  assert.deepEqual(items.map(item => item.baseCents), [80000, 130000, null]);
  assert.deepEqual(items[0].groupsAndLevels, ['Resi · Certified Dealer']);
  assert.ok(items[0].costChoices.some(choice => choice.revision === 'Q3 (เก่า)'));
  assert.equal(items[2].baseNeedsReview, true);
});
