import {invoicePaymentCents} from './invoice-payment-history.mjs';
import {receiptDocumentReferences} from './receipt-invoice-detail.mjs';
import {unmatchedPayments} from './payment-review.mjs';
import {allocate, classify, depositPattern, flowDocumentTotal, receiptNetBeforeVat, shippingPattern} from './sales-review-data.mjs';

const cents = value => value == null || value === '' || !Number.isFinite(Number(value))
  ? null : Math.round(Number(value) * 100);
const idOf = doc => String(doc.documentId ?? doc.recordId ?? '');
const dateOf = doc => String(doc.publishedOn ?? doc.documentDate ?? '').slice(0, 10);
const installmentPending = 'รอจับคู่มัดจำกับงวดส่วนที่เหลือให้ชำระครบ';
const advanceItem = value => /มัดจำ|deposit|ชำระล่วงหน้า|เงินล่วงหน้า/i.test(String(value ?? '')) &&
  !/หักมัดจำ|ส่วนที่เหลือ|balance/i.test(String(value ?? ''));
const active = doc => ![doc.isDelete, doc.isDeleted, doc.isCancelled].some(flag => /^(true|1)$/i.test(String(flag))) &&
  !/^(void|cancelled|canceled|draft)$/i.test(String(doc.statusString ?? '').trim());

// FlowAccount links installment invoices to the quotation with type 13
// (deposit) and type 15 (balance). Use the amounts reconciled to each INV,
// including the INV's own allocation in a batch receipt.
function linkCostInstallments(jobs, invoices) {
  const groups = new Map();
  const byInvoice = new Map(jobs.filter(job => job.invoiceBased).map(job => [job.id, job]));
  for (const invoice of invoices.values()) {
    if (!active(invoice) || !invoice.contactId) continue;
    const links = (invoice.referencedByMe ?? []).filter(link =>
      String(link.referenceDocumentType) === '3' && link.referenceId &&
      ['13', '15'].includes(String(link.type)));
    if (links.length !== 1) continue;
    const [link] = links;
    const job = byInvoice.get(idOf(invoice));
    if (job) job.installmentStage = String(link.type);
    const key = JSON.stringify([String(invoice.contactId), String(link.referenceId)]);
    const entries = groups.get(key) ?? [];
    entries.push({invoice, stage: String(link.type)});
    groups.set(key, entries);
  }
  for (const entries of groups.values()) {
    const deposits = entries.filter(entry => entry.stage === '13');
    const balances = entries.filter(entry => entry.stage === '15');
    if (!deposits.length || balances.length !== 1) continue;
    const {invoice} = balances[0];
    const balance = byInvoice.get(idOf(invoice));
    const advances = deposits.map(entry => byInvoice.get(idOf(entry.invoice)));
    if (!balance || balance.reason || !(balance.expected > 0) ||
        advances.some(job => !job || job.reason || !(job.expected > 0) || job.date > balance.date)) continue;
    const receipts = advances.flatMap(job => job.receipts);
    const allReceipts = [...receipts, ...balance.receipts];
    if (new Set(allReceipts.map(doc => doc.id)).size !== allReceipts.length) continue;
    const advance = advances.reduce((sum, job) => sum + job.expected, 0);
    const fullNet = cents(invoice.totalAfterDiscount) ??
      ((cents(invoice.subTotal) ?? 0) - (cents(invoice.discountAmount) ?? 0));
    if (balance.expected + advance !== fullNet ||
        balance.lines.some(line => !(line.cents > 0)) ||
        balance.lines.reduce((sum, line) => sum + line.cents, 0) !== balance.expected) continue;
    const allocated = allocate(balance.lines.map(line => line.cents), advance / 100);
    if (allocated.some(amount => amount == null)) continue;
    balance.costDepositReceipts = receipts.map(doc => doc.number);
    balance.costDepositInvoiceIds = advances.map(job => job.id);
    balance.lines.forEach((line, index) => { line.costDepositCents = cents(allocated[index]); });
    advances.forEach(job => { job.costDeferred = true; });
  }
}

export function buildCompletedSales(quotes, invoices, trace, candidates = new Map()) {
  const jobs = [], products = new Map(), byInvoice = new Map();
  const unique = docs => [...new Map(docs.map(doc=>[doc.key,doc])).values()];
  const summary = doc => ({id:doc.id,number:doc.number,date:dateOf(doc),type:doc.type});
  const related = trace.related;
  const net = doc => cents(receiptNetBeforeVat(doc));
  const gross = doc => cents(doc.grandTotal);
  const eligible = doc => active(doc) && invoices.has(doc.id);
  const byNumber = new Map();
  for (const invoice of invoices.values()) {
    const doc=trace.invoiceDocument(idOf(invoice));
    if (!doc || !eligible(doc)) continue;
    const key=JSON.stringify([String(doc.contactId),doc.number]);
    byNumber.set(key,byNumber.has(key)?null:doc);
  }
  const unmatched = [];
  for (const receipt of trace.paidReceipts) {
    const billing=related(receipt,'5');
    const details=new Map();
    let ambiguous=false;
    for (const item of receipt.items ?? []) {
      const serial=String(item.documentSerial || item.referenceDocumentSerial || '').trim().toUpperCase();
      if (!/^INV\d+$/.test(serial) && String(item.documentType ?? item.referenceDocumentType)!=='7') continue;
      const id=String(item.documentId ?? item.referenceId ?? '');
      const doc=serial ? byNumber.get(JSON.stringify([String(receipt.contactId),serial])) : trace.invoiceDocument(id);
      if (!doc || !eligible(doc) || !receipt.contactId || String(doc.contactId)!==String(receipt.contactId)
          || (id && id!=='0' && id!==doc.id) || details.has(doc.id)) { ambiguous=true; continue; }
      const paid = invoicePaymentCents(receipt, doc, item.documentPaymentAmount);
      if (paid === null && item.documentPaymentAmount != null) ambiguous = true;
      details.set(doc.id,{doc,paid});
    }
    const direct=related(receipt,'7');
    const named=String(receipt.reference??'').toUpperCase().match(/\bINV\d+\b/g)??[];
    if (named.some(number=>!direct.some(doc=>doc.number===number))) ambiguous=true;
    const refs=details.size ? [...details.values()].map(item=>item.doc)
      : direct.length ? direct : unique(billing.flatMap(bl=>related(bl,'7')));
    if (!refs.length) { unmatched.push(receipt.id); continue; }
    if (details.size && direct.some(doc=>!details.has(doc.id))) ambiguous=true;
    const amounts=refs.map(doc=>details.get(doc.id)?.paid ?? (refs.length===1 ? gross(receipt) : gross(doc)));
    const nets=refs.map((doc,i)=>{
      if (amounts[i]===gross(doc)) return net(doc);
      if (refs.length===1) return net(receipt);
      if (!(gross(doc)>0 && net(doc)>0 && amounts[i]>0 && amounts[i]<gross(doc))) return null;
      // Partial payments in a batch are gross. Keep the split only if the RE totals reconcile.
      return Math.round(net(doc)*(amounts[i]/gross(doc)));
    });
    const sum=values=>values.reduce((a,b)=>a+b,0);
    const batchGrossOnly=refs.every((doc,i)=>gross(doc)===amounts[i]) && String(receipt.isBatchDocument)==='true' && cents(receipt.totalWithoutVat)===gross(receipt)
      && net(receipt)===gross(receipt) && !(Number(receipt.vatAmount)>0);
    if (amounts.some(n=>!(n>0)) || nets.some(n=>!(n>0)) || sum(amounts)!==gross(receipt)
        || (!batchGrossOnly && sum(nets)!==net(receipt))) ambiguous=true;
    refs.forEach((doc,i)=>{
      if (!byInvoice.has(doc.id)) byInvoice.set(doc.id,[]);
      byInvoice.get(doc.id).push({...summary(receipt),paid:true,cents:ambiguous?null:nets[i],
        grossCents:ambiguous?null:amounts[i],billing,quotes:related(receipt,'3')});
    });
  }
  const reconciledInvoiceIds = new Set();
  const documentUses = new Map();
  for (const receipt of trace.paidReceipts) {
    for (const ref of receiptDocumentReferences(receipt)) {
      const key = JSON.stringify([String(receipt.contactId), ref.type, ref.number || ref.id]);
      const ids = documentUses.get(key) ?? new Set();
      ids.add(receipt.id);
      documentUses.set(key, ids);
    }
  }
  for (const receipt of trace.paidReceipts) {
    const detail = candidates.get(receipt.id);
    if (!detail) continue;
    const invoices = detail.documents.filter(doc => doc.type === '7');
    if (detail.documents.some(doc => [doc.id, doc.number].some(value =>
      [...(documentUses.get(JSON.stringify([String(receipt.contactId), doc.type, value])) ?? [])]
        .some(id => id !== receipt.id))) ||
      invoices.some(doc => (byInvoice.get(doc.id) ?? []).some(entry => entry.id !== receipt.id))) continue;

    const date = dateOf(receipt);
    const expected = cents(detail.invoiceReconciliation.net);
    const expectedGross = cents(detail.invoiceReconciliation.gross);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(expected > 0) || !(expectedGross > 0)) continue;
    const items = detail.items.filter(item => !item.creditNote);
    const amounts = allocate(items.map(item => item.netAmount), expected / 100);
    if (!amounts.length || amounts.some(amount => amount == null)) continue;
    const lines = items.map((item, index) => {
      const name = item.name.trim();
      const key = name.normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/\s+/g, ' ');
      const [brand, category] = classify(name);
      products.set(key, {key, name, brand, category});
      return {key, cents:cents(amounts[index]), quantity:Number(item.quantity) || null};
    });
    invoices.forEach(doc => reconciledInvoiceIds.add(doc.id));
    jobs.push({id:'re:' + receipt.id, receiptBased:true, number:receipt.number, customer:receipt.contactName, date,
      expected, expectedGross, billed:expected, received:expected, remaining:0, reason:'', lines,
      invoices, receipts:[{...summary(receipt), paid:true, cents:expected, grossCents:expectedGross}], billing:[]});
  }

  for (const invoice of invoices.values()) {
    const doc=trace.invoiceDocument(idOf(invoice));
    if (!doc || !eligible(doc)) continue;
    if (reconciledInvoiceIds.has(doc.id)) continue;
    const entries=byInvoice.get(doc.id)??[];
    const billing=unique([...related(doc,'5'),...entries.flatMap(e=>e.billing)]);
    const direct=related(doc,'3');
    const sources=direct.length ? direct : unique([...billing.flatMap(bl=>related(bl,'3')),...entries.flatMap(e=>e.quotes)]);
    const quote=sources.length===1?sources[0]:null;
    const expected=net(doc), expectedGross=gross(doc);
    const receipts=entries.map(({billing,quotes,...row})=>row);
    const unresolved=receipts.some(row=>row.cents==null);
    const received=unresolved?null:receipts.reduce((sum,row)=>sum+row.cents,0);
    const grossReceived=receipts.reduce((sum,row)=>sum+row.grossCents,0);
    const date=receipts.map(row=>row.date).sort().at(-1);
    const usable=source=>(source?.items??[]).filter(item=>item.name?.trim() && !depositPattern.test(item.name) && Number(item.total)>0);
    const fromQuote=usable(quote);
    const items=fromQuote.length?fromQuote:usable(doc);
    if (!items.length) items.push({name:'ไม่ระบุสินค้า',total:1});
    const weights=items.map(item=>item.total);
    const amounts=allocate(weights,expected==null?null:expected/100);
    const inclusive=allocate(weights,expectedGross==null?null:expectedGross/100);
    const lines=items.map((item,i)=>{
      const name=item.name.trim();
      const key=name.normalize('NFKC').toLowerCase().replace(/ß/g,'ss').replace(/ς/g,'σ').replace(/\s+/g,' ');
      const [brand,category]=classify(name);
      products.set(key,{key,name,brand,category});
      return {key,cents:cents(amounts[i]),grossCents:cents(inclusive[i]),quantity:Number(item.quantity)||null,rawCents:cents(item.total)};
    });
    const reason=!(expected>0)?'ตรวจยอด INV'
      : unresolved?'ตรวจการแยกยอด RE ตาม INV'
      : !receipts.length?'ไม่พบ RE ที่จับคู่ได้'
      : received<expected?'รอรับเงินให้ครบ'
      : received>expected?'ยอดรับเกินยอด INV'
      : grossReceived!==expectedGross?'ตรวจยอดรับรวม VAT เทียบกับ INV'
      : !/^\d{4}-\d{2}-\d{2}$/.test(date??'')?'ตรวจวันที่รับเงิน':'';
    jobs.push({id:doc.id,invoiceBased:true,number:doc.number,customer:doc.contactName,expected,expectedGross,
      billed:expected,received,remaining:expected==null||unresolved?null:Math.max(0,expected-received),
      date:reason?dateOf(doc):date,reason,lines,invoices:[{...summary(doc),cents:expected,status:doc.statusString,seller:doc.salesName}],
      receipts,billing:billing.map(summary),quoteNumber:fromQuote.length?quote.number:undefined});
  }
  linkCostInstallments(jobs, invoices);
  for (const job of jobs) {
    const items = job.invoiceBased ? invoices.get(job.id)?.items ?? [] : [];
    const advance = items.length > 0 && items.every(item => advanceItem(item.name));
    if (!job.reason && (job.installmentStage || advance) && !job.costDeferred && !job.costDepositReceipts)
      job.reason = installmentPending;
  }
  return {invoiceBased:true,jobs,products:[...products.values()],unlinkedCount:unmatched.length};
}

export function dashboardPaymentData(saved, invoiceReport) {
  const {completedSales, ...receipts} = saved;
  // Snapshots saved before installment stages were persisted still have the
  // original RE rows. Do not infer a deposit from a mixed receipt.
  const advanceReceipts = new Map();
  for (const row of receipts.rows ?? []) {
    if (row[14]) continue;
    const id = String(row[0]);
    const advance = row[21] === 'เงินมัดจำ' ? advanceItem(row[17]?.split(' · ')[0]) : advanceItem(row[6]);
    advanceReceipts.set(id, (advanceReceipts.get(id) ?? true) && advance);
  }
  const jobs = (completedSales?.jobs ?? []).map(job => {
    const advance = job.receipts.length && job.receipts.every(doc => advanceReceipts.get(String(doc.id)));
    return !job.reason && advance && !job.costDeferred && !job.costDepositReceipts
      ? {...job, reason:installmentPending} : job;
  });
  // Move verified advances to the closing sale for the completed-sales
  // views only. Keep source payment amounts intact for reconciliation.
  const advances = jobs.filter(job => !job.reason && job.costDeferred);
  const byId = new Map(advances.map(job => [job.id, job]));
  const rollups = new Map();
  const uses = new Map();
  for (const job of jobs) {
    if (job.reason || !job.costDepositReceipts?.length) continue;
    const numbers = new Set(job.costDepositReceipts);
    const linked = job.costDepositInvoiceIds
      ? job.costDepositInvoiceIds.map(id => byId.get(id))
      : advances.filter(advance => job.quoteNumber && advance.quoteNumber === job.quoteNumber &&
        advance.receipts.every(receipt => numbers.has(receipt.number)));
    const net = job.lines.reduce((sum, line) => sum + (line.costDepositCents ?? 0), 0);
    if (!linked.length || linked.some(advance => !advance) ||
        linked.reduce((sum, advance) => sum + advance.expected, 0) !== net ||
        new Set(linked.flatMap(advance => advance.receipts.map(receipt => receipt.number))).size !== numbers.size) continue;
    for (const advance of linked) uses.set(advance.id, (uses.get(advance.id) ?? 0) + 1);
    rollups.set(job.id, linked);
  }
  const deferred = new Set();
  const completedJobs = jobs.map(job => {
    const linked = rollups.get(job.id);
    if (!linked || linked.some(advance => uses.get(advance.id) !== 1)) return job;
    linked.forEach(advance => deferred.add(advance.id));
    return {...job,
      expected: job.expected + linked.reduce((sum, advance) => sum + advance.expected, 0),
      expectedGross: [job,...linked].every(entry => Number.isSafeInteger(entry.expectedGross))
        ? job.expectedGross + linked.reduce((sum, advance) => sum + advance.expectedGross, 0) : null,
      lines:job.lines.map(line => ({...line, cents:line.cents + (line.costDepositCents ?? 0)})),
    };
  }).filter(job => !deferred.has(job.id));
  const completedReceipts = new Set(jobs.filter(job => !job.reason)
    .flatMap(job => job.receipts.map(doc => String(doc.id))));
  const heldInstallmentReceiptIds = [...new Set(jobs.filter(job => job.reason === installmentPending)
    .flatMap(job => job.receipts.map(doc => String(doc.id))))].filter(id => !completedReceipts.has(id));
  const products = new Map([...receipts.products, ...(invoiceReport?.products ?? [])].map(product => [product.key, product]));
  const invoice = dashboardInvoiceRows(invoiceReport, completedJobs, completedSales?.products);
  for (const product of completedSales?.products ?? []) {
    if (!products.has(product.key)) products.set(product.key, {...product, variants: [product.name], ids: []});
  }
  const receiptById = new Map(receipts.receiptTotals.map(row => [String(row[0]), row]));
  const completedGross = [];
  const completedRows = [];
  for (const job of completedJobs) {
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
        product.name, product.brand, product.category, line.quantity ?? 0, '', null, line.cents / 100,
        'paid', false, null, job.expected / 100, '']);
    }
  }
  return {...receipts, products: [...products.values()], rows: [...receipts.rows, ...completedRows, ...invoice.rows],
    completedGross: [...completedGross, ...invoice.gross], invoiceJobReferences: invoice.references,
    unmatchedPayments: unmatchedPayments(jobs,invoiceReport?.receiptTotals ?? [],receipts.receiptTotals),
    heldInstallmentReceiptIds,
    profitInvoiceTotals: invoiceReport?.receiptTotals,
    completedSales: completedSales ? {invoiceBased:completedSales.invoiceBased,jobs, unlinkedCount: completedSales.unlinkedCount} : null,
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

export function dashboardInvoiceRows(invoiceReport, jobs, products=[]) {
  const catalog=new Map(products.map(p=>[p.key,p]));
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
    if (job.reason || job.receiptBased) continue;
    if (job.invoiceBased) {
      const [doc]=job.invoices;
      const key='paid-inv:'+doc.id;
      references.push([key,'qt:'+job.id]);
      gross.push([key,job.expectedGross/100]);
      for (const line of job.lines) {
        const p=catalog.get(line.key);
        rows.push([key,doc.number,doc.date,doc.seller || lines[0]?.[3] || 'ไม่ระบุเซลส์',job.customer,
          line.key,p.name,p.brand,p.category,line.quantity??0,'',line.rawCents/100,line.cents/100,doc.status,false,null,job.expected/100,job.quoteNumber??'']);
      }
      continue;
    }
    if (!lines.length) continue;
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
