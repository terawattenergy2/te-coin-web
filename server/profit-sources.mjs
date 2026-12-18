import {defaultPriceSchedule, validPriceDate} from '../sales-site/price-schedule.mjs';
import {buSigSellers, payrollSellerId} from '../sales-site/profit-sellers.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const validRevision = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
const validPriceCells = cells => cells === undefined || Array.isArray(cells) && cells.length <= 16 && cells.every(cell =>
  /^(C1|C2|B1|A1|A2)$/.test(cell?.level) && /^[J-U]$/.test(cell.column) &&
  Number.isSafeInteger(cell.cents) && cell.cents > 0 && typeof cell.label === 'string' && cell.label.length <= 160);
const validPriceProduct = product => product && typeof product.model === 'string' && product.model.trim() &&
  product.model.length <= 200 && ['Resi', 'Neo & Micro', 'C&I Utility'].includes(product.group) && product.prices && validPriceCells(product.priceCells) &&
  Object.entries(product.prices).every(([level, prices]) => /^(C1|C2|B1|A1|A2)$/.test(level) &&
    Array.isArray(prices) && prices.length <= 12 && prices.every(price => Number.isSafeInteger(price) && price > 0));

export function parseProfitCatalog(value) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value?.effectiveFrom ?? '') || !/^\d{8}$/.test(value?.version ?? '') ||
    !Array.isArray(value.products) || !value.products.length || value.products.length > 1000) return null;
  if (value.historicalPrices !== undefined && (!Array.isArray(value.historicalPrices) ||
    value.historicalPrices.length > 3500 || !value.historicalPrices.every(product =>
      validPriceProduct(product) && validRevision(product.revision) &&
      (product.cost == null || Number.isFinite(product.cost) && product.cost > 0 && product.cost <= 100_000_000)))) return null;
  if (value.priceSchedule !== undefined) {
    const rows = value.priceSchedule;
    if (!Array.isArray(rows) || !rows.length || rows.length > 25 || rows.some(row =>
      !validRevision(row?.revision) || !validPriceDate(row.from) ||
      (row.filename != null && (typeof row.filename !== 'string' || row.filename.length > 150)) ||
      (!defaultPriceSchedule.some(period => period.revision === row.revision) && !value.historicalPrices?.some(item => item.revision === row.revision))) ||
      new Set(rows.map(row => row.from)).size !== rows.length ||
      new Set(rows.map(row => row.revision)).size !== rows.length) return null;
  }
  return value.products.every(product => validPriceProduct(product) &&
    Number.isFinite(product.cost) && product.cost > 0 && product.cost <= 100_000_000) ? value : null;
}

const isSig = value => /\bBU[\s_-]*SIG\b/i.test(String(value ?? '').replace(/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/g, ''));
const isPaid = doc => ['paid', 'paidByPaymentSlip'].includes(doc.statusString) &&
  ![doc.isDelete, doc.isDeleted, doc.isCancelled].some(flag => /^(true|1)$/i.test(String(flag)));

const payrollTextKey = value => String(value ?? '').normalize('NFKC').replace(/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/g, '');
const wageWords = /เงนเดอน|คาจาง|คาแรง|payroll|salary/i;
const payrollWords = /เงนพเศษ|คาดแล\s*BU|คาตอบแทนพนกงาน|คาตอบแทนประจำเดอน|คาจางรายวน|คาจางรายเดอน|คาแรงรายวน|คาลวงเวลา|คาทำงานลวงเวลา|\bOT\b|overtime|wages|payslip|pay slip|โบนส|bonus|เบยขยน|คากะ|คาตำแหนง|เงนประจำตำแหนง/i;

const monthlyWage = /^(?:คาจาง|คาแรง)\s*(?:[-–—:/]\s*)?(?:ประจำ\s*(?:เดอน|งวด)|รายเดอน|เดอน|งวด)/;

function salaryEvidence(item, project, onlyLine, sellerId) {
  if (String(item.debitCode ?? item.expenseDebitCode).trim() === '53011.01') return 'รหัสบัญชี 53011.01';
  const credit = String(item.creditCode ?? item.expenseCreditCode ?? '').trim();
  const creditName = payrollTextKey(item.creditNameLocal).replace(/\s+/g, '');
  if (credit === '21951.01' || /^(?:21951\.01[/:–—-]?)?เงนเดอน[/-]คาจางคางจาย$/.test(creditName)) {
    return 'บัญชีเครดิต 21951.01 · เงินเดือน/ค่าจ้างค้างจ่าย';
  }
  const accountName = [item.debitNameLocal, item.nameLocal].find(value => {
    const account = payrollTextKey(value).replace(/^\s*53011\.01\s*[/:–—-]?/, '').replace(/\s+/g, '');
    return /^(?:เงนเดอน|คาจาง|คาแรง)(?:[\/+-](?:เงนเดอน|คาจาง|คาแรง))*$/.test(account);
  });
  if (accountName) return 'ชื่อบัญชี: ' + accountName;
  const description = payrollTextKey(item.description);
  if (sellerId && monthlyWage.test(description.trim())) {
    return 'ค่าจ้างรายเดือนของผู้รับในทีม BU SIG · ' + item.description;
  }
  const payrollProject = isSig(project) && wageWords.test(payrollTextKey(project));
  const sigContext = isSig(description) || isSig(project) || /^sig$/i.test(String(project ?? '').trim());
  if (sigContext && (wageWords.test(description) || payrollProject && /เงนพเศษ|คาดแล\s*BU/i.test(description))) {
    return 'รายละเอียด: ' + item.description;
  }
  // Some imported wage documents label the project, while the line describes
  // the recipient or payroll period. Preserve unrelated charges on mixed bills.
  if (payrollProject && onlyLine && !/คาวสด|เดนทาง|ขนสง|อปกรณ|เชา|เบกคน|reimburse|shipping|material/i.test(description)) {
    return 'โครงการ: ' + project;
  }
  return '';
}

export async function readProfitExpenses(flow, {includePayroll = true} = {}) {
  const seen = new Set();
  const months = {};
  const payrollAudit = {};
  let expected;
  for (let page = 1; page <= 100; page++) {
    if (page > 1) await delay(300);
    let result;
    for (let attempt = 0; ; attempt++) {
      try { result = await flow('expenses?currentPage=' + page + '&pageSize=200'); break; }
      catch (error) {
        if (attempt || !error.retryAfter || error.retryAfter > 90) throw error;
        await delay(error.retryAfter * 1000 + 250);
      }
    }
    const {list, totalDocument} = result.data ?? {};
    const total = Number(totalDocument);
    if (result.status === false || totalDocument == null || !Number.isSafeInteger(total) || total < 0 ||
      !Array.isArray(list) || expected != null && expected !== total) throw Error('FlowAccount ส่งค่าใช้จ่ายมาไม่ครบ กรุณาลองใหม่');
    expected = total;
    for (const doc of list) {
      const id = String(doc.documentId ?? doc.recordId ?? '');
      if (!id || seen.has(id)) throw Error('พบเอกสารค่าใช้จ่ายซ้ำหรือไม่มีรหัส');
      seen.add(id);
      const paymentDate = String(doc.payments?.paymentDate ?? '').slice(0, 10);
      const salaryDate = validPriceDate(paymentDate) ? paymentDate : String(doc.publishedOn ?? '').slice(0, 10);
      const items = doc.items ?? [];
      const evidence = items.map(item => salaryEvidence(
        item, doc.projectName, items.length === 1, payrollSellerId(doc.contactName, item.description),
      ));
      const salary = items.filter((item, index) => evidence[index]);
      const paid = isPaid(doc);
      const documentDate = String(doc.publishedOn ?? '').slice(0, 10);
      const payrollText = [doc.projectName, ...items.flatMap(item => [item.description, item.nameLocal, item.debitNameLocal, item.creditNameLocal])]
        .map(value => String(value ?? '')).join(' ');
      if (includePayroll && (salary.length || wageWords.test(payrollTextKey(payrollText)) || payrollWords.test(payrollTextKey(payrollText)))) {
        const candidate = {
          number:doc.documentSerial, recipient:String(doc.contactName ?? '').trim(), documentDate, paymentDate, status:doc.statusString,
          evidence:[...new Set(evidence.filter(Boolean))],
          context:[doc.projectName, ...items.filter(item => {
            const text = payrollTextKey([item.description,item.nameLocal,item.debitNameLocal,item.creditNameLocal].join(' '));
            return wageWords.test(text) || payrollWords.test(text);
          }).map(item => [item.nameLocal,item.debitNameLocal,item.creditNameLocal,item.description].filter(Boolean).join(' · '))].filter(Boolean),
          documentCents:doc.grandTotal != null && Number.isFinite(Number(doc.grandTotal)) ? Math.round(Number(doc.grandTotal) * 100) : null,
          matched: Boolean(paid && salary.length && validPriceDate(salaryDate)),
          reason: !paid ? 'ยังไม่อยู่ในสถานะจ่ายแล้ว' : !salary.length ? 'มีคำเกี่ยวกับค่าจ้าง แต่รายการไม่เข้าหลักเกณฑ์บัญชีเงินเดือน' :
            !validPriceDate(salaryDate) ? 'API ไม่มีวันที่ที่ใช้ได้' : '',
        };
        for (const month of new Set([documentDate, paymentDate].filter(validPriceDate).map(date => date.slice(0, 7)))) {
          (payrollAudit[month] ??= []).push(candidate);
        }
      }
      if (!paid) continue;
      const wholeSig = isSig(doc.projectName);
      const sig = items.filter(item => !salary.includes(item) && (wholeSig || isSig(item.description)));
      const monthOf = date => months[date.slice(0, 7)] ??= {salary: [], expenses: []};
      const amount = lines => {
        const collected = Number(doc.payments?.collected);
        if (lines.length === items.length && collected > 0) return Math.round(collected * 100);
        if (!lines.length || lines.some(line => line.total == null || line.total === '' || !Number.isFinite(Number(line.total)))) return null;
        return lines.reduce((sum, item) => sum + Math.round(Number(item.total) * 100), 0);
      };
      const number = doc.documentSerial;
      if (includePayroll && salary.length && validPriceDate(salaryDate)) {
        const bySeller = new Map();
        for (const item of salary) {
          const sellerId = payrollSellerId(doc.contactName, item.description);
          const lines = bySeller.get(sellerId) ?? [];
          lines.push(item);
          bySeller.set(sellerId, lines);
        }
        const recipientName = id => buSigSellers.find(([sellerId]) => sellerId === id)?.[1] ||
          String(doc.contactName ?? '').trim();
        monthOf(salaryDate).salary.push({number, date:salaryDate,
          recipients:[...new Set([...bySeller.keys()].map(recipientName).filter(Boolean))],
          dateSource: validPriceDate(paymentDate) ? 'payment' : 'document', cents: amount(salary),
          allocations: [...bySeller].map(([sellerId, lines]) => ({sellerId, recipient:recipientName(sellerId), cents:amount(lines)}))});
      }
      if (sig.length && validPriceDate(paymentDate)) {
        monthOf(paymentDate).expenses.push({number, date:paymentDate, cents:amount(sig)});
      }
    }
    if (seen.size === total) return {months, ...(includePayroll ? {payrollAudit} : {}), documentsChecked:seen.size, loadedAt: new Date().toISOString()};
    if (!list.length) break;
  }
  throw Error('จำนวนเอกสารค่าใช้จ่ายไม่ตรงกับ FlowAccount');
}
