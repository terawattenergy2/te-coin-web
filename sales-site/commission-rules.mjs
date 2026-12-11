export const commissionGroups = ['Resi', 'Neo & Micro', 'C&I Utility'];
export const commissionLevels = ['C1', 'C2', 'B1', 'A1', 'A2'];
export const defaultCommissionRule = {
  effectiveFrom: '2026-10-01',
  specialFrom: '2026-10-01',
  specialTo: '2026-12-31',
  rates: {
    Resi: {C1: 60, C2: 85, B1: 120, A1: 150, A2: 150},
    'Neo & Micro': {C1: 40, C2: 70, B1: 100, A1: 120, A2: 150},
    'C&I Utility': {C1: 70, C2: 120, B1: 150, A1: 200, A2: 200},
  },
  special: {Resi: {C2: 50, B1: 100, A1: 100, A2: 100}},
};

export function commissionRuleForDate(date, rules) {
  let active = date >= defaultCommissionRule.effectiveFrom ? defaultCommissionRule : null;
  for (const rule of rules) {
    if (rule.effectiveFrom <= date && (!active || rule.effectiveFrom >= active.effectiveFrom)) active = rule;
  }
  return active;
}

export function commissionRate(rule, group, level, date) {
  const override = rule.special?.[group]?.[level];
  const special = override != null && rule.specialFrom && date >= rule.specialFrom && date <= rule.specialTo;
  return {rate: special ? override : rule.rates[group]?.[level], special: Boolean(special)};
}

export function parseCommissionRule(input) {
  const date = value => typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const rate = value => Number.isInteger(value) && value >= 0 && value <= 10000;
  if (!date(input?.effectiveFrom)) return null;
  const {effectiveFrom, specialFrom, specialTo} = input;
  if ((specialFrom || specialTo) && (!date(specialFrom) || !date(specialTo) || specialFrom > specialTo ||
    specialFrom < effectiveFrom)) return null;
  const rates = {};
  const special = {};
  for (const group of commissionGroups) {
    rates[group] = {};
    special[group] = {};
    for (const level of commissionLevels) {
      const regularRate = input.rates?.[group]?.[level];
      const specialRate = input.special?.[group]?.[level];
      if (!rate(regularRate) || specialRate != null && (!rate(specialRate) || !specialFrom)) return null;
      rates[group][level] = regularRate;
      if (specialRate != null) special[group][level] = specialRate;
    }
  }
  return {effectiveFrom, specialFrom: specialFrom || '', specialTo: specialTo || '', rates, special};
}
