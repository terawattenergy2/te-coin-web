import {unmatchedPayments} from './payment-review.mjs';
import {allocate, classify, depositPattern, flowDocumentTotal, receiptNetBeforeVat, shippingPattern} from './sales-review-data.mjs';

const cents = value => value == null || value === '' || !Number.isFinite(Number(value))
  ? null : Math.round(Number(value) * 100);
const idOf = doc => String(doc.documentId ?? doc.recordId ?? '');
const dateOf = doc => String(doc.publishedOn ?? doc.documentDate ?? '').slice(0, 10);
const active = doc => ![doc.isDelete, doc.isDeleted, doc.isCancelled].some(flag => /^(true|1)$/i.test(String(flag))) &&
  !/^(void|cancelled|canceled|draft)$/i.test(String(doc.statusString ?? '').trim());

export function buildCompletedSales(quotes, invoices, trace) {
  const jobs = [];
  const products = new Map();
  for (const quote of quotes) {
    if (!active(quote)) continue;
    const id = idOf(quote);
    const links = trace.documentsAfterQuote(id);
    const invoiceLinks = links.filter(doc => doc.type === '7' && invoices.has(doc.id) && active(invoices.get(doc.id)));
    const payments = [...(trace.newReceipts.get(id)?.values() ?? [])];
    const paidLinks = links.filter(doc => doc.type === '9' && doc.paid);
    if (!invoiceLinks.length && !paidLinks.length) continue;
    const expected = cents(receiptNetBeforeVat(quote));
    const expectedGross = cents(quote.grandTotal);
    const receiptRows = paidLinks.map(doc => {
      const payment = trace.newReceipts.get(id)?.get(doc.id);
      return {...doc, cents: payment?.netCents ?? null, date: payment?.date ?? doc.date};
    });
    const invoiceRows = invoiceLinks.map(doc => ({
      ...doc, cents: doc.exclusiveQuote ? cents(receiptNetBeforeVat(invoices.get(doc.id))) : null,
    }));
    const billed = invoiceRows.length && invoiceRows.every(doc => doc.cents != null)
      ? invoiceRows.reduce((sum, doc) => sum + doc.cents, 0) : null;
    const received = payments.reduce((sum, payment) => sum + payment.netCents, 0);
    const grossReceived = payments.every(payment => payment.grossCents != null)
      ? payments.reduce((sum, payment) => sum + payment.grossCents, 0) : null;
    const lastPayment = payments.map(payment => payment.date).sort().at(-1);
    const items = (quote.items ?? []).filter(item => !item.documentId && (item.name?.trim() || Number(item.total)));
    const hasProduct = items.every(item => item.name?.trim() && !depositPattern.test(item.name));
    const allocated = expected > 0 && items.length && hasProduct
      ? allocate(items.map(item => item.total), expected / 100) : [];
    const lines = allocated.length && allocated.every(value => value != null)
      ? items.map((item, i) => {
        const name = item.name.trim();
        const key = name.normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/\s+/g, ' ');
        const [brand, category] = classify(name);
        products.set(key, {key, name, brand, category});
        return {key, cents: cents(allocated[i]), quantity: Number(item.quantity) || null, rawCents: cents(item.total)};
      }) : [];
    const unresolved = receiptRows.some(doc => doc.cents == null);
    const reason = expected == null || expected <= 0 ? 'ตรวจยอดใบเสนอราคา'
      : unresolved ? 'มี RE ที่ยังแยกยอดให้ QT นี้ไม่ได้'
      : received < expected ? 'รอรับเงินให้ครบ'
      : received !== expected ? 'ยอดรับเกินยอดใบเสนอราคา'
      : expectedGross == null || grossReceived !== expectedGross ? 'ตรวจยอดรับรวม VAT เทียบกับใบเสนอราคา'
      : billed !== expected ? 'ตรวจยอด INV เทียบกับใบเสนอราคา'
      : !lines.length ? 'ตรวจการปันยอดตามสินค้า'
      : !/^\d{4}-\d{2}-\d{2}$/.test(lastPayment ?? '') ? 'ตรวจวันที่รับเงิน'
      : '';
    jobs.push({
      id, number: quote.documentSerial, customer: quote.contactName, expected, expectedGross, billed, received,
      remaining: expected == null || unresolved ? null : Math.max(0, expected - received),
      date: reason ? dateOf(quote) : lastPayment, reason, lines,
      invoices: invoiceRows, receipts: receiptRows, billing: links.filter(doc => doc.type === '5' && doc.active),
    });
  }
  return {jobs, products: [...products.values()], unlinkedCount: trace.unlinkedReceipts.length};
}

export function dashboardPaymentData(saved, invoiceReport) {
  const {completedSales, ...receipts} = saved;
  const products = new Map([...receipts.products, ...(invoiceReport?.products ?? [])].map(product => [product.key, product]));
  const invoice = dashboardInvoiceRows(invoiceReport, completedSales?.jobs ?? []);
  for (const product of completedSales?.products ?? []) {
    if (!products.has(product.key)) products.set(product.key, {...product, variants: [product.name], ids: []});
  }
  const receiptById = new Map(receipts.receiptTotals.map(row => [String(row[0]), row]));
  const completedGross = [];
  const completedRows = [];
  for (const job of completedSales?.jobs ?? []) {
    if (job.reason) continue;
    const lastReceipt = [...job.receipts].sort((a, b) =>
      String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)))[0];
    const seller = receiptById.get(lastReceipt?.id)?.[3] || 'ไม่ระบุเซลส์';
    // Older snapshots can use exact whole-receipt amounts where no allocation was needed.
    const wholeReceiptGross = job.receipts.map(doc => {
      const receipt = receiptById.get(doc.id);
      return receipt && doc.cents === cents(receipt[7]) ? cents(receipt[14]) : null;
    });
    const gross = job.expectedGross ?? (wholeReceiptGross.length && wholeReceiptGross.every(value => value != null)
      ? wholeReceiptGross.reduce((sum, value) => sum + value, 0) : null);
    completedGross.push(['qt:' + job.id, gross == null ? null : gross / 100]);
    for (const line of job.lines) {
      const product = products.get(line.key);
      if (!product) continue;
      completedRows.push(['qt:' + job.id, job.number, job.date, seller, job.customer, line.key,
        product.name, product.brand, product.category, 0, '', null, line.cents / 100,
        'paid', false, null, job.expected / 100, '']);
    }
  }
  return {...receipts, products: [...products.values()], rows: [...receipts.rows, ...completedRows, ...invoice.rows],
    completedGross: [...completedGross, ...invoice.gross], invoiceJobReferences: invoice.references,
    unmatchedPayments: unmatchedPayments(completedSales?.jobs ?? [],invoiceReport?.receiptTotals ?? [],receipts.receiptTotals),
    profitInvoiceTotals: invoiceReport?.receiptTotals,
    completedSales: completedSales ? {jobs: completedSales.jobs, unlinkedCount: completedSales.unlinkedCount} : null,
    meta: {...saved.meta, source: 'completed'}};
}

// A split invoice can display the full product list on every installment.
export function invoiceAccountingBasis(invoice, {includeSplit = false} = {}) {
  const split = [...(invoice.referencedByMe ?? []), ...(invoice.referencedToMe ?? [])]
    .some(link => String(link.type) === '3');
  const subtotal = cents(invoice.subTotal);
  const afterDiscount = cents(invoice.totalAfterDiscount) ??
    (subtotal == null ? null : subtotal - (cents(invoice.discountAmount) ?? 0));
  const net = split ? receiptNetBeforeVat(invoice) : afterDiscount == null ? null : afterDiscount / 100;
  if (net == null) return {net: null, gross: null};
  const documentNet = receiptNetBeforeVat(invoice);
  if (net === documentNet) {
    const basis = {net, gross: flowDocumentTotal(invoice, documentNet)};
    if (includeSplit && split) basis.split = true;
    return basis;
  }
  const vat = /^(true|1)$/i.test(String(invoice.isVat));
  if (!vat) return {net, gross: net};
  const items = (invoice.items ?? []).filter(item => cents(item.total) > 0);
  if (!subtotal || /^(true|1)$/i.test(String(invoice.isManualVat)) || !items.length ||
      items.some(item => item.vatRate == null || item.vatRate === '' || !Number.isFinite(Number(item.vatRate))))
    return {net, gross: null};
  const taxableWeights = items.reduce((sum, item) => sum + cents(item.total) * Number(item.vatRate), 0);
  return {net, gross: Math.round(net * (1 + taxableWeights / subtotal / 100) * 100) / 100};
}

export function dashboardInvoiceRows(invoiceReport, jobs) {
  const rawByInvoice = new Map();
  for (const row of invoiceReport?.rows ?? []) {
    if (row[14] || row[11] == null || !row[6]?.trim() || depositPattern.test(row[6])) continue;
    const lines = rawByInvoice.get(row[0]) ?? [];
    lines.push(row);
    rawByInvoice.set(row[0], lines);
  }
  const rows = [];
  const gross = [];
  const references = [];

  for (const [id, originalLines] of rawByInvoice) {
    const lines = originalLines.filter(row => !shippingPattern.test(String(row[21] ?? '')));
    if (!lines.length) continue;
    const basis = invoiceReport.invoiceAccounting?.[id];
    const sum = cents(lines[0][15]);
    const selected = lines.reduce((total, row) => total + cents(row[11]), 0);
    const weights = lines.map(row => row[11]);
    if (sum > selected) weights.push((sum - selected) / 100);
    const amounts = allocate(weights, basis?.net);
    const grossAmounts = allocate(weights, basis?.gross);
    const key = 'inv:' + id;
    gross.push([key, grossAmounts[0] == null ? null : grossAmounts.slice(0, lines.length).reduce((total, value) => total + value, 0)]);
    rows.push(...lines.map((row, index) => {
      const line = [...row];
      line[0] = key;
      line[12] = amounts[index];
      line[26] = {originalNet: row[12], split: basis?.split};
      return line;
    }));
  }
  for (const job of jobs) {
    const lines = (job.invoices ?? []).flatMap(invoice => rawByInvoice.get(invoice.id) ?? []);
    for (const invoice of job.invoices ?? []) references.push(['inv:' + invoice.id, 'qt:' + job.id]);
    if (job.reason || !lines.length) continue;
    const amounts = allocate(lines.map(row => row[11]), job.expected / 100);
    const grossAmounts = allocate(lines.map(row => row[11]), job.expectedGross == null ? null : job.expectedGross / 100);
    if (amounts.some(value => value == null)) continue;
    const totals = new Map();
    lines.forEach((row, index) => {
      const key = 'paid-inv:' + row[0];
      references.push([key, 'qt:' + job.id]);
      const line = [...row];
      line[0] = key;
      line[12] = amounts[index];
      rows.push(line);
      totals.set(key, grossAmounts[index] == null ? null : (totals.get(key) ?? 0) + grossAmounts[index]);
    });
    gross.push(...totals);
  }
  return {rows, gross, references};
}
