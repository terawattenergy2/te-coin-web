import {priceColumns} from './price-schedule.mjs';

const layouts = {
  'C&I Utility': {},
  Resi: {
    C1: [['J', 'Gold (TIER 2)', /^Gold\b/i], ['K', 'Silver Dealer (TIER 2)', /^Silver\b/i]],
    B1: [['N', 'New Dealer / KA', /^New Dealer.*KA Price/i], ['O', 'Installer', /^Installer Price/i]],
    A1: [['Q', 'Installer Accum 5M · Dealer +6%', /^Dealer \+6%/i, 8],
      ['R', 'KA +8%', /^KA \+8%/i, 8], ['S', 'Dealer +11%', /^Dealer \+11%/i, 8],
      ['T', 'Bottom Line EPC · Dealer +8%', /^Dealer \+8%/i, 8]],
    A2: [['U', 'Retail / MKT', /^Retial\/MKT|^Retail\/MKT/i]],
  },
  'Neo & Micro': {
    C1: [['J', 'Gold (TIER 2)', /^Gold Tier 2/i]],
    B1: [['K', 'New Dealer', /^New Dealer/i], ['M', 'KA', /^KA$/i]],
    A1: [['O', 'Installer Price · Bottom Line', /^Installer price/i]],
    A2: [['P', 'Retail / MKT', /^Retial\/MKT|^Retail\/MKT/i]],
  },
};

const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const productKey = (sku, model) => JSON.stringify([normalize(sku), normalize(model)]);

function zipReader(content) {
  const bytes = Uint8Array.from(atob(content), char => char.charCodeAt(0));
  const data = new DataView(bytes.buffer);
  const u16 = offset => data.getUint16(offset, true);
  const u32 = offset => data.getUint32(offset, true);
  const decoder = new TextDecoder();
  let end = bytes.length - 22;
  while (end >= 0 && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < 0) throw Error('เปิดไฟล์ Excel ไม่ได้');
  const entries = new Map();
  let offset = u32(end + 16);
  for (let index = 0; index < u16(end + 10); index++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) throw Error('โครงสร้างไฟล์ Excel ไม่ถูกต้อง');
    const nameSize = u16(offset + 28);
    entries.set(decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameSize)), {
      method: u16(offset + 10), compressed: u32(offset + 20), size: u32(offset + 24), local: u32(offset + 42),
    });
    offset += 46 + nameSize + u16(offset + 30) + u16(offset + 32);
  }
  return async path => {
    const entry = entries.get(path);
    if (!entry) return null;
    const {method, compressed, size, local} = entry;
    if (size > 2_000_000 || local + 30 > end || u32(local) !== 0x04034b50 || ![0, 8].includes(method)) {
      throw Error('อ่านข้อมูลในไฟล์ Excel ไม่ได้');
    }
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + compressed > end) throw Error('อ่านข้อมูลในไฟล์ Excel ไม่ครบ');
    const packed = bytes.subarray(start, start + compressed);
    let output = packed;
    if (method === 8) {
      const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      output = new Uint8Array(size);
      let position = 0;
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (position + value.length > size) {
          await reader.cancel();
          throw Error('ขนาดข้อมูล Excel ไม่ถูกต้อง');
        }
        output.set(value, position);
        position += value.length;
      }
      if (position !== size) throw Error('อ่านข้อมูลในไฟล์ Excel ไม่ครบ');
    }
    const document = new DOMParser().parseFromString(decoder.decode(output), 'application/xml');
    if (elements(document, 'parsererror').length) throw Error('อ่านโครงสร้างชีต Excel ไม่ได้');
    return document;
  };
}

export async function readBaseCostWorkbook(content, priceEdition = false) {
  const read = zipReader(content);
  const [workbook, relationships, shared] = await Promise.all([
    read('xl/workbook.xml'), read('xl/_rels/workbook.xml.rels'), read('xl/sharedStrings.xml'),
  ]);
  if (!workbook || !relationships) throw Error('ไม่พบชีตในไฟล์ Excel');
  const strings = shared ? elements(shared, 'si').map(item => elements(item, 't').map(t => t.textContent).join('')) : [];
  const targets = new Map(elements(relationships, 'Relationship').map(node => [node.getAttribute('Id'), node.getAttribute('Target')]));
  const result = new Map();
  const editionProducts = [];
  await Promise.all(elements(workbook, 'sheet').map(async sheet => {
    const group = sheet.getAttribute('name');
    const layout = layouts[group];
    if (!layout) return;
    const target = targets.get(sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'));
    if (!target) return;
    const xml = await read(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
    if (!xml) return;
    const rows = new Map(elements(xml, 'row').map(row => [
      Number(row.getAttribute('r')), Object.fromEntries(elements(row, 'c').map(cell => {
        const raw = elements(cell, 'v')[0]?.textContent;
        const type = cell.getAttribute('t');
        const value = type === 's' ? strings[Number(raw)] :
          type === 'inlineStr' ? elements(cell, 't').map(t => t.textContent).join('') : raw;
        return [cell.getAttribute('r').replace(/\d+$/, ''), value];
      })),
    ]));
    const ci = group === 'C&I Utility';
    const version = String((ci ? rows.get(2)?.B : rows.get(3)?.A) ?? '').match(/\bRef\.\s*(\d{8})\b/i)?.[1];
    const header = rows.get(ci ? 6 : 7);
    if ((!priceEdition && !version) || normalize(header?.B) !== (ci ? 'product model' : 'model') || normalize(header?.D) !== 'sku') return;
    if (priceEdition) {
      if (normalize(header.H) !== 'ddp thailand (thb)' || !/tier\s*2/i.test(header.J ?? '')) return;
      for (const [rowNumber, row] of rows) {
        if (rowNumber <= (ci ? 7 : 8)) continue;
        if (normalize(row.B) === 'model' && normalize(row.D) === 'sku') break;
        const model = String(row.B ?? '').trim();
        if (!model || model.length > 200) continue;
        const cells = Object.entries(priceColumns[group]).flatMap(([level, columns]) => [...columns].flatMap(column => {
          const cents = Math.round(Number(row[column]) * 100);
          const label = String(rows.get((group === 'Resi' && 'QRST'.includes(column)) || (ci && 'NO'.includes(column)) ?
            (ci ? 7 : 8) : (ci ? 6 : 7))?.[column] ?? '').trim().replace(/\s+/g, ' ');
          return label && Number.isSafeInteger(cents) && cents > 0 ? [{level, column, cents, label}] : [];
        }));
        if (!cells.length) continue;
        const prices = {};
        for (const cell of cells) (prices[cell.level] ??= []).push(cell.cents);
        const cost = Number(row.H);
        editionProducts.push({model, sku:String(row.D ?? ''), group, prices, priceCells:cells,
          cost:Number.isFinite(cost) && cost > 0 ? cost : null});
      }
      return;
    }
    const columns = Object.entries(layout).map(([level, definitions]) => [level,
      definitions.filter(([column, , pattern, row = 7]) => pattern.test(normalize(rows.get(row)?.[column]))),
    ]);
    const products = new Map();
    const models = new Map();
    const ddp = new Map();
    const hasDdp = normalize(header.H) === 'ddp thailand (thb)';
    let section = rows.get(8) ?? {};
    let warranty = false;
    for (const [rowNumber, row] of rows) {
      if (rowNumber < (ci ? 8 : 9)) continue;
      const sku = normalize(row.D);
      const model = String(row.B ?? '').trim();
      if (sku && sku !== 'sku' && model && model.length <= 200) {
        if (hasDdp) {
          const cost = Number(row.H);
          const valid = Number.isFinite(cost) && cost > 0 && (!ddp.has(sku) || ddp.get(sku) === cost);
          ddp.set(sku, valid ? cost : null);
        }
        models.set(sku, models.has(sku) && models.get(sku) !== model ? null : model);
      }
      if (ci) continue;
      if (!row.B && /^new dealer \+/i.test(normalize(row.Q))) section = row;
      if (normalize(row.B) === 'model' && normalize(row.D) === 'sku') warranty = true;
      if (!row.B || !row.D || warranty) continue;
      const key = productKey(row.D, row.B);
      const levels = Object.fromEntries(columns.map(([level, definitions]) => [level,
        Object.fromEntries(definitions.map(([column, name]) => {
          const cents = Math.round(Number(row[column]) * 100);
          const sectionLabel = /^new dealer \+/i.test(normalize(section[column])) && ['Q', 'T'].includes(column)
            ? section[column].trim().replace(/\s+/g, ' ') + ' · ราคาแนะนำ Installer' : name;
          return [sectionLabel, Number.isSafeInteger(cents) && cents > 0 ? [cents] : []];
        })),
      ]));
      if (!products.has(key)) products.set(key, levels);
      else if (JSON.stringify(products.get(key)) !== JSON.stringify(levels)) products.set(key, null);
    }
    result.set(group, {version, products, models, ddp});
  }));
  if (priceEdition) {
    if (!editionProducts.length) throw Error('ไม่พบตารางราคาที่รองรับ ตรวจชื่อชีตและหัวคอลัมน์ Excel');
    return editionProducts.sort((a, b) => a.group.localeCompare(b.group) || a.model.localeCompare(b.model));
  }
  if (!result.size) throw Error('ไม่พบหัวตาราง BaseCost ที่รองรับใน Excel');
  return result;
}

// Use the uploaded name while keeping the original key for historical CRM mappings.
export function workbookModel(workbook, catalog, product) {
  const sheet = workbook?.get(product.group);
  if (!sheet?.models || sheet.version !== catalog.version) return product.model;
  const sku = normalize(product.sku);
  const name = sheet.models.get(sku);
  if (!name || name === product.model) return product.model;
  const ambiguous = catalog.products.some(other => other !== product && other.group === product.group &&
    (normalize(other.sku) === sku || normalize(other.model) === normalize(name) ||
      normalize(sheet.models.get(normalize(other.sku))) === normalize(name)));
  return ambiguous ? product.model : name;
}

export function workbookPrices(workbook, catalog, product) {
  const sheet = workbook?.get(product.group);
  return sheet?.version === catalog.version ? sheet.products?.get(productKey(product.sku, workbookModel(workbook, catalog, product))) : null;
}

export function workbookDdp(workbook, catalog, product) {
  const sheet = workbook?.get(product.group);
  const sku = normalize(product.sku);
  if (!sheet?.models?.get(sku) || sheet.version !== catalog.version) return null;
  return sheet.ddp?.get(sku) ?? null;
}
