import test from 'node:test';
import assert from 'node:assert/strict';
import {parseProfitInputs} from '../server/profit-inputs.mjs';
import {parseClaim,thaiDate,totalCents} from '../sales-site/claim-data.mjs';
const lines=[{description:'ค่าที่พัก',cents:150000},{description:'ค่าเช่ารถ',cents:270000},{description:'ค่าน้ำมัน',cents:200000}];
const claimForm={name:'ชื่อใหม่',position:'ตำแหน่งใหม่',date:'2027-01-01',lines};
const item={category:'งบ Marketing',description:'ค่าทริป',cents:620000,claimForm};
const save=expenseItems=>parseProfitInputs({month:'2027-01',expenseNumbers:null,expenseItems});
test('claim lines sum in satang, round trip and count once in the monthly total',()=>{
  assert.equal(totalCents(lines),620000);
  assert.equal(thaiDate('2026-12-15'),'15/12/2569');
  const saved=save([item]);
  assert.equal(saved.bu,620000);
  assert.deepEqual(saved.expenseItems[0].claimForm,claimForm);
  assert.equal(save([{...item,cents:619999}]),null);
});
test('legacy expenses survive and fixed fields cannot be replaced',()=>{
  const legacy={category:'ค่าใช้จ่าย BU Sig',description:'ค่าน้ำมัน',cents:123,claimant:'ทดสอบ'};
  assert.deepEqual(save([legacy]).expenseItems[0],legacy);
  assert.equal(parseClaim({...claimForm,department:'Other'},620000).department,undefined);
});
test('reject invalid dates, invalid amounts and oversized forms',()=>{
  for (const change of [{date:'2025-12-31'},{date:'2027-02-29'},{lines:Array(12).fill({})},{lines:[{cents:-1}]},{lines:[{cents:1.2}]}])
    assert.equal(parseClaim({...claimForm,...change},620000),null);
});
