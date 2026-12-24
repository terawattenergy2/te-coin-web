import {receiptNetBeforeVat, reviewQuoteNumbers} from './sales-review-data.mjs';

export const saleDocumentTypes = new Map([
  ['quotations', '3'], ['billing-notes', '5'], ['tax-invoices', '7'],
  ['receipts', '9'], ['cash-invoices', '35'],
]);

const intermediateTypes = new Set(['5', '7', '35']);
const cancelled = doc => [doc.isDelete, doc.isDeleted, doc.isCancelled]
  .some(flag => ['true', '1'].includes(String(flag).toLowerCase())) ||
  ['void', 'cancelled', 'canceled'].includes(String(doc.statusString).toLowerCase());
const paid = doc => doc.type === '9' && !cancelled(doc) &&
  String(doc.status) === '5' && String(doc.statusString).toLowerCase() === 'paid';
const keyOf = (type, id) => type + ':' + id;

export function traceSaleDocuments(groups, {strictContact = false} = {}) {
  const docs = new Map();
  const byNumber = new Map();
  const parents = new Map();
  const children = new Map();
  const edgeTypes = new Map();

  for (const [type, list] of groups) {
    for (const doc of list) {
      const id = String(doc.documentId ?? doc.recordId ?? '');
      if (!id) continue;
      const key = keyOf(type, id);
      const number = String(doc.documentSerial ?? '').trim().toUpperCase();
      docs.set(key, {...doc, id, type, key, number});
      if (number) byNumber.set(number, byNumber.has(number) ? null : key);
    }
  }

  function link(from, to, type) {
    if (from === to || !docs.has(from) || !docs.has(to)) return;
    if (cancelled(docs.get(from))) return;
    if (strictContact) {
      const left = docs.get(from);
      const right = docs.get(to);
      if (left.contactId == null || right.contactId == null || String(left.contactId) !== String(right.contactId)) return;
    }
    if (!parents.has(to)) parents.set(to, new Set());
    if (!children.has(from)) children.set(from, new Set());
    parents.get(to).add(from);
    if (type != null) {
      const key = from + '>' + to;
      if (!edgeTypes.has(key)) edgeTypes.set(key, new Set());
      edgeTypes.get(key).add(String(type));
    }
    children.get(from).add(to);
  }

  for (const doc of docs.values()) {
    for (const linkData of [...(doc.referencedByMe ?? []), ...(doc.referencedToMe ?? [])]) {
      const from = keyOf(linkData.referenceDocumentType, linkData.referenceId);
      const to = keyOf(linkData.documentType, linkData.documentId);
      if (from === doc.key || to === doc.key) link(from, to, linkData.type);
    }
    for (const item of [...(doc.items ?? []), ...(doc.documentReference ?? [])]) {
      const itemKey = keyOf(item.documentType ?? item.referenceDocumentType, item.documentId ?? item.referenceId);
      const source = docs.get(itemKey) ?? docs.get(byNumber.get(String(item.documentSerial ?? item.referenceDocumentSerial ?? '').toUpperCase()));
      if (source && source.type !== '9') link(source.key, doc.key);
    }
    const serials = String(doc.reference ?? '').toUpperCase().match(/\b(?:QT|INV|BL|CAI|RI)[A-Z0-9-]{5,25}\b/g) ?? [];
    if (doc.type === '9') {
      for (const item of doc.items ?? []) serials.push(...reviewQuoteNumbers(item, doc));
    }
    for (const serial of serials) {
      const source = docs.get(byNumber.get(serial));
      if (source && source.type !== '9') link(source.key, doc.key);
    }
  }

  function walk(start, edges) {
    const seen = new Set([start]);
    const queue = [start];
    for (const next of queue) {
      for (const key of edges.get(next) ?? []) {
        if (seen.has(key)) continue;
        seen.add(key);
        if (!cancelled(docs.get(key))) queue.push(key);
      }
    }
    seen.delete(start);
    return [...seen].map(key => docs.get(key));
  }

  const newReceipts = new Map();
  const receiptAuditByQuote = new Map();
  const unlinkedReceipts = [];
  const splitReceiptIds = new Set();
  const cents = value => value != null && value !== '' && Number.isFinite(Number(value))
    ? Math.round(Number(value) * 100) : null;
  function addPayment(quote, receipt, netCents, invoices, grossCents = cents(receipt.grandTotal)) {
    if (!newReceipts.has(quote.id)) newReceipts.set(quote.id, new Map());
    newReceipts.get(quote.id).set(receipt.id, {
      number: receipt.number,
      date: String(receipt.publishedOn ?? receipt.documentDate ?? '').slice(0, 10),
      invoiceNumbers: invoices.map(doc => doc.number).filter(Boolean),
      netCents, grossCents,
    });
  }
  for (const receipt of docs.values()) {
    if (!paid(receipt)) continue;
    const upstream = walk(receipt.key, parents);
    const quotes = upstream.filter(doc => doc.type === '3' && !cancelled(doc));
    const invoices = [...(parents.get(receipt.key) ?? [])].map(key => docs.get(key))
      .filter(doc => intermediateTypes.has(doc.type));
    if (strictContact) {
      if (!quotes.length) unlinkedReceipts.push({
        id: receipt.id, number: receipt.number, seller: receipt.salesName || 'ไม่ระบุเซลส์',
        date: String(receipt.publishedOn ?? receipt.documentDate ?? '').slice(0, 10),
        sources: upstream.filter(doc => intermediateTypes.has(doc.type)).map(documentLink),
        unresolvedQuotes: [...new Set([receipt, ...upstream].flatMap(doc =>
          String(doc.reference ?? '').toUpperCase().match(/\bQT[0-9][A-Z0-9-]{3,25}\b/g) ?? []))],

      });
      for (const quote of quotes) {
        if (!receiptAuditByQuote.has(quote.id)) receiptAuditByQuote.set(quote.id, []);
        const sources = upstream.filter(doc => intermediateTypes.has(doc.type) &&
          walk(doc.key, parents).some(parent => parent.key === quote.key));
        const stages = new Set(sources.flatMap(doc => [
          ...(edgeTypes.get(quote.key + '>' + doc.key) ?? []),
          ...(quote.referencedToMe ?? []).filter(link =>
            String(link.referenceId) === quote.id && String(link.documentType) === doc.type &&
            String(link.documentSerial).toUpperCase() === doc.number).map(link => String(link.type)),
        ]));
        const exclusive = quotes.length === 1;
        const itemText = [receipt, ...sources].flatMap(doc => doc.items ?? [])
          .map(item => [item.name, item.description].join(' ')).join(' ');
        const singleInvoice = invoices.length === 1 && sources.some(doc => doc.key === invoices[0].key) &&
          invoices[0].type === '7' && edgeTypes.get(invoices[0].key + '>' + receipt.key)?.has('11')
          ? invoices[0] : undefined;
        receiptAuditByQuote.get(quote.id).push({
          receipt, sources, exclusive, singleInvoice: exclusive ? singleInvoice : undefined,
          deposit: stages.has('13') && !stages.has('15') ||
            exclusive && /รับมัดจำ|รับเงินมัดจำ|เงินมัดจำ|deposit|รับล่วงหน้า/i.test(itemText),
          subsequent: stages.has('15') && !stages.has('13') ||
            exclusive && /ชำระส่วนที่เหลือ|ชำระงวด|ชำระครั้งที่|เงินส่วนที่เหลือ|งวดสุดท้าย|balance payment|installment/i.test(itemText),
        });
      }
    }
    const net = cents(receiptNetBeforeVat(receipt));
    if (net == null) continue;
    if (quotes.length === 1 && invoices.every(doc => walk(doc.key, parents).some(parent => parent.key === quotes[0].key))) {
      addPayment(quotes[0], receipt, net, upstream.filter(doc => intermediateTypes.has(doc.type)));
      continue;
    }
    if (!strictContact || String(receipt.isBatchDocument).toLowerCase() !== 'true' ||
        (receipt.items ?? []).length < 2) continue;
    const invoiceItems = new Map(receipt.items.map(item =>
      [String(item.documentId ?? item.referenceId ?? ''), item]));
    const invoiceSources = invoices.filter(invoice => invoice.type === '7' && invoiceItems.has(invoice.id));
    if (invoiceSources.length !== receipt.items.length) continue;
    const parts = invoiceSources.map(invoice => {
      const owners = walk(invoice.key, parents).filter(doc => doc.type === '3');
      const gross = cents(invoice.grandTotal);
      const invoiceNet = gross != null && cents(invoice.vatAmount) != null
        ? gross - cents(invoice.vatAmount) : cents(invoice.totalWithoutVat);
      const paidGross = cents(invoiceItems.get(invoice.id).documentPaymentAmount);
      return {invoice, owners, gross, invoiceNet, paidGross};
    });
    if (parts.some(part => part.owners.length !== 1 || !(part.gross > 0) ||
        !(part.invoiceNet > 0) || part.paidGross != null && part.paidGross !== part.gross) ||
        parts.reduce((sum,part) => sum + part.gross,0) !== cents(receipt.grandTotal) ||
        parts.reduce((sum,part) => sum + part.invoiceNet,0) !== net) continue;
    const perQuote = new Map();
    for (const part of parts) {
      const [quote] = part.owners;
      if (!perQuote.has(quote.id)) perQuote.set(quote.id, {quote, net:0, gross:0, invoices:[]});
      const group = perQuote.get(quote.id);
      group.net += part.invoiceNet;
      group.gross += part.gross;
      group.invoices.push(part.invoice);
    }
    splitReceiptIds.add(receipt.id);
    for (const part of perQuote.values()) addPayment(part.quote, receipt, part.net, part.invoices, part.gross);
  }

  function documentLink(doc) {
    return {id: doc.id, number: doc.number, type: doc.type};
  }

  function paymentAudit(quoteId, previouslyLinkedCount = 0) {
    const quote = docs.get(keyOf('3', quoteId));
    if (!quote) return;
    const entries = (receiptAuditByQuote.get(quoteId) ?? []).sort((a, b) =>
      String(a.receipt.publishedOn ?? '').localeCompare(String(b.receipt.publishedOn ?? '')) ||
      a.receipt.number.localeCompare(b.receipt.number));
    const splitStatus = /^(?:billingNote|invoice)Partials(?:Processed)?$/i.test(quote.statusString);
    const isDeposit = /^deposited$/i.test(quote.statusString) || entries.some(row => row.deposit);
    const groups = new Map();
    for (const entry of entries) {
      if (!entry.singleInvoice) continue;
      const group = groups.get(entry.singleInvoice.key) ?? [];
      group.push(entry);
      groups.set(entry.singleInvoice.key, group);
    }
    const invoiceParts = new Set();
    for (const group of groups.values()) {
      const invoiceGross = cents(group[0].singleInvoice.grandTotal);
      const amounts = group.map(row => cents(row.receipt.grandTotal));
      if (group.length < 2 || invoiceGross == null ||
          amounts.some(value => !(value > 0 && value < invoiceGross)) ||
          amounts.reduce((sum, value) => sum + value, 0) > invoiceGross + 1) continue;
      for (const entry of group) invoiceParts.add(entry.receipt.id);
    }
    const explicitSplit = entries.some(a => a.deposit &&
      entries.some(b => b.subsequent && a.receipt.id !== b.receipt.id)) ||
      invoiceParts.size > 1 || splitStatus && entries.length > 1;
    const allocation = newReceipts.get(quoteId);
    // Preserve links even for combined receipts whose allocation is unknown.
    const installments = entries.map(entry => ({
      ...documentLink(entry.receipt),
      date: String(entry.receipt.publishedOn ?? entry.receipt.documentDate ?? '').slice(0, 10),
      sources: entry.sources.map(documentLink),
      netCents: allocation?.get(entry.receipt.id)?.netCents ??
        (entry.exclusive && String(entry.receipt.isBatchDocument).toLowerCase() !== 'true' && entry.deposit ? cents(receiptNetBeforeVat(entry.receipt)) : null),
      stage: entry.deposit && !entry.subsequent ? 'deposit' :
        entry.subsequent && !entry.deposit ? 'balance' :
          invoiceParts.has(entry.receipt.id) || explicitSplit ? 'installment' : 'receipt',
    }));
    const quoteNet = cents(quote.totalWithoutVat) ??
      (cents(quote.grandTotal) != null && cents(quote.vatAmount) != null
        ? cents(quote.grandTotal) - cents(quote.vatAmount) : null);
    const amountKnown = quoteNet != null && installments.every(row => row.netCents != null);
    const amountPaid = amountKnown ? installments.reduce((sum, row) => sum + row.netCents, 0) : null;
    const depositReconciled = isDeposit && installments.length > 1 && amountKnown &&
      quoteNet > 0 && amountPaid === quoteNet && installments.every(row => row.netCents > 0);
    const confirmed = explicitSplit || depositReconciled;
    if (depositReconciled && !explicitSplit) {
      for (const row of installments) if (row.stage === 'receipt') row.stage = 'balance';
    }
    const fullValueReceipts = !confirmed && !isDeposit && installments.length > 1 &&
      (cents(quote.grandTotal) ?? 0) > 0 && entries.every(entry =>
        entry.exclusive && String(entry.receipt.isBatchDocument).toLowerCase() !== 'true' &&
        cents(entry.receipt.grandTotal) === cents(quote.grandTotal));
    const remainingCents = amountKnown && (confirmed || isDeposit || splitStatus) ? quoteNet - amountPaid : null;
    const downstream = walk(quote.key, children);
    const pending = downstream.filter(doc => !cancelled(doc) && (
      doc.type === '9' && !paid(doc) ||
      doc.type === '7' && /^(awaiting|unpaid|awaitingpayment|pendingpayment)$/i.test(doc.statusString) &&
        !entries.some(entry => entry.sources.some(source => source.key === doc.key))
    )).map(documentLink);
    if (previouslyLinkedCount < 2 && !installments.length && !pending.length && !isDeposit && !splitStatus &&
        String(quote.statusString).toLowerCase() !== 'approvedandprocessed') return;
    return {
      quote: documentLink(quote), installments, pending,
      status: confirmed ? 'confirmed' : fullValueReceipts ? 'fullValue' : isDeposit && installments.length === 1 ? 'deposit' :
        installments.length === 1 && !pending.length && installments[0].netCents != null ? 'linked' : 'review',
      remainingCents,
    };
  }

  function issue(quoteId) {
    const downstream = walk(keyOf('3', quoteId), children);
    const receipts = downstream.filter(doc => doc.type === '9');
    const invoices = downstream.filter(doc => intermediateTypes.has(doc.type));
    const paidReceipts = receipts.filter(paid);
    const labels = list => list.map(doc => doc.number || doc.id).join(', ');
    if (paidReceipts.length) return `พบใบเสร็จชำระครบ ${labels(paidReceipts)} แต่ยังแยกยอดให้ใบเสนอราคานี้ไม่ได้`;
    if (receipts.length) return `ใบเสร็จ ${labels(receipts)} ยังไม่มีสถานะชำระครบ`;
    if (invoices.length) return `พบ ${labels(invoices)} ยังไม่พบใบเสร็จที่อ้างอิง`;
    return 'ยังไม่พบใบแจ้งหนี้หรือใบเสร็จที่อ้างถึงใบเสนอราคานี้';
  }

  function describe(key, edges) {
    return walk(key, edges).map(doc => ({
      id:doc.id, number:doc.number, type:doc.type, status:doc.statusString, paid:paid(doc),
      date: String(doc.publishedOn ?? doc.documentDate ?? '').slice(0, 10), active: !cancelled(doc),
      ...(doc.type === '7' ? {exclusiveQuote: walk(doc.key, parents).filter(parent => parent.type === '3').length === 1} : {}),
    }));
  }
  // Only traverse billing notes for payment evidence. A common quote is not a payment link.
  function related(doc, type) {
    return [...new Set([...(parents.get(doc.key)??[]),...(children.get(doc.key)??[])])]
      .map(key=>docs.get(key)).filter(d=>d.type===type && !cancelled(d) && !/^draft$/i.test(d.statusString)
        && doc.contactId!=null && String(doc.contactId)===String(d.contactId));
  }
  return {related, invoiceDocument:id=>docs.get(keyOf('7',id)),
    paidReceipts:[...docs.values()].filter(paid), newReceipts, splitReceiptIds, issue, paymentAudit, unlinkedReceipts,
    documentsAfterQuote: id => describe(keyOf('3', id), children),
    documentsBeforeReceipt: id => describe(keyOf('9', id), parents),
  };
}
