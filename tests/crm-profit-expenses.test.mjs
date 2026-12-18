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
