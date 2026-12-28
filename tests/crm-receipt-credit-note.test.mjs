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
