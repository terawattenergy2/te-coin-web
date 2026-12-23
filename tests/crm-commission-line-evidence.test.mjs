import assert from 'node:assert/strict';
import test from 'node:test';
import {findCommissionQuotes} from '../server/commission-evidence.mjs';

test('a combined receipt scans more than 30 INV and follows QT only for the selected product', async () => {
  const docs = new Map();
  const invoices = Array.from({length:35}, (_, i) => String(i + 100));
  docs.set('receipts/1', {documentId:'1', contactId:'9',
    items:invoices.map(documentId => ({documentType:'7', documentId}))});
  for (const id of invoices) docs.set('tax-invoices/' + id, {
    documentId:id, contactId:'9', documentSerial:'INV202600' + id,
    items:[{name:id === '134' ? 'Neo Battery' : 'Other product'}],
    referencedByMe:[{documentId:id,referenceDocumentType:'3',referenceId:id === '134' ? '200' : '201'}],
  });
  docs.set('quotations/200', {documentId:'200',contactId:'9',documentSerial:'QT202600200',items:[{name:'Neo Battery'}]});
  const result = await findCommissionQuotes(async () => assert.fail('unexpected text search'), async path => {
    assert.notEqual(path, 'quotations/201');
    return docs.get(path);
  }, 'receipts', '1', ['Neo Battery']);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].invoice, {id:'134',number:'INV202600134'});
  assert.equal(result[0].number,'QT202600200');
});
