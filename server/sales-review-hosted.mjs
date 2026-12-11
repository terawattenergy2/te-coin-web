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
 const prefixPath = `${bucket}/${encodeURIComponent(source)}/`;
 const headers = { apikey: key };
 if (key?.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
 let pending;

 async function storage(method, body, info = false, name = 'paid-receipts') {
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

 async function refresh() {
  if (pending) return pending;
  pending = (async () => {
   const data = await loadSalesReview(flow, 150);
   await storage('POST', await compress(JSON.stringify(data)));
   return {state: 'succeeded', finishedAt: data.meta.loadedAt, depositsAllocated: data.meta.depositsAllocated, depositsUnresolved: data.meta.depositsUnresolved};
  })();
  try { return await pending; }
  finally { pending = undefined; }
 }

 return {
  refresh,
  async status() {
   if (!enabled) return {state: 'failed', message: 'ยังไม่ได้ตั้งค่าพื้นที่เก็บรายงานยอดขาย'};
   if (pending) return {state: 'running'};
   const response = await storage('GET', undefined, true);
   const info = await response?.json();
   const time = Date.parse(info?.updated_at || info?.last_modified || '');
   return Number.isFinite(time) ? {state: 'succeeded', finishedAt: new Date(time).toISOString()} : {state: 'idle'};
  },
  async listCommissionDates() {
   if (!enabled) throw Error('ยังไม่ได้ตั้งค่าพื้นที่เก็บรายงานยอดขาย');
   const dates = [];
   const limit = 100;
   for (let offset = 0; ; offset += limit) {
    const response = await fetch(`${url}/storage/v1/object/list/${bucket}`, {
     method: 'POST',
     headers: {...headers, 'Content-Type': 'application/json'},
     body: JSON.stringify({prefix: source + '/commission-rules', limit, offset, sortBy: {column: 'name', order: 'asc'}}),
     cache: 'no-store', signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw Error('อ่านรายการตารางค่าคอมมิชชันไม่ได้');
    const files = await response.json();
    if (!Array.isArray(files)) throw Error('ข้อมูลตารางค่าคอมมิชชันไม่ถูกต้อง');
    for (const {name} of files) {
     if (/^20\d{2}-\d{2}-\d{2}\.json\.gz$/.test(name)) dates.push(name.slice(0, 10));
    }
    if (files.length < limit) return dates;
   }
  },
  async saveSnapshot(name, data) {
   await storage('POST', await compress(JSON.stringify(data)), false, name);
  },
  async data(name) {
   const response = await storage('GET', undefined, false, name);
   return response && (await decompress(Buffer.from(await response.arrayBuffer()))).toString('utf8');
  },
 };
}
