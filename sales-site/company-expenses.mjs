import {parseClaim} from './claim-data.mjs';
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

export const importProductUnits = {cost:'THB', freight:'%', insurance:'%', tax:'%', operations:'THB'};

export function calculateImportProduct(entry) {
  const units = {...importProductUnits, ...entry.units};
  const rate = entry.exchangeRate;
  if (Object.values(units).includes('USD') && (!nonnegative(rate, 1000) || rate === 0)) return null;
  for (const key of Object.keys(importProductUnits)) {
    const value = entry[key];
    const unit = units[key];
    if (unit === '%') {
      if (key === 'cost' || !nonnegative(value, 100)) return null;
    } else if (!['THB', 'USD'].includes(unit) || !Number.isSafeInteger(value) || !nonnegative(value, 1e12)) return null;
  }
  const amount = (key, base = 0) => units[key] === '%' ? base * entry[key] / 100 :
    units[key] === 'USD' ? entry[key] * rate : entry[key];
  const cost = amount('cost');
  const cif = Math.round(cost + amount('freight', cost) + amount('insurance', cost));
  const taxCents = Math.round(amount('tax', cif));
  const operationsCents = Math.round(amount('operations', cif));
  return {cif, taxCents, operationsCents, total:cif + taxCents + operationsCents};
}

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

export function parseExpenseItems(items, month) {
  if (!Array.isArray(items) || items.length > 100) return null;
  const parsed = [];
  for (const item of items) {
    const category = typeof item?.category === 'string' && item.category.trim();
    const description = typeof item?.description === 'string' && item.description.trim();
    if (!category || category.length > 80 || !description || description.length > 160 ||
        !Number.isSafeInteger(item.cents) || !nonnegative(item.cents, 1e10)) return null;
    const date = item.date ?? '';
    if (typeof date !== 'string') return null;
    if (date && (!/^20\d{2}-\d{2}-\d{2}$/.test(date) ||
        (month && !date.startsWith(month + '-')) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) return null;
    const claim = {};
    for (const {key, limit} of claimFields) {
      const value = item[key] ?? '';
      if (typeof value !== 'string' || value.length > limit) return null;
      if (value.trim()) claim[key] = value.trim();
    }
    if (item.claimForm != null) {
      claim.claimForm = parseClaim(item.claimForm, item.cents);
      if (!claim.claimForm) return null;
    }
    parsed.push({category, description, cents: item.cents, ...(date && {date}), ...claim});
  }
  return parsed;
}

export const defaultExpenseGroups = [...expenseCategories].map(([name, items]) => ({
  name, aliases: [], items: items.map(name => ({name, aliases: []})),
}));

export function parseExpenseGroups(groups) {
  const readNames = (entries, limit, length) => {
    if (!Array.isArray(entries) || entries.length > limit) return null;
    const seen = new Set();
    const parsed = [];
    for (const entry of entries) {
      if (!Array.isArray(entry?.aliases) || entry.aliases.length > 20) return null;
      const names = [entry.name, ...entry.aliases];
      if (names.some(name => typeof name !== 'string' || !name.trim() || name.trim().length > length)) return null;
      const [name, ...aliases] = names.map(value => value.trim());
      for (const key of new Set([name, ...aliases].map(value => value.normalize('NFKC').toLowerCase()))) {
        if (seen.has(key)) return null;
        seen.add(key);
      }
      parsed.push({name, aliases});
    }
    return parsed;
  };
  const parsed = readNames(groups, 30, 80);
  if (!parsed?.length) return null;
  for (const [index, group] of parsed.entries()) {
    group.items = readNames(groups[index].items, 30, 160);
    if (!group.items?.length) return null;
  }
  return parsed;
}

export function resolveExpenseNames(item, groups) {
  const group = groups.find(group => [group.name, ...group.aliases].includes(item.category));
  const detail = group?.items.find(entry => [entry.name, ...entry.aliases].includes(item.description));
  return {...item, category: group?.name ?? item.category, description: detail?.name ?? item.description};
}
