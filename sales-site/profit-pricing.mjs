import {matchesDateRange} from './date-range.mjs';
const rates = {
  Resi: {C1: 60, C2: 85, B1: 120, A1: 150, A2: 150},
  'Neo & Micro': {C1: 40, C2: 70, B1: 100, A1: 120, A2: 150},
  'C&I Utility': {C1: 70, C2: 120, B1: 150, A1: 200, A2: 200},
};
const special = {C2: 50, B1: 100, A1: 100, A2: 100};
const key = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

export function priceSigSales(report, month, catalog, {from, to, sellerMatches = () => true} = {}) {
  const products = new Map();
  for (const product of catalog?.products ?? []) {
    const model = key(product.model);
    if (!products.has(model)) products.set(model, []);
    products.get(model).push(product);
  }
  const issues = [];
  let sales = 0;
  let base = 0;
  let commission = 0;
  let salesComplete = Boolean(report);
  let baseComplete = Boolean(report && catalog);
  let commissionComplete = baseComplete;
  for (const row of report?.rows ?? []) {
    const [, number, date, seller, , , model, brand, , quantity, , raw, net, , excluded] = row;
    if (!date?.startsWith(month + '-') || !matchesDateRange(date, from, to) || excluded ||
        brand !== 'Sigenergy' || !sellerMatches(seller)) continue;
    if (Number.isFinite(net)) sales += Math.round(net * 100);
    else salesComplete = false;
    const options = products.get(key(model)) ?? [];
    const active = catalog && date >= catalog.effectiveFrom;
    const costs = new Set(options.map(product => product.cost));
    const hasUnits = Number.isFinite(quantity) && quantity !== 0;
    const unitPrice = hasUnits && Number.isFinite(raw) ? Math.round(raw * 100 / quantity) : null;
    const matchingRates = new Set(options.flatMap(product => Object.entries(product.prices)
      .filter(([, prices]) => prices.includes(unitPrice)).map(([level]) =>
        product.group === 'Resi' && date >= '2026-10-01' && date <= '2026-12-31'
          ? special[level] ?? rates.Resi[level] : rates[product.group][level])));
    const costKnown = active && hasUnits && costs.size === 1;
    const rateKnown = active && hasUnits && matchingRates.size === 1 && Number.isFinite(net);
    if (costKnown) base += Math.round(costs.values().next().value * quantity * 100);
    else baseComplete = false;
    if (rateKnown) commission += Math.round(net * matchingRates.values().next().value / 100);
    else commissionComplete = false;
    if (!costKnown || !rateKnown) issues.push({number, model, reason: !active ? 'ไม่มีตารางราคาที่ใช้กับวันที่ขาย'
      : !hasUnits ? 'ยังยืนยันจำนวนขายไม่ได้' : costs.size !== 1 ? 'ยังจับคู่ต้นทุนไม่ได้' : 'ยังจับคู่เรตคอมมิชชันไม่ได้'});
  }
  return {sales: salesComplete ? sales : null, base: baseComplete ? base : null,
    commission: commissionComplete ? commission : null, issues};
}
