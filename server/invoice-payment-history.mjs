import {receiptDocumentReferences} from './receipt-invoice-detail.mjs';

const idOf = doc => String(doc.documentId ?? doc.recordId ?? '');
const numberOf = doc => String(doc.documentSerial ?? '').trim().toUpperCase();
const cents = value => value == null || value === '' || !Number.isFinite(Number(value))
  ? null : Math.round(Number(value) * 100);

// A single-invoice installment can repeat the entire INV amount in its RE line.
export function invoicePaymentCents(receipt, invoice, referenceAmount) {
  const amount = cents(referenceAmount);
  const invoiceGross = cents(invoice.grandTotal);
  const receiptGross = cents(receipt.grandTotal);
  const refs = receiptDocumentReferences(receipt);
  const single = refs.length === 1 && refs[0].type === '7' &&
    (refs[0].id ? refs[0].id === idOf(invoice) : refs[0].number === numberOf(invoice));
  const applied = single && (amount === null || amount === invoiceGross) ? receiptGross : amount;
  return applied > 0 && applied <= receiptGross && applied <= invoiceGross ? applied : null;
}

export async function invoicePaymentHistory(invoice, fetchReceipt) {
  const refs = new Map();
  for (const link of invoice.referencedToMe ?? []) {
    const id = String(link.documentId ?? '');
    if (String(link.documentType) !== '9' || String(link.referenceId) !== idOf(invoice) ||
        String(link.referenceDocumentType) !== '7' || !/^\d{1,20}$/.test(id)) continue;
    if (!refs.has(id)) refs.set(id, link.documentSerial || id);
  }
  const receipts = [];
  const unresolved = [];
  for (const [id, number] of refs) {
    let receipt;
    try {
      receipt = await fetchReceipt(id);
    } catch (error) {
      if (error.retryAfter) throw error;
      unresolved.push(number);
      continue;
    }
    if (!invoice.contactId || String(invoice.contactId) !== String(receipt.contactId) ||
        (number !== id && numberOf(receipt) !== String(number).toUpperCase()) ||
        ![receipt.isDelete, receipt.isDeleted, receipt.isCancelled].every(flag => !/^(true|1)$/i.test(String(flag))) ||
        String(receipt.status) !== '5' || String(receipt.statusString).toLowerCase() !== 'paid') {
      unresolved.push(number);
      continue;
    }
    const reference = receiptDocumentReferences(receipt).find(ref => ref.type === '7' &&
      (ref.id ? ref.id === idOf(invoice) : ref.number === numberOf(invoice)));
    const applied = invoicePaymentCents(receipt, invoice, reference?.paid == null ? null : reference.paid / 100);
    if (applied === null) {
      unresolved.push(number);
      continue;
    }
    receipts.push({number:numberOf(receipt), date:String(receipt.payments?.paymentDate || receipt.publishedOn || '').slice(0,10),
      amount:applied / 100});
  }
  const paid = receipts.reduce((sum, receipt) => sum + cents(receipt.amount), 0);
  const expected = cents(invoice.grandTotal);
  return {number:numberOf(invoice), receipts, unresolved, paid:paid / 100,
    expected:expected == null ? null : expected / 100, complete:expected > 0 && paid === expected && !unresolved.length};
}
