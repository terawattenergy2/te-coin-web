import {receiptDocumentReferences, receiptInvoiceDetail} from './receipt-invoice-detail.mjs';
import {crmDocument} from './crm-period.mjs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { buildReviewData, depositPattern, receiptInvoiceReferences, reviewQuoteNumbers, shippingPattern, splitReceiptExpected } from './sales-review-data.mjs';

import { buildCompletedSales, invoiceAccountingBasis } from './completed-sales.mjs';
import { traceSaleDocuments } from './sale-document-trace.mjs';

const pageSize = 200;

async function fetchReviewReceipts(flow, interval, endpoint = 'receipts') {
  const receipts = new Map();
  let expected;
  for (let page = 1; page <= 1000; page++) {
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await flow(`${endpoint}?currentPage=${page}&pageSize=${pageSize}`);
        break;
      } catch (error) {
        if (!error.retryAfter || error.retryAfter > 120 || attempt === 2) throw error;
        await delay(error.retryAfter * 1000 + 250);
      }
    }

    const data = response?.data;
    const count = Number(data?.totalDocument);
    if (response?.status === false || data?.totalDocument == null || data.totalDocument === '' ||
        !Number.isSafeInteger(count) || count < 0 || !Array.isArray(data.list)) {
      throw new Error('ข้อมูลใบเสร็จรับเงินจาก FlowAccount ไม่ครบ');
    }
    expected ??= count;
    if (count !== expected) throw new Error('รายการใน FlowAccount เปลี่ยนระหว่างดึงข้อมูล กรุณาลองใหม่');
    for (const receipt of data.list) {
      const id = String(receipt.documentId ?? receipt.recordId ?? '');
      if (!id || receipts.has(id) || !Array.isArray(receipt.items)) {
        throw new Error('พบใบเสร็จรับเงินซ้ำหรือข้อมูลรายการไม่ครบ');
      }
      receipts.set(id, { ...receipt, documentId: id });
    }
    if (receipts.size > expected) throw new Error('จำนวนใบเสร็จรับเงินไม่ตรงกับ FlowAccount');
    if (receipts.size === expected || (response.pastStart && receipts.size === page * pageSize)) return [...receipts.values()].filter(crmDocument);
    if (!data.list.length) break;
    await delay(interval);
  }
  throw new Error('ดึงใบเสร็จรับเงินไม่ครบตามจำนวนที่ FlowAccount แจ้ง');
}

const isPaidReceipt = receipt => String(receipt.status) === '5' && String(receipt.statusString).toLowerCase() === 'paid' &&
  ![receipt.isDelete, receipt.isDeleted, receipt.isCancelled].some(flag =>
    flag === true || flag === 1 || flag === '1' || String(flag).toLowerCase() === 'true');

export async function fetchPaidReviewReceipts(flow, interval = 300) {
  return (await fetchReviewReceipts(flow, interval)).filter(isPaidReceipt);
}

export async function loadInvoiceReview(flow, interval = 250) {
  const documents = await fetchReviewReceipts(flow, interval, 'tax-invoices');
  const invoices = documents.filter(doc =>
    !/^(void|cancelled|canceled|draft)$/i.test(String(doc.statusString ?? '').trim()) &&
    ![doc.isDelete, doc.isDeleted, doc.isCancelled].some(flag => /^(true|1)$/i.test(String(flag))));
  const report = buildReviewData(invoices, new Date(), undefined, undefined, undefined, undefined, undefined, 'invoices');
  report.invoiceAccounting = Object.fromEntries(invoices.map(invoice => [invoice.documentId, invoiceAccountingBasis(invoice, {includeSplit:true})]));
  return report;
}

async function findReportDocuments(flow, path, keys, keyOf, matches) {
  const found = new Map();
  const duplicates = new Set();
  if (!keys.size) return found;
  async function pageAt(page) {
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await flow(`${path}?currentPage=${page}&pageSize=${pageSize}`);
        const count = Number(result.data?.totalDocument);
        if (result.status === false || result.data?.totalDocument == null ||
            !Number.isSafeInteger(count) || count < 0 || !Array.isArray(result.data?.list)) {
          throw Error('เอกสารอ้างอิงจาก FlowAccount ไม่ครบ');
        }
        return {count, rows: result.data.list, pastStart: result.pastStart};
      } catch (error) {
        if (!error.retryAfter || error.retryAfter > 75 || attempt >= 1) throw error;
        await delay(error.retryAfter * 1000 + 250);
      }
    }
  }
  const first = await pageAt(1);
  const pages = Math.ceil(first.count / pageSize);
  let finished = false;
  function add({count, rows, pastStart}) {
    finished ||= pastStart;
    if (count !== first.count) throw Error('เอกสารอ้างอิงเปลี่ยนระหว่างดึงข้อมูล กรุณาลองใหม่');
    for (const document of rows) {
      if (!crmDocument(document)) continue;
      const key = keyOf(document);
      if (matches ? !matches(document) : !keys.has(key)) continue;
      if (found.has(key)) duplicates.add(key);
      found.set(key, document);
    }
  }
  add(first);
  for (let page = 2; !finished && page <= pages && (matches || found.size < keys.size); page += 6) {
    const batch = Array.from({length: Math.min(6, pages - page + 1)}, async (_, offset) => {
      if (offset) await delay(offset * 750);
      return pageAt(page + offset);
    });
    for (const result of await Promise.all(batch)) add(result);
  }
  for (const key of duplicates) found.delete(key);
  return found;
}

// The invoice list already covers the CRM period. Resolve serial-only batch rows
// once before both the product lookup and the payment trace consume the receipt.
export async function resolveReceiptInvoices(flow, receipts, invoices) {
  const index=new Map();
  const serial=doc=>String(doc.documentSerial || doc.referenceDocumentSerial || '').trim().toUpperCase();
  function add(doc) {
    const number=serial(doc);
    index.set(number,index.has(number)?null:doc);
  }
  for (const doc of invoices.values()) add(doc);
  for (const receipt of receipts) {
    for (const item of [...receipt.items,...(receipt.documentReference??[])]) {
      const number=serial(item);
      if (!/^INV20[0-9]{8}$/.test(number) || number<'INV2026') continue;
      if (!index.has(number)) {
        const query=new URLSearchParams({searchString:number,currentPage:'1',pageSize:'20'});
        const result=await flow('tax-invoices?'+query);
        const matches=(result.data?.list??[]).filter(doc=>serial(doc)===number && crmDocument(doc));
        const found=matches.length===1?matches[0]:null;
        const id=String(found?.documentId??found?.recordId??'');
        index.set(number,id && Array.isArray(found.items) && !invoices.has(id)?{...found,documentId:id}:null);
      }
      const doc=index.get(number);
      if (!doc || !receipt.contactId || String(doc.contactId)!==String(receipt.contactId)) continue;
      const id=String(doc.documentId??doc.recordId);
      if (item.documentId && String(item.documentId)!==id) continue;
      invoices.set(id,doc);
      item.documentType='7';
      item.documentId=id;
    }
  }
}

export async function loadSalesReview(flow, interval) {
  const allReceipts = await fetchReviewReceipts(flow, interval);
  const receipts = allReceipts.filter(isPaidReceipt);
  const installmentReceipts = receipts.filter(receipt => splitReceiptExpected(receipt) || receipt.items.some(item =>
    depositPattern.test(String(item.name ?? '') + ' ' + String(item.description ?? ''))));
  const cashInvoiceIds = new Set();
  for (const receipt of receipts) {
    for (const {type, id} of receiptInvoiceReferences(receipt)) {
      if (type === '35') cashInvoiceIds.add(id);
    }
  }
  const allInvoices = await fetchReviewReceipts(flow, interval, 'tax-invoices');
  const contacts = new Set([...allReceipts, ...allInvoices].map(doc => String(doc.contactId ?? '')).filter(Boolean));
  const inAudit = document => contacts.has(String(document.contactId ?? ''));
  const idOf = document => String(document.documentId ?? document.recordId);
  const invoices = new Map(allInvoices.map(invoice => [idOf(invoice), invoice]));
  await resolveReceiptInvoices(flow,receipts,invoices);
  const splitReceipts = new Set(installmentReceipts.filter(receipt => splitReceiptExpected(receipt)));
  const numbers = new Set(receipts.flatMap(receipt => receipt.items.filter(item =>
    splitReceipts.has(receipt) || depositPattern.test(String(item.name ?? '') + ' ' + String(item.description ?? '')) || shippingPattern.test(item.name || ''))
    .flatMap(item => reviewQuoteNumbers(item, receipt))));
  for (const invoice of invoices.values()) for (const number of reviewQuoteNumbers({}, invoice)) numbers.add(number);
  const numberOf = document => String(document.documentSerial ?? '').toUpperCase();
  const [quotes, cashInvoices, billing] = await Promise.all([
    findReportDocuments(flow, 'quotations', new Set([...numbers, ...contacts]), numberOf,
      document => inAudit(document) || numbers.has(numberOf(document))),
    findReportDocuments(flow, 'cash-invoices', new Set([...cashInvoiceIds, ...contacts]), idOf,
      document => inAudit(document) || cashInvoiceIds.has(idOf(document))),
    findReportDocuments(flow, 'billing-notes', contacts, idOf, inAudit),
  ]);
  const referenceKey = (document, value) => JSON.stringify([String(document.contactId), String(value)]);
  const creditReceipts = new Map();
  const creditKeys = new Set();
  for (const receipt of receipts) {
    const references = receiptDocumentReferences(receipt).filter(ref => ref.type === '31');
    if (!references.length) continue;
    creditReceipts.set(idOf(receipt), receipt);
    for (const ref of references) {
      if (ref.id) creditKeys.add(referenceKey(receipt, ref.id));
      if (ref.number) creditKeys.add(referenceKey(receipt, ref.number));
    }
  }
  const credits = creditKeys.size ? await findReportDocuments(flow, 'credit-notes', creditKeys, idOf,
    document => creditKeys.has(referenceKey(document, idOf(document))) ||
      creditKeys.has(referenceKey(document, numberOf(document)))) : new Map();
  const collections = {'tax-invoices':invoices, 'cash-invoices':cashInvoices, 'credit-notes':credits};
  const candidates = new Map();
  for (const receipt of creditReceipts.values()) {
    const detail = await receiptInvoiceDetail(receipt,
      async (path, id) => collections[path.split('/')[0]]?.get(id),
      async (endpoint, number, contactId) => {
        const matches = [...collections[endpoint].values()].filter(doc =>
          numberOf(doc) === number && String(doc.contactId) === String(contactId));
        return matches.length === 1 ? matches[0] : null;
      });
    if (detail?.invoiceReconciliation.net > 0 && detail.documents.some(doc => doc.gross > 0) &&
        detail.documents.every(doc => doc.id && doc.full && doc.type !== '35')) candidates.set(idOf(receipt), detail);
  }
  const trace = traceSaleDocuments([
    ['3', quotes.values()], ['5', billing.values()], ['7', invoices.values()], ['35', cashInvoices.values()],
    ['9', allReceipts.filter(inAudit)],
  ], {strictContact:true});
  const data = buildReviewData(receipts, new Date(), quotes, invoices, cashInvoices, [...invoices.values()], trace);
  return {...data, completedSales: buildCompletedSales(quotes.values(), invoices, trace, candidates)};
}

// Bangkok is UTC+07 throughout the year. 20:00 UTC is 03:00 the next day there.
export function nextDailyReview(now = Date.now()) {
  const next = new Date(now);
  next.setUTCHours(20, 0, 0, 0);
  if (next.getTime() <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime();
}

export function createReviewSync({ flow, path, enabled }) {
  const output = typeof path === 'string' ? resolve(path) : fileURLToPath(path);
  let status = { state: 'idle' };
  let pending;

  function start() {
    if (!enabled) return { state: 'disabled' };
    if (pending) return status;
    status = { state: 'running', startedAt: new Date().toISOString() };
    pending = (async () => {
      const [data, template] = await Promise.all([
        loadSalesReview(flow),
        readFile(new URL('./sales-review-template.html', import.meta.url), 'utf8'),
      ]);
      const temporary = output + '.' + randomUUID() + '.tmp';
      try {
        const safeData = JSON.stringify(data).replace(/</g, '\\u003c');
        await writeFile(temporary, template.replace('__DATA__', () => safeData), { mode: 0o600, flag: 'wx' });
        await rename(temporary, output);
      } finally {
        await rm(temporary, { force: true });
      }
      status = { ...status, state: 'succeeded', finishedAt: new Date().toISOString() };
    })().catch(error => {
      status = { ...status, state: 'failed', message: error.message || 'ดึงรายงานไม่สำเร็จ' };
    }).finally(() => { pending = undefined; });
    return status;
  }

  function schedule() {
    if (!enabled) return;
    const timer = setTimeout(() => {
      start();
      schedule();
    }, nextDailyReview() - Date.now());
    timer.unref();
  }

  return { start, schedule, status: () => enabled ? status : { state: 'disabled' } };
}
