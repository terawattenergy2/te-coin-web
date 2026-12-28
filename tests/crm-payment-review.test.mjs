import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentIssue, unmatchedPayments} from '../server/payment-review.mjs';

const row = (id, number, amount, link) => [id,number,'2026-01-01','Seller','Company',null,false,amount,[],[],link?[['7',link]]:[]];
test('linked jobs stay out of the standalone queue, including held jobs',()=>{
  const docs=[{invoices:[{id:'1'}],receipts:[{id:'2'}],reason:'partial'}];
  assert.deepEqual(unmatchedPayments(docs,[row('1','INV1',100)],[row('2','RE2',50)]),[]);
});
test('INV with a partial payment is listed once, and orphan documents are retained',()=>{
  const cases=unmatchedPayments([], [row('1','INV1',100),row('3','INV3',10)], [row('2','RE2',50,'1'),row('4','RE4',5)]);
  assert.deepEqual(cases.map(item=>item.id),['inv:1','inv:3','re:4']);
  assert.equal(cases[0].remaining,5000);
  assert.equal(cases[0].receipts[0].number,'RE2');
  assert.equal(cases[1].received,null);
  assert.equal(cases[2].billed,null);
});
test('payment issue has a separate key and never changes payment fields',()=>{
  const input={id:'qt:111',number:'QT001',date:'2027-01-01',problem:'other',details:'  test ',received:100};
  const entry=paymentIssue(input,'admin');
  assert.equal(entry.details,'test');
  assert.equal(entry.key,'H:qt:111');
  assert.equal(entry.received,undefined);
  assert.equal(entry.category,'payment');
  const categorized = paymentIssue({...input,title:'  ยกเลิกมัดจำ  ',category:'credit-note'},'admin');
  assert.equal(categorized.key,entry.key);
  assert.equal(categorized.title,'ยกเลิกมัดจำ');
  assert.equal(categorized.category,'credit-note');
  assert.equal(paymentIssue({...input,problem:'resolved'},'admin').key,entry.key);
  for (const invalid of [{details:' '},{id:'../1'},{date:'2025-01-01'},{problem:'paid'},{category:'invalid'},{title:'x'.repeat(121)}])
    assert.equal(paymentIssue({...input,...invalid},'admin'),null);
});
test('fully matched INV and RE without QT leave neither invoice nor receipts in review',()=>{
  const inv=[row('1','INV1',100)];
  assert.deepEqual(unmatchedPayments([],inv,[row('2','RE2',100,'1')]),[]);
  assert.deepEqual(unmatchedPayments([],inv,[row('2','RE2',30,'1'),row('3','RE3',70,'1')]),[]);
  assert.deepEqual(unmatchedPayments([],inv,[row('2','RE2',101,'1')]).map(x=>x.id),['inv:1']);
});
