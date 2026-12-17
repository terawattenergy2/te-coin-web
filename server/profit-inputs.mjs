import {calculateImportEntry, parseExpenseItems} from '../sales-site/company-expenses.mjs';
import {inputFields, validMonth} from '../sales-site/profit-calculation.mjs';

export function parseProfitInputs(input) {
  if (!input || !validMonth(input.month)) return null;
  const values = {};
  for (const field of inputFields) {
    const value = input[field];
    if (value != null && (!Number.isSafeInteger(value) || value < 0 || value > 100_000_000_000_000)) return null;
    values[field] = value ?? null;
  }
  const expenseItems = parseExpenseItems(input.expenseItems ?? [], input.month);
  if (!expenseItems) return null;
  if (expenseItems.length) values.bu = expenseItems.reduce((sum, item) => sum + item.cents, 0);
  const importEntry = input.importEntry ?? null;
  if (importEntry !== null) {
    const amounts = calculateImportEntry(importEntry);
    if (!amounts) return null;
    Object.assign(values, amounts);
  }
  const importItems = input.importItems ?? [];
  if (!Array.isArray(importItems) || importItems.length > 100 || importItems.some(item =>
    typeof item?.model !== 'string' || !item.model.trim() || item.model.length > 300 ||
    !Number.isSafeInteger(item.cif) || item.cif < 0 || item.cif > 1_000_000_000_000)) return null;
  if (importItems.length) {
    if (importEntry) return null;
    values.cif = importItems.reduce((sum, item) => sum + item.cif, 0);
  }
  const numbers = input.expenseNumbers;
  if (numbers !== null && (!Array.isArray(numbers) || numbers.length > 30 ||
      numbers.some(number => typeof number !== 'string' || !/^[A-Z0-9-]{4,35}$/.test(number)) ||
      new Set(numbers).size !== numbers.length)) return null;
  const exclusions = input.excludedExpenseNumbers ?? [];
  if (!Array.isArray(exclusions) || exclusions.length > 200 ||
      exclusions.some(number => typeof number !== 'string' || !/^[A-Z0-9-]{4,35}$/.test(number))) return null;
  return {month: input.month, ...values, expenseItems, importEntry, importItems: importItems.map(({model, cif}) => ({model:model.trim(), cif})), expenseNumbers: numbers, excludedExpenseNumbers: [...new Set(exclusions)]};
}

export async function resolveProfitExpenses(flow, month, numbers) {
  if (numbers === null) return null;
  const expenses = [];
  for (const number of numbers) {
    const query = new URLSearchParams({searchString: number, currentPage: '1', pageSize: '20'});
    const result = await flow('expenses?' + query);
    const list = result.data?.list;
    if (result.status === false || !Array.isArray(list)) throw Error('อ่านเอกสารค่าใช้จ่ายไม่สำเร็จ');
    const matches = list.filter(row => row.documentSerial?.toUpperCase() === number);
    const doc = matches.length === 1 ? matches[0] : null;
    const paid = doc?.payments?.collected;
    const date = String(doc?.payments?.paymentDate ?? '').slice(0, 10);
    const id = String(doc?.documentId ?? doc?.recordId ?? '');
    if (!doc || !['paid', 'paidByPaymentSlip'].includes(doc.statusString) ||
        [doc.isDelete, doc.isDeleted, doc.isCancelled].some(flag => /^(true|1)$/i.test(String(flag))) ||
        !date.startsWith(month + '-') || paid == null || paid === '' || !Number.isFinite(Number(paid)) ||
        Number(paid) <= 0 || !/^\d+$/.test(id)) {
      throw Error(number + ' ยังยืนยันยอดจ่ายจริงในเดือนที่เลือกไม่ได้');
    }
    expenses.push({number, id, date, cents: Math.round(Number(paid) * 100)});
  }
  return expenses;
}
