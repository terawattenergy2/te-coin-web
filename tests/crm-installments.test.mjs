import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileInstallments} from '../sales-site/profit-deposits.mjs';
import {splitReceiptExpected} from '../server/sales-review-data.mjs';
import {priceSigSales} from '../sales-site/profit-pricing.mjs';

const items = [
  ['Sigen Sensor TPX-CH', 5800, 4640],
  ['Sigen Gateway Home TP 30K', 13200, 10560],
];
const closingRows = items.map(([model, raw, net]) => [
  '2','RE2026120098','2026-12-16','Seller','Customer','',model,'Sigenergy','',1,'pcs',
  raw,net,'paid',false,19000,15200,'',0,0,'','',
]);
const receipt = (id, number, date, net, refs, full) =>
  [id,number,date,'Seller','Customer',null,false,net,[],[],[],'',refs,'42',net * 1.07,full];
const balance = receipt('2','RE2026120098','2026-12-16',15200,['INV1'],19000);
const deposit = receipt('1','RE1','2026-11-20',3800,['INV1'],null);
const depositRow = ['1','RE1','2026-11-20','Seller','Customer','','เงินมัดจำ','Sigenergy','',0,'',3800,3800,
  'paid',false,3800,3800,'',0,0,'','เงินมัดจำ'];

test('80 percent receipt remains pending until a uniquely linked paid deposit closes the order', () => {
  for (const receipts of [[balance], [balance, {...deposit, 12:['OTHER']}], [balance, {...deposit, 7:3799}]]) {
    const report = {receiptTotals:receipts, rows:[...closingRows, depositRow]};
    const reconciliation = reconcileInstallments(report);
    assert.equal(reconciliation.payments.get(closingRows[0]).complete, false);
    const priced = priceSigSales({...report, ...reconciliation}, '2026-12', null);
    assert.equal(priced.sales, 0);
    assert.equal(priced.commissionItems[0].paymentPending, true);
    assert.equal(priced.issues[0].kind, 'payment');
  }
  const report = {receiptTotals:[balance, deposit], rows:[...closingRows, depositRow]};
  const reconciliation = reconcileInstallments(report);
  assert.equal(reconciliation.suppressed.has(depositRow), true);
  assert.deepEqual(closingRows.map(row => reconciliation.payments.get(row).net), [580000, 1320000]);
  assert.equal(priceSigSales({...report, ...reconciliation}, '2026-12', null).sales, 1900000);
  assert.equal(priceSigSales({...report, ...reconciliation}, '2026-11', null).sales, 0);
});

test('legacy receipt gaps recognize split payments while ordinary discounts remain eligible', () => {
  const inferred = reconcileInstallments({receiptTotals:[balance.slice(0,15)], rows:closingRows});
  assert.equal(inferred.payments.get(closingRows[0]).expected, 1900000);
  const doc = {totalWithoutVat:15200, vatAmount:1064, items:items.map(([name,total]) => ({name,total}))};
  assert.equal(splitReceiptExpected(doc), 19000);
  assert.equal(splitReceiptExpected({...doc, discountAmount:3800}), null);
});
