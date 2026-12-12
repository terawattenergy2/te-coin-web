export function quoteUnitPriceCents(item, vatInclusive) {
  const price = Number(item?.pricePerUnit);
  const vat = Number(item?.vatRate);
  if (!Number.isFinite(price) || price <= 0 || (vatInclusive && !(vat > 0 && vat <= 100))) return null;
  return Math.round(price * 100 / (vatInclusive ? 1 + vat / 100 : 1));
}
