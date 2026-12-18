export const buSigSellers = [
  ['titawan', 'ฐิตวันต์ อุทยานานนท์', 'TITAWAN UDHAYANANANDH', 'Titawan dhayananandh'],
  ['pandara', 'ปานดารา วิเชียรปัญญา', 'PANDARA VICHEANPANYA'],
  ['jeerayud', 'จีรยุทธ หมอนคุด', 'JEERAYUD HMONKAD'],
  ['wissawa', 'วิศวะ จุลวรรณ์', 'WISSAWA JOLLAWAN'],
  ['thanhathai', 'ธัญหทัย บุญญนันท์', 'THANHATHAI BOONYANAN'],
  ['tanakorn', 'ธนกรณ์ ศิริบุตรดา', 'TANAKORN SIRIBUTDHA'],
  ['chawanun', 'ชวนันท์ ทองผา', 'CHAWANUN THONGPHA'],
  ['raktapa', 'รักตาภา วงษ์ยอด', 'RAKTAPA WONGYOD'],
  ['atiwat', 'อติวัฒน์ อ่อนละเอียด', 'ATIWAT ONLAAIED'],
];

const key = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const aliases = new Map(buSigSellers.flatMap(([id, ...names]) => names.map(name => [key(name), id])));
export const buSigSellerId = name => aliases.get(key(name));
export function payrollSellerId(contact, description) {
  const text = key(description);
  const padded = ' ' + text.replace(/[:;,()]/g, ' ') + ' ';
  const ids = new Set([...aliases].filter(([name]) => padded.includes(' ' + name + ' ')).map(([, id]) => id));
  const contactName = key(contact);
  const contactId = buSigSellerId(contactName) ?? buSigSellerId(
    contactName.replace(/^(?:(?:นางสาว|นาย|นาง|คุณ)\s*|(?:mr\.?|mrs\.?|ms\.?)[\s.]+)/i, ''),
  );
  if (!ids.size) return contactId;
  if (ids.size === 1 && (!contactId || ids.has(contactId))) return ids.values().next().value;
}
