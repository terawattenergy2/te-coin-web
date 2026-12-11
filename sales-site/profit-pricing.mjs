import {matchesDateRange} from './date-range.mjs';
import {commissionRuleForDate, commissionRate} from './commission-rules.mjs';
const key = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/[‐‑–—−]/g, '-').replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-');

// FlowAccount and the workbook differ in the spelling of the Neo controller family.
function neoControllerKey(model) {
  const match = /^(?:sigenstor(?:e)?|sigen) neo (\d+\.\d+) (sp|tp)$/.exec(model);
  return match ? 'neo:' + match[1] + ':' + match[2] : undefined;
}

export function priceSigSales(report, month, catalog, {from, to, sellerMatches = () => true, rules = []} = {}) {
  const products = new Map();
  const neoControllers = new Map();
  for (const product of catalog?.products ?? []) {
    const model = key(product.model);
    if (!products.has(model)) products.set(model, []);
    products.get(model).push(product);
    const controller = product.group === 'Neo & Micro' ? neoControllerKey(model) : undefined;
    if (controller) {
      if (!neoControllers.has(controller)) neoControllers.set(controller, []);
      neoControllers.get(controller).push(product);
    }
  }
  const issues = [];
  const commissionItems = [];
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
    const [id, number, date, seller, customer, , model, brand, , quantity, unit, raw, net, , excluded] = row;
    if (!date?.startsWith(month + '-') || !matchesDateRange(date, from, to) || excluded ||
        brand !== 'Sigenergy' || !sellerMatches(seller)) continue;
    if (Number.isFinite(net)) sales += Math.round(net * 100);
    else salesComplete = false;
    const modelKey = key(model);
    const exact = products.get(modelKey);
    const alternate = neoControllers.get(neoControllerKey(modelKey)) ?? [];
    const options = exact ?? (alternate.length === 1 ? alternate : []);
    const matchedModel = !exact && options.length === 1 ? options[0].model : '';
    const hasUnits = Number.isFinite(quantity) && quantity !== 0;
    const unitPrice = hasUnits && Number.isFinite(raw) ? Math.round(raw * 100 / quantity) : null;
    const priceMatches = options.flatMap(product => Object.entries(product.prices)
      .filter(([, prices]) => prices.includes(unitPrice)).map(([level]) => ({product, level})));
    const listedCosts = new Set(options.map(product => product.cost));
    const costs = listedCosts.size > 1 && priceMatches.length
      ? new Set(priceMatches.map(({product}) => product.cost)) : listedCosts;
    const rule = commissionRuleForDate(date, rules);
    const rateMatches = rule ? priceMatches.map(({product, level}) =>
      ({group: product.group, level, ...commissionRate(rule, product.group, level, date)}))
      .filter(match => Number.isInteger(match.rate)) : [];
    const matchingRates = new Set(rateMatches.map(match => match.rate));
    const costKnown = hasUnits && costs.size === 1;
    const rateKnown = hasUnits && matchingRates.size === 1 && Number.isFinite(net);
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
    const appliedRate = rateKnown ? matchingRates.values().next().value : null;
    const commissionCents = appliedRate == null ? null : Math.round(net * appliedRate / 100);
    let commissionIssue = '';
    if (commissionCents != null) {
      commission += commissionCents;
      commissionLines++;
    } else {
      commissionComplete = false;
      commissionIssue = !catalog ? 'ยังไม่มีไฟล์ BaseCost'
        : !options.length ? 'ไม่พบชื่อรุ่นใน BaseCost'
        : !hasUnits ? 'ยังยืนยันจำนวนขายไม่ได้'
        : !rule ? 'ยังไม่มีเรตคอมมิชชันสำหรับวันที่ขาย'
        : matchingRates.size > 1 ? 'ราคาขายตรงกับหลายเรตคอมมิชชัน'
        : !Number.isFinite(net) ? 'ยังยืนยันยอดขายสุทธิก่อน VAT ไม่ได้'
        : 'ราคาขายต่อหน่วยไม่ตรงคอลัมน์ราคา';
      if (options.length && hasUnits) issues.push({number, model, reason: commissionIssue});
    }
    commissionItems.push({id, number, date, seller, customer, model, matchedModel, quantity: hasUnits ? quantity : null, unit,
      unitPrice, basis: Number.isFinite(net) ? Math.round(net * 100) : null, appliedRate, commissionCents,
      groupsAndLevels: [...new Set(priceMatches.map(({product, level}) => product.group + ' · ' + level))],
      rateKinds: rateKnown ? [...new Set(rateMatches.map(match => match.special ? 'เรตพิเศษ' : 'เรตปกติ'))] : [],
      ruleDate: rule?.effectiveFrom, issue: commissionIssue});

  }
  return {sales: salesComplete ? sales : null, base: baseComplete ? base : null,
    commission: commissionComplete ? commission : null,
    matchedBase: costLines ? base : null, matchedCommission: commissionLines ? commission : null, referenceCostLines, issues, commissionItems};
}
