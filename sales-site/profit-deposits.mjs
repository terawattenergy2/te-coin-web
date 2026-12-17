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
