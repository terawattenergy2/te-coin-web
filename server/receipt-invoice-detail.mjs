import {allocate, receiptNetBeforeVat} from './sales-review-data.mjs';

const paths = {'7':'tax-invoices', '35':'cash-invoices', '31':'credit-notes'};
const cents = amount => amount == null || amount === '' || !Number.isFinite(Number(amount))
  ? null : Math.round(Number(amount) * 100);
const sum = values => values.reduce((a, b) => a + b, 0);

export function receiptDocumentReferences(receipt) {
  const refs = new Map();
  const numbers = new Map();
  for (const ref of [...(receipt.items ?? []), ...(receipt.documentReference ?? []), ...(receipt.referencedByMe ?? [])]) {
    const number = String(ref.documentSerial ?? ref.referenceDocumentSerial ?? '').trim().toUpperCase();
    const type = String(ref.documentType ?? ref.referenceDocumentType ??
      (number.startsWith('CN') ? 31 : number.startsWith('INV') || ref.documentId ? 7 : ''));
    if (!Object.hasOwn(paths, type)) continue;
    const paid = cents(ref.documentPaymentAmount);
    if (/^(INV|CN)\d+$/.test(number)) {
      numbers.set(number, {type, number, paid: numbers.get(number)?.paid ?? paid});
    }
    const id = String(ref.documentId ?? ref.referenceId ?? '');
    if (!/^\d{1,20}$/.test(id) || id === '0') continue;
    const key = type + ':' + id;
    const existing = refs.get(key);
    refs.set(key, {id, type, number:number || existing?.number, paid:existing?.paid ?? paid});
  }
  for (const number of String(receipt.reference ?? '').toUpperCase().match(/\b(?:INV|CN)\d+\b/g) ?? []) {
    if (!numbers.has(number)) numbers.set(number, {type:number.startsWith('CN') ? '31' : '7', number});
  }
  for (const ref of refs.values()) numbers.delete(ref.number);
  return [...refs.values(), ...numbers.values()];
}

export async function receiptInvoiceDetail(receipt, fetchDocument, findDocument) {
  const references = receiptDocumentReferences(receipt);
  if (!references.length) return null;
  const hasCredit = references.some(ref => ref.type === '31');

  const missing = [];
  const items = [];
  const documents = [];
  const seenDocuments = new Set();
  for (const ref of references) {
    const {id, type, number, paid} = ref;
    const label = number || id;
    let doc;
    try {
      doc = id ? await fetchDocument(paths[type] + '/' + id, id) :
        await findDocument?.(paths[type], number, receipt.contactId);
    } catch (error) {
      if (error.retryAfter) throw error;
      missing.push(label);
      continue;
    }
    if (!doc || !receipt.contactId || String(doc.contactId) !== String(receipt.contactId) ||
        (number && String(doc.documentSerial).toUpperCase() !== number.toUpperCase()) ||
        /void|cancel|draft|delet/i.test(String(doc.statusString ?? '')) ||
        [doc.isDelete, doc.isDeleted, doc.isCancelled].some(flag => /^(true|1)$/i.test(String(flag)))) {
      missing.push(label);
      continue;
    }

    const documentKey = type + ':' + String(doc.documentId ?? doc.recordId ?? id ?? number);
    if (seenDocuments.has(documentKey)) continue;
    seenDocuments.add(documentKey);
    const source = doc.documentSerial || label;
    const gross = cents(doc.grandTotal);
    const net = cents(receiptNetBeforeVat(doc));
    const sign = type === '31' ? -1 : 1;
    const lines = (doc.items ?? []).filter(item => !item.documentId && String(item.name ?? '').trim());
    const grossMagnitude = gross == null ? null : Math.abs(gross);
    const paidMagnitude = paid == null ? grossMagnitude : Math.abs(paid);
    if (!(grossMagnitude > 0) || net == null || !(paidMagnitude > 0) || paidMagnitude > grossMagnitude || !lines.length) {
      missing.push(source);
      continue;
    }
    const appliedNet = Math.round(Math.abs(net) * paidMagnitude / grossMagnitude);
    const distributed = sign > 0 ? allocate(lines.map(line => line.total), appliedNet / 100) : [];
    if (sign > 0 && distributed.some(value => value == null)) {
      missing.push(source);
      continue;
    }

    documents.push({id:String(doc.documentId ?? doc.recordId ?? id ?? ''), type, number:source,
      net:sign * appliedNet, gross:sign * paidMagnitude, full:paidMagnitude === grossMagnitude});
    if (sign < 0) {
      items.push({name:lines.map(line => line.name.trim()).join(' · '), source, creditNote:true, netAmount:-appliedNet / 100});
    } else {
      items.push(...lines.map((line, index) => ({name:line.name, quantity:line.quantity,
        unit:line.unitName, source, netAmount:distributed[index]})));
    }
  }
  const gross = sum(documents.map(doc => doc.gross));
  const net = sum(documents.map(doc => doc.net));
  const receiptGross = cents(receipt.grandTotal);
  const receiptNet = cents(receiptNetBeforeVat(receipt));
  const grossOnlyBatch = String(receipt.isBatchDocument).toLowerCase() === 'true' &&
    receiptNet === receiptGross && !Number(receipt.vatAmount);
  const reconciled = !missing.length && gross === receiptGross && (grossOnlyBatch || net === receiptNet);
  if (!hasCredit && !items.length) return null;
  return {items, missing, documents, invoiceReconciliation:{
    net:reconciled ? net / 100 : null,
    gross:receiptGross == null ? null : receiptGross / 100,
    credit:reconciled ? -sum(documents.filter(doc => doc.gross < 0).map(doc => doc.net)) / 100 : null,
  }};
}
