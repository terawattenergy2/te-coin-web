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
test('fuel uses round trip distance and tolls on every line, including toll-only trips',()=>{
  const form={type:'fuel',month:'2026-11',plate:'กข 1234',vehicle:'รถตัวอย่าง',lines:[
    {out:242,back:245,rate:5.5,toll:0},{out:216,back:216,rate:5.5,toll:40},{toll:20}]};
  const parsed=parseClaim(form,511450);
  assert.deepEqual(parsed.lines.map(r=>r.cents),[267850,241600,2000]);
  assert.equal(save([{...item,claimForm:parsed,cents:511450}]).bu,511450);
  assert.equal(parseClaim({...form,month:'2025-12'},511450),null);
  assert.equal(parseClaim(form,500000),null);
  assert.equal(parseClaim({...form,lines:[{out:10}]},0),null);
});
test('purchase and cash form types survive saving and unsupported types fail',()=>{
  for (const type of ['purchase','cash']) assert.equal(parseClaim({...claimForm,type},620000).type,type);
  assert.equal(parseClaim({...claimForm,type:'invalid'},620000),null);
});

import {mergeExpenseClaim} from '../server/profit-inputs.mjs';
test('single claim replaces only its original row, preserving unrelated monthly data',()=>{
  const initial={month:'2027-01',updatedAt:'v1',bu:246,expenseItems:[{category:'BU',description:'fuel',cents:123},{category:'BU',description:'food',cents:123}],base:777};
  const change={index:0,revision:'v1',item};
  const next=mergeExpenseClaim(initial,initial.month,change);
  assert.equal(next.bu,620123);
  assert.equal(next.base,777);
  assert.equal(next.expenseItems[1].description,'food');
  assert.equal(initial.bu,246);
  assert.equal(mergeExpenseClaim(initial,initial.month,{...change,revision:'old'}),null);
  assert.equal(mergeExpenseClaim(null,initial.month,{index:-1,revision:null,item}).bu,620000);
});

import {breakdown} from '../sales-site/claim-data.mjs';
test('purchase fees, discount, withholding and VAT survive CRM validation',()=>{
  const doc={type:'purchase',lines:[{cents:4200000}],pricing:{fee:10,withholding:0,vat:7,discount:0}};
  assert.equal(breakdown(doc).net,4943400);
  assert.deepEqual(save([{...item,cents:4943400,claimForm:doc}]).expenseItems[0].claimForm,doc);
  doc.pricing.withholding=1;
  assert.equal(breakdown(doc).net,4897200);
  assert.equal(parseClaim(doc,4943400),null);
  doc.pricing.discount=20000;
  assert.equal(breakdown(doc).net,4876000);
  for (const fee of [-1,101,0.001,'3']) assert.equal(parseClaim({...doc,pricing:{fee}},4200000),null);
});
test('individual rates override document rates including explicit zero',()=>{
  const doc={type:'purchase',lines:[{cents:10000},{cents:10000,rates:{fee:0,vat:0,withholding:3}}],pricing:{fee:10,vat:7,discount:0}};
  assert.deepEqual(parseClaim(doc,21470),doc);
  assert.equal(parseClaim({...doc,type:'cash'},21470),null);
});

test('PR computes quantity times price, keeps the workbook gross total and rejects changed amounts',()=>{
  const doc={type:'pr',number:'SIG20260053',vendor:'Sample',date:'2026-12-17',pricing:{fee:10,vat:7,withholding:1,discount:0},
    lines:[[30,850],[1,5000],[1,8000],[1,3500]].map(([qty,price])=>({qty,price,cents:qty*price*100,unit:'ชุด',description:'A\nB'}))};
  const totals=breakdown(doc);
  assert.equal(totals.net,4943400);
  assert.equal(totals.withholding,46200);
  const record=mergeExpenseClaim(null,'2026-12',{index:-1,revision:null,item:{...item,claimForm:doc,cents:totals.net}});
  assert.deepEqual(record.expenseItems[0].claimForm,doc);
  assert.equal(parseClaim({...doc,lines:[...doc.lines,{}]},totals.net),null);
  doc.lines[0].qty=31;
  assert.equal(parseClaim(doc,totals.net),null);
});
