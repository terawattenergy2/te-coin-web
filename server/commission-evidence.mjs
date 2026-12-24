import {commissionProductKey} from '../sales-site/commission-exclusions.mjs';
const types = {'3':'quotations','5':'billing-notes','7':'tax-invoices','35':'cash-invoices'};
const validId = value => /^\d{1,20}$/.test(String(value));
const idOf = doc => String(doc.documentId ?? doc.recordId ?? '');
const active = doc => !/void|cancel|draft/i.test(doc.statusString ?? '') &&
  ![doc.isDelete, doc.isCancelled, doc.isDeleted].some(flag => /^(true|1)$/i.test(String(flag)));

export async function findCommissionQuotes(flow, fetchDoc, source, id, models = [], inPeriod = () => true) {
  const endpoint = source === 'invoices' ? 'tax-invoices' : 'receipts';
  const root = await fetchDoc(endpoint + '/' + id, id);
  if (!inPeriod(root) || !active(root) || !root.contactId) return [];
  const contact = String(root.contactId);
  const modelKeys = new Set(models.map(commissionProductKey));
  const scoped = modelKeys.size > 0;
  const productMatches = item => modelKeys.has(commissionProductKey(item.name));
  const queue = [[endpoint, root, 0, endpoint === 'tax-invoices' ? root : null]];
  const seen = new Set([endpoint + ':' + id]);
  const searched = new Set();
  const quotes = [];
  async function add(type, ref, depth, invoice) {
    if (!type || !validId(ref) || seen.has(type + ':' + ref)) return;
    seen.add(type + ':' + ref);
    if (seen.size > (scoped ? 120 : 30)) throw Error('เอกสารอ้างอิงจำนวนมาก กรุณาลองตรวจทีละเอกสาร');
    const doc = await fetchDoc(type + '/' + ref, ref);
    if (!inPeriod(doc) || !active(doc) || String(doc.contactId) !== contact) return;
    if (scoped && (type === 'tax-invoices' || type === 'quotations') &&
        (doc.items ?? []).some(item => item.name?.trim()) && !(doc.items ?? []).some(productMatches)) return;
    queue.push([type, doc, depth, type === 'tax-invoices' ? doc : invoice]);
  }
  for (const [type, doc, depth, invoice] of queue) {
    if (type === 'quotations') {
      quotes.push({id:idOf(doc), number:doc.documentSerial, date:String(doc.publishedOn || doc.documentDate || '').slice(0,10), notes:[doc.internalNotes,doc.remarks].filter(Boolean).join('\n'),
        invoice:invoice ? {id:idOf(invoice), number:invoice.documentSerial} : null,
        vatInclusive:/^(true|1)$/i.test(String(doc.isVatInclusive)),
        items:(doc.items ?? []).map(({name,description,pricePerUnit,vatRate}) => ({name,description,pricePerUnit,vatRate}))});
      continue;
    }
    if (depth >= 4) continue;
    const links = [...(doc.referencedByMe ?? []), ...(doc.referencedToMe ?? [])]
      .filter(link => String(link.documentId) === idOf(doc))
      .map(link => [types[link.referenceDocumentType], String(link.referenceId)]);
    for (const item of [...(doc.documentReference ?? []), ...(doc.items ?? [])]) {
      links.push([types[item.documentType ?? item.referenceDocumentType], String(item.documentId ?? item.referenceId)]);
    }
    const batchSize = scoped ? 4 : 1;
    for (let offset = 0; offset < links.length; offset += batchSize) {
      await Promise.all(links.slice(offset, offset + batchSize)
        .map(([target, ref]) => add(target, ref, depth + 1, invoice)));
    }
    const items = doc.items ?? [];
    const relevant = scoped && items.some(productMatches) ? items.filter(productMatches) : items;
    const text = [doc.reference, doc.internalNotes, doc.remarks, ...relevant
      .flatMap(item => [item.name,item.description])].join(' ');
    for (const number of new Set(text.toUpperCase().match(/\b(?:QT|INV|BL)[A-Z0-9-]{5,25}\b/g))) {
      if (searched.has(number) || queue.some(([,row]) => row.documentSerial === number)) continue;
      searched.add(number);
      if (searched.size > (scoped ? 120 : 30)) throw Error('เอกสารอ้างอิงจำนวนมาก กรุณาลองตรวจทีละเอกสาร');
      const target = number.startsWith('QT') ? 'quotations' : number.startsWith('INV') ? 'tax-invoices' : 'billing-notes';
      const result = await flow(target + '?' + new URLSearchParams({searchString:number,currentPage:'1',pageSize:'20'}));
      if (result.status === false || !Array.isArray(result.data?.list)) throw Error('ค้นหาเอกสารใน FlowAccount ไม่สำเร็จ');
      const exact = result.data.list.filter(row => inPeriod(row) && row.documentSerial === number && active(row) && String(row.contactId) === contact);
      if (exact.length === 1) await add(target, idOf(exact[0]), depth + 1, invoice);
    }
  }
  return quotes;
}
