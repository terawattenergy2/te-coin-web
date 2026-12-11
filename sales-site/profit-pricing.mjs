import {matchesDateRange} from './date-range.mjs';
const rates = {
  Resi: {C1: 60, C2: 85, B1: 120, A1: 150, A2: 150},
  'Neo & Micro': {C1: 40, C2: 70, B1: 100, A1: 120, A2: 150},
  'C&I Utility': {C1: 70, C2: 120, B1: 150, A1: 200, A2: 200},
};
const commissionStart = '2026-10-01';
const special = {C2: 50, B1: 100, A1: 100, A2: 100};
const key = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/[‐‑–—−]/g, '-').replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-');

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
  let costLines = 0;
  let commissionLines = 0;
  let referenceCostLines = 0;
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
    const hasUnits = Number.isFinite(quantity) && quantity !== 0;
    const unitPrice = hasUnits && Number.isFinite(raw) ? Math.round(raw * 100 / quantity) : null;
    const priceMatches = options.flatMap(product => Object.entries(product.prices)
      .filter(([, prices]) => prices.includes(unitPrice)).map(([level]) => ({product, level})));
    const listedCosts = new Set(options.map(product => product.cost));
    const costs = listedCosts.size > 1 && priceMatches.length
      ? new Set(priceMatches.map(({product}) => product.cost)) : listedCosts;
    const matchingRates = new Set(priceMatches.map(({product, level}) =>
      product.group === 'Resi' && date >= commissionStart && date <= '2026-12-31'
        ? special[level] ?? rates.Resi[level] : rates[product.group][level]));
    const costKnown = hasUnits && costs.size === 1;
    const rateKnown = date >= commissionStart && hasUnits && matchingRates.size === 1 && Number.isFinite(net);
    if (costKnown) {
      base += Math.round(costs.values().next().value * quantity * 100);
      costLines++;
      if (date < catalog.effectiveFrom) referenceCostLines++;
    } else {
      baseComplete = false;
      issues.push({number, model, reason: !catalog ? 'ยังไม่มีไฟล์ BaseCost'
        : !options.length ? 'ไม่พบชื่อรุ่นใน Resi, Neo & Micro หรือ C&I Utility'
        : !hasUnits ? 'พบรุ่นในไฟล์ แต่ยังยืนยันจำนวนขายไม่ได้'
        : 'พบชื่อรุ่นมากกว่าหนึ่งต้นทุน แต่ราคาขายยังแยกรายการไม่ได้'});
    }
    if (rateKnown) {
      commission += Math.round(net * matchingRates.values().next().value / 100);
      commissionLines++;
    } else {
      commissionComplete = false;
      if (options.length && hasUnits) issues.push({number, model, reason: date < commissionStart
        ? 'พบรุ่นใน BaseCost แต่ยังไม่มีเรตคอมมิชชันยืนยันสำหรับวันที่ขาย'
        : matchingRates.size > 1 ? 'ราคาขายตรงกับหลายเรตคอมมิชชัน'
        : !Number.isFinite(net) ? 'ยังยืนยันยอดขายสุทธิก่อน VAT ไม่ได้'
        : 'พบรุ่นใน BaseCost แต่ราคาขายต่อหน่วยไม่ตรงคอลัมน์ราคา'});
    }
  }
  return {sales: salesComplete ? sales : null, base: baseComplete ? base : null,
    commission: commissionComplete ? commission : null,
    matchedBase: costLines ? base : null, matchedCommission: commissionLines ? commission : null, referenceCostLines, issues};
}
