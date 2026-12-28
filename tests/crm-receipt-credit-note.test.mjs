import test from 'node:test';
import assert from 'node:assert/strict';
import {receiptInvoiceDetail} from '../server/receipt-invoice-detail.mjs';

const invoiceA = {documentType:7, documentId:11, documentSerial:'INV2026080217', documentPaymentAmount:39888.74};
const invoiceB = {documentType:7, documentId:12, documentSerial:'INV2026090005', documentPaymentAmount:1179675};
const credit = {documentType:31, documentId:13, documentSerial:'CN2026090003', documentPaymentAmount:930260};
const receipt = {documentType:9, contactId:123, isBatchDocument:true, totalWithoutVat:'289303.74',
  grandTotal:'289303.74', vatAmount:'0', items:[invoiceA, invoiceB, credit],
  referencedByMe:[{referenceDocumentType:31, referenceId:13}]};

test('batch receipt lists both invoices and subtracts the positive-valued CN once', async () => {
  const endpoints = [];
  const details = {
    'tax-invoices/11': {totalWithoutVat:'37279.20', grandTotal:'39888.74',
      items:[{name:'Aluminum L feet 2W#', total:24408}, {name:'hanger bolt', total:13632}]},
    'tax-invoices/12': {totalWithoutVat:'1102500', grandTotal:'1179675',
      items:[{name:'D Rail 03 (4800)', total:1125000}]},
    'credit-notes/13': {totalWithoutVat:'869401.87', grandTotal:'930260',
      items:[{name:'ส่วนลด Gift voucher 2%', total:869401.87}]},
  };
  const result = await receiptInvoiceDetail(receipt, async (path, id) => {
    endpoints.push(path);
    const ref = receipt.items.find(item => String(item.documentId) === id);
    return {...details[path], documentSerial:ref.documentSerial, contactId:123};
  });
  assert.deepEqual(endpoints, ['tax-invoices/11','tax-invoices/12','credit-notes/13']);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.items.map(item => [item.source,item.netAmount]), [
    ['INV2026080217',23919.84], ['INV2026080217',13359.36], ['INV2026090005',1102500], ['CN2026090003',-869401.87],
  ]);
  assert.deepEqual(result.invoiceReconciliation, {net:270377.33, gross:289303.74, credit:869401.87});
});

test('receipt resolves a single invoice and a separate bill-wide credit by serial only', async () => {
  const refs = [];
  const docs = {
    INV1234: {contactId:123, documentSerial:'INV1234', totalWithoutVat:100, grandTotal:107,
      items:[{name:'สินค้า A', total:100}]},
    CN1234: {contactId:123, documentSerial:'CN1234', totalWithoutVat:20, grandTotal:21.4,
      items:[{name:'ส่วนลดท้ายบิล', total:20}]},
  };
  const result = await receiptInvoiceDetail({
    contactId:123, reference:'INV1234 CN1234 CN1234', items:[], totalWithoutVat:80, grandTotal:85.6,
  }, async () => assert.fail('Expected a lookup by serial'), async (path, number) => {
    refs.push([path, number]);
    return docs[number];
  });
  assert.deepEqual(refs, [['tax-invoices','INV1234'], ['credit-notes','CN1234']]);
  assert.deepEqual(result.items.map(item => item.netAmount), [100,-20]);
  assert.equal(result.invoiceReconciliation.net,80);
});

test('a single referenced invoice without a CN still returns its product prices', async () => {
  const result = await receiptInvoiceDetail({
    contactId:123, items:[invoiceB], totalWithoutVat:1102500, grandTotal:1179675,
  }, async () => ({contactId:123, documentSerial:invoiceB.documentSerial, totalWithoutVat:1102500,
    grandTotal:1179675, items:[{name:'D Rail 03 (4800)', total:1125000}]}));
  assert.equal(result.items[0].netAmount,1102500);
  assert.equal(result.invoiceReconciliation.net,1102500);
});

test('a reconciled credit-note receipt is counted once in completed sales and leaves the hold queue', async () => {
  const {buildCompletedSales, dashboardPaymentData} = await import('../server/completed-sales.mjs');
  const {traceSaleDocuments} = await import('../server/sale-document-trace.mjs');
  const re = {...receipt, documentId:99, documentSerial:'RE2026100045', publishedOn:'2026-10-10', status:5, statusString:'paid'};
  const invoices = new Map([
    ['11',{...invoiceA, contactId:123, grandTotal:39888.74, totalWithoutVat:37279.2, items:[{name:'Sigen A',total:37279.2}]}],
    ['12',{...invoiceB, contactId:123, grandTotal:1179675, totalWithoutVat:1102500, items:[{name:'Sigen B',total:1102500}]}],
  ]);
  const detail = await receiptInvoiceDetail(re, async (_, id) => invoices.get(id) ?? {
    ...credit, contactId:123, grandTotal:930260, totalWithoutVat:869401.87, items:[{name:'ส่วนลด',total:869401.87}],
  });
  const complete = receipts => buildCompletedSales([], invoices, traceSaleDocuments([
    ['7', invoices.values()], ['9',receipts],
  ],{strictContact:true}), new Map([['99', detail]]));

  const completedSales = complete([re]);
  assert.deepEqual(completedSales.jobs.map(job => [job.number,job.received,job.reason]),
    [['RE2026100045',27037733,'']]);
  const report = dashboardPaymentData({rows:[], products:[], receiptTotals:[['99','RE2026100045']], completedSales},
    {rows:[], receiptTotals:[['11','INV2026080217'],['12','INV2026090005']]});
  assert.deepEqual(report.unmatchedPayments, []);
  assert.equal(report.rows.filter(row => row[0] === 'qt:re:99').reduce((total,row) => total + Math.round(row[12]*100),0),27037733);
  assert.equal(complete([re,{...re, documentId:100, documentSerial:'RE100'}]).jobs.some(job => job.receiptBased),false);
});
