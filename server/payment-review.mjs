import {paymentIssueCategories} from '../sales-site/issue-classification.mjs';
import {crmDate} from './crm-period.mjs';
import {reconcileInvoicePayments} from '../sales-site/profit-deposits.mjs';

function document(row, paid) {
  return {id:String(row[0]), number:row[1], date:row[2], paid,
    cents:Number.isFinite(row[7]) ? Math.round(row[7]*100) : null};
}

// Do not add these records to the revenue rows. They are evidence for review only.
export function unmatchedPayments(jobs, invoices, receipts) {
  const used = field => new Set(jobs.flatMap(job => (job[field] ?? []).map(doc => String(doc.id))));
  const invIds = used('invoices'), reIds = used('receipts');
  const inv = invoices.filter(row => !invIds.has(String(row[0])));
  const re = receipts.filter(row => !reIds.has(String(row[0])));
  const byNumber = new Map(re.map(row => [row[1],row]));
  const {payments} = reconcileInvoicePayments({rows:inv,receiptTotals:inv},{receiptTotals:re});
  const linked = new Set();
  const cases = [];
  for (const row of inv) {
    const payment = payments.get(row);
    const matches = payment.numbers.map(n => byNumber.get(n)).filter(Boolean);
    for (const match of matches) linked.add(match);
    // Mark the receipts as linked before skipping so they cannot reappear as orphans.
    if (payment.complete) continue;
    const reason = !matches.length ? 'ไม่พบ RE ที่จับคู่ได้' : 'ยอด INV และ RE ยังไม่ตรงกัน';
    cases.push({id:'inv:'+row[0], number:row[1], customer:row[4], date:row[2], reason,
      billed:payment.expected, received:matches.length ? payment.received : null,
      remaining:matches.length && payment.received != null && payment.expected != null ? Math.max(0,payment.expected-payment.received) : null,
      invoices:[document(row,false)], receipts:matches.map(r=>document(r,true)), billing:[]});
  }
  for (const row of re) if (!linked.has(row)) {
    const receipt = document(row,true);
    cases.push({id:'re:'+row[0], number:row[1], customer:row[4], date:row[2],
      reason:'ยังจับคู่ RE กับ INV หรืองาน QT ไม่ได้', received:receipt.cents, billed:null, remaining:null,
      invoices:[],receipts:[receipt],billing:[]});
  }
  return cases;
}

export function paymentIssue(input, userId) {
  const {id,number,date,details,problem,title = '',category = 'payment'} = input ?? {};
  if (!/^(qt|inv|re):[0-9]{1,20}$/.test(id) || typeof number !== 'string' || !number.trim() ||
      number.length > 100 || !crmDate(date) || date.length !== 10 || typeof details !== 'string' ||
      details.length > 1000 || typeof title !== 'string' || title.trim().length > 120 ||
      !Object.hasOwn(paymentIssueCategories, category) || !['other','resolved'].includes(problem) || (problem === 'other' && !details.trim())) return null;
  return {key:'H:'+id, number,date,problem,title:title.trim(),category,details:details.trim(),updatedBy:userId,updatedAt:new Date().toISOString()};
}
