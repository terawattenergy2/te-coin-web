import assert from 'node:assert/strict';
import test from 'node:test';
import {completedProfitReport} from "../sales-site/profit-completed.mjs";
import {priceSigSales} from "../sales-site/profit-pricing.mjs";
import {buildCompletedSales, dashboardPaymentData, invoiceAccountingBasis} from '../server/completed-sales.mjs';
import {traceSaleDocuments} from '../server/sale-document-trace.mjs';

const document = (documentId, documentSerial, totalWithoutVat, extra = {}) => ({
  documentId, documentSerial, totalWithoutVat, grandTotal: totalWithoutVat, contactId: '1', publishedOn: '2026-01-01', items: [], ...extra,
});
function fixture(includeBalance, invoiceAmount = 80) {
  const quote = document('1', 'QT2026010001', 100, {items: [
    {name: 'Sigen Battery', total: 72}, {name: 'ANDSolar Optimizer', total: 48},
  ]});
  const deposit = document('2', 'INV2026010002', 20, {reference: quote.documentSerial});
  const balance = document('3', 'INV2026010003', invoiceAmount, {reference: quote.documentSerial});
  const billing = document('4', 'BL2026010004', 80, {reference: balance.documentSerial});
  const paid = {status: '5', statusString: 'paid'};
  const receipts = [document('5', 'RE2026010005', 20, {...paid, reference: deposit.documentSerial})];
  if (includeBalance) receipts.push(document('6', 'RE2026010006', 80,
    {...paid, reference: billing.documentSerial, publishedOn: '2026-02-01'}));
  const invoices = new Map([[deposit.documentId,deposit], [balance.documentId,balance]]);
  const trace = traceSaleDocuments([['3',[quote]], ['5',[billing]], ['7',invoices.values()], ['9',receipts]], {strictContact:true});
  return buildCompletedSales([quote], invoices, trace);
}

test('a shared quote allocates products but never couples payment status across invoices',()=>{
  const [paid,open]=fixture(false).jobs;
  assert.equal(paid.reason,'');
  assert.deepEqual(paid.lines.map(l=>l.cents),[1200,800]);
  assert.equal(open.remaining,8000);
  assert.equal(open.reason,'ไม่พบ RE ที่จับคู่ได้');
  const result=fixture(true);
  assert.deepEqual(result.jobs.map(j=>j.date),['2026-01-01','2026-02-01']);
  assert.deepEqual(result.jobs.map(j=>j.reason),['','']);
  assert.deepEqual(result.jobs[1].lines.map(l=>l.cents),[4800,3200]);
  assert.equal(result.jobs[1].billing.length,1);
  assert.deepEqual(result.products.map(p=>p.brand),['Sigenergy','AndSolar']);
  assert.equal(fixture(true,85).jobs[1].remaining,500);
});

test('dashboard counts received installments separately from the once-per-job total', () => {
  const combined = dashboardPaymentData({
    meta: {},
    products: [],
    receiptTotals: [['5', 'RE1', '2026-01-01', 'ฝ่ายขาย'], ['6', 'RE2', '2026-02-01', 'ฝ่ายขาย']],
    rows: [ ['5', 'RE1', '2026-01-01', '', '', '', '', '', '', 0, '', 200000, 200000],
      ['6', 'RE2', '2026-02-01', '', '', '', '', '', '', 0, '', 2000000, 2000000] ],
    completedSales: {
      products: [{key: 'x', name: 'Sigen Battery', brand: 'Sigenergy', category: 'Battery'}],
      jobs: [{id: '1', number: 'QT1', date: '2026-02-01', expected: 200000000,
        receipts: [{id: '6', date: '2026-02-01'}], lines: [{key: 'x', cents: 200000000}], reason: ''}],
    },
  });
  const total = rows => rows.reduce((sum, row) => sum + row[12], 0);
  assert.equal(total(combined.rows.filter(row => row[0].startsWith('qt:'))), 2000000);
  assert.equal(total(combined.rows.filter(row => !row[0].startsWith('qt:'))), 2200000);
});

test('invoice dashboard uses issuance dates and pre-deposit product prices', () => {
  const input = {
    products: [{key:'sig', name:'Sigen Battery', brand:'Sigenergy', category:'Battery'}],
    rows: [
      ['10','INV2025120010','2025-12-30','S','C','sig','Sigen Battery','Sigenergy','Battery',1,'pcs',100,80,'invoiceReceived',false],
      ['11','INV2025120011','2025-12-28','S','C','deposit','รับมัดจำ','เงินมัดจำสินค้า','มัดจำ',1,'',20,20,'invoiceReceived',false],
    ],
    invoiceAccounting: {'10':{net:100,gross:107}},
  };
  const snapshot = {
    products: [], rows: [['15','RE2026010015','2026-01-05']], receiptTotals: [],
    completedSales: {products:[], jobs:[{id:'1', number:'QT2025120001', reason:'', lines:[{key:'sig',cents:10000}],
      date:'2026-01-05', expected:10000, expectedGross:10700, receipts:[], invoices:[{id:'10'}, {id:'11'}]}]},
  };
  const data = dashboardPaymentData(snapshot,input);
  assert.deepEqual(data.rows.filter(row => String(row[0]).includes('inv:')).map(row => [row[0],row[2],row[12]]), [
    ['inv:10','2025-12-30',100], ['paid-inv:10','2025-12-30',100],
  ]);
  assert.equal(data.rows.find(row => row[0]==='qt:1')[2],'2026-01-05');
  assert.equal(new Map(data.completedGross).get('inv:10'),107);
});

test('invoice reporting retains discounts and counts only the billed portion for explicit installments', () => {
  const product = {total:100, vatRate:7};
  const invoice = {subTotal:100, totalAfterDiscount:90, totalWithoutVat:72, grandTotal:77.04, isVat:true, items:[product]};
  assert.deepEqual(invoiceAccountingBasis(invoice), {net:90,gross:96.30});
  assert.deepEqual(invoiceAccountingBasis({...invoice, referencedByMe:[{type:'3'}]}), {net:72,gross:77.04});
  assert.deepEqual(invoiceAccountingBasis({...invoice, referencedToMe:[{type:3}]}), {net:72,gross:77.04});
});

test('profit uses the full paid job and charges each product quantity once on either document source', () => {
  const products = [
    {key:'neo', name:'Neo', brand:'Sigenergy', category:'Controller'},
    {key:'mount', name:'Ground mount', brand:'Sigenergy', category:'Mount'},
  ];
  const receiptDate = '2026-02-10';
  const invoiceDate = '2026-01-15';
  const doc = (id, number, date) => ({id, number, date});
  const job = {
    id:'qt', reason:'', date:receiptDate, customer:'A',
    invoices:[doc('1','INV1','2026-01-01'), doc('2','INV2',invoiceDate)],
    receipts:[doc('3','RE1','2026-01-01'), doc('4','RE2',receiptDate)],
    lines:products.map(({key}, index) => ({key, cents:[10000000,1000000][index], quantity:1, rawCents:[10000000,1000000][index]})),
  };
  const lines = (id, number, date, fraction) => products.map(({key, name, brand, category}, index) => {
    const raw = [100000,10000][index];
    return [id,number,date,'Seller','A',key,name,brand,category,1,'pcs',raw,raw*fraction];
  });
  const data = {meta:{}, products, completedSales:{jobs:[job]}, rows:[
    ...lines('inv:1','INV1',job.invoices[0].date,0.2), ...lines('inv:2','INV2',invoiceDate,0.8),
    ...lines('3','RE1',job.receipts[0].date,0.2), ...lines('4','RE2',receiptDate,0.8),
  ]};
  for (const [source, date] of [['invoices',invoiceDate], ['receipts',receiptDate]]) {
    const report = completedProfitReport(data, source);
    const period = date.slice(0,7);
    assert.deepEqual(report.rows.map(row => [row[2],row[9],row[12]]), [[date,1,100000],[date,1,10000]]);
    const catalog = {version:'v', products:products.map((product, index) => ({
      model:product.name, sku:product.key, group:'Resi', cost:[85000,6000][index], prices:{C2:[[10000000,1000000][index]]},
    }))};
    const priced = priceSigSales(report, period, catalog, {dashboardRevenue:true, to:receiptDate});
    assert.equal(priced.sales, 11000000);
    assert.equal(priced.base, 9100000);
    assert.equal(priced.issues.filter(issue => issue.kind === 'B').length, 0);
    assert.equal(priceSigSales(report, period, catalog, {dashboardRevenue:true, to:'2026-01-31'}).sales, source === 'invoices' ? 11000000 : 0);
    const pending = {...data, completedSales:{jobs:[{...job, reason:'รอรับเงินให้ครบ'}]}};
    assert.equal(completedProfitReport(pending, source).rows.length, 0);
  }
});

import {resolveReceiptInvoices} from '../server/sales-review-sync.mjs';

test('one batch RE resolves two invoice serials without QT and counts each amount once',async()=>{
  const a=document('11','INV2026060221',266000,{grandTotal:284620,items:[{name:'A',total:266000}]});
  const b=document('12','INV2026060222',4320300,{grandTotal:4622721,items:[{name:'B',total:4320300}]});
  const bl=document('13','BL2026060126',4586300,{items:[a,b]});
  const re=document('14','RE2026060314',4907341,{grandTotal:4907341,vatableAmount:4586300,vatAmount:0,
    documentType:9,isBatchDocument:true,isVat:true,status:5,statusString:'paid',reference:bl.documentSerial,
    items:[a,b].map(doc=>({documentSerial:doc.documentSerial,documentPaymentAmount:doc.grandTotal}))});
  const invoices=new Map([['11',a]]);
  await resolveReceiptInvoices(async path=>{
    assert.match(path,/searchString=INV2026060222/);
    return {data:{list:[b]}};
  },[re],invoices);
  const run=()=>buildCompletedSales([],invoices,traceSaleDocuments([['7',invoices.values()],['5',[bl]],['9',[re]]],{strictContact:true}));
  const result=run();
  assert.deepEqual(result.jobs.map(j=>j.reason),['','']);
  assert.deepEqual(result.jobs.map(j=>j.received),[26600000,432030000]);
  const report=dashboardPaymentData({completedSales:result,products:[],rows:[],receiptTotals:[]},{rows:[],products:[]});
  for (const prefix of ['paid-inv:','qt:']) assert.equal(report.rows.filter(r=>r[0].startsWith(prefix)).reduce((s,r)=>s+r[12],0),4586300);
  for (const source of ['invoices','receipts']) assert.equal(completedProfitReport(report,source).rows.reduce((s,r)=>s+r[12],0),4586300);
  re.items[0].documentPaymentAmount=100;
  assert.ok(run().jobs.every(j=>j.reason));
});

test('pending QT with a different value supplies products only; partial REs accumulate per INV',()=>{
  const qt=document('1','QT2026061234',999,{statusString:'awaiting',items:[{name:'Sigen Battery',total:999}]});
  const inv=document('2','INV2026060001',100,{reference:qt.documentSerial});
  const receipts=[40,60].map((n,i)=>document(String(i+3),'RE202606000'+i,n,{status:5,statusString:'paid',reference:inv.documentSerial}));
  const trace=traceSaleDocuments([['3',[qt]],['7',[inv]],['9',receipts]],{strictContact:true});
  const result=buildCompletedSales([qt],new Map([['2',inv]]),trace);
  assert.equal(result.jobs[0].reason,'');
  assert.equal(result.jobs[0].lines[0].cents,10000);
  assert.equal(result.products[0].brand,'Sigenergy');
});

test('BL-only link settles both invoices without QT and rejects a different customer',()=>{
  const inv=[document('1','INV2026060001',40),document('2','INV2026060002',60)];
  const bl=document('3','BL2026060001',100,{reference:'INV2026060001 INV2026060002'});
  const receipt=document('4','RE2026060001',100,{status:5,statusString:'paid',reference:bl.documentSerial});
  const run=()=>buildCompletedSales([],new Map(inv.map(d=>[d.documentId,d])),
    traceSaleDocuments([['5',[bl]],['7',inv],['9',[receipt]]],{strictContact:true})).jobs;
  assert.deepEqual(run().map(j=>j.received),[4000,6000]);
  assert.ok(run().every(j=>!j.reason));
  receipt.contactId='2';
  assert.ok(run().every(j=>j.reason && !j.receipts.length));
});

test('duplicate or missing serial in a batch cannot settle an invoice',()=>{
  const inv=document('1','INV2026060001',100);
  const re=document('2','RE2026060001',100,{status:5,statusString:'paid',
    items:[{documentSerial:inv.documentSerial},{documentSerial:'INV2026069999'}]});
  const run=()=>buildCompletedSales([],new Map([['1',inv]]),
    traceSaleDocuments([['7',[inv]],['9',[re]]],{strictContact:true})).jobs[0];
  assert.ok(run().reason);
  re.items[1].documentSerial=inv.documentSerial;
  assert.ok(run().reason);
});

test('Base Cost uses the full paid pre-VAT amount of an explicit deposit and balance once', () => {
  const model = 'Sigen Neo 6.0 SP';
  const item = {name:model, quantity:1, total:30400};
  const quote = document('1', 'QT2026010001', 30400, {items:[item]});
  const link = type => ({referenceDocumentType:'3', referenceId:'1', type});
  const deposit = document('2', 'INV2026010002', 6080, {referencedByMe:[link(13)], reference:'QT2026010001'});
  const balance = document('3', 'INV2026010003', 24320, {
    items:[item], totalAfterDiscount:30400, referencedByMe:[link(15)], reference:'QT2026010001',
  });
  const invoiceMap = new Map([['2',deposit], ['3',balance]]);
  const paid = {status:'5', statusString:'paid'};
  const first = document('4', 'RE2026010004', 6080, {...paid, reference:'INV2026010002'});
  const last = document('5', 'RE2026010005', 24320, {...paid, reference:'INV2026010003', publishedOn:'2026-01-02'});
  const report = receipts => buildCompletedSales([quote], invoiceMap, traceSaleDocuments([
    ['3',[quote]], ['7',invoiceMap.values()], ['9',receipts],
  ], {strictContact:true}));
  assert.equal(report([last]).jobs.find(job => job.id === '3').costDepositReceipts, undefined);
  const completed = report([first,last]);
  const dataset = dashboardPaymentData({meta:{}, products:[], completedSales:completed, rows:[], receiptTotals:[]});
  const profit = completedProfitReport(dataset, 'receipts');
  const catalog = {version:'v', products:[{model, sku:'neo', group:'Neo & Micro', cost:27974.57, prices:{B1:[3040000]}}]};
  const rules = [{effectiveFrom:'2026-01-01', rates:{'Neo & Micro':{B1:100}}}];
  const priced = priceSigSales(profit, '2026-01', catalog, {dashboardRevenue:true, rules});
  const closing = priced.commissionItems.find(row => row.number === 'RE2026010005');
  assert.equal(closing.costBasis, 3040000);
  assert.equal(closing.baseNeedsReview, false);
  assert.equal(closing.basis, 3040000);
  assert.equal(closing.commissionCents, 30400);
  assert.equal(priced.commissionItems.find(row => row.number === 'RE2026010004').commissionCents, 0);
  assert.equal(priced.commission, 30400);
  assert.deepEqual(profit.dashboardRows.map(row => [row[0], row[2], row[12]]), [['qt:3', '2026-01-02', 30400]]);
  assert.equal(priced.base, 2797457);
  assert.equal(priced.sales, 3040000);
});

test('a fully paid deposit INV stays in payment review with older and new snapshots', () => {
  const quote = document('1', 'QT2026110255', 44000, {
    items:[{name:'SigenStor Neo 10.0 TP', total:44000, quantity:1}],
  });
  const invoice = document('2', 'INV2026120218', 8800, {
    reference:quote.documentSerial, items:[{name:'รับมัดจำ', total:8800}],
  });
  const receipt = document('3', 'RE2026120160', 8800, {
    reference:invoice.documentSerial, status:'5', statusString:'paid',
  });
  const invoices = new Map([['2', invoice]]);
  const trace = traceSaleDocuments([['3',[quote]], ['7',invoices.values()], ['9',[receipt]]], {strictContact:true});
  const completed = buildCompletedSales([quote], invoices, trace);
  assert.match(completed.jobs[0].reason, /รอจับคู่มัดจำ/);
  const deposit = ['3',receipt.documentSerial,'2026-12-25','','','','SigenStor Neo 10.0 TP','Sigenergy','',0,'',8800,8800,null,false];
  deposit[17] = 'รับมัดจำ · QT2026110255';
  deposit[21] = 'เงินมัดจำ';
  for (const reason of [completed.jobs[0].reason, '']) {
    const data = dashboardPaymentData({meta:{}, products:[], rows:[deposit], receiptTotals:[],
      completedSales:{...completed, jobs:[{...completed.jobs[0], reason}]}});
    assert.deepEqual(data.heldInstallmentReceiptIds, ['3']);
    assert.match(data.completedSales.jobs[0].reason, /รอจับคู่มัดจำ/);
    assert.equal(completedProfitReport(data, 'receipts').dashboardRows.length, 0);
    assert.equal(completedProfitReport(data, 'receipts').rows.length, 0);
  }
});
