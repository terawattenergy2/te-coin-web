import {containsFullMonth, matchesDateRange} from './date-range.mjs';
export const importFields = ['cif', 'duty', 'excise', 'vat', 'operations'];
export const inputFields = ['base', 'commission', 'bu', 'salary', ...importFields];
export const validMonth = month => typeof month === 'string' && month >= '2026-01' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(month);

export function quarterMonths(month) {
  const [year, end] = month.split('-').map(Number);
  return [2, 1, 0].map(offset => new Date(Date.UTC(year, end - 1 - offset, 1)).toISOString().slice(0, 7));
}

export function sumKnown(values) {
  return values.every(Number.isSafeInteger) ? values.reduce((sum, value) => sum + value, 0) : null;
}

export function adminExpensesForRange(months, inputs, from, to) {
  const dated = [];
  const undated = [];
  let missingMonths = 0;
  for (const month of months) {
    const record = inputs.get(month);
    if (!Number.isSafeInteger(record?.bu) && !record?.expenseItems?.length) {
      missingMonths++;
      continue;
    }
    const items = record.expenseItems?.length ? record.expenseItems : [{cents:record.bu}];
    for (const item of items) {
      if (item.date ? matchesDateRange(item.date, from, to) : containsFullMonth(month, from, to) || item.cents === 0) {
        dated.push(item.cents);
      } else if (!item.date) {
        undated.push(item.cents);
      }
    }
  }
  return {
    subtotal: missingMonths === months.length ? null : sumKnown(dated),
    undated: sumKnown(undated),
    missingMonths,
  };
}

export function estimateGrossProfit(sales, base, commission) {
  if (!Number.isSafeInteger(sales)) return null;
  return sales - (base ?? 0) - (commission ?? 0);
}

export function salesForMonth(report, month) {
  if (!report || !Array.isArray(report.receiptTotals)) return null;
  const totals = report.receiptTotals.filter(row => row[2]?.startsWith(month + '-'));
  return sumKnown(totals.map(row => Number.isFinite(row[7]) ? Math.round(row[7] * 100) : null));
}

export function calculateProfit(monthly, cashMonths) {
  const {sales, base, commission, bu, salary} = monthly;
  const gross = sumKnown([sales, base == null ? null : -base, commission == null ? null : -commission]);
  const operatingNet = sumKnown([gross, bu == null ? null : -bu, salary == null ? null : -salary]);
  const cash = cashMonths.map(row => ({
    sales: row.sales,
    commission: row.commission,
    importCost: Array.isArray(row.importExpenses) ? sumKnown(row.importExpenses.map(doc => doc.cents)) : null,
    expenses: Array.isArray(row.expenses) ? sumKnown(row.expenses.map(doc => doc.cents)) : null,
  }));
  const cashTotals = Object.fromEntries(['sales', 'commission', 'importCost', 'expenses']
    .map(key => [key, sumKnown(cash.map(row => row[key]))]));
  const cashNet = sumKnown([cashTotals.sales, ...['commission', 'importCost', 'expenses']
    .map(key => cashTotals[key] == null ? null : -cashTotals[key])]);
  return {gross, operatingNet, cash, cashTotals, cashNet};
}
