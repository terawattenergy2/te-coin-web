export function matchesDateRange(date, from, to) {
  if (!from && !to) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && (!from || date >= from) && (!to || date <= to);
}

export function lastDayOfMonth(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

export function monthsInRange(from, to) {
  const [year, month] = from.slice(0, 7).split('-').map(Number);
  const cursor = new Date(Date.UTC(year, month - 1, 1));
  const months = [];
  while (cursor.toISOString().slice(0, 10) <= to) {
    months.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

export function containsFullMonth(month, from, to) {
  return from <= month + '-01' && to >= lastDayOfMonth(month);
}
