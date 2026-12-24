import test from 'node:test';
import assert from 'node:assert/strict';
import {crmDate, crmDocument} from '../server/crm-period.mjs';
import {fetchPaidReviewReceipts, loadInvoiceReview, loadSalesReview} from '../server/sales-review-sync.mjs';
import {loadSaleSuccess} from '../server/sale-success.mjs';
import {readProfitExpenses} from '../server/profit-sources.mjs';
import {validMonth} from '../sales-site/profit-calculation.mjs';
import {findCommissionQuotes} from '../server/commission-evidence.mjs';

const docs = ['2025-12-31', '2026-01-01', '2027-01-01', null].map((publishedOn,i) => ({
  documentId: String(i+1), documentSerial:'DOC'+i, publishedOn, status:5, statusString:'paid',
  contactId:1, items:[{name:'Panel',quantity:1,total:100}], grandTotal:100,
  payments:{paymentDate:'2026-01-01',collected:100},
}));
const page = (list,totalDocument=list.length) => ({data:{list,totalDocument}});
test('calendar boundary, invalid dates and future years', () => {
  assert.equal(crmDate('2026-01-01T00:00:00+07:00'),true);
  assert.equal(crmDate('2026-02-29'),false);
  assert.equal(crmDocument({documentDate:'2027-04-01'}),true);
  assert.deepEqual(['2025-12','2026-01','2027-01'].map(validMonth),[false,true,true]);
});
test('a full old page does not hide later pages',async () => {
  const data = await fetchPaidReviewReceipts(async path =>
    page(path.includes('currentPage=1') ? docs.slice(0,1) : docs.slice(1),4),0);
  assert.deepEqual(data.map(doc => doc.documentId),['2','3']);
});
test('invoice totals, receipts and product lines share the same scope',async () => {
  const flow = async path => page(/^(receipts|tax-invoices)\?/.test(path) ? docs : []);
  for (const data of [await loadInvoiceReview(flow,0),await loadSalesReview(flow,0)]) {
    assert.equal(data.meta.documents,2);
    assert.deepEqual(data.receiptTotals.map(row => row[2]).sort(),['2026-01-01','2027-01-01']);
    assert.equal(data.rows.length,2);
    assert.ok(data.rows.every(row => crmDate(row[2])));
  }
});
test('sale success excludes old and undated quotes',async () => {
  const data = await loadSaleSuccess(async () => page(docs));
  assert.deepEqual(data.rows.map(row => row.date),['2027-01-01','2026-01-01']);
});
test('payment in January does not bring an old expense into payroll',async () => {
  const expenses = docs.map(doc => ({...doc,items:[{nameLocal:'เงินเดือน',total:100}]}));
  const data = await readProfitExpenses(async () => page(expenses));
  assert.equal(data.documentsChecked,2);
  assert.equal(data.months['2026-01'].salary.length,2);
  assert.ok(!data.payrollAudit['2025-12']);
});
test('an old receipt cannot provide commission evidence',async () => {
  assert.deepEqual(await findCommissionQuotes(null, async () => docs[0], 'receipts','1',[],crmDocument),[]);
});

import {newestFirst} from '../server/crm-period.mjs';
import {createHostedReview} from '../server/sales-review-hosted.mjs';
test('newest first stops on the boundary page while preserving 2028', async () => {
  const list = Array.from({length:200}, (_,i) => ({...docs[0],documentId:String(i), publishedOn:i===0?'2028-12-31':i===1?'2026-01-01':'2025-12-31'}));
  const flow = newestFirst(async path => {
    assert.match(path,/currentPage=1&/);
    assert.match(decodeURIComponent(path),/publishedOn.*desc/);
    return page(list,500);
  });
  assert.equal((await fetchPaidReviewReceipts(flow,0)).length,2);
  assert.equal((await loadSaleSuccess(flow)).rows.length,2);
  assert.equal((await readProfitExpenses(flow)).documentsChecked,2);
});
test('legacy removal requires successful replacement and targets only generated files',async t => {
  const ops = [];
  let fail = true;
  t.mock.method(globalThis,'fetch',async (url,options) => {
    ops.push(options.method);
    if (options.method==='DELETE') assert.deepEqual(JSON.parse(options.body).prefixes,['test/tax-invoices.json.gz']);
    return new Response(null,{status:fail ? 503 : 200});
  });
  const store = createHostedReview({url:'https://test.invalid',key:'stub',source:'test'});
  await assert.rejects(store.saveSnapshot('tax-invoices-2026',{}));
  fail = false;
  await store.saveSnapshot('profit-inputs-2026-12',{});
  await store.saveSnapshot('tax-invoices-2026',{});
  assert.deepEqual(ops,['POST','POST','POST','DELETE']);
});
