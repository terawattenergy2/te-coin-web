import test from 'node:test';
import assert from 'node:assert/strict';
import {readProfitExpenses} from '../server/profit-sources.mjs';

test('expense API recognizes payroll account names and BU SIG wages without counting them as G as well', async () => {
  const list = [
    {
      documentId:55161664, documentSerial:'EXP2026050194', publishedOn:'2026-05-30T00:00:00',
      contactName:'นาย ชวนันท์ ทองผา', projectName:'sig', statusString:'paidByPaymentSlip',
      items:[{description:'ค่าจ้างดูแล Bu', total:'20000', nameLocal:'เงินเดือน/ค่าจ้าง'}],
    },
    {
      documentId:2, documentSerial:'EXP2', publishedOn:'2026-05-31', projectName:'ค่าจ้าง -ฺBU SIG',
      statusString:'paid', payments:{paymentDate:'2026-06-02',collected:24000},
      items:[{description:'ค่าจ้าง - ประจำเดือน',total:23000},{description:'ค่าวัสดุ',total:1000}],
    },
    {documentId:3,statusString:'awaiting',publishedOn:'2026-05-30',items:[{nameLocal:'เงินเดือน',total:20000}]},
  ];
  const result = await readProfitExpenses(async path => {
    assert.equal(path, 'expenses?currentPage=1&pageSize=200');
    return {data:{list,totalDocument:list.length}};
  });
  assert.deepEqual(result.months['2026-05'].salary.map(({number,cents,dateSource}) => [number,cents,dateSource]),
    [['EXP2026050194',2000000,'document']]);
  assert.equal(result.months['2026-06'].salary[0].cents,2300000);
  assert.equal(result.months['2026-06'].expenses[0].cents,100000);
  assert.deepEqual(result.months['2026-05'].expenses,[]);
});

test('only the verified payroll owner can set or rotate the password', async () => {
  const {createPayrollAccess, summarizePayrollByDate} = await import('../server/payroll-access.mjs');
  let saved;
  const storage = {data: async () => saved && JSON.stringify(saved), saveSnapshot: async (_, value) => { saved = value; }};
  const access = createPayrollAccess(storage, 'owner@example.com');
  const owner = {id:'owner',email:'owner@example.com',email_confirmed_at:'2026-01-01'};
  const admin = {id:'admin',email:'other@example.com',email_confirmed_at:'2026-01-01'};
  assert.equal(await access.unlock(admin, 'valid payroll password'), 409);
  assert.equal(await access.change(admin, 'valid payroll password'), 403);
  assert.equal(await access.change(owner, 'valid payroll password'), 200);
  assert.equal(await access.change({...owner,id:'other'}, 'replacement password'), 403);
  assert.equal(await access.unlock(admin, 'incorrect password'), 403);
  assert.equal(await access.unlock(admin, 'valid payroll password'), 200);
  assert.equal(await access.change(owner, 'replacement password'), 200);
  assert.equal(await access.unlock(admin, 'valid payroll password'), 403);
  assert.equal(await access.unlock(admin, 'replacement password'), 200);
  assert.ok(!JSON.stringify(saved).includes('replacement password'));
  assert.deepEqual(summarizePayrollByDate([
    {number:'EXP1',date:'2026-12-01',cents:100,allocations:[{sellerId:'s',cents:100}]},
    {number:'EXP2',date:'2026-12-01',cents:200,allocations:[{sellerId:'s',cents:200}]},
  ]), [{date:'2026-12-01',cents:300,allocations:[{sellerId:'s',cents:300}]}]);
});

test('payroll project names recover recipient and evidence for generic single-line expenses', async () => {
  const list = [
    {documentId:10, documentSerial:'EXP10', publishedOn:'2026-12-03', statusString:'paid',
      contactName:'นาย ชวนันท์ ทองผา', projectName:'ค่าจ้าง -ฺBU SIG',
      items:[{description:'ประจำเดือนธันวาคม', total:30000}]},
    {documentId:11, documentSerial:'EXP11', publishedOn:'2026-12-03', statusString:'paid',
      projectName:'BU SIG', payments:{paymentDate:'2026-12-03'},
      items:[{description:'ซื้อวัสดุ', total:400}]},
  ];
  const report = await readProfitExpenses(async () => ({data:{list, totalDocument:list.length}}));
  const {salary, expenses} = report.months['2026-12'];
  assert.deepEqual(salary[0].recipients, ['ชวนันท์ ทองผา']);
  assert.equal(salary[0].allocations[0].sellerId, 'chawanun');
  assert.equal(salary[0].cents, 3000000);
  assert.equal(expenses[0].number, 'EXP11');
  assert.deepEqual(report.payrollAudit['2026-12'][0].evidence, ['โครงการ: ค่าจ้าง -ฺBU SIG']);
});

test('payroll credit on expense API lines identifies the recipient and keeps unpaid documents in review', async () => {
  const expense = {
    publishedOn:'2026-12-18', contactName:'นาย ชวนันท์ ทองผา',
    items:[{creditCode:'21951.01', total:20000}],
  };
  const list = [
    {...expense, documentId:1, documentSerial:'EXP1', statusString:'paid'},
    {...expense, documentId:2, documentSerial:'EXP2', statusString:'awaiting'},
  ];
  const report = await readProfitExpenses(async () => ({data:{list, totalDocument:list.length}}));
  assert.equal(report.months['2026-12'].salary.length, 1);
  assert.deepEqual(report.months['2026-12'].salary[0].allocations,
    [{sellerId:'chawanun', recipient:'ชวนันท์ ทองผา', cents:2000000}]);
  assert.equal(report.payrollAudit['2026-12'][1].matched, false);
});

test('monthly wages for a roster member are found on general service accounts', async () => {
  const employee = 'นางสาวฐิตวันต์ อุทยานานนท์';
  const monthly = {debitCode:'53119', creditCode:'21399', description:'ค่าจ้าง - เดือน กันยายน 2569', total:30000};
  const reimbursement = {...monthly, description:'ค่าเลี้ยงลูกค้า', total:1000};
  const list = [
    {documentId:145, documentSerial:'EXP2026090145', contactName:employee, statusString:'paid',
      publishedOn:'2026-09-29', items:[monthly, reimbursement]},
    {documentId:146, documentSerial:'EXP2026090146', contactName:'บริษัทผู้ให้บริการ', statusString:'paid',
      publishedOn:'2026-09-29', items:[monthly]},
  ];
  const report = await readProfitExpenses(async () => ({data:{list, totalDocument:list.length}}));
  const [salary] = report.months['2026-09'].salary;
  assert.equal(report.months['2026-09'].salary.length, 1);
  assert.equal(salary.number, 'EXP2026090145');
  assert.equal(salary.cents, 3000000);
  assert.deepEqual(salary.recipients, ['ฐิตวันต์ อุทยานานนท์']);
  assert.equal(report.payrollAudit['2026-09'][1].matched, false);
});

test('F includes matching FlowAccount lines by document date and excludes them from paid G', async () => {
  const shipping = {nameLocal:'ค่าขนส่งสินค้า/ลอจิสติกส์', description:'เคลียตู้ BU SIG -IV26090235', total:'12800'};
  const tax = {nameLocal:'ภาษีและทะเบียน', description:'ภาษี BU SIG', total:'300'};
  const list = [
    {documentId:1, documentSerial:'EXP2026120023', publishedOn:'2026-12-01', statusString:'awaiting',
      projectName:'ค่าเคลียตู้ BU SIG (IV26090235)', totalAfterDiscount:'12800', grandTotal:'13696', items:[shipping]},
    {documentId:2, documentSerial:'EXP2', publishedOn:'2026-11-30', statusString:'paid',
      projectName:'BU SIG', totalAfterDiscount:'360', payments:{paymentDate:'2026-12-01', collected:'380'},
      items:[tax,{nameLocal:shipping.nameLocal, description:'จัดส่งภายในประเทศ', total:'100'}]},
    {documentId:3, documentSerial:'EXP3', publishedOn:'2026-12-01', statusString:'cancelled', items:[shipping]},
    {documentId:4, documentSerial:'EXP4', publishedOn:'2026-12-01', statusString:'awaiting',
      items:[{...tax, nameLocal:shipping.nameLocal}]},
  ];
  const {months} = await readProfitExpenses(async () => ({data:{list, totalDocument:list.length}}), {includePayroll:false});
  assert.deepEqual(months['2026-12'].importExpenses.map(({number, group, cents}) => [number, group, cents]),
    [['EXP2026120023', 'เคลียตู้ BU SIG', 1280000]]);
  assert.equal(months['2026-11'].importExpenses[0].cents, 27000);
  assert.deepEqual(months['2026-12'].expenses.map(({number, cents}) => [number,cents]), [['EXP2',10000]]);
});
