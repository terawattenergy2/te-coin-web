import test from 'node:test';
import assert from 'node:assert/strict';
import {priceSigSales} from '../sales-site/profit-pricing.mjs';

const resi = {model:'Sensor', sku:'1', group:'Resi', cost:100, prices:{C2:[300000]}};
const neo = {...resi, group:'Neo & Micro', cost:110, prices:{C1:[300000], B1:[300000]}};
function price(products, options = {}, value = 3000) {
  const row = [1,'RE','2026-11-25','','','','Sensor','Sigenergy','',1,'pcs',value,value];
  return priceSigSales({rows:[row]}, '2026-11', {products, version:'v'}, options).commissionItems[0];
}
test('Neo M outranks Resi L and Neo J regardless of catalog order', () => {
  for (const products of [[resi, neo],[neo, resi]]) {
    const item = price(products);
    assert.deepEqual(item.groupsAndLevels,['Neo & Micro · B1']);
    assert.equal(item.unitCost,110);
    assert.equal(item.commissionCents,3000);
    assert.equal(item.needsReview,false);
  }
});
test('when only Neo K matches, Resi L wins even at a lower rate', () => {
  const workbook = new Map([[neo.group,{version:'v',products:new Map([['["1","sensor"]',{B1:{Dealer:[300000],KA:[320000]}}]])}]]);
  assert.deepEqual(price([resi,neo],{workbook}).groupsAndLevels,['Resi · C2']);
});
test('same sheet ties, single match, missing price and manual decision', () => {
  assert.deepEqual(price([neo]).groupsAndLevels,['Neo & Micro · B1']);
  const item = price([resi]);
  assert.equal(item.commissionCents,1500);
  assert.equal(price([resi],{},2999).needsReview,true);
  const decisions = new Map([[item.lineKey,{group:'Resi',level:'C2',reference:'QT'}]]);
  assert.equal(price([resi,neo],{decisions}).commissionCents,1500);
});


test('profit keeps dashboard revenue when cost and commission require review', () => {
  const priced = ['Sensor', 'Unknown'].map((model, index) => {
    const row = [String(index), 'INV' + index, '2026-11-25', '', '', '', model, 'Sigenergy', '', 1, 'pcs', 3000, 2400];
    row[26] = {originalNet: 2700};
    return row;
  });
  const result = priceSigSales({meta:{source:'invoices'}, rows:priced}, '2026-11',
    {products:[resi], version:'v'}, {dashboardRevenue:true});
  assert.equal(result.sales, 480000);
  assert.equal(result.matchedBase, 10000);
  assert.equal(result.matchedCommission, 1200);
  assert.equal(result.base, null);
  assert.equal(result.commission, null);
  assert.equal(JSON.parse(result.commissionItems[0].lineKey)[7], 2700);
});

test('zero-priced promotion can be resolved at zero commission and reopened', () => {
  const decisions = new Map();
  const run = value => price([resi], {decisions}, value);
  const zero = run(0);
  assert.equal(zero.canWaiveCommission, true);
  assert.equal(zero.commissionCents, null);
  const key = 'P:' + zero.lineKey;
  decisions.set(key, {noCommission:true});
  assert.equal(run(0).commissionCents, 0);
  assert.equal(run(0).commissionWaived, true);
  assert.equal(run(3000).commissionCents, 1500);
  assert.equal(run(3000).canWaiveCommission, false);
  decisions.set(key, {noCommission:false});
  assert.equal(run(0).commissionCents, null);
});

test('configured products and the FlowAccount coupler alias contribute zero commission', () => {
  const model = {model:'SigenMicro AC Trunk-20P-2.3M-2.5', sku:'1', group:'Resi', cost:100, prices:{C2:[300000]}};
  const catalog = {version:'v',products:[model]};
  const row = [1,'RE','2026-11-25','','','','SigenMicro AC Trunk Coupler 20P-2.3M-2.5','Sigenergy','',1,'pcs',3000,3000];
  const mapping = new Map([[row[6].toLowerCase(),model]]);
  const calculate = options => priceSigSales({rows:[row]},'2026-11',catalog,{productMappings:mapping,...options});
  const exempt = calculate();
  assert.equal(exempt.sales,300000);
  assert.equal(exempt.base,10000);
  assert.equal(exempt.commission,0);
  assert.equal(exempt.commissionItems[0].productCommissionExcluded,true);
  assert.equal(exempt.issues.some(issue => issue.kind === 'C'),false);
  assert.equal(calculate({commissionExclusions:[]}).commission,1500);
});
