export const heading = 'แบบฟอร์มเบิกเงินสดย่อย หรือขออนุมัติซื้อสินค้าและบริการ';
export const company = 'บริษัท เทระวัตต์ เอเนอร์จี จำกัด (สำนักงานใหญ่)';
export const address = '9/1 ถนนเสรีไทย แขวงรามอินทรา เขตคันนายาว กรุงเทพมหานคร 10230';
export const department = 'BU SIGENERGY';
export const notes = [
  'กรณีเพื่อใช้ชำระค่าสินค้าและบริการ ควรแจ้งหัวหน้างานในขั้นต้น',
  'กรณีใช้สำหรับค่าที่พัก และค่าเดินทาง ควรแจ้งขออนุมัติเดินทางก่อนดำเนินการ',
  'ควรส่งแผนการเดินทางและการขออนุมัติซื้อให้หัวหน้างานทราบล่วงหน้า',
];
export const roles = ['ผู้ขอเบิก','ผู้ตรวจสอบ','ผู้อนุมัติ'];
export const evidence = ['ใบเสนอราคา','สลิปโอนเงิน','ใบเสร็จ / ใบกำกับภาษี','บิลเงินสด'];
export const titles = [
  'HEAD OF ENGINEERING & INVERTER BUSINESS','TECHNICAL ENGINEERING MANAGER',
  'BRANDING & MARKETING SPECIALIST','PROJECT & BUSINESS DEVELOPMENT MANAGER',
  'TECHNICAL SOLUTION & SERVICE ENGINEER','TECHNICAL SUPPORT ENGINEER',
  'CREATIVE SOLUTIONS SPECIALIST','BU OPERATIONS & ADMINISTRATIVE EXECUTIVE',
  'SALE & BUSINESS DEVELOPMENT','Head of Inverter BU','กรรมการผู้จัดการ',
];
export const columns = ['ลำดับ','วันที่จ่าย','รายการเบิก',...evidence,'หมายเหตุ','จำนวนเงิน'];
export const limits = {name:100,position:100,date:10,budget:150,requester:100,requesterTitle:100,reviewer:100,reviewerTitle:100,approver:100,approverTitle:100};
export const lineLimits = {no:4,date:10,description:100,quote:14,slip:14,tax:14,bill:14,note:40};
export const totalCents = lines => lines.reduce((sum,line)=>sum+(line.cents ?? 0),0);
export const money = cents => (cents/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export function thaiDate(date) {
  if (!date) return '';
  const [y,m,d]=date.split('-');
  return d+'/'+m+'/'+(Number(y)+543);
}
function fields(input, lengths) {
  const out={};
  for (const [key,max] of Object.entries(lengths)) {
    const value=input?.[key] ?? '';
    if (typeof value!=='string' || value.length>max) return null;
    if (key==='date' && value && (!/^20\d\d-\d\d-\d\d$/.test(value) || value<'2026-01-01' ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value)) return null;
    if (value.trim()) out[key]=value.trim();
  }
  return out;
}
export function parseClaim(input, expected) {
  const form=fields(input,limits);
  if (!form || !Array.isArray(input?.lines) || !input.lines.length || input.lines.length>11) return null;
  form.lines=[];
  for (const row of input.lines) {
    if (!row || typeof row!=='object' || Array.isArray(row)) return null;
    const line=fields(row,lineLimits);
    if (!line) return null;
    if (row.cents!=null) {
      if (!Number.isSafeInteger(row.cents) || row.cents<0 || row.cents>1e10) return null;
      line.cents=row.cents;
    }
    form.lines.push(line);
  }
  return totalCents(form.lines)===expected && expected<=1e10 ? form : null;
}
