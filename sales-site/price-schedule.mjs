export const defaultPriceSchedule = [
  {revision:'Q3 (เก่า)', from:'2026-08-07'},
  {revision:'Q3 (ล่าสุด)', from:'2026-10-09'},
  {revision:'Q4', from:'2026-11-30'},
];

export const priceColumns = {
  Resi: {C1:'JK', C2:'L', B1:'NO', A1:'QRST', A2:'U'},
  'Neo & Micro': {C1:'J', B1:'KM', A1:'O', A2:'P'},
  'C&I Utility': {C1:'J', C2:'K', B1:'L', A1:'N', A2:'O'},
};

export function priceSchedule(catalog) {
  return [...(catalog?.priceSchedule ?? defaultPriceSchedule)].sort((a, b) => a.from.localeCompare(b.from));
}

export function validPriceDate(value) {
  return /^20\d{2}-\d{2}-\d{2}$/.test(value ?? '') && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}
