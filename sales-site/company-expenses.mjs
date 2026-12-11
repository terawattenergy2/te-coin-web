export const expenseCategories = new Map([
  ['ค่าใช้จ่าย BU Sig', ['ค่าน้ำมัน', 'ค่าของใช้']],
  ['งบ Marketing', ['ค่าเดินทาง', 'ค่าที่พัก', 'ค่ารับรองลูกค้า', 'ค่าทริป']],
]);

export const claimFields = [
  {key: 'claimant', label: 'ผู้เบิก', limit: 100},
  {key: 'claimTitle', label: 'หัวข้อเบิก', limit: 150},
  {key: 'claimPurpose', label: 'วัตถุประสงค์การเบิก', limit: 250},
  {key: 'claimDetails', label: 'รายละเอียดการเบิก', limit: 500, multiline: true},
];

export const importTaxFields = ['duty', 'excise', 'vat'];

const nonnegative = (value, max) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;

export function calculateImportEntry(entry) {
  if (!entry || !nonnegative(entry.exchangeRate, 1000) || entry.exchangeRate === 0 ||
      !nonnegative(entry.cifUsd, 1e9) || !nonnegative(entry.operationsAmount, 1e9) ||
      !['THB', 'USD'].includes(entry.operationsCurrency)) return null;

  const amounts = {
    cif: Math.round(entry.cifUsd * entry.exchangeRate * 100),
    operations: Math.round(entry.operationsAmount * (entry.operationsCurrency === 'USD' ? entry.exchangeRate : 1) * 100),
  };
  for (const field of importTaxFields) {
    const rate = entry[field + 'Rate'];
    const base = entry[field + 'Base'];
    if (!nonnegative(rate, 100) || (rate !== 0 && !nonnegative(base, 1e12)) ||
        (base != null && !nonnegative(base, 1e12))) return null;
    amounts[field] = Math.round((base ?? 0) * rate);
  }
  return amounts;
}

export function parseExpenseItems(items) {
  if (!Array.isArray(items) || items.length > 100) return null;
  const parsed = [];
  for (const item of items) {
    const category = typeof item?.category === 'string' && item.category.trim();
    const description = typeof item?.description === 'string' && item.description.trim();
    if (!category || category.length > 80 || !description || description.length > 160 ||
        !Number.isSafeInteger(item.cents) || !nonnegative(item.cents, 1e10)) return null;
    const claim = {};
    for (const {key, limit} of claimFields) {
      const value = item[key] ?? '';
      if (typeof value !== 'string' || value.length > limit) return null;
      if (value.trim()) claim[key] = value.trim();
    }
    parsed.push({category, description, cents: item.cents, ...claim});
  }
  return parsed;
}
