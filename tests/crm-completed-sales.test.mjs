import assert from 'node:assert/strict';
import test from 'node:test';
import {buildCompletedSales, dashboardPaymentData, invoiceAccountingBasis} from '../server/completed-sales.mjs';
import {traceSaleDocuments} from '../server/sale-document-trace.mjs';

const document = (documentId, documentSerial, totalWithoutVat, extra = {}) => ({
  documentId, documentSerial, totalWithoutVat, grandTotal: totalWithoutVat, contactId: '1', publishedOn: '2026-01-01', items: [], ...extra,
});
function fixture(includeBalance, invoiceAmount = 80) {
  const quote = document('1', 'QT2026010001', 100, {items: [
    {name: 'Sigen Battery', total: 72}, {name: 'ANDSolar Optimizer', total: 48},
  ]});
  const deposit = document('2', 'INV2026010002', 20, {reference: quote.documentSerial});
  const balance = document('3', 'INV2026010003', invoiceAmount, {reference: quote.documentSerial});
  const billing = document('4', 'BL2026010004', 80, {reference: balance.documentSerial});
  const paid = {status: '5', statusString: 'paid'};
  const receipts = [document('5', 'RE2026010005', 20, {...paid, reference: deposit.documentSerial})];
  if (includeBalance) receipts.push(document('6', 'RE2026010006', 80,
    {...paid, reference: billing.documentSerial, publishedOn: '2026-02-01'}));
  const invoices = new Map([[deposit.documentId,deposit], [balance.documentId,balance]]);
  const trace = traceSaleDocuments([['3',[quote]], ['5',[billing]], ['7',invoices.values()], ['9',receipts]], {strictContact:true});
  return buildCompletedSales([quote], invoices, trace);
}

test('held after deposit, completed once on final paid receipt, allocated across brands', () => {
  const [pending] = fixture(false).jobs;
  assert.equal(pending.reason, 'รอรับเงินให้ครบ');
  assert.equal(pending.received, 2000);
  assert.equal(pending.remaining, 8000);
  const result = fixture(true);
  assert.equal(result.jobs.length, 1);
  const [closed] = result.jobs;
  assert.equal(closed.reason, '');
  assert.equal(closed.date, '2026-02-01');
  assert.equal(closed.billed, 10000);
  assert.equal(closed.received, 10000);
  assert.equal(closed.remaining, 0);
  assert.deepEqual(closed.lines.map(line => line.cents), [6000,4000]);
  assert.deepEqual(result.products.map(product => product.brand), ['Sigenergy','AndSolar']);
  assert.equal(closed.invoices.length, 2);
  assert.equal(closed.receipts.length, 2);
  assert.equal(closed.billing.length, 1);
});

test('holds payment-complete jobs when invoice and quotation totals differ', () => {
  assert.equal(fixture(true, 85).jobs[0].reason, 'ตรวจยอด INV เทียบกับใบเสนอราคา');
});

test('dashboard counts received installments separately from the once-per-job total', () => {
  const combined = dashboardPaymentData({
    meta: {},
    products: [],
    receiptTotals: [['5', 'RE1', '2026-01-01', 'ฝ่ายขาย'], ['6', 'RE2', '2026-02-01', 'ฝ่ายขาย']],
    rows: [ ['5', 'RE1', '2026-01-01', '', '', '', '', '', '', 0, '', 200000, 200000],
      ['6', 'RE2', '2026-02-01', '', '', '', '', '', '', 0, '', 2000000, 2000000] ],
    completedSales: {
      products: [{key: 'x', name: 'Sigen Battery', brand: 'Sigenergy', category: 'Battery'}],
      jobs: [{id: '1', number: 'QT1', date: '2026-02-01', expected: 200000000,
        receipts: [{id: '6', date: '2026-02-01'}], lines: [{key: 'x', cents: 200000000}], reason: ''}],
    },
  });
  const total = rows => rows.reduce((sum, row) => sum + row[12], 0);
  assert.equal(total(combined.rows.filter(row => row[0].startsWith('qt:'))), 2000000);
  assert.equal(total(combined.rows.filter(row => !row[0].startsWith('qt:'))), 2200000);
});

test('invoice dashboard uses issuance dates and pre-deposit product prices', () => {
  const input = {
    products: [{key:'sig', name:'Sigen Battery', brand:'Sigenergy', category:'Battery'}],
    rows: [
      ['10','INV2025120010','2025-12-30','S','C','sig','Sigen Battery','Sigenergy','Battery',1,'pcs',100,80,'invoiceReceived',false],
      ['11','INV2025120011','2025-12-28','S','C','deposit','รับมัดจำ','เงินมัดจำสินค้า','มัดจำ',1,'',20,20,'invoiceReceived',false],
    ],
    invoiceAccounting: {'10':{net:100,gross:107}},
  };
  const snapshot = {
    products: [], rows: [['15','RE2026010015','2026-01-05']], receiptTotals: [],
    completedSales: {products:[], jobs:[{id:'1', number:'QT2025120001', reason:'', lines:[{key:'sig',cents:10000}],
      date:'2026-01-05', expected:10000, expectedGross:10700, receipts:[], invoices:[{id:'10'}, {id:'11'}]}]},
  };
  const data = dashboardPaymentData(snapshot,input);
  assert.deepEqual(data.rows.filter(row => String(row[0]).includes('inv:')).map(row => [row[0],row[2],row[12]]), [
    ['inv:10','2025-12-30',100], ['paid-inv:10','2025-12-30',100],
  ]);
  assert.equal(data.rows.find(row => row[0]==='qt:1')[2],'2026-01-05');
  assert.equal(new Map(data.completedGross).get('inv:10'),107);
});

test('invoice reporting retains discounts and counts only the billed portion for explicit installments', () => {
  const product = {total:100, vatRate:7};
  const invoice = {subTotal:100, totalAfterDiscount:90, totalWithoutVat:72, grandTotal:77.04, isVat:true, items:[product]};
  assert.deepEqual(invoiceAccountingBasis(invoice), {net:90,gross:96.30});
  assert.deepEqual(invoiceAccountingBasis({...invoice, referencedByMe:[{type:'3'}]}), {net:72,gross:77.04});
  assert.deepEqual(invoiceAccountingBasis({...invoice, referencedToMe:[{type:3}]}), {net:72,gross:77.04});
});
