import test from 'node:test';
import assert from 'node:assert/strict';
import {priceSigSales} from '../sales-site/profit-pricing.mjs';
import {defaultCommissionRule} from '../sales-site/commission-rules.mjs';
import {findCommissionQuotes} from '../server/commission-evidence.mjs';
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
  assert.equal(price('2026-11-30',2000).commissionCents,null);
  assert.equal(price('2026-10-09',2500).matchedPriceEdition,undefined);
  assert.equal(price('2026-11-30',2500).priceEdition,'Q4');
});

test('changing the start date or replacing prices changes the result on the same receipt', () => {
  const schedule = [{revision:'Q3 (ล่าสุด)',from:'2026-10-09'}, {revision:'Q4',from:'2026-11-20'}];
  assert.equal(price('2026-11-19',2000,{...catalog,priceSchedule:schedule}).commissionCents,1000);
  assert.equal(price('2026-11-20',2000,{...catalog,priceSchedule:schedule}).commissionCents,null);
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
  assert.deepEqual(tierConfirmed.costChoices.map(({revision}) => revision), ['Q4', 'Q3 (ล่าสุด)', 'Q3 (เก่า)']);

  decisions.set('B:' + initial.lineKey, {choice:tierConfirmed.costChoices[0].choice, reference:'QT123'});
  const complete = calculate();
  assert.equal(complete.baseCents, 90000);
  assert.equal(complete.baseNeedsReview, false);
  assert.equal(complete.commissionCents, tierConfirmed.commissionCents);
});

test('tests RE first for each product, then only the edition in effect on the linked QT date', () => {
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
  const quote = {number:'QT123', date:'2026-11-10', items:[{name:'Sensor'}, {name:'Gateway'}]};
  const quotesByDocument = new Map([['receipts:1', [quote]]]);
  const {commissionItems:items} = priceSigSales({meta:{source:'receipts'},rows},'2026-12',data,
    {datedPricing:true,rules:[{...rule, effectiveFrom:'2026-12-01'}], quotesByDocument});
  assert.deepEqual(items.map(item => item.matchedPriceEdition), ['Q3 (ล่าสุด)', 'Q4', undefined]);
  assert.deepEqual(items.map(item => item.baseCents), [80000, 130000, null]);
  assert.deepEqual(items[0].groupsAndLevels, ['Resi · Certified Dealer']);
  assert.ok(items[0].costChoices.some(choice => choice.revision === 'Q3 (เก่า)'));
  assert.equal(items[2].baseNeedsReview, true);
  assert.equal(items[0].ruleDate, '2026-12-01');
  assert.equal(items[2].commissionCents, null);
  quotesByDocument.set('receipts:1', [{...quote, date:'2026-12-10'}]);
  const olderOnly = priceSigSales({meta:{source:'receipts'},rows},'2026-12',data,
    {datedPricing:true,rules:[rule], quotesByDocument}).commissionItems[0];
  assert.equal(olderOnly.matchedPriceEdition, undefined);
  assert.equal(olderOnly.commissionCents, null);
});


test('linked quotation lookup returns the opening date for a regular receipt item', async () => {
  const receipt = {documentId:1, contactId:12, items:[{name:'Sensor', description:'อ้างอิง QT2026120010'}]};
  const quote = {documentId:2, contactId:12, documentSerial:'QT2026120010', publishedOn:'2026-12-10T00:00:00', items:[{name:'Sensor'}]};
  const result = await findCommissionQuotes(async path => {
    assert.match(path, /^quotations\?/);
    return {data:{list:[quote]}};
  }, async path => path === 'receipts/1' ? receipt : quote, 'receipts', '1');
  assert.equal(result[0].date, '2026-12-10');
});

test('price evidence shows matching columns across editions while the suggestion uses the applicable tier', async () => {
  const {suggestDocumentTier} = await import('../sales-site/commission-price-evidence.mjs');
  const currentWithSamePrice = {...current, prices:{A2:[200000]}};
  const data = {...catalog, products:[currentWithSamePrice]};
  const matched = price('2026-10-09', 2000, data);
  assert.deepEqual(matched.readPriceSlots().filter(slot => slot.cents === 200000)
    .map(slot => [slot.revision, slot.column]), [['Q3 (ล่าสุด)', 'J'], ['Q3 (ล่าสุด)', 'L'], ['Q4', 'U']]);
  const unmatched = price('2026-10-09', 9999, data);
  assert.deepEqual(suggestDocumentTier([matched, matched, unmatched]), {group:'Resi',level:'C2',count:2,total:3});
  assert.equal(suggestDocumentTier([matched, unmatched]), undefined);
});
