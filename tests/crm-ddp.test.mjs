import test from 'node:test';
import assert from 'node:assert/strict';
import {priceSigSales} from '../sales-site/profit-pricing.mjs';
import {calculateProfit} from '../sales-site/profit-calculation.mjs';
const product={model:'Unit',sku:'123',group:'Resi',cost:99,prices:{C1:[20000]},customerPrices:{}};
const catalog={version:'v',products:[product]};
const workbook=new Map([['Resi',{version:'v',products:new Map(),models:new Map([['123','Unit']]),ddp:new Map([['123',120.345]])}]]);
function row(qty=2, date='2026-11-14',seller='A',model='Unit') {
 return [1,'RE',date,seller,'','',model,'Sigenergy','',qty,'pcs',qty*200,qty*200];
}
const price=rows=>priceSigSales({rows},'2026-11',catalog,{includeDdp:true,workbook,from:'2026-11-12',to:'2026-11-15',sellerMatches:n=>n==='A'});
test('DDP uses sold units within cash filters and excludes deposits and excluded rows',()=>{
 const deposit=row(), excluded=row(); deposit[21]='เงินมัดจำ'; excluded[14]=true;
 const p=price([row(),row(5,'2026-11-11'),row(1,'2026-11-12','B'),row(1,'2026-12-10'),deposit,excluded,row(0)]);
 assert.equal(p.ddpCost,24069);
 assert.equal(p.base,24069);
 const r=calculateProfit({},[{...p,commission:100,expenses:[{cents:25}],cif:800,duty:1,excise:2,vat:3,operations:4}]);
 assert.equal(r.cashTotals.importCost,810);
 assert.equal(r.cashNet,p.sales-810-100-25);
});
test('unmatched items keep reference DDP separate from recorded import cost',()=>{
 const p=price([row(),row(1,'2026-11-14','A','Unknown')]);
 assert.equal(p.ddpCost,null);assert.equal(p.matchedDdp,24069);assert.equal(p.ddpMissing,1);
 assert.equal(calculateProfit({},[{...p,commission:100,expenses:[]}]).cashNet,null);
 assert.equal(price([]).ddpCost,0);
});

test('B flags allocated net revenue below cost per receipt line, even for a confirmed cost', () => {
 const discounted = row();
 discounted[1] = 'RE-Discount';
 discounted[12] = 200;
 const regular = row();
 regular[0] = 2;
 regular[1] = 'RE-Regular';
 regular[12] = 240.69;
 const decisions = new Map();
 const calculate = () => priceSigSales({rows:[discounted,regular]}, '2026-11', catalog, {workbook,decisions});
 const initial = calculate();
 const [item, atCost] = initial.commissionItems;
 assert.equal(initial.base, 48138);
 assert.equal(item.baseNeedsReview, true);
 assert.equal(atCost.baseNeedsReview, false);
 assert.match(initial.issues.find(issue => issue.kind === 'B').reason, /ส่วนต่าง 40\.69 บาท/);
 decisions.set('B:' + item.lineKey, {choice:item.costChoices[0].choice, reference:'QT123'});
 const confirmed = calculate().commissionItems[0];
 assert.ok(confirmed.costConfirmation);
 assert.equal(confirmed.baseNeedsReview, true);
});

test('a reconciled prior deposit changes the cost comparison once without increasing sales or commission', async () => {
 const {reconcileCostDeposits} = await import('../sales-site/profit-deposits.mjs');
 const balance = row();
 balance[12] = 200;
 const deposit = row(0, '2026-10-01');
 deposit[0] = 2;
 deposit[12] = 200;
 deposit[21] = 'เงินมัดจำ';
 deposit[25] = ['QT1'];
 const payment = {number:'QT1', net:400, receipts:[
   {id:'2', number:'RE-Deposit', date:'2026-10-01', net:200},
   {id:'1', number:'RE-Balance', date:'2026-11-14', net:200},
 ]};
 const report = {rows:[balance, deposit], installments:[payment]};
 const result = priceSigSales({...report, costDeposits:reconcileCostDeposits(report)}, '2026-11', catalog, {workbook});
 assert.equal(result.sales, 20000);
 assert.equal(result.commissionItems[0].basis, 20000);
 assert.equal(result.commissionItems[0].costBasis, 40000);
 assert.deepEqual(result.commissionItems[0].costDeposit.receipts, ['RE-Deposit']);
 assert.equal(result.commissionItems[0].baseNeedsReview, false);
 assert.equal(reconcileCostDeposits({...report, installments:[payment, {...payment, number:'QT2'}]}).size, 0);
 assert.equal(reconcileCostDeposits({...report, installments:[{...payment, net:500}]}).size, 0);
 assert.equal(reconcileCostDeposits({...report, rows:[balance]}).size, 0);
});

test('sales report holds both A and B for pending lines and flags unit cost above the comparison price', async () => {
 const {defaultCommissionRule} = await import('../sales-site/commission-rules.mjs');
 const regular = row();
 const discounted = row();
 discounted[0] = 2;
 discounted[12] = 200;
 const tooExpensive = {...product, model:'Expensive', sku:'124', cost:210};
 const flagged = row(2, '2026-11-14', 'A', 'Expensive');
 flagged[0] = 3;
 flagged[12] = 440;
 const unmatched = row(1, '2026-11-14', 'A', 'Unknown');
 unmatched[0] = 4;
 const result = priceSigSales({rows:[regular, discounted, flagged, unmatched]}, '2026-11',
  {...catalog, products:[product, tooExpensive]}, {
   workbook, excludePendingTotals:true, rules:[{...defaultCommissionRule,effectiveFrom:'2026-10-01'}],
  });
 assert.equal(result.pendingTotals, 3);
 assert.equal(result.sales, 40000);
 assert.equal(result.matchedBase, 24069);
 assert.equal(result.base, null);
 assert.match(result.commissionItems[2].baseIssue, /ต้นทุนต่อหน่วย/);
});

test('provisional gross uses the displayed amounts without finalizing operating net', async () => {
 const {estimateGrossProfit} = await import('../sales-site/profit-calculation.mjs');
 assert.equal(estimateGrossProfit(25330000, 20173350, 2445764), 2710886);
 assert.equal(estimateGrossProfit(null, 20173350, 2445764), null);
 assert.equal(calculateProfit({sales:25330000, base:null, commission:null}, []).operatingNet, null);
});

test('admin expenses include dated items in partial months and keep undated totals separate', async () => {
 const {adminExpensesForRange} = await import('../sales-site/profit-calculation.mjs');
 const inputs = new Map([['2026-12',{bu:600,expenseItems:[
   {date:'2026-12-10',cents:100}, {date:'2026-12-16',cents:200}, {cents:300},
 ]}]]);
 assert.deepEqual(adminExpensesForRange(['2026-12'],inputs,'2026-12-16','2026-12-31'),
   {subtotal:200,undated:300,missingMonths:0});
 assert.deepEqual(adminExpensesForRange(['2026-12'],inputs,'2026-12-01','2026-12-31'),
   {subtotal:600,undated:0,missingMonths:0});
});
