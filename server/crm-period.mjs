import {validPriceDate} from '../sales-site/price-schedule.mjs';

export const crmStart = '2026-01-01';

// FlowAccount publishes calendar dates, not UTC instants.
export function crmDate(value) {
  const date = String(value ?? '').slice(0, 10);
  return date >= crmStart && validPriceDate(date);
}

export function crmDocument(doc) {
  return crmDate(doc?.publishedOn || doc?.documentDate);
}

// Only use this adapter for CRM lists. The coin ledger has a different history.
const sort = encodeURIComponent(JSON.stringify([
  {name:'publishedOn', sortOrder:'desc'}, {name:'documentSerial', sortOrder:'desc'},
]));
export const newestFirst = flow => async path => {
  const result = await flow(path + '&sortBy=' + sort);
  const list = result.data?.list;
  if (!Array.isArray(list) || !list.length) return result;
  const dates = list.map(doc => String(doc.publishedOn ?? '').slice(0,10));
  // Only stop on a complete, descending page. Keep all original pagination checks otherwise.
  const size = Number(new URLSearchParams(path.split('?')[1]).get('pageSize'));
  const pastStart = dates.length === size && dates.at(-1) < crmStart &&
    dates.every((date,i) => validPriceDate(date) && (!i || dates[i-1] >= date));
  return {...result, pastStart};
};
