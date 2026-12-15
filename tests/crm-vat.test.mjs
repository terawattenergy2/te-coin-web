import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {flowDocumentTotal} from '../server/sales-review-data.mjs';
const code = readFileSync(new URL('../server/sales-review-dashboard.js', import.meta.url),'utf8');
function dashboard(R, receiptTotals) {
  const group = code.slice(code.indexOf('  function groupReceiptRows'),code.indexOf('  const rankHeaders'));
  const gross = code.slice(code.indexOf('  function grossSales'),code.indexOf('  function comparisonMetrics'));
  return Function('R','DATA', 'let grossDocuments,grossLines; const cents=x=>Math.round(x*100), value=r=>r[12];'+group+gross+'return grossSales')(R,{receiptTotals});
}
test('FlowAccount discount and explicit VAT settings',()=>{
  const doc = {totalWithoutVat:248391,isVat:true,vatAmount:17387.37,grandTotal:265778.37};
  assert.equal(flowDocumentTotal(doc),265778.37);
  assert.equal(flowDocumentTotal({...doc,grandTotal:null}),265778.37);
  for (const flag of [false,'false',0,'0']) assert.equal(flowDocumentTotal({...doc,isVat:flag,grandTotal:null,vatAmount:null}),248391);
  assert.equal(flowDocumentTotal({totalWithoutVat:100}),null);
});
test('complete documents count once, with missing allocations and excluded lines',()=>{
  const lines = [[1],[1],[2],[3]];
  lines[3][14]=true;
  const docs = [[1],[2]];
  docs[0][14]=265778.37; docs[1][14]=248391;
  const gross=dashboard(lines,docs);
  assert.equal(gross(lines),514169.37);
  assert.equal(gross(lines.slice(0,2)),265778.37);
  assert.equal(gross([lines[0]]),null);
  assert.equal(dashboard(lines,[])(lines),null);
});
test('product filters split document total to the satang',()=>{
  const lines=[[1],[1],[1]], docs=[[1]];
  lines.forEach(r=>r[12]=1); docs[0][14]=3.2;
  const gross=dashboard(lines,docs);
  assert.deepEqual(lines.map(r=>gross([r])),[1.07,1.06,1.07]);
});
