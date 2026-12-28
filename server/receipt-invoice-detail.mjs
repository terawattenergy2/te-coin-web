import {allocate, receiptNetBeforeVat} from './sales-review-data.mjs';

const paths = {'7':'tax-invoices', '35':'cash-invoices', '31':'credit-notes'};
const cents = amount => amount == null || amount === '' || !Number.isFinite(Number(amount))
  ? null : Math.round(Number(amount) * 100);
const sum = values => values.reduce((a, b) => a + b, 0);

export async function receiptInvoiceDetail(receipt, fetchDocument) {
  const refs = new Map();
  for (const ref of [...(receipt.items ?? []), ...(receipt.documentReference ?? []), ...(receipt.referencedByMe ?? [])]) {
    const type = String(ref.documentType ?? ref.referenceDocumentType ?? (ref.documentId ? 7 : ''));
    const id = String(ref.documentId ?? ref.referenceId ?? '');
    if (!Object.hasOwn(paths, type) || !/^\d{1,20}$/.test(id)) continue;
    const key = type + ':' + id;
    const existing = refs.get(key);
    refs.set(key, {id, type, number:ref.documentSerial || ref.referenceDocumentSerial || existing?.number,
      paid:existing?.paid ?? cents(ref.documentPaymentAmount)});
  }
  const hasCredit = [...refs.values()].some(ref => ref.type === '31');
  if (!hasCredit && refs.size < 2) return null;

  const missing = [];
  const items = [];
  const documents = [];
  for (const ref of refs.values()) {
    const {id, type, number, paid} = ref;
    const label = number || id;
    let doc;
    try {
      doc = await fetchDocument(paths[type] + '/' + id, id);
    } catch (error) {
      if (error.retryAfter) throw error;
      missing.push(label);
      continue;
    }
    if (!receipt.contactId || String(doc.contactId) !== String(receipt.contactId) ||
        (number && String(doc.documentSerial).toUpperCase() !== number.toUpperCase()) ||
        /void|cancel|draft|delet/i.test(String(doc.statusString ?? '')) ||
        [doc.isDelete, doc.isDeleted, doc.isCancelled].some(flag => /^(true|1)$/i.test(String(flag)))) {
      missing.push(label);
      continue;
    }

    const source = doc.documentSerial || label;
    const gross = cents(doc.grandTotal);
    const net = cents(receiptNetBeforeVat(doc));
    const sign = type === '31' ? -1 : 1;
    const lines = (doc.items ?? []).filter(item => !item.documentId && String(item.name ?? '').trim());
    const grossMagnitude = gross == null ? null : Math.abs(gross);
    const paidMagnitude = paid == null ? grossMagnitude : Math.abs(paid);
    if (!(grossMagnitude > 0) || net == null || !(paidMagnitude > 0) || paidMagnitude > grossMagnitude ||
        (sign < 0 && paidMagnitude !== grossMagnitude) || !lines.length) {
      missing.push(source);
      continue;
    }
    const appliedNet = Math.round(Math.abs(net) * paidMagnitude / grossMagnitude);
    const distributed = sign > 0 ? allocate(lines.map(line => line.total), appliedNet / 100) : [];
    if (sign > 0 && distributed.some(value => value == null)) {
      missing.push(source);
      continue;
    }

    documents.push({number:source, net:sign * appliedNet, gross:sign * paidMagnitude});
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
  if (!hasCredit && !reconciled) return null;
  return {items, missing, invoiceReconciliation:{
    net:reconciled ? net / 100 : null,
    gross:receiptGross == null ? null : receiptGross / 100,
    credit:reconciled ? -sum(documents.filter(doc => doc.gross < 0).map(doc => doc.net)) / 100 : null,
  }};
}
