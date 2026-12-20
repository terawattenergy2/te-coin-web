import {quoteUnitPriceCents} from '../sales-site/quote-price.mjs';
import { summarizeQuotePayments } from './quote-payments.mjs';

export const shippingPattern = /ขนส่ง|ค่าจัดส่ง|ค่ารถ|shipping|delivery|freight/i;
export const depositPattern = /มัดจำ|deposit|ชำระล่วงหน้า|เงินล่วงหน้า|แบ่งจ่าย|แบ่งชำระ|ชำระส่วนที่เหลือ|ชำระงวด/i;

export function reviewQuoteNumbers(item, receipt) {
 const pattern = /\bQT[0-9][A-Z0-9-]{3,25}\b/gi;
 const numbers = [item.description, receipt.reference, receipt.remarks, receipt.internalNotes]
  .flatMap(value => String(value ?? '').match(pattern) ?? []);
 return [...new Set(numbers.map(value => value.toUpperCase()))];
}

const rules = [
 [/\bsig\b|ซิก/, 'รอยืนยัน Sigenergy', 'รอยืนยัน · มีคำว่า SIG', 'คำย่อยังระบุยี่ห้อไม่ได้แน่ชัด'],
 [/ja\s*solar|^jam\d/, 'JA Solar', 'แผงโซลาร์', 'ชื่อยี่ห้อ / ตระกูลรุ่น JAM'],
 [/canadian|^cs\d/, 'Canadian Solar', 'แผงโซลาร์', 'ชื่อยี่ห้อ / ตระกูลรุ่น CS'],
 [/and\s*solar|amcp|amck|adcu|aess/, 'AndSolar', 'Optimizer / Rapid Shutdown', 'ชื่อยี่ห้อ / ตระกูลรุ่น ต้องยืนยันรุ่นที่มีแต่คำย่อ'],
 [/ขนส่ง|ค่ารถ|shipping|delivery|freight/, 'ไม่ใช่รายการสินค้า', 'ขนส่ง/บริการ', 'ระบุในชื่อรายการ'],
 [/dc.?cable|สายไฟ|\bmm2\b|\bmm\.2\b|pv.?cable/, 'ไม่ระบุยี่ห้อ', 'สายไฟ/สาย DC', 'จัดตามข้อความ ไม่ได้ยืนยันยี่ห้อ'],
 [/clamp|rail|grounding|lug|clip|hook|feet|bolt|screw|nut|washer|^tl-|mount|splice|connector|mc4/, 'ไม่ระบุยี่ห้อ', 'โครงสร้าง/อุปกรณ์ติดตั้ง', 'จัดตามข้อความ ไม่ได้ยืนยันยี่ห้อ'],
];
const sigen = [
 [/dummy|ตัวอย่าง/, 'ตัวอย่าง / Dummy'],
 [/installation|mount|cable|terminator|coupler|tool|base|connector|kit/, 'อุปกรณ์/ชุดติดตั้ง'],
 [/evdc|evac|charger/, 'EV Charger'],
 [/sensor|meter|\bct\b/, 'Sensor / Meter'],
 [/gateway/, 'Gateway'],
 [/\bbat\b|battery|แบต/, 'Battery'],
 [/hybrid|micro|controller|\bec\b|\bbc\b|\bpv\b|neo.*\d.*[st]p/, 'Inverter / Controller'],
];

const capitalize = name => name[0].toUpperCase() + name.slice(1);
export function classify(name) {
 const text = name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
 if (depositPattern.test(text)) return ['เงินมัดจำสินค้า', 'มัดจำ/รับเงินล่วงหน้า', 'ดูสินค้าจากเอกสารอ้างอิง'];
 if (/sigenergy|sigen|ซิกเอน|ซิเจน/.test(text)) {
  const category = sigen.find(([pattern]) => pattern.test(text))?.[1] || 'อื่น ๆ';
  return ['Sigenergy', 'Sigenergy · ' + category, 'ชื่อระบุ Sigenergy / Sigen'];
 }
 for (const [index, [pattern, ...result]] of rules.entries()) {
  if (index === 4) {
   const solar = ['jinko','longi','trina','risen','astronergy'].find(brand => text.includes(brand));
   if (solar) return [capitalize(solar), 'แผงโซลาร์', 'ชื่อยี่ห้อ'];
  }
  if (pattern.test(text)) return result;
 }
 const inverter = ['huawei','growatt','sungrow','deye','goodwe','solis','sofar','hoymiles'].find(brand => text.includes(brand));
 if (inverter) return [capitalize(inverter), 'Inverter / ระบบไฟฟ้าอื่น', 'ชื่อยี่ห้อ'];
 return text ? ['ระบุไม่ได้', 'อื่น ๆ / รอจัดหมวด', 'ต้องตรวจชื่อและรุ่น'] :
  ['ระบุไม่ได้', 'ไม่มีชื่อสินค้า', 'ต้องตรวจเอกสาร'];
}

function amount(value) {
 if (value == null || value === '') return null;
 const number = Number(value);
 if (!Number.isFinite(number)) throw Error('ยอดเงินหรือจำนวนสินค้าในใบเสร็จรับเงินไม่ถูกต้อง');
 return number;
}

// FlowAccount's receipt export treats the taxable amount as the pre-VAT
// amount for combined receipts that expose no line amounts or separate VAT.
export function receiptNetBeforeVat(doc) {
 const base = amount(doc.totalWithoutVat);
 if (String(doc.documentType) !== '9' ||
     String(doc.isBatchDocument).toLowerCase() !== 'true' ||
     String(doc.isVat).toLowerCase() !== 'true' ||
     !doc.items.every(item => !String(item.name ?? '').trim() && item.total == null) ||
     amount(doc.vatAmount) !== 0 || base !== amount(doc.grandTotal)) return base;
 const taxable = amount(doc.vatableAmount);
 return taxable > 0 && taxable < base ? taxable : base;
}

// Keep missing flags distinct from an explicit unchecked VAT box.
export function flowDocumentTotal(doc, base = receiptNetBeforeVat(doc)) {
 const flag = String(doc.isVat).trim().toLowerCase();
 const gross = amount(doc.grandTotal);
 if (flag === 'false' || flag === '0') return base ?? gross;
 if (gross != null) return gross;
 const vat = amount(doc.vatAmount);
 return base == null || vat == null ? null : (Math.round(base * 100) + Math.round(vat * 100)) / 100;
}

export function splitReceiptExpected(doc) {
 const base = receiptNetBeforeVat(doc);
 const subtotal = doc.items.reduce((sum, item) => sum + (amount(item.total) ?? 0), 0);
 if (!(base > 0 && subtotal > 0) || doc.items.some(item => !hasProductName(item) ||
   depositPattern.test(String(item.name ?? '')))) return null;
 const discount = amount(doc.discountAmount) ?? 0;
 const deduction = amount(doc.documentDeductionAmount) ?? 0;
 const total = subtotal - discount - deduction;
 const vat = amount(doc.vatAmount) ?? 0;
 if (String(doc.isVatInclusive).toLowerCase() === 'true') {
  const rate = (amount(doc.vatRate) ?? (vat > 0 ? vat * 100 / base : 0)) / 100;
  const net = Math.round(total / (1 + rate) * 100) / 100;
  return Math.round((net - base) * 100) > 1 ? net : null;
 }
 return Math.round((total - base) * 100) > 1 ? total : null;
}

function integerParts(value) {
 const [, digits, fraction = '', exponent = '0'] = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value).trim().replace(/^\+/, '').replace(/^0+(?=\d)/, '').replace(/^\./, '0.'));
 return [BigInt(digits + fraction), fraction.length - Number(exponent)];
}

export function allocate(raw, base) {
 if (base == null || base < 0 || raw.some(value => value == null || value === '' || Number(value) < 0)) return raw.map(() => null);
 if (!raw.some(value => Number(value) > 0)) return raw.map(() => base === 0 ? 0 : null);
 const amounts = raw.map(integerParts);
 const precision = Math.max(...amounts.map(([, scale]) => scale));
 const weights = amounts.map(([integer, scale]) => integer * 10n ** BigInt(precision - scale));
 const sum = weights.reduce((a, b) => a + b, 0n);
 const [baseInteger, baseScale] = integerParts(base);
 const divisor = 10n ** BigInt(Math.max(0, baseScale - 2));
 const cents = (baseInteger * 10n ** BigInt(Math.max(0, 2 - baseScale)) + divisor / 2n) / divisor;
 const parts = weights.map(weight => weight * cents);
 const whole = parts.map(part => part / sum);
 const remaining = Number(cents - whole.reduce((a, b) => a + b, 0n));
 const order = parts.map((part, index) => ({index, remainder: part % sum}))
  .sort((a, b) => a.remainder === b.remainder ? 0 : a.remainder > b.remainder ? -1 : 1);
 for (const {index} of order.slice(0, remaining)) whole[index]++;
 return whole.map(value => Number(value) / 100);
}

const hasProductName = item => {
 const name = String(item.name ?? '').trim();
 return !item.documentId && name && !/^[-–—]+$/.test(name);
};

export function needsReceiptProducts(receipt) {
 return !receipt.items.some(hasProductName);
}

export function receiptInvoiceReferences(receipt) {
 const references = new Map();
 for (const link of [...receipt.items, ...(receipt.documentReference || []), ...(receipt.referencedByMe || [])]) {
  const type = String(link.documentType ?? link.referenceDocumentType ?? (link.documentId ? 7 : ''));
  const id = String(link.documentId ?? link.referenceId ?? '');
  if (['7', '35'].includes(type) && /^\d{1,20}$/.test(id)) references.set(type + ':' + id, {type, id});
 }
 return [...references.values()];
}

function recoverReceiptProducts(receipt, base, invoices, cashInvoices) {
 if (base == null || base <= 0) return [];
 const references = receiptInvoiceReferences(receipt);
 const sources = references.map(({type, id}) => (type === '7' ? invoices : cashInvoices).get(id));
 if (!sources.length || sources.some(source => !source || !sameContact(receipt, source) ||
     /void|cancel/.test(String(source.statusString).toLowerCase()) ||
     !Array.isArray(source.items) || !source.items.length || source.items.some(item =>
       !hasProductName(item) || amount(item.total) == null || amount(item.total) < 0))) return [];

 const sumCents = values => values.reduce((sum, value) => sum + Math.round(value * 100), 0);
 const gross = amount(receipt.grandTotal);
 if (gross == null || sources.some(source => amount(source.grandTotal) == null || amount(source.totalWithoutVat) == null) ||
     sumCents(sources.map(source => amount(source.grandTotal))) !== Math.round(gross * 100) ||
     sumCents(sources.map(source => amount(source.totalWithoutVat))) !== Math.round(base * 100)) return [];

 const items = [];
 for (const source of sources) {
  const weights = allocate(source.items.map(item => amount(item.total)), amount(source.totalWithoutVat));
  if (weights.some(value => value == null)) return [];
  for (const [index, item] of source.items.entries()) {
   items.push({item, raw:amount(item.total), net:weights[index], source:String(source.documentSerial || source.documentId || source.recordId || '')});
  }
 }
 return items;
}

export function shippingInvoiceIds(receipt) {
 const links = Array.isArray(receipt.referencedByMe) ? receipt.referencedByMe : [];
 return [...new Set(links.filter(link => String(link.referenceDocumentType) === '7')
  .map(link => String(link.referenceId || '')).filter(id => /^\d+$/.test(id)))];
}

const normalizeName = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const sameContact = (left, right) => left.contactId != null && String(left.contactId) === String(right.contactId);

function productLines(document) {
 return (document.items || []).filter(line => {
  const name = String(line.name || '').trim();
  return name && !depositPattern.test(name) && !shippingPattern.test(name) && classify(name)[0] !== 'ไม่ใช่รายการสินค้า';
 });
}

function shippingProduct(item, receipt, quotes, invoices) {
 const invoiceLinks = shippingInvoiceIds(receipt).map(id => invoices.get(id)).filter(doc =>
  doc && sameContact(receipt, doc) && String(doc.statusString).toLowerCase() !== 'void');
 const numbers = new Set([...reviewQuoteNumbers(item, receipt), ...invoiceLinks.flatMap(doc => reviewQuoteNumbers({}, doc))]);
 const quoteLinks = [...numbers].map(number => quotes.get(number)).filter(doc => doc && sameContact(receipt, doc));
 const documents = [receipt, ...invoiceLinks, ...quoteLinks];
 const fee = normalizeName(item.name);
 const words = [item, ...documents.slice(1).flatMap(doc => (doc.items || []).filter(line => normalizeName(line.name) === fee))]
  .map(line => normalizeName([line.name, line.description].filter(Boolean).join(' ')));
 const models = new Map();
 for (const doc of documents) {
  for (const line of productLines(doc)) {
   const key = normalizeName(line.name);
   if (key.length >= 4 && words.some(text => text.includes(key)) && !models.has(key)) {
    models.set(key, {...line, total: 1, quoteNumber: doc.documentSerial});
   }
  }
 }
 if (models.size) return models.size === 1 ? [...models.values()] : [];

 // A single model on the same receipt is the only possible shipment on that receipt.
 // For referenced documents, require a matching freight line alongside the single model.
 const groups = documents.map((doc, index) => !index || (doc.items || []).some(line => normalizeName(line.name) === fee)
  ? {doc, lines: productLines(doc)} : null).filter(Boolean);
 const direct = groups[0];
 const candidates = direct.lines.length ? [direct] : groups.slice(1);
 const distinct = new Map();
 for (const {doc, lines} of candidates) {
  for (const line of lines) distinct.set(normalizeName(line.name), {...line, total: 1, quoteNumber: doc.documentSerial});
 }
 return distinct.size === 1 ? [...distinct.values()] : [];
}

function sourceProducts(item, receipt, quotes) {
 const [number, ...others] = reviewQuoteNumbers(item, receipt);
 const quote = quotes.get(number);
 if (!quote || others.length || !sameContact(receipt, quote) || /void|cancel|draft/i.test(quote.statusString ?? '')) return [];
 const products = productLines(quote);
 return products.length && products.every(line => line.total != null && line.total !== '' &&
  Number.isFinite(Number(line.total)) && Number(line.total) >= 0)
  ? products.filter(line => Number(line.total) > 0).map(line => ({...line, quoteNumber: number, quoteId: String(quote.documentId ?? quote.recordId ?? ''),
   quotePriceCents: quoteUnitPriceCents(line, /^(true|1)$/i.test(String(quote.isVatInclusive)))})) : [];
}

export function buildReviewData(receipts, now = new Date(), quotes = new Map(), invoices = new Map(), cashInvoices = new Map(), installmentInvoices = [], trace, source = 'receipts') {
 const rows = [];
 const receiptTotals = [];
 const sourceQuantities = [];
 const catalog = new Map();
 const byInvoiceNumber = new Map([...invoices.values(), ...cashInvoices.values()].map(invoice =>
  [String(invoice.documentSerial ?? '').toUpperCase(), invoice]));
 const names = new Set();
 let start = '', end = '', reconciled = 0;
 let depositsAllocated = 0, depositsUnresolved = 0, allocatedDepositCents = 0, shippingAllocated = 0, allocatedShippingCents = 0, shippingUnresolved = 0;
 for (const doc of receipts) {
  const totals = doc.items.map(item => amount(item.total));
  const base = receiptNetBeforeVat(doc);
  const allocated = allocate(doc.items.map(item => item.total), base);
  const rawSum = totals.reduce((total, value) => total + (value ?? 0), 0);
  const status = String(doc.statusString ?? '');
  const excluded = doc.isDelete === true || doc.isDelete === 'true' || ['void', ...(source === 'receipts' ? ['awaiting'] : [])].includes(status);
  const date = String(doc.publishedOn || doc.documentDate || '').slice(0, 10);
  const seller = String(doc.salesName || '').trim().replace(/\s+/g, ' ') || 'ไม่ระบุเซลส์';
  if (!excluded) receiptTotals.push([
   String(doc.documentId), String(doc.documentSerial ?? ''), date, seller,
   String(doc.contactName || ''), null, doc.items.length === 0, base,
   [...new Set([...reviewQuoteNumbers({}, doc), ...doc.items.flatMap(item => reviewQuoteNumbers(item, doc))])],
   (Array.isArray(doc.referencedByMe) ? doc.referencedByMe : [])
    .filter(link => String(link.referenceDocumentType) === '3').map(link => String(link.referenceId || '')),
   [...(doc.referencedByMe ?? []), ...(doc.documentReference ?? []), ...doc.items]
    .map(link => [String(link.referenceDocumentType ?? link.documentType ?? (link.documentId ? 7 : '')),
     String(link.referenceId ?? link.documentId ?? ''), String(link.referenceDocumentSerial ?? link.documentSerial ?? '')])
    .filter(([type, id]) => ['5', '7', '35'].includes(type) && /^\d+$/.test(id)),
   String(doc.projectName ?? '').trim(),
   [...new Set(String(doc.reference ?? '').toUpperCase().match(/\bINV[0-9]+\b/g) ?? [])],
   String(doc.contactId ?? ''),
   flowDocumentTotal(doc, base),
   splitReceiptExpected(doc),
  ]);
  if (allocated[0] != null) reconciled++;
  if (date && doc.items.length) {
   if (!start || date < start) start = date;
   if (date > end) end = date;
  }
  const recovered = needsReceiptProducts(doc) ? recoverReceiptProducts(doc, base, invoices, cashInvoices) : [];
  const lines = recovered.length ? recovered : doc.items.flatMap((item, index) => {
   const original = {item, raw: totals[index], net: allocated[index]};
   const deposit = depositPattern.test(String(item.name || ''));
   const shipping = !deposit && shippingPattern.test(String(item.name || ''));
   if (!deposit && !shipping) return [original];
   const products = shipping ? shippingProduct(item, doc, quotes, invoices) : sourceProducts(item, doc, quotes);
   if (!products.length || original.raw == null || original.raw < 0) {
    if (deposit) depositsUnresolved++;
    else shippingUnresolved++;
    return [original];
   }
   const weights = products.map(product => product.total);
   const raw = allocate(weights, original.raw);
   const net = allocate(weights, original.net);
   const cents = value => Math.round(allocate([1], value)[0] * 100);
   if (raw.some(value => value == null) || raw.reduce((sum, value) => sum + cents(value), 0) !== cents(original.raw) ||
       (original.net != null && net.reduce((sum, value) => sum + cents(value), 0) !== cents(original.net))) {
    throw Error('ยอดปันส่วนเงินมัดจำไม่ตรงกับใบเสร็จ');
   }
   if (shipping) {
    shippingAllocated++;
    allocatedShippingCents += cents(original.raw);
   }
   else {
    depositsAllocated++;
    allocatedDepositCents += cents(original.raw);
   }
   return products.map((product, i) => ({
    item: {...product, quantity: 0, unitName: '', description: item.name + ' · ' + (product.quoteNumber || '') + ' · ' + (item.description || '')},
    quoteQuantity: shipping ? null : amount(product.quantity), quoteUnit: shipping ? '' : String(product.unitName ?? ''),
    quotePricing: shipping ? null : [product.quoteNumber, product.quoteId, product.quotePriceCents],
    raw: raw[i], net: net[i], charge: shipping ? String(item.name || '').trim() : 'เงินมัดจำ',
   }));
  });
  const structuredRefs = receiptInvoiceReferences(doc);
  const invoiceRefs = structuredRefs.map(({type,id}) => (type === '7' ? invoices : cashInvoices).get(id));
  const namedInvoiceRefs = (String(doc.reference ?? '').toUpperCase().match(/\bINV[0-9]+\b/g) ?? [])
   .map(number => byInvoiceNumber.get(number));
  const quantityInvoices = new Set([...invoiceRefs, ...namedInvoiceRefs].filter(invoice =>
   invoice && sameContact(doc, invoice) && !/void|cancel|draft/i.test(String(invoice.statusString ?? ''))));
  // Compare against the original document items, independently of revenue allocation.
  const isBatch = String(doc.isBatchDocument).toLowerCase() === 'true' ||
   /^REC/i.test(String(doc.documentSerial ?? '')) || invoiceRefs.length > 1 && needsReceiptProducts(doc);
  const depositItems = doc.items.filter(item => depositPattern.test(String(item.name ?? '')));
  const depositQuotes = new Set(depositItems.flatMap(item => reviewQuoteNumbers(item, doc)));
  const quote = depositQuotes.size === 1 ? quotes.get([...depositQuotes][0]) : null;
  const rawItems = items => items.filter(item => hasProductName(item) &&
   !depositPattern.test(String(item.name ?? '')));
  let expected = rawItems(doc.items);
  let documents = [doc.documentSerial];
  let reason = '';
  const missing = [];
  if (isBatch || !expected.length && !depositItems.length && invoiceRefs.length) {
   documents = [...quantityInvoices].map(invoice => invoice.documentSerial);
   expected = [...quantityInvoices].flatMap(invoice => rawItems(invoice.items ?? []));
   const references = [...doc.items, ...(doc.documentReference ?? []), ...(doc.referencedByMe ?? [])];
   for (const [index, ref] of structuredRefs.entries()) {
    if (quantityInvoices.has(invoiceRefs[index])) continue;
    const entry = references.find(link => String(link.documentId ?? link.referenceId) === ref.id);
    missing.push(entry?.documentSerial || entry?.referenceDocumentSerial || (ref.type === '35' ? 'CAI #' : 'INV #') + ref.id);
   }
   const serials = String(doc.reference ?? '').toUpperCase().match(/\bINV[0-9]+\b/g) ?? [];
   namedInvoiceRefs.forEach((invoice,index) => { if (!quantityInvoices.has(invoice)) missing.push(serials[index]); });
   for (const invoice of quantityInvoices) {
    if (!rawItems(invoice.items ?? []).length) missing.push(invoice.documentSerial);
   }
   if (!documents.length || [...invoiceRefs, ...namedInvoiceRefs].some(invoice => !quantityInvoices.has(invoice)) ||
       [...quantityInvoices].some(invoice => !rawItems(invoice.items ?? []).length))
    reason = 'อ่านรายการสินค้าใน INV อ้างอิงได้ไม่ครบ';
  } else if (depositItems.length) {
   if (quote && sameContact(doc, quote) && !/void|cancel|draft/i.test(String(quote.statusString ?? ''))) {
    documents.push(quote.documentSerial);
    expected = [...expected, ...rawItems(quote.items ?? [])];
   } else {
    reason = 'ยังยืนยัน QT ที่อ้างอิงไม่ได้';
    missing.push(...depositQuotes);
   }
  }
  if (!reason && !expected.length) reason = 'เอกสารไม่มีบรรทัดสินค้าสำหรับเทียบ';
  if (!reason && expected.some(item => amount(item.quantity) == null))
   reason = 'ต้นทางมีบรรทัดที่ quantity ไม่สมบูรณ์';
  const byUnit = new Map();
  for (const item of expected) {
   const units = amount(item.quantity);
   if (units == null || units === 0) continue;
   const unit = String(item.unitName ?? '').trim() || 'ไม่ระบุหน่วย';
   byUnit.set(unit, (byUnit.get(unit) ?? 0) + units);
  }
  sourceQuantities.push([String(doc.documentId),doc.documentSerial,isBatch,documents,[...byUnit],reason,[...new Set(missing.length ? missing : reason ? documents : [])]]);
  for (const {item, raw, net, charge, source, quoteQuantity, quoteUnit, quotePricing} of lines) {
   let referenceQuantity;
   let referenceUnit = '';
   let quantitySource = source || '';
   if (!charge && !amount(item.quantity) && hasProductName(item) &&
       lines.filter(entry => normalizeName(entry.item.name) === normalizeName(item.name)).length === 1) {
    const matchingLines = [...quantityInvoices].flatMap(invoice => (invoice.items ?? [])
     .filter(line => normalizeName(line.name) === normalizeName(item.name))
     .map(line => ({line, serial:invoice.documentSerial})));
    if (matchingLines.length === 1 && amount(matchingLines[0].line.quantity)) {
     const [{line, serial}] = matchingLines;
     referenceQuantity = amount(line.quantity);
     referenceUnit = String(line.unitName ?? '');
     quantitySource = serial;
    }
   }
   const original = String(item.name || '');
   const name = original.trim();
   const key = name.normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/\s+/g, ' ');
   const [brand, category, reason] = classify(name);
   names.add(name);
   if (!catalog.has(key)) catalog.set(key, {key, name, brand, category, reason, variants: new Set(), ids: new Set()});
   const product = catalog.get(key);
   product.variants.add(original);
   product.ids.add(String(item.id || 'ไม่มีรหัส'));
   rows.push([String(doc.documentId), String(doc.documentSerial ?? ''), date, seller, String(doc.contactName || ''),
    key, name, brand, category, amount(item.quantity) || 0, String(item.unitName || ''), raw,
    net, status, excluded, rawSum, base, String(item.description || ''),
    amount(doc.discountAmount) || 0, amount(doc.documentDeductionAmount) || 0,
    String(doc.company?.companyName || doc.company?.companyNameEn || '').trim(), charge || '', quantitySource, quoteQuantity ?? referenceQuantity ?? null, quoteUnit || referenceUnit, ...(quotePricing ? [quotePricing] : [])]);
  }
 }
 const products = [...catalog.values()].map(product => ({
  ...product, variants: [...product.variants].sort(), ids: [...product.ids].sort(),
 }));
 const loaded = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
 }).format(now).replace(',', '');
 const auditableTotals = trace ? receiptTotals.filter(row => !trace.splitReceiptIds.has(row[0])) : receiptTotals;
 const installments = [];
 const auditedQuotes = new Set();
 const unresolvedInstallments = [];
 for (const doc of receipts) {
  const lines = doc.items.filter(item => depositPattern.test(String(item.name ?? '') + ' ' + String(item.description ?? '')));
  if (!lines.length && !splitReceiptExpected(doc)) continue;
  const direct = (lines.length ? lines : doc.items).flatMap(item => reviewQuoteNumbers(item, doc));
  const referenceInvoices = receiptInvoiceReferences(doc).map(({type,id}) =>
   (type === '7' ? invoices : cashInvoices).get(id)).filter(invoice => invoice && sameContact(doc, invoice));
  const upstream = trace?.documentsBeforeReceipt(String(doc.documentId)) ?? [];
  const refs = [...new Set([...direct, ...referenceInvoices.flatMap(invoice => reviewQuoteNumbers({}, invoice)),
   ...upstream.filter(document => document.type === '3').map(document => document.number)])];
  const quote = refs.length === 1 ? quotes.get(refs[0]) : null;
  if (!quote || !sameContact(doc, quote) || /void|cancel|draft/i.test(String(quote.statusString ?? ''))) {
   const issue = !refs.length ? 'ใบเสร็จยังไม่มีเส้นทางอ้างอิงถึง QT'
    : refs.length > 1 ? 'อ้างถึง QT หลายใบ: ' + refs.join(', ')
    : 'ยังยืนยัน QT ' + refs[0] + ' สำหรับลูกค้ารายนี้ไม่ได้';
   unresolvedInstallments.push({id:String(doc.documentId), number:doc.documentSerial, issue, documents:upstream});
   continue;
  }
  if (auditedQuotes.has(refs[0]) || !productLines(quote).some(item => classify(item.name)[0] === 'Sigenergy')) continue;
  auditedQuotes.add(refs[0]);
  const invoiceLinks = new Set((quote.referencedToMe ?? [])
   .filter(link => String(link.referenceId) === String(quote.documentId ?? quote.recordId) && String(link.documentType) === '7')
   .map(link => String(link.documentId)));
  const linkedInvoices = installmentInvoices.filter(invoice => sameContact(doc, invoice) &&
   !/void|cancel|draft/i.test(String(invoice.statusString ?? '')) &&
   (invoiceLinks.has(String(invoice.documentId ?? invoice.recordId)) ||
    reviewQuoteNumbers({}, invoice).join() === refs[0]));
  const quoteId = String(quote.documentId ?? quote.recordId);
  const payment = summarizeQuotePayments(quote, doc, auditableTotals, trace?.splitReceiptIds.has(String(doc.documentId)) ? null : receiptNetBeforeVat(doc),
   linkedInvoices, trace?.newReceipts.get(quoteId));
  const downstream = trace?.documentsAfterQuote(quoteId) ?? [];
  const matched = new Set(payment.receipts.map(receipt => receipt.id));
  const pending = downstream.filter(document => document.type === '9' && !matched.has(document.id));
  const intermediates = downstream.filter(document => ['5', '7', '35'].includes(document.type));
  const issue = payment.remaining === 0 ? 'ชำระครบ'
   : pending.some(document => document.paid) ? 'พบใบเสร็จเก็บเงินแล้วที่ยังแยกยอดให้ QT นี้ไม่ได้'
   : pending.length ? 'พบใบเสร็จอ้างอิงที่ยังไม่มีสถานะเก็บเงินแล้ว'
   : payment.invoices.some(invoice => invoice.awaiting) ? 'รอเก็บเงิน'
   : intermediates.length || payment.invoices.length ? 'พบเอกสารเรียกเก็บ แต่ยังไม่พบใบเสร็จสำหรับยอดคงเหลือ'
   : 'ยังไม่พบเอกสารเรียกเก็บงวดถัดไป';
  const stages = new Map(trace?.paymentAudit?.(quoteId)?.installments.map(row => [row.id, row.stage]) ?? []);
  payment.receipts = payment.receipts.map(receipt => ({...receipt, stage:stages.get(receipt.id)}));
  installments.push({...payment, issue, documents:[...intermediates, ...pending],
   customer: doc.contactName, date: String(quote.publishedOn || quote.documentDate || '').slice(0, 10)});
 }
 installments.sort((a,b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
 return {meta: {
  source, receiptNetVersion: 1, receiptProjectVersion: 1, documents: receipts.length, rows: rows.length, rawNames: names.size, products: products.length,
  start: start || '—', end: end || '—', loaded: loaded + ' (เวลาไทย)', loadedAt: now.toISOString(),
  reconciled, unknownFinancialDocs: receipts.length - reconciled,
  depositsAllocated, depositsUnresolved, allocatedDepositCents, shippingAllocated, allocatedShippingCents, shippingUnresolved,
 }, rows, products, receiptTotals, sourceQuantities, installments, unresolvedInstallments, splitInstallmentReceiptIds:[...(trace?.splitReceiptIds ?? [])]};
}
