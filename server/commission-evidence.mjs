const types = {'3':'quotations','5':'billing-notes','7':'tax-invoices','35':'cash-invoices'};
const validId = value => /^\d{1,20}$/.test(String(value));
const idOf = doc => String(doc.documentId ?? doc.recordId ?? '');
const active = doc => !/void|cancel|draft/i.test(doc.statusString ?? '') &&
  ![doc.isDelete, doc.isCancelled, doc.isDeleted].some(flag => /^(true|1)$/i.test(String(flag)));

export async function findCommissionQuotes(flow, fetchDoc, source, id) {
  const endpoint = source === 'invoices' ? 'tax-invoices' : 'receipts';
  const root = await fetchDoc(endpoint + '/' + id, id);
  if (!active(root) || !root.contactId) return [];
  const contact = String(root.contactId);
  const queue = [[endpoint, root, 0]];
  const seen = new Set([endpoint + ':' + id]);
  const searched = new Set();
  const quotes = [];
  async function add(type, ref, depth) {
    if (!type || !validId(ref) || seen.has(type + ':' + ref)) return;
    seen.add(type + ':' + ref);
    if (seen.size > 30) throw Error('เอกสารอ้างอิงจำนวนมาก กรุณาลองตรวจทีละเอกสาร');
    const doc = await fetchDoc(type + '/' + ref, ref);
    if (active(doc) && String(doc.contactId) === contact) queue.push([type, doc, depth]);
  }
  for (const [type, doc, depth] of queue) {
    if (type === 'quotations') {
      quotes.push({id:idOf(doc), number:doc.documentSerial, notes:[doc.internalNotes,doc.remarks].filter(Boolean).join('\n'),
        vatInclusive:/^(true|1)$/i.test(String(doc.isVatInclusive)),
        items:(doc.items ?? []).map(({name,description,pricePerUnit,vatRate}) => ({name,description,pricePerUnit,vatRate}))});
      continue;
    }
    if (depth >= 4) continue;
    for (const link of [...(doc.referencedByMe ?? []), ...(doc.referencedToMe ?? [])]) {
      if (String(link.documentId) === idOf(doc)) {
        await add(types[link.referenceDocumentType], String(link.referenceId), depth + 1);
      }
    }
    for (const item of [...(doc.documentReference ?? []), ...(doc.items ?? [])]) {
      await add(types[item.documentType ?? item.referenceDocumentType], String(item.documentId ?? item.referenceId), depth + 1);
    }
    const text = [doc.reference, doc.internalNotes, ...(doc.items ?? []).filter(item => /มัดจำ|แบ่งจ่าย|ชำระงวด/i.test([item.name,item.description].join(' ')))
      .flatMap(item => [item.name,item.description])].join(' ');
    for (const number of new Set(text.toUpperCase().match(/\b(?:QT|INV|BL)[A-Z0-9-]{5,25}\b/g))) {
      if (searched.has(number) || queue.some(([,row]) => row.documentSerial === number)) continue;
      searched.add(number);
      if (searched.size > 30) throw Error('เอกสารอ้างอิงจำนวนมาก กรุณาลองตรวจทีละเอกสาร');
      const target = number.startsWith('QT') ? 'quotations' : number.startsWith('INV') ? 'tax-invoices' : 'billing-notes';
      const result = await flow(target + '?' + new URLSearchParams({searchString:number,currentPage:'1',pageSize:'20'}));
      if (result.status === false || !Array.isArray(result.data?.list)) throw Error('ค้นหาเอกสารใน FlowAccount ไม่สำเร็จ');
      const exact = result.data.list.filter(row => row.documentSerial === number && active(row) && String(row.contactId) === contact);
      if (exact.length === 1) await add(target, idOf(exact[0]), depth + 1);
    }
  }
  return quotes;
}
