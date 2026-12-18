import {priceColumns} from './price-schedule.mjs';
import {priceTierLabels} from './commission-tier-labels.mjs';
import {workbookPrices} from './basecost-workbook.mjs';

export function catalogPriceSlots(products, catalog, workbook) {
  return products.flatMap(product => {
    const revision = product.revision || 'Q4';
    const {group} = product;
    const slot = (level, cents, column, label) => ({
      revision, group, level, cents, column, label: label || priceTierLabels[group]?.[level] || level,
    });
    if (product.priceCells?.length) {
      return product.priceCells.map(({level,cents,column,label}) => slot(level,cents,column,label));
    }
    const original = !product.revision && workbookPrices(workbook, catalog, product);
    return Object.entries(product.prices).flatMap(([level, prices]) => {
      const layout = priceColumns[group]?.[level] ?? '';
      const names = Object.keys(original?.[level] ?? {});
      const named = product.customerPrices?.[level] ?? original?.[level];
      if (named && Object.keys(named).length) {
        return Object.entries(named).flatMap(([label, amounts]) => amounts.map(cents =>
          slot(level, cents, names.length === layout.length ? layout[names.indexOf(label)] : undefined, label)));
      }
      return prices.map((cents, index) =>
        slot(level, cents, prices.length === layout.length && level !== 'A1' ? layout[index] : undefined));
    });
  });
}

export function suggestDocumentTier(items) {
  const counts = new Map();
  const eligible = items.filter(item => item.unitPrice > 0);
  for (const item of eligible) {
    if (item.tierEvidence?.length !== 1) continue;
    const [pick] = item.tierEvidence;
    const key = JSON.stringify([pick.group, pick.level]);
    const count = (counts.get(key)?.count ?? 0) + 1;
    counts.set(key, {...pick, count});
  }
  const majority = [...counts.values()].find(pick => pick.count > eligible.length / 2);
  return majority && {...majority, total:eligible.length};
}
