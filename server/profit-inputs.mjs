import {crmDocument} from './crm-period.mjs';
import {calculateImportEntry, calculateImportProduct, importProductUnits, parseExpenseItems} from '../sales-site/company-expenses.mjs';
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
  const inputItems = input.importItems ?? [];
  if (!Array.isArray(inputItems) || inputItems.length > 100 || (inputItems.length && importEntry)) return null;
  const importItems = [];
  for (const item of inputItems) {
    if (typeof item?.model !== 'string' || !item.model.trim() || item.model.length > 300) return null;
    const model = item.model.trim();
    if (!Object.hasOwn(item, 'cost')) {
      if (!Number.isSafeInteger(item.cif) || item.cif < 0 || item.cif > 1e12) return null;
      importItems.push({model, cif:item.cif});
      continue;
    }
    const {cost, freight, insurance, tax, operations} = item;
    const units = Object.fromEntries(Object.keys(importProductUnits).map(key => [key, item.units?.[key] ?? importProductUnits[key]]));
    const exchangeRate = Object.values(units).includes('USD') ? item.exchangeRate : null;
    const amounts = calculateImportProduct({...item, units, exchangeRate});
    if (!amounts) return null;
    importItems.push({model, cost, freight, insurance, tax, operations, units, exchangeRate, cif:amounts.cif});
  }
  if (importItems.length) {
    values.cif = importItems.reduce((sum, item) => sum + item.cif, 0);
    const calculated = importItems.filter(item => Object.hasOwn(item, 'cost'));
    if (calculated.length) {
      if (calculated.length !== importItems.length) return null;
      values.duty = calculated.reduce((sum, item) => sum + calculateImportProduct(item).taxCents, 0);
      values.excise = values.vat = 0;
      values.operations = calculated.reduce((sum, item) => sum + calculateImportProduct(item).operationsCents, 0);
    }
  }
  const numbers = input.expenseNumbers;
  if (numbers !== null && (!Array.isArray(numbers) || numbers.length > 30 ||
      numbers.some(number => typeof number !== 'string' || !/^[A-Z0-9-]{4,35}$/.test(number)) ||
      new Set(numbers).size !== numbers.length)) return null;
  const exclusions = input.excludedExpenseNumbers ?? [];
  if (!Array.isArray(exclusions) || exclusions.length > 200 ||
      exclusions.some(number => typeof number !== 'string' || !/^[A-Z0-9-]{4,35}$/.test(number))) return null;
  return {month: input.month, ...values, expenseItems, importEntry, importItems, expenseNumbers: numbers, excludedExpenseNumbers: [...new Set(exclusions)]};
}

export async function resolveProfitExpenses(flow, month, numbers) {
  if (numbers === null) return null;
  const expenses = [];
  for (const number of numbers) {
    const query = new URLSearchParams({searchString: number, currentPage: '1', pageSize: '20'});
    const result = await flow('expenses?' + query);
    const list = result.data?.list;
    if (result.status === false || !Array.isArray(list)) throw Error('อ่านเอกสารค่าใช้จ่ายไม่สำเร็จ');
    const matches = list.filter(row => crmDocument(row) && row.documentSerial?.toUpperCase() === number);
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

// A PDF export can save one claim without committing unrelated drafts in the monthly editor.
export function mergeExpenseClaim(current,month,change) {
  const {index,revision,item}=change;
  if ((current?.updatedAt ?? null)!==revision) return null;
  const items=[...(current?.expenseItems ?? [])];
  if (!items.length && current?.bu>0) return null;
  if (!Number.isInteger(index) || index < -1 || index>=items.length || !item?.claimForm) return null;
  if (index===-1) items.push(item);
  else items[index]=item;
  const expenseItems=parseExpenseItems(items,month);
  if (!expenseItems) return null;
  const previous=current ?? parseProfitInputs({month,expenseNumbers:null});
  if (!previous) return null;
  return {...previous,month,expenseItems,bu:expenseItems.reduce((sum,x)=>sum+x.cents,0)};
}
