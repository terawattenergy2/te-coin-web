import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const derive = promisify(scrypt);
const validPassword = value => typeof value === 'string' && value.length >= 12 && value.length <= 128;

export function createPayrollAccess(storage, ownerEmail) {
  const name = 'profit-payroll-access';
  const attempts = new Map();
  const load = async () => {
    const raw = await storage.data(name);
    return raw ? JSON.parse(raw) : null;
  };
  const canManage = (user, record) => record ? user.id === record.owner :
    Boolean(user.email_confirmed_at && user.email?.toLowerCase() === ownerEmail);
  return {
    async status(user) {
      const record = await load();
      return {configured:Boolean(record), canManage:canManage(user, record)};
    },
    async change(user, password) {
      const record = await load();
      if (!canManage(user, record)) return 403;
      if (!validPassword(password)) return 400;
      const salt = randomBytes(16);
      const hash = await derive(password, salt, 64);
      await storage.saveSnapshot(name, {owner:user.id, salt:salt.toString('hex'), hash:hash.toString('hex')});
      return 200;
    },
    async unlock(user, password) {
      const record = await load();
      if (!record) return 409;
      if (!validPassword(password)) return 403;
      const now = Date.now();
      for (const [id, value] of attempts) if (value.until <= now) attempts.delete(id);
      const attempt = attempts.get(user.id) ?? {count:0, until:now + 600000};
      attempts.set(user.id, attempt);
      if (++attempt.count > 5) return 429;
      const expected = Buffer.from(record.hash, 'hex');
      const candidate = await derive(password, Buffer.from(record.salt, 'hex'), 64);
      if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) return 403;
      attempts.delete(user.id);
      return 200;
    },
  };
}

export function summarizePayrollByDate(rows) {
  const days = new Map();
  const add = (a, b) => Number.isSafeInteger(a) && Number.isSafeInteger(b) ? a + b : null;
  for (const row of rows) {
    const day = days.get(row.date) ?? {date:row.date, cents:0, allocations:new Map()};
    day.cents = add(day.cents, row.cents);
    if (row.dateSource === 'document') day.dateSource = 'document';
    for (const part of row.allocations ?? []) {
      const current = day.allocations.has(part.sellerId) ? day.allocations.get(part.sellerId) : 0;
      day.allocations.set(part.sellerId, add(current, part.cents));
    }
    days.set(row.date, day);
  }
  return [...days.values()].map(day => ({
    ...day, allocations:[...day.allocations].map(([sellerId, cents]) => ({sellerId, cents})),
  }));
}
