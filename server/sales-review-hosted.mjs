import { timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { loadSalesReview } from './sales-review-sync.mjs';

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const bucket = 'teracoin-sales-review';

export function validCron(authorization, secret) {
 if (!authorization || !secret) return false;
 const actual = Buffer.from(authorization);
 const expected = Buffer.from('Bearer ' + secret);
 return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createHostedReview({ flow, url, key, source }) {
 const enabled = Boolean(url && key && source);
 const scheduleName = 'paid-receipts-2026-cron-status';
 const prefixPath = `${bucket}/${encodeURIComponent(source)}/`;
 const headers = { apikey: key };
 if (key?.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
 let pending;

 async function storage(method, body, info = false, name = 'paid-receipts-2026') {
  if (!enabled) throw Error('ยังไม่ได้ตั้งค่าพื้นที่เก็บรายงานยอดขาย');
  const prefix = info ? 'info/' : method === 'POST' ? '' : 'authenticated/';
  const query = method === 'GET' ? '?refresh=' + Date.now() : '';
  const response = await fetch(`${url}/storage/v1/object/${prefix}${prefixPath}${name}.json.gz${query}`, {
   method, body,
   headers: body ? {...headers, 'Content-Type': 'application/gzip', 'x-upsert': 'true', 'cache-control': 'max-age=0'} : headers,
   cache: 'no-store', signal: AbortSignal.timeout(30000),
  });
  if (method !== 'POST' && (response.status === 404 || (response.status === 400 &&
    (await response.clone().json().catch(() => null))?.statusCode === '404'))) return null;
  if (!response.ok) throw Error(`เข้าถึงพื้นที่เก็บรายงานยอดขายไม่ได้ (HTTP ${response.status})`);
  return response;
 }

 // Retire only generated reports after the corresponding scoped replacement is persisted.
 const obsolete = new Map([
  ['paid-receipts-2026', ['paid-receipts', 'receipts', 'report', 'paid-receipts-cron-status']],
  ['tax-invoices-2026', ['tax-invoices']],
  ['sale-success-2026-v1', ['sale-success-v1']],
  ['profit-expenses-no-payroll-2026-v2', ['profit-expenses-v1', 'profit-expenses-v2',
   'profit-expenses-v3', 'profit-expenses-v4', 'profit-expenses-v7',
   'profit-expenses-no-payroll-v1', 'profit-expenses-no-payroll-v2']],
 ]);
 async function retireLegacy(name) {
  const names = obsolete.get(name);
  if (!names) return;
  const prefixes = names.map(old => source + '/' + old + '.json.gz');
  try {
   const res = await fetch(url + '/storage/v1/object/' + bucket, {
    method:'DELETE', headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({prefixes}), signal:AbortSignal.timeout(15000),
   });
   if (!res.ok) throw Error(String(res.status));
   obsolete.delete(name);
  } catch { console.error('Unable to retire legacy CRM snapshots for', name); }
 }

 async function refresh() {
  if (pending) return pending;
  pending = (async () => {
   const data = await loadSalesReview(flow, 150);
   await storage('POST', await compress(JSON.stringify(data)));
   await retireLegacy('paid-receipts-2026');
   return {state: 'succeeded', finishedAt: data.meta.loadedAt, depositsAllocated: data.meta.depositsAllocated, depositsUnresolved: data.meta.depositsUnresolved};
  })();
  try { return await pending; }
  finally { pending = undefined; }
 }

 async function recordSchedule(state) {
  try {
   await storage('POST', await compress(JSON.stringify(state)), false, scheduleName);
  } catch {
   console.error('Could not persist scheduled receipt sync status');
  }
 }

 return {
  refresh,
  async refreshScheduled() {
   const startedAt = new Date().toISOString();
   await recordSchedule({state: 'running', startedAt});
   try {
    const result = await refresh();
    await recordSchedule({state: 'succeeded', startedAt, finishedAt: result.finishedAt});
    return result;
   } catch (error) {
    await recordSchedule({state: 'failed', startedAt});
    throw error;
   }
  },
  async status() {
   if (!enabled) return {state: 'failed', message: 'ยังไม่ได้ตั้งค่าพื้นที่เก็บรายงานยอดขาย'};
   if (pending) return {state: 'running'};
   const [response, scheduled] = await Promise.all([
    storage('GET', undefined, true),
    storage('GET', undefined, false, scheduleName)
     .then(async result => result && JSON.parse(await decompress(Buffer.from(await result.arrayBuffer()))))
     .catch(() => null),
   ]);
   const info = await response?.json();
   const time = Date.parse(info?.updated_at || info?.last_modified || '');
   return Number.isFinite(time) ? {state: 'succeeded', finishedAt: new Date(time).toISOString(), scheduled} : {state: 'idle', scheduled};
  },
  async listSnapshots(folder, pattern) {
   if (!enabled) throw Error('ยังไม่ได้ตั้งค่าพื้นที่เก็บรายงานยอดขาย');
   const dates = [];
   const limit = 100;
   for (let offset = 0; ; offset += limit) {
    const response = await fetch(`${url}/storage/v1/object/list/${bucket}`, {
     method: 'POST',
     headers: {...headers, 'Content-Type': 'application/json'},
     body: JSON.stringify({prefix: source + '/' + folder, limit, offset, sortBy: {column: 'name', order: 'asc'}}),
     cache: 'no-store', signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw Error('อ่านรายการตารางค่าคอมมิชชันไม่ได้');
    const files = await response.json();
    if (!Array.isArray(files)) throw Error('ข้อมูลตารางค่าคอมมิชชันไม่ถูกต้อง');
    for (const {name} of files) {
     if (pattern.test(name)) dates.push(name.slice(0, -8));
    }
    if (files.length < limit) return dates;
   }
  },
  async saveSnapshot(name, data) {
   await storage('POST', await compress(JSON.stringify(data)), false, name);
   await retireLegacy(name);
  },
  async data(name) {
   let response = await storage('GET', undefined, false, name);
   // Bootstrap the scoped report once. Never fall back to the all-years snapshot.
   if (!response && name === undefined) {
    await refresh();
    response = await storage('GET', undefined, false, name);
   }
   return response && (await decompress(Buffer.from(await response.arrayBuffer()))).toString('utf8');
  },
 };
}
