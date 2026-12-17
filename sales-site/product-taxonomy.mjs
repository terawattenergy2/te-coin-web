export const modelKey = name => String(name ?? '').normalize('NFKC').toLocaleLowerCase().trim().replace(/\bsigenstore(?=\s)/g, 'sigenstor')
    .replace(/\s*(?:\(\s*new\s*\)|สินค้าโปรโมชั่น)\s*$/i, '')
    .replace(/\s+/g, ' ').trim();

export function buildModelSegments(reportProductSegments) {
  const modelSegments = new Map();
  for (const [main, group, model] of reportProductSegments) {
    const key = modelKey(model);
    const earlier = modelSegments.get(key);
    modelSegments.set(key, earlier === undefined ? {main, group} :
      earlier?.main === main && earlier?.group === group ? earlier : null);
  }
  return modelSegments;
}

export function createProductTaxonomy(productSegments) {
  const segments = buildModelSegments(productSegments);
  const taxonomy = new WeakMap();
  return row => {
    if (taxonomy.has(row)) return taxonomy.get(row);
    const name = modelKey(row[6]);
    const description = modelKey(row[17]);
    const segment = segments.get(name);
    const sig = modelKey(row[7]) === 'sigenergy';
    const grouping = sig && /^(?:sigen pv (?:400h2|500h1))\b/.test(name) || /\butility\b/.test(segment?.group ?? '') ? 'Utility' :
      segment?.main === 'Resi' ? 'Residential' : segment?.main === 'C&I' ? 'C&I' :
      /\butility(?:[- ]scale)?\b/.test(description) ? 'Utility' : /\bc\s*&\s*i\b/.test(description) ? 'C&I' :
      /\bresidential\b/.test(description) || sig && /\b(?:neo|hybrid|sigenstor|sigenmicro)\b/.test(name) ? 'Residential' : 'ยังไม่ระบุ';
    const tag = sig && /\bneo\b/.test(name) ? 'Neo' :
      sig && /\bhybrid\b/.test(name) ? 'Hybrid' :
      sig && /\bsigenstor\b/.test(name) ? 'Stor' :
      sig && /\bsigenmicro\b/.test(name) ? 'Micro' : segment?.group || row[8] || 'ยังไม่ระบุ';
    const value = {grouping, tag};
    taxonomy.set(row, value);
    return value;
  };
}
