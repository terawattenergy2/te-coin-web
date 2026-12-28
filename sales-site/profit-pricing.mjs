import {commissionProductKey, defaultCommissionExclusions} from './commission-exclusions.mjs';
import {catalogPriceSlots} from './commission-price-evidence.mjs';
import {priceColumns, priceSchedule, validPriceDate} from './price-schedule.mjs';
import {priceTierLabels} from './commission-tier-labels.mjs';
import {workbookDdp, workbookModel, workbookPrices} from './basecost-workbook.mjs';
import {quoteUnitPriceCents} from './quote-price.mjs';
import {modelDescriptions, modelsWithoutDdp} from './basecost-model-reference.mjs';
import {matchesDateRange} from './date-range.mjs';
import {commissionLevels, commissionRuleForDate, commissionRate} from './commission-rules.mjs';
const key = value => String(value ?? '').normalize('NFKC').trim().toLowerCase()
  .replace(/[‐‑–—−]/g, '-').replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-');
const compactKey = value => key(value).replace(/(?:สินค้าโปรโมชั่น|โปรสินค้าโมชั่น)$/, '').replace(/[\s-]+/g, '');
const missingDdpKeys = new Set(modelsWithoutDdp.map(compactKey));

const explicitNames = [
  ['Sigen Battery Neo 6.0', 'SigenStor Neo BAT 6.0', '11130028'],
  ['Sigen Neo BAT 6.0', 'SigenStor Neo BAT 6.0', '11130028'],
  ['Sigen Battery Neo 8.0', 'SigenStor Neo BAT 8.0', '11130030'],
  ['Sigen Neo BAT 8.0', 'SigenStor Neo BAT 8.0', '11130030'],
  ['Sigen Neo Installation Kits Wall Mount', 'SigenStor Neo Installation Kit for Wall-mounted', '11170072'],
  ['SigenStor Neo Installation Kit for Wall Mount', 'SigenStor Neo Installation Kit for Wall-mounted', '11170072'],
  ['Sigen Battery 10 kWh', 'SigenStor BAT 10.0', '11130012'],
  ['Sigen Sensor TP-CT100 Sigen Power Sensor Three Phase External CT 100 A', 'Sigen Sensor TP-CT100', '14370006'],
  ['Sigen Sensor TPX-CHSigen Power Sensor Three Phase Without CT CH', 'Sigen Sensor TPX-CH', '1426002200'],
  ['Sigen Energy Controller I SigenStor EC 25.0 TP', 'SigenStor EC 25.0 TP', '11010018'],
  ['Sigen Gateway Home TP 30K (3 เฟส)', 'Sigen Gateway Home TP 30K', '11110007'],
];

function addCandidate(index, name, product) {
  if (!index.has(name)) index.set(name, new Set());
  index.get(name).add(product);
}

function oneModel(candidates) {
  const matches = [...(candidates ?? [])];
  return new Set(matches.map(product => key(product.model))).size === 1 ? matches : [];
}

function buildModelLookup(catalog, workbook) {
  const exact = new Map();
  const variants = new Map();
  const neoControllers = new Map();
  for (const product of catalog?.products ?? []) {
    const name = workbookModel(workbook, catalog, product);
    addCandidate(exact, key(name), product);
    addCandidate(variants, compactKey(name), product);
    addCandidate(exact, key(product.model), product);
    addCandidate(variants, compactKey(product.model), product);
    const controller = product.group === 'Neo & Micro' ? neoControllerKey(key(product.model)) : undefined;
    if (controller) addCandidate(neoControllers, controller, product);
  }
  for (const [alias, model, sku] of [...modelDescriptions, ...explicitNames]) {
    for (const product of exact.get(key(model)) ?? []) {
      if (String(product.sku) === sku) addCandidate(variants, compactKey(alias), product);
    }
  }
  return (name, description) => {
    const model = key(name);
    const direct = [...(exact.get(model) ?? [])];
    if (direct.length) return direct;
    const variantsForName = oneModel(variants.get(compactKey(name)));
    if (variantsForName.length) return variantsForName;
    const neo = oneModel(neoControllers.get(neoControllerKey(model)));
    if (neo.length) return neo;
    // A truncated line name can be completed by an exact, unambiguous description on that line.
    const expanded = compactKey(description);
    return expanded && expanded !== compactKey(name) && expanded.startsWith(compactKey(name))
      ? oneModel(variants.get(expanded)) : [];
  };
}

// FlowAccount and the workbook differ in the spelling of the Neo controller family.
function neoControllerKey(model) {
  const match = /^(?:sigenstor(?:e)?|sigen) neo (\d+\.\d+) (sp|tp)$/.exec(model);
  return match ? 'neo:' + match[1] + ':' + match[2] : undefined;
}

function markedLevels(text) {
  return [...new Set([...String(text ?? '').matchAll(/(?:\b(?:tier|level)\s*[:=]?\s*|ระดับ\s*(?:ราคา)?\s*[:=]?\s*)(C1|C2|B1|A1|A2)\b/gi)]
    .map(match => match[1].toUpperCase()))];
}

function quoteTier(quotes, options, candidates, lookup) {
  const models = new Set(options.map(product => key(product.model)));
  const matches = quotes.flatMap(quote => quote.items.filter(item =>
    lookup(item.name, item.description).some(product => models.has(key(product.model))))
    .map(item => ({quote, item})));
  if (matches.length !== 1) return null;
  const {quote, item} = matches[0];
  const line = markedLevels(item.description);
  const levels = line.length ? line : quote.items.some(entry => markedLevels(entry.description).length) ? [] : markedLevels(quote.notes);
  if (levels.length > 1) return null;
  const quotePrice = quoteUnitPriceCents(item, quote.vatInclusive);
  const eligible = candidates.filter(candidate => levels.length ? candidate.level === levels[0]
    : quotePrice != null && options.some(product => product.group === candidate.group &&
      product.prices[candidate.level]?.includes(quotePrice)));
  return eligible.length === 1 ? {...eligible[0], reference:quote.number,
    method:levels.length ? 'Tier บนใบเสนอราคา' : 'ราคาต่อหน่วยบนใบเสนอราคา'} : null;
}

const unitKey = options => options.map(({model, group, prices, priceCells}) => [model, group, prices, priceCells]);

function rightmostMatches(matches, price, catalog, workbook) {
  if (matches.length < 2) return matches;
  const columns = matches.map(({product, level}) => {
    const exactCell = product.priceCells?.filter(cell => cell.level === level && cell.cents === price)
      .map(cell => cell.column).sort().at(-1);
    if (exactCell) return exactCell;
    const layout = priceColumns[product.group]?.[level];
    if (!layout) return null;
    const original = product.revision ? undefined : workbookPrices(workbook, catalog, product)?.[level];
    const saved = product.customerPrices?.[level];
    const names = Object.keys(original ?? {});
    if (names.length === layout.length) {
      const index = names.findLastIndex(name => (saved ?? original)[name]?.includes(price));
      if (index >= 0) return layout[index];
    }
    // Legacy catalogs collapse equal prices within a tier.
    const values = product.prices[level];
    return values.length === layout.length && level !== 'A1'
      ? layout[values.indexOf(price)] : layout.at(-1);
  });
  if (columns.includes(null)) return matches;
  const last = columns.reduce((a, b) => a > b ? a : b);
  return matches.filter((_, index) => columns[index] === last);
}

export function priceSigSales(report, month, catalog, {from, to, sellerMatches = () => true, rules = [], workbook, datedPricing = false, includeDdp = false, excludePendingTotals = false, dashboardRevenue = false, commissionExclusions = defaultCommissionExclusions, decisions = new Map(), quotesByDocument = new Map(), productMappings = new Map()} = {}) {
  const excludedCommissionKeys = new Set(commissionExclusions.map(commissionProductKey));
  const lookup = buildModelLookup(catalog, workbook);
  const schedule = report?.meta?.source === 'invoices' || !catalog ? null :
    (datedPricing || catalog.priceSchedule ? priceSchedule(catalog) : null);
  const editionLookups = new Map();
  if (schedule) {
    for (const {revision} of schedule) {
      const products = (catalog.historicalPrices ?? []).filter(product => product.revision === revision);
      editionLookups.set(revision, products.length ? buildModelLookup({products}) : revision === 'Q4' ? lookup : () => []);
    }
  }
  const historicalLookup = buildModelLookup({products: catalog?.historicalPrices ?? []});
  const mappedProduct = name => productMappings.get(String(name ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '));
  const resolveModel = (name, description) => {
    const mapping = mappedProduct(name);
    return mapping ? lookup(mapping.model).filter(product => product.group === mapping.group && product.model === mapping.model)
      : lookup(name, description);
  };
  const issues = [];
  const commissionItems = [];
  const lineCounts = new Map();
  const source = report?.meta?.source === 'invoices' ? 'invoices' : 'receipts';
  let sales = 0;
  let knownSales = 0;
  let voucherTotal = 0;
  let pendingTotals = 0;
  let base = 0;
  let ddpTotal = 0, ddpLines = 0, ddpMissing = 0;
  let commission = 0;
  let costLines = 0;
  let commissionLines = 0;
  let referenceCostLines = 0;
  let salesComplete = Boolean(report);
  let baseComplete = Boolean(report && catalog);
  let commissionComplete = baseComplete;
  for (const row of report?.rows ?? []) {
    const [id, number, date, seller, customer, , model, brand, , quantity, unit, raw, originalNet, , excluded, , , description] = row;
    if (!date?.startsWith(month + '-') || !matchesDateRange(date, from, to)) continue;
    const signature = [source, id, number, date, model, quantity, raw,
      dashboardRevenue && row[26] ? row[26].originalNet : originalNet, unit];
    const baseKey = JSON.stringify(signature);
    const occurrence = (lineCounts.get(baseKey) ?? 0) + 1;
    lineCounts.set(baseKey, occurrence);
    const lineKey = JSON.stringify([...signature, occurrence]);
    const mapping = mappedProduct(model);
    if (excluded || (brand !== 'Sigenergy' && (dashboardRevenue || !mapping)) || !sellerMatches(seller)) continue;
    if (report.suppressed?.has(row)) continue;
    const payment = report.payments?.get(row);
    const net = payment?.net != null ? payment.net / 100 : originalNet;
    if (payment && (!payment.complete || !dashboardRevenue && payment.date && to && payment.date > to)) {
      const money = amount => (amount / 100).toLocaleString('th-TH', {minimumFractionDigits:2, maximumFractionDigits:2});
      const reason = ['รอยืนยันชำระครบ 100%',
        payment.received != null && 'ยืนยันรับก่อน VAT ' + money(payment.received) + ' บาท',
        payment.expected != null && 'ยอดเต็ม ' + money(payment.expected) + ' บาท',
        payment.numbers.length && 'ใบที่พบ ' + payment.numbers.join(', '),
      ].filter(Boolean).join(' · ');
      issues.push({lineKey, documentKey:source + ':' + id, number, model, kind:'payment', reason});
      commissionItems.push({id, number, date, seller, customer, model, source, lineKey,
        basis:null, issue:reason, paymentPending:true, reviewNotes:[], tierEvidence:[], candidates:[], reviewProblem:decisions.get('R:' + lineKey)});
      continue;
    }
    const edition = schedule?.findLast(period => period.from <= date);
    const editionOptions = revision => (editionLookups.get(revision)?.(mapping?.model ?? model, description) ?? [])
      .filter(product => !mapping || product.group === mapping.group && product.model === mapping.model);
    const primaryOptions = schedule ? editionOptions(edition?.revision) : resolveModel(model, description);
    const pricingContext = schedule ? JSON.stringify([edition?.revision, edition?.from, unitKey(primaryOptions)]) : undefined;
    const currentName = primaryOptions[0] && workbookModel(workbook, catalog, primaryOptions[0]);
    const matchedModel = currentName && key(currentName) !== key(model) ? currentName : '';
    const listedWithoutDdp = catalog?.version === '20261109' && missingDdpKeys.has(compactKey(model));
    const charge = row[21];
    const deposit = charge === 'เงินมัดจำ';
    const quotes = quotesByDocument.get(lineKey) ?? quotesByDocument.get(source + ':' + id);
    const [snapshotNumber, snapshotId, snapshotPrice] = row[25] ?? [];
    const quoteNumbers = [...new Set(String(description ?? '').toUpperCase().match(/\bQT[A-Z0-9-]{5,25}\b/g) ?? [])];
    const quoteNumber = snapshotNumber || (quoteNumbers.length === 1 ? quoteNumbers[0] : '');
    const quoteLines = deposit ? (quotes ?? []).filter(quote => !quoteNumber || quote.number === quoteNumber)
      .flatMap(quote => quote.items.filter(item => key(item.name) === key(model))
        .map(item => ({quote, price: quoteUnitPriceCents(item, quote.vatInclusive)}))) : [];
    const quoteLine = quoteLines.length === 1 ? quoteLines[0] : null;
    const depositPrice = Number.isSafeInteger(snapshotPrice) && snapshotPrice > 0
      ? snapshotPrice : quoteLine?.price ?? null;
    const depositQuote = deposit ? {
      number: quoteNumber || quoteLine?.quote.number, id: snapshotId || quoteLine?.quote.id,
      quantity: row[23], unit: row[24],
    } : null;
    const hasUnits = Number.isFinite(quantity) && quantity !== 0;
    const productCommissionExcluded = [model, mapping?.model].some(name => excludedCommissionKeys.has(commissionProductKey(name)));
    const canWaiveCommission = !productCommissionExcluded && !charge && hasUnits && quantity > 0 && raw === 0 && net === 0;
    const commissionWaived = canWaiveCommission && decisions.get('P:' + lineKey)?.noCommission === true;
    const unitPrice = deposit ? depositPrice : hasUnits && Number.isFinite(raw) ? Math.round(raw * 100 / quantity) : null;
    const findMatches = products => products.flatMap(product => Object.entries(product.prices)
      .filter(([level, prices]) => {
        if (!schedule || product.revision) return prices.includes(unitPrice);
        const source = workbookPrices(workbook, catalog, product)?.[level];
        const named = product.customerPrices?.[level] ?? source;
        return named && Object.keys(named).length ? Object.values(named).some(values => values.includes(unitPrice)) : prices.includes(unitPrice);
      }).map(([level]) => ({product, level})));
    const primaryMatches = findMatches(primaryOptions);
    const needsQuote = Boolean(!productCommissionExcluded && !commissionWaived && edition && !primaryMatches.length && (unitPrice != null || deposit));
    const referencedQuotes = (quotes ?? []).filter(quote => !quoteNumber || quote.number === quoteNumber);
    const manualOptions = edition && !primaryMatches.length
      ? [edition, ...schedule.filter(period => period !== edition).reverse()].flatMap(period => editionOptions(period.revision))
      : primaryOptions;
    const productQuotes = needsQuote && referencedQuotes.length > 1
      ? referencedQuotes.filter(quote => quote.items.some(item =>
        key(item.name) === key(model) || [...lookup(item.name, item.description), ...historicalLookup(item.name, item.description)]
          .some(product => product.sku && manualOptions.some(option => option.sku === product.sku && option.group === product.group))))
      : referencedQuotes;
    const sourceQuote = needsQuote && productQuotes.length === 1 ? productQuotes[0] : undefined;
    const quoteEdition = validPriceDate(sourceQuote?.date) && sourceQuote.date <= date
      ? schedule.findLast(period => period.from <= sourceQuote.date) : undefined;
    const quoteOptions = quoteEdition ? editionOptions(quoteEdition.revision) : [];
    const quoteMatches = findMatches(quoteOptions);
    const allMatches = primaryMatches.length ? primaryMatches : quoteMatches;
    const matchedEdition = primaryMatches.length ? edition : quoteMatches.length ? quoteEdition : undefined;
    const options = quoteMatches.length ? quoteOptions : primaryOptions.length ? primaryOptions : manualOptions;
    const prior = decisions.get(lineKey);
    const saved = !schedule || prior?.pricingContext === pricingContext ? prior : undefined;
    const currentMatches = !schedule && saved && options.some(p => p.group === saved.group)
      ? allMatches : rightmostMatches(allMatches, unitPrice, catalog, workbook);
    const historicalOptions = schedule || unitPrice == null ? [] :
      historicalLookup(mapping?.model ?? model, description).filter(product => !mapping || product.group === mapping.group);
    const historicalMatches = historicalOptions.flatMap(product => Object.entries(product.prices)
      .filter(([, prices]) => prices.includes(unitPrice)).map(([level]) => ({product, level})));
    const priceMatches = [...currentMatches, ...historicalMatches];
    const historicalConflict = (Boolean(schedule) || historicalMatches.length > 0) &&
      new Set(priceMatches.map(({product, level}) => product.group + ':' + level)).size > 1;
    const labelFor = ({product, level}) => {
      const cells = product.priceCells?.filter(cell => cell.level === level && cell.cents === unitPrice);
      if (cells?.length) return cells.sort((a, b) => a.column.localeCompare(b.column)).at(-1).label;
      if (product.revision === 'Q3 (ล่าสุด)' && product.group === 'Neo & Micro' && level === 'C1') return 'Tier 2';
      const groups = product.revision ? {} : product.customerPrices?.[level] ?? workbookPrices(workbook, catalog, product)?.[level] ?? {};
      const names = Object.keys(groups).filter(name => groups[name].includes(unitPrice));
      return (schedule ? names.at(-1) : names.join(' / ')) || (schedule ? priceTierLabels[product.group]?.[level] : level) || level;
    };
    const listedCosts = new Set(options.map(product => product.cost));
    const costs = listedCosts.size > 1 && currentMatches.length
      ? new Set(currentMatches.map(({product}) => product.cost)) : listedCosts;
    const rule = commissionRuleForDate(date, rules);
    const rateOptions = pairs => [...new Map((rule ? pairs.map(({product, level}) =>
      ({group: product.group, level, ...commissionRate(rule, product.group, level, date)}))
      .filter(match => Number.isInteger(match.rate)) : [])
      .map(match => [match.group + ':' + match.level, match])).values()];
    const exactRates = rateOptions(priceMatches);
    const configuredRates = rateOptions(manualOptions.flatMap(product => commissionLevels.map(level => ({product, level}))));
    const candidates = historicalMatches.length ? exactRates : !priceMatches.length || !schedule && costs.size > 1 ? configuredRates : exactRates;
    const matchingRates = new Set(exactRates.map(match => match.rate));
    const canPrice = deposit ? depositPrice != null : hasUnits;
    const needsReview = !productCommissionExcluded && !commissionWaived && canPrice && Number.isFinite(net) && candidates.length > 0 &&
      (!priceMatches.length || historicalConflict || matchingRates.size > 1 || !schedule && costs.size > 1);
    const manual = needsReview && saved && candidates.find(match => match.group === saved.group && match.level === saved.level);
    const decision = needsReview && (manual ? {...manual, reference:saved.reference, method:'แอดมินยืนยัน'}
      : !schedule && !historicalMatches.length && quotes && quoteTier(deposit ? quotes.filter(quote => quote.number === depositQuote.number) : quotes, options, priceMatches.length ? exactRates : configuredRates, resolveModel));
    const matchedCostFor = matches => {
      const values = new Set(matches.map(({product}) => product.revision ? product.cost :
        workbookDdp(workbook, catalog, product) ?? product.cost));
      const cost = values.values().next().value;
      return values.size === 1 && Number.isFinite(cost) && cost > 0 ? cost : null;
    };
    const relevantMatches = decision ? priceMatches.filter(match =>
      match.product.group === decision.group && match.level === decision.level) : priceMatches;
    const costProducts = relevantMatches.map(match => match.product);
    if (edition && !primaryMatches.length) {
      costProducts.push(...manualOptions);
    }
    const costChoices = [...new Map(costProducts.flatMap(product => {
      const revision = product.revision || 'Q4';
      const cost = product.revision ? product.cost : workbookDdp(workbook, catalog, product) ?? product.cost;
      if (!Number.isFinite(cost) || cost <= 0) return [];
      const choice = JSON.stringify([revision, product.group, product.model, String(product.sku ?? ''), cost]);
      return [[choice, {choice, revision, group:product.group, cost}]];
    })).values()];
    const savedCost = decisions.get('B:' + lineKey);
    const confirmedCost = costChoices.find(candidate => candidate.choice === savedCost?.choice);
    const unitCost = confirmedCost?.cost ?? matchedCostFor(relevantMatches);
    const salesCents = Number.isFinite(net) ? Math.round(net * 100) : null;
    const excludeCost = Boolean(charge || payment?.costDeferred) || salesCents === 0;
    const hasSoldUnits = hasUnits && salesCents != null && Math.sign(quantity) === Math.sign(salesCents);
    const costFor = cost => hasSoldUnits && !excludeCost && cost != null
      ? Math.round(cost * quantity * 100) : null;
    if (includeDdp && !excludeCost) {
      const matches = currentMatches.map(match => match.product)
        .filter(product => !decision || product.group === decision.group);
      const products = matches.length ? matches : options.filter(product => !decision || product.group === decision.group);
      const amounts = new Set(products.map(product => workbookDdp(workbook, catalog, product)));
      const lineCost = amounts.size === 1 ? costFor(amounts.values().next().value) : null;
      if (lineCost == null) {
        ddpMissing++;
        const reason = !hasSoldUnits ? 'ตรวจจำนวนขายและยอดสุทธิ' : !products.length ? 'ยังจับคู่สินค้าไม่ได้'
          : amounts.size > 1 ? 'พบต้นทุนหลายค่า' : 'ตรวจฉบับ ชีต SKU และราคา DDP Thailand (THB) ใน Excel';
        issues.push({lineKey, documentKey: source + ':' + id, number, model, kind: 'F', reason});
      } else {
        ddpTotal += lineCost;
        ddpLines++;
      }
    }
    const baseCents = costFor(unitCost);
    const costKnown = baseCents != null;
    const costDeposit = report.costDeposits?.get(row);
    const allocatedDiscountCents = dashboardRevenue && !charge && quantity > 0 && salesCents > 0 && Number.isFinite(raw)
      ? Math.max(0, Math.round(raw * 100) - salesCents - (costDeposit?.amount ?? 0)) : 0;
    const voucherDecision = decisions.get('V:' + lineKey);
    const voucherCents = Number.isSafeInteger(voucherDecision?.voucherCents) &&
      voucherDecision.voucherCents > 0 && allocatedDiscountCents > 0 ? voucherDecision.voucherCents : 0;
    const costBasis = salesCents == null ? null : salesCents + (costDeposit?.amount ?? 0) + voucherCents;
    const rateKnown = canPrice && (!historicalConflict && matchingRates.size === 1 || Boolean(decision)) && Number.isFinite(net);
    let baseIssue = '';
    let baseNeedsReview = false;
    if (excludeCost) {
      baseIssue = deposit || payment?.costDeferred ? 'รับมัดจำก่อน · ต้นทุนจะคิดจากรายการขายจริง' :
        charge ? 'รายการค่าบริการหรือค่าใช้จ่ายที่ปันให้สินค้า' : 'รายการนี้ไม่มียอดขายสุทธิ';
    } else if (costKnown) {
      const unitOverCost = unitPrice > 0 && salesCents > 0 && Math.round(unitCost * 100) > unitPrice;
      if (unitOverCost || costBasis > 0 && baseCents > costBasis) {
        baseNeedsReview = true;
        const amount = cents => (cents / 100).toLocaleString('th-TH', {minimumFractionDigits: 2, maximumFractionDigits: 2});
        baseIssue = unitOverCost
          ? 'ต้นทุนต่อหน่วย ' + amount(Math.round(unitCost * 100)) + ' บาท สูงกว่าราคาเทียบต่อหน่วย ' + amount(unitPrice) + ' บาท'
          : 'ต้นทุน ' + amount(baseCents) + ' บาท สูงกว่ายอดขายสุทธิก่อน VAT' +
          (voucherCents ? ' รวมเงินชดเชย Sigenergy' : '') +
          (costDeposit ? ' รวมมัดจำจาก ' + costDeposit.receipts.join(', ') : ' หลังส่วนลด') +
          ' ' + amount(costBasis) + ' บาท · ส่วนต่าง ' + amount(baseCents - costBasis) + ' บาท';
        issues.push({lineKey, documentKey: source + ':' + id, number, model, kind: 'B', reason: baseIssue});
      }
    } else {
      baseComplete = false;
      baseNeedsReview = true;
      baseIssue = !catalog ? 'ยังไม่มีไฟล์ BaseCost'
        : schedule && !edition ? 'ยังไม่มีฉบับราคาที่มีผลในวันที่เปิดเอกสาร'
        : !options.length && !historicalMatches.length ? mapping ? 'รุ่นที่จับคู่ไว้ไม่อยู่ใน BaseCost ปัจจุบัน' : listedWithoutDdp ? 'พบรุ่นในคอลัมน์ Model แต่ DDP Thailand (THB) ไม่มีตัวเลข'
          : 'ยังจับคู่ชื่อรุ่นกับคอลัมน์ Model ใน BaseCost ไม่ได้'
        : salesCents == null ? 'ยังยืนยันยอดขายสุทธิก่อน VAT ไม่ได้'
        : !hasSoldUnits ? 'ยังยืนยันจำนวนขายที่สอดคล้องกับยอดสุทธิไม่ได้'
        : !priceMatches.length ? (edition ? (quoteEdition ? 'ราคาเทียบต่อหน่วยไม่ตรงกับฉบับ RE และ QT' :
          'ราคาเทียบไม่ตรงฉบับ RE และยังยืนยันฉบับราคาตามวันที่ QT ไม่ได้') : 'ราคาเทียบต่อหน่วยยังไม่ตรงกับตารางราคา Q3 หรือ Q4')
        : 'ราคาเทียบตรง แต่ต้นทุน DDP ขาดหรือแตกต่างกันระหว่างฉบับ';
      issues.push({lineKey, documentKey: source + ':' + id, number, model, kind: 'B', reason: baseIssue});
    }
    const commissionDeferred = Boolean(dashboardRevenue && payment?.costDeferred);
    const commissionBasis = commissionDeferred || salesCents == null ? null : salesCents + (dashboardRevenue ? costDeposit?.amount ?? 0 : 0);
    const appliedRate = !commissionDeferred && !productCommissionExcluded && !commissionWaived && rateKnown ? (decision ? decision.rate : matchingRates.values().next().value) : null;
    const commissionCents = commissionDeferred || productCommissionExcluded || commissionWaived ? 0
      : appliedRate == null ? null : Math.round(commissionBasis * appliedRate / 10000);
    const commissionNeedsReview = commissionCents == null &&
      Boolean((schedule || options.length || historicalMatches.length) && (hasUnits || deposit));
    if (excludePendingTotals && (baseNeedsReview || commissionNeedsReview)) {
      pendingTotals++;
      baseComplete = false;
    } else {
      if (salesCents != null) {
        sales += salesCents + voucherCents;
        voucherTotal += voucherCents;
        knownSales++;
      }
      else salesComplete = false;
      if (costKnown) {
        base += baseCents;
        costLines++;
        if (date < catalog.effectiveFrom) referenceCostLines++;
      }
    }
    let commissionIssue = '';
    if (commissionCents != null) {
      commission += commissionCents;
      commissionLines++;
    } else {
      commissionComplete = false;
      commissionIssue = !catalog ? 'ยังไม่มีไฟล์ BaseCost'
        : schedule && !edition ? 'ยังไม่มีฉบับราคาที่มีผลในวันที่เปิดเอกสาร'
        : !options.length && !historicalMatches.length ? mapping ? 'รุ่นที่จับคู่ไว้ไม่อยู่ใน BaseCost ปัจจุบัน' : listedWithoutDdp ? 'พบรุ่นใน Model แต่แถวนั้นไม่มี DDP ที่ใช้ได้' : 'ยังจับคู่ชื่อรุ่นกับคอลัมน์ Model ไม่ได้'
        : deposit && !canPrice ? 'รับมัดจำก่อน · รอราคาต่อหน่วยจากใบเสนอราคา'
        : !hasUnits && !deposit ? 'ยังยืนยันจำนวนขายไม่ได้'
        : !rule ? 'ยังไม่มีเรตคอมมิชชันสำหรับวันที่ขาย'
        : historicalConflict ? 'ราคาตรงกับหลายกลุ่มราคา' + (matchedEdition ? ' ใน ' + matchedEdition.revision : ' ใน Q3 หรือ Q4') + ' กรุณายืนยันจากเอกสาร'
        : matchingRates.size > 1 ? 'ราคาขายตรงกับหลายเรตคอมมิชชัน'
        : !Number.isFinite(net) ? 'ยังยืนยันยอดขายสุทธิก่อน VAT ไม่ได้'
        : 'ราคาขายต่อหน่วยไม่ตรงคอลัมน์ราคา' + (edition ? ' · ตรวจฉบับตามวันที่ RE และ QT อ้างอิง' : '');
      if (commissionNeedsReview) issues.push({lineKey, documentKey: source + ':' + id, number, model, kind: 'C', reason: commissionIssue});
    }
    const tierEvidence = [...new Map(priceMatches.map(({product, level}) =>
      [JSON.stringify([product.group, level]), {group:product.group, level}])).values()];
    const readPriceSlots = () => catalogPriceSlots(schedule
      ? schedule.flatMap(period => editionOptions(period.revision)) : [...primaryOptions, ...historicalOptions],
    catalog, workbook);
    commissionItems.push({readPriceSlots, tierEvidence, id, number, date, seller, customer, model, matchedModel, source, lineKey, needsReview,
      candidates: candidates.map(candidate => {
        const matches = priceMatches.filter(match => match.product.group === candidate.group && match.level === candidate.level);
        const cost = matchedCostFor(matches);
        return {...candidate, baseCents: costFor(cost)};
      }),
      payment, decision, pricingContext, priceEdition: edition?.revision, matchedPriceEdition: matchedEdition?.revision, sourceQuote, needsQuote,
      reviewProblem: decisions.get('R:' + lineKey), savedTier: saved, unitCost, baseCents, baseIssue, baseNeedsReview, depositQuote, costDeposit, costBasis,
      canWaiveCommission, commissionWaived, productCommissionExcluded, allocatedDiscountCents, voucherCents, voucherDecision,
      reviewNotes: [
        ...(voucherCents ? [['voucher', 'รับเงินชดเชย Sigenergy · ' + voucherDecision.reference]] : []),
        ...(commissionWaived ? [['C', 'ไม่คิดค่าคอม · ของแถมโปรโมชั่น']] : []),
        ...(confirmedCost ? [['B', 'ยืนยัน DDP Thailand (บาท) · ' + savedCost.reference]] : []),
        ...(saved ? [['C', 'ยืนยันกลุ่มราคา · ' + saved.reference]] : []),
        ...(mapping ? [['product', 'จับคู่สินค้า · ' + mapping.model]] : []),
      ],
      hasProductMapping: Boolean(mapping),
      costChoices: hasSoldUnits && !excludeCost && ((baseNeedsReview && costChoices.length > 0) || confirmedCost || needsQuote) ? costChoices : [],
      hasSavedCost: Boolean(savedCost?.choice),
      costConfirmation: confirmedCost && {...confirmedCost, reference:savedCost.reference},
      needsProductMapping: Boolean(catalog) && (!options.length && !historicalMatches.length || unitCost == null && options.length > 1), quantity: hasUnits ? quantity : null, unit,
      unitPrice, basis: commissionBasis, appliedRate, commissionCents, commissionDeferred,
      groupsAndLevels: relevantMatches.length
        ? [...new Set(relevantMatches.map(match => match.product.group + ' · ' + labelFor(match)))]
        : decision ? [decision.group + ' · ' + (priceTierLabels[decision.group]?.[decision.level] ?? decision.level)] : [],
      rateKinds: rateKnown ? [...new Set((decision ? [decision] : candidates).map(match => match.special ? 'เรตพิเศษ' : 'เรตปกติ'))] : [],
      priceEvidence: [...new Set(relevantMatches.map(match =>
        (match.product.revision || 'Q4') + ' · ' + match.product.group + ' · ' + labelFor(match)))],
      ruleDate: rule?.effectiveFrom, issue: commissionIssue});

  }
  return {ddpCost: includeDdp && report && !ddpMissing ? ddpTotal : null,
    matchedDdp: ddpLines ? ddpTotal : null, ddpMissing,
    sales: salesComplete || dashboardRevenue && knownSales ? sales : null, base: baseComplete ? base : null,
    commission: commissionComplete ? commission : null,
    voucherTotal, pendingTotals, matchedBase: costLines || pendingTotals ? base : null, matchedCommission: commissionLines ? commission : null, referenceCostLines, issues, commissionItems};
}
