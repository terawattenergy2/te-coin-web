import test from 'node:test';
import assert from 'node:assert/strict';
import {invoicePaymentHistory, invoicePaymentCents} from '../server/invoice-payment-history.mjs';

test('uses actual installments across years and deduplicates repeated receipt references', async () => {
  const invoice = {documentId:1, documentSerial:'INV2025120149', grandTotal:1013290, contactId:4};
  const rows = [
    ['2','RE2025120102','2025-12-23',200000],
    ['3','RE2026020142','2026-02-28',200000],
    ['4','RE2026070101','2026-06-08',613290],
  ];
  invoice.referencedToMe = [...rows,rows[0]].map(([id, number]) =>
    ({referenceId:1, referenceDocumentType:7, documentType:9, documentId:id, documentSerial:number}));
  const reads = [];
  const history = await invoicePaymentHistory(invoice, async id => {
    reads.push(id);
    const [,number,date,amount] = rows.find(row => row[0] === id);
    return {documentId:id, documentSerial:number, contactId:4, status:5, statusString:'paid',
      grandTotal:amount, payments:{paymentDate:date}, items:[{documentType:7, documentId:1,
        documentSerial:invoice.documentSerial, documentPaymentAmount:invoice.grandTotal}]};
  });
  assert.deepEqual(reads,['2','3','4']);
  assert.deepEqual(history.receipts,rows.map(([,number,date,amount]) => ({number,date,amount})));
  assert.equal(history.paid,1013290);
  assert.equal(history.complete,true);
  const shared = {grandTotal:300, items:[{documentId:1, documentType:7},{documentId:5, documentType:7}]};
  assert.equal(invoicePaymentCents(shared,invoice,200),20000);
  assert.equal(invoicePaymentCents(shared,invoice,invoice.grandTotal),null);
});
