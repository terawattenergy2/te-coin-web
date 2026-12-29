import {reconcileInstallments, reconcileInvoicePayments} from './profit-deposits.mjs';

function indexLines(rows, source, classify) {
  const groups = new Map();
  for (const row of rows) {
    const id = String(row[0]);
    const invoice = source === 'invoices';
    if (row[14] || (invoice ? !id.startsWith('inv:') : id.includes(':'))) continue;
    const documentId = invoice ? id.slice(4) : id;
    const line = [...classify(row)];
    line[0] = documentId;
    if (!groups.has(documentId)) groups.set(documentId, []);
    groups.get(documentId).push(line);
  }
  return groups;
}

export function completedProfitReport(dataset, source, classify = row => row, classifyDashboard = classify) {
  if (!dataset.completedSales) throw Error('ยังไม่มีข้อมูลจับคู่ใบแบ่งชำระ กรุณาดึงข้อมูลล่าสุด');
  const invoices = source === 'invoices';
  const groups = indexLines(dataset.rows, source, classify);
  // Match the dashboard's “ยอดที่ชำระครบ” document source.
  const prefix = invoices ? 'paid-inv:' : 'qt:';
  const dashboardRows = dataset.rows.filter(row => String(row[0]).startsWith(prefix)).map(classifyDashboard);
  const rows = [];
  const payments = new Map();
  const costDeposits = new Map();
  const claimed = new Set();
  const membership = new Map();
  const products = new Map(dataset.products.map(product => [product.key, product]));
  const jobs = dataset.completedSales.jobs;
  const claimedReceipts = new Set(jobs.flatMap(job => job.receipts.map(doc => String(doc.id))));
  const documentsOf = job => invoices ? job.invoices : job.receipts;
  for (const job of jobs) {
    for (const id of new Set(documentsOf(job).map(doc => String(doc.id))))
      membership.set(id, (membership.get(id) ?? 0) + 1);
  }
  for (const job of jobs) {
    const documents = [...documentsOf(job)].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
    for (const doc of documents) claimed.add(String(doc.id));
    if (job.reason || !documents.length || !job.invoiceBased && documents.some(doc => membership.get(String(doc.id)) > 1)) continue;
    const productLines = new Map();
    for (const line of job.lines) {
      const existing = productLines.get(line.key);
      productLines.set(line.key, existing ? {
        key: line.key, cents: existing.cents + line.cents,
        quantity: existing.quantity != null && line.quantity != null ? existing.quantity + line.quantity : null,
        costDepositCents: (existing.costDepositCents ?? 0) + (line.costDepositCents ?? 0),
        rawCents: existing.rawCents != null && line.rawCents != null ? existing.rawCents + line.rawCents : null,
      } : line);
    }
    for (const item of productLines.values()) {
      const candidates = documents.flatMap(doc => {
        const lines = (groups.get(String(doc.id)) ?? []).filter(row => row[5] === item.key && !row[21]);
        return lines.length === 1 ? lines : [];
      });
      const anchor = candidates[0];
      const template = anchor ?? documents.flatMap(doc => groups.get(String(doc.id)) ?? [])[0];
      const quantityKnown = item.quantity > 0 || anchor?.[9] > 0 &&
        candidates.every(row => row[9] === anchor[9] && row[11] === anchor[11]);
      const line = template ? [...template] : [];
      const product = products.get(item.key);
      if (!anchor && !product) continue;
      const doc = documents[0];
      if (!template || !invoices) {
        line[0] = String(doc.id);
        line[1] = doc.number;
        line[2] = doc.date;
        line[3] = groups.get(String(doc.id))?.[0]?.[3] ?? line[3] ?? 'ไม่ระบุเซลส์';
        line[4] = job.customer;
      }
      if (!anchor) {
        line[5] = product.key;
        line[6] = product.name;
        line[7] = product.brand;
        line[8] = product.category;
        line[10] = '';
        line[17] = '';
      }
      line[9] = quantityKnown ? item.quantity ?? anchor[9] : 0;
      line[11] = quantityKnown ? item.rawCents != null ? item.rawCents / 100 : anchor?.[11] : null;
      line[12] = item.cents / 100;
      line[14] = false;
      line[21] = '';
      line[25] = undefined;
      line[26] = {originalNet: anchor?.[26]?.originalNet ?? anchor?.[12]};
      const classified = classify(line);
      rows.push(classified);
      payments.set(classified, {complete:true, date:job.date, numbers:job.receipts.map(doc => doc.number),
        costDeferred:job.costDeferred});
      if (item.costDepositCents > 0) costDeposits.set(classified,
        {amount:item.costDepositCents, receipts:job.costDepositReceipts});
    }
  }
  if (dataset.completedSales.invoiceBased) return {meta:{...dataset.meta,source},rows,payments,costDeposits,dashboardRows,heldInstallmentReceiptIds:dataset.heldInstallmentReceiptIds};
  const standalone = [...groups].filter(([id]) => !claimed.has(id)).flatMap(([, lines]) => lines);
  if (invoices) {
    const unclaimedReceipts = (dataset.receiptTotals ?? []).filter(row => !claimedReceipts.has(String(row[0])));
    const evidence = reconcileInvoicePayments({rows:standalone, receiptTotals:dataset.profitInvoiceTotals},
      {receiptTotals:unclaimedReceipts}).payments;
    for (const row of standalone) {
      const payment = evidence.get(row);
      if (!payment?.complete || row[26]?.split || !Number.isFinite(row[16]) ||
          Math.round(row[16] * 100) !== payment.expected ||
          Math.round((row[15] - row[18]) * 100) !== payment.expected) continue;
      rows.push(row);
      payments.set(row, payment);
    }
  } else {
    const check = reconcileInstallments({...dataset, rows:[...groups.values()].flat()});
    const claimedNumbers = new Set(jobs.flatMap(job => job.receipts.map(doc => doc.number)));
    for (const row of standalone) {
      const payment = check.payments.get(row);
      if (check.suppressed.has(row) || row[21] === 'เงินมัดจำ') continue;
      if (payment && (!payment.complete || payment.numbers.some(number => claimedNumbers.has(number)))) continue;
      rows.push(row);
      if (payment) payments.set(row, payment);
    }
  }
  return {meta:{...dataset.meta, source}, rows, payments, costDeposits, dashboardRows, heldInstallmentReceiptIds:dataset.heldInstallmentReceiptIds};
}
