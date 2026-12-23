export const defaultCommissionExclusions = [
  'SigenMicro AC Trunk-20P-2.3M-2.5',
  'SigenMicro AC Trunk-20P-2.3M-4.0',
  'SigenMicro AC Trunk-40P-1.1M-2.5',
  'SigenMicro AC Trunk-40P-1.1M-4.0',
  'SigenMicro DC Cable-100/3.28ft-AM',
  'SigenMicro DC Cable-200/6.56ft-AM',
  'SigenMicro Plug Cable-500-1.5',
  'SigenMicro AC Trunk Port Cap',
  'SigenMicro AC Trunk Terminator',
  'SigenMicro AC Branch Unlock Tool',
  'SigenMicro AC Trunk Unlock Tool',
  'SigenMicro AC Trunk Coupler',
  'Outdoor WiFi AP-EU plug',
];

export function commissionProductKey(name) {
  return String(name ?? '').normalize('NFKC').toLowerCase().trim()
    .replace(/[‐‑–—−]/g, '-').replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-')
    .replace(/^(sigenmicro ac trunk) coupler[ -](?=(?:20p-2\.3m|40p-1\.1m)-(?:2\.5|4\.0)$)/, '$1-');
}

export function parseCommissionExclusions(value) {
  if (!Array.isArray(value) || value.length > 500 || value.some(name =>
    typeof name !== 'string' || !name.trim() || name.length > 200 || /[\r\n]/.test(name))) return null;
  return [...new Map(value.map(name => [commissionProductKey(name), name.trim()])).values()];
}
