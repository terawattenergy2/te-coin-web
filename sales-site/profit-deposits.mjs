const cents = value => Number.isFinite(value) ? Math.round(value * 100) : null;

// Use a deposit once, in the one receipt that closes its quotation. The
// allocated amounts reconcile to the cent without touching reported receipts.
export function reconcileCostDeposits(report) {
  const rowsById = new Map();
  for (const row of report?.rows ?? []) {
    if (row[14]) continue;
    const id = String(row[0]);
    if (!rowsById.has(id)) rowsById.set(id, []);
    rowsById.get(id).push(row);
  }
  const split = new Set(report?.splitInstallmentReceiptIds ?? []);
  const paymentsByReceipt = new Map();
  for (const payment of report?.installments ?? []) {
    for (const receipt of payment.receipts) {
      const id = String(receipt.id);
      paymentsByReceipt.set(id, (paymentsByReceipt.get(id) ?? 0) + 1);
    }
  }

  const reconciled = new Map();
  for (const payment of report?.installments ?? []) {
    const total = cents(payment.net);
    const receipts = payment.receipts;
    if (!(total > 0) || receipts.length < 2 || receipts.some(receipt =>
      paymentsByReceipt.get(String(receipt.id)) !== 1 || split.has(String(receipt.id)) || !(cents(receipt.net) > 0))) continue;
    if (receipts.reduce((sum, receipt) => sum + cents(receipt.net), 0) !== total) continue;

    const deposits = [];
    const balances = [];
    for (const receipt of receipts) {
      const rows = rowsById.get(String(receipt.id)) ?? [];
      const depositRows = rows.filter(row => row[21] === 'เงินมัดจำ');
      const knownDeposit = receipt.stage === 'deposit' ||
        depositRows.length && depositRows.every(row => row[25]?.[0] === payment.number) &&
        depositRows.reduce((sum, row) => sum + (cents(row[12]) ?? 0), 0) === cents(receipt.net);
      (knownDeposit ? deposits : balances).push(receipt);
    }
    if (!deposits.length || balances.length !== 1) continue;
    const [balance] = balances;
    if (!balance.date || deposits.some(receipt => !receipt.date || receipt.date > balance.date)) continue;
    const rows = rowsById.get(String(balance.id)) ?? [];
    if (!rows.length || rows.some(row => row[21] || !Number.isFinite(row[12]) || cents(row[12]) < 0 ||
        !Number.isFinite(row[11]) || cents(row[11]) < cents(row[12]))) continue;
    const net = rows.reduce((sum, row) => sum + cents(row[12]), 0);
    const raw = rows.reduce((sum, row) => sum + cents(row[11]), 0);
    const deposit = deposits.reduce((sum, receipt) => sum + cents(receipt.net), 0);
    if (net !== cents(balance.net) || raw !== total || raw - net !== deposit) continue;
    for (const row of rows) {
      const amount = cents(row[11]) - cents(row[12]);
      if (amount > 0) reconciled.set(row, {amount, quote:payment.number, receipts:deposits.map(receipt => receipt.number)});
    }
  }
  return reconciled;
}

// Only recognize sales after their payment group closes. Keep original rows
// as keys so saved cost and tier decisions continue to identify the same line.
export function reconcileInstallments(report) {
  const payments = new Map();
  const suppressed = new Set();
  if (report?.meta?.source === 'invoices') return {payments, suppressed};

  const documents = new Map((report?.receiptTotals ?? []).map(row => [String(row[0]), {
    id:String(row[0]), number:row[1], date:row[2], net:cents(row[7]), customer:row[13] || row[4], gross:row[14],
    references:[...(row[8] ?? []).map(q => 'QT:' + q), ...(row[9] ?? []).map(id => 'quote:' + id),
      ...(row[10] ?? []).flatMap(([type,id,serial]) => [type + ':' + id, ...(serial ? ['INV:' + serial] : [])]),
      ...(row[12] ?? []).map(serial => 'INV:' + serial)],
    expected:cents(row[15]), rows:[],
  }]));
  for (const row of report?.rows ?? []) {
    if (!row[14]) documents.get(String(row[0]))?.rows.push(row);
  }
  const split = new Set((report?.splitInstallmentReceiptIds ?? []).map(String));
  const unresolved = new Set((report?.unresolvedInstallments ?? []).map(row => String(row.id)));
  const all = [...documents.values()];
  for (const doc of all) {
    const row = doc.rows[0];
    const raw = cents(row?.[15]);
    const explicit = doc.expected > doc.net ? doc.expected : null;
    const deduction = (cents(row?.[18]) ?? 0) + (cents(row?.[19]) ?? 0);
    const gross = cents(doc.gross);
    const vat = gross > doc.net ? gross - doc.net : 0;
    const gap = raw == null || doc.net == null ? 0 : raw - deduction - doc.net;
    const inferred = Math.abs(gap - vat) <= 1 ? null : raw - deduction;
    doc.expected = explicit ?? (gap > 1 && doc.rows.some(item => !item[21]) ? inferred : null);
    doc.deposit = doc.rows.length > 0 && doc.rows.every(item => item[21] === 'เงินมัดจำ' ||
      /มัดจำ|deposit|ชำระล่วงหน้า/i.test(item[6] ?? ''));
    doc.partial = Boolean(doc.expected || doc.deposit || split.has(doc.id) || unresolved.has(doc.id));
  }

  const quoteGroups = (report?.installments ?? []).map(payment => ({
    quote:payment.number,
    expected:cents(payment.net),
    members:payment.receipts.map(receipt => documents.get(String(receipt.id))).filter(Boolean),
    complete:payment.receipts.every(receipt => documents.get(String(receipt.id))?.net === cents(receipt.net)),
  }));
  const quoteMembership = new Map();
  for (const group of quoteGroups) for (const doc of group.members) {
    quoteMembership.set(doc.id, (quoteMembership.get(doc.id) ?? 0) + 1);
  }

  const byReference = new Map();
  for (const doc of all) for (const ref of new Set(doc.references)) {
    if (!doc.customer) continue;
    const key = JSON.stringify([doc.customer, ref]);
    if (!byReference.has(key)) byReference.set(key, []);
    byReference.get(key).push(doc);
  }
  const handled = new Set();
  function apply(members, expected, quote, trusted) {
    const ordered = [...members].sort((a,b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
    const received = ordered.every(doc => doc.net > 0) ? ordered.reduce((sum, doc) => sum + doc.net, 0) : null;
    const numbers = ordered.map(doc => doc.number);
    const full = trusted && expected > 0 && received === expected && ordered.every(doc => doc.date && !split.has(doc.id));
    const products = ordered.filter(doc => !doc.deposit && doc.rows.some(row => !row[21]));
    const closing = products.at(-1);
    const cart = doc => JSON.stringify(doc.rows.filter(row => !row[21]).map(row => [row[6], row[9], row[10], row[11]]).sort());
    const close = full && closing && ordered.at(-1) === closing &&
      products.every(doc => cart(doc) === cart(closing));
    const rows = closing?.rows ?? [];
    const weights = rows.map(row => cents(row[12]));
    const subtotal = weights.reduce((sum, value) => sum + (value ?? 0), 0);
    const verified = close && subtotal === closing.net && subtotal > 0 && weights.every(weight => weight != null && weight >= 0);
    const evidence = {expected, received, numbers, quote, complete:Boolean(verified)};
    for (const doc of ordered) {
      handled.add(doc.id);
      for (const row of doc.rows) {
        if (verified && doc !== closing) suppressed.add(row);
        else payments.set(row, evidence);
      }
    }
    if (!verified) return;
    let allocated = 0;
    let cumulative = 0;
    rows.forEach((row, index) => {
      cumulative += weights[index];
      const next = Number((BigInt(cumulative) * BigInt(expected) + BigInt(Math.floor(subtotal / 2))) / BigInt(subtotal));
      payments.set(row, {...evidence, net:next - allocated});
      allocated = next;
    });
  }

  for (const group of quoteGroups) {
    if (!group.members.length || group.members.some(doc => quoteMembership.get(doc.id) > 1)) continue;
    // Independent full-value receipts that happen to mention a quote are not installments.
    if (!group.members.some(doc => doc.partial) &&
      !(group.members.length > 1 && group.members.every(doc => doc.net < group.expected))) continue;
    apply(group.members, group.expected, group.quote, group.complete);
  }
  for (const doc of all) {
    if (!doc.partial || handled.has(doc.id)) continue;
    const candidates = [...new Map(doc.references.map(ref => {
      const members = byReference.get(JSON.stringify([doc.customer, ref])) ?? [];
      return [members.map(member => member.id).sort().join(','), members];
    })).values()].filter(members => members.length > 1);
    const members = candidates.length === 1 && candidates[0].every(member => !handled.has(member.id) && !quoteMembership.has(member.id))
      ? candidates[0] : [doc];
    const totals = [...new Set(members.map(member => member.expected).filter(Boolean))];
    apply(members, totals.length === 1 ? totals[0] : doc.expected, undefined, members.length > 1 && totals.length === 1);
  }
  return {payments, suppressed};
}

export function reconcileInvoicePayments(report, receipts) {
  const payments = new Map();
  const suppressed = new Set();
  const linked = new Map();
  for (const row of receipts?.receiptTotals ?? []) {
    const references = new Set([
      ...(row[10] ?? []).filter(([type]) => type === '7').map(([, id]) => String(id)),
      ...(row[12] ?? []),
    ]);
    const byId = new Set((row[10] ?? []).filter(([type]) => type === '7').map(([, id]) => String(id)));
    if (byId.size > 1 || (row[12] ?? []).length > 1) continue;
    for (const ref of references) {
      if (!linked.has(ref)) linked.set(ref, []);
      linked.get(ref).push(row);
    }
  }
  const byId = new Map();
  for (const invoice of report?.receiptTotals ?? []) {
    const [id, number, , , customer, , , net] = invoice;
    const expected = cents(invoice[15]) ?? cents(net);
    const matched = [...new Set([...(linked.get(String(id)) ?? []), ...(linked.get(number) ?? [])])]
      .filter(row => invoice[13] && row[13] ? invoice[13] === row[13] : Boolean(customer) && customer === row[4]);
    const received = matched.every(row => cents(row[7]) > 0)
      ? matched.reduce((sum, row) => sum + cents(row[7]), 0) : null;
    byId.set(String(id), {expected, received, complete:expected > 0 && received === expected && matched.every(row => row[2]),
      date:matched.map(row => row[2]).sort().at(-1), numbers:matched.map(row => row[1])});
  }
  for (const row of report?.rows ?? []) {
    payments.set(row, byId.get(String(row[0])) ?? {complete:false, numbers:[]});
  }
  return {payments, suppressed};
}
