export const heading = 'แบบฟอร์มเบิกเงินสดย่อย หรือขออนุมัติซื้อสินค้าและบริการ';
export const company = 'บริษัท เทระวัตต์ เอนเนอร์จี จำกัด (สำนักงานใหญ่)';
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
  if (input?.type!=null && !Object.hasOwn(claimTypes,input.type)) return null;
  const fuel=input?.type==='fuel',pr=input?.type==='pr';
  if (pr && !input.pricing) return null;
  const form=fields(input,fuel?{...limits,month:7,vehicle:60,plate:30}:pr?prLimits:limits);
  if (!form || !Array.isArray(input?.lines) || !input.lines.length || input.lines.length>(fuel?24:pr?4:11)) return null;
  if (input.type) form.type=input.type;
  if (fuel && (!/^20\d\d-(0[1-9]|1[0-2])$/.test(form.month) || form.month<'2026-01')) return null;
  form.lines=[];
  for (const row of input.lines) {
    if (!row || typeof row!=='object' || Array.isArray(row)) return null;
    const line=fields(row,fuel?fuelFields:pr?prFields:lineLimits);
    if (!line) return null;
    if (fuel) {
      for (const [key,max] of Object.entries(fuelNumbers)) {
        const value=row[key];
        if (value==null) continue;
        if (!Number.isFinite(value) || value<0 || value>max || Math.round(value*100)/100!==value) return null;
        line[key]=value;
      }
      if ((line.out || line.back) && line.rate==null) return null;
      const cents=fuelTotal(line);
      if (cents!=null) line.cents=cents;
    } else if (pr) {
      if (row.qty!=null || row.price!=null || row.cents!=null) {
        if (![row.qty,row.price].every(n=>Number.isFinite(n)&&n>=0&&n<=1e8&&Math.round(n*100)/100===n)) return null;
        line.qty=row.qty;
        line.price=row.price;
        line.cents=prAmount(row);
        if (line.cents>1e10 || row.cents!==line.cents) return null;
      }
    } else if (row.cents!=null) {
      if (!Number.isSafeInteger(row.cents) || row.cents<0 || row.cents>1e10) return null;
      line.cents=row.cents;
    }
    if (row.rates!=null) {
      if (!input.pricing || row.cents==null || !(line.rates=parseRates(row.rates))) return null;
    }
    form.lines.push(line);
  }
  if (input.pricing!=null) {
    if ((!pr && input.type!=='purchase') || !(form.pricing=parseRates(input.pricing))) return null;
    const discount=input.pricing.discount??0;
    if (!Number.isSafeInteger(discount)||discount<0||discount>1e10) return null;
    form.pricing.discount=discount;
  }
  const {base,net}=breakdown(form);
  return base>=0 && net===expected && expected<=1e10 ? form : null;
}

export const claimTypes = {
  pr:'ใบขอซื้อ PR / สินค้าและอุปกรณ์',
  purchase:'แบบขอซื้อเดิม',
  fuel:'ค่าน้ำมัน / ค่าทางด่วน',
  cash:'เงินสดย่อย / ที่พัก / ค่าใช้จ่ายทริป',
};
export function template(type) {
  if (type==='pr') return {heading:'ใบขอซื้อ • Purchase Requisition',address:'9/1 ถนนเสรีไทย แขวงรามอินทรา เขตคันนายาว กรุงเทพมหานคร',notes:[]};
  if (type==='fuel') return {
    heading:'แบบฟอร์มเบิกค่าน้ำมัน', department:'BU Sig',
    address:'239/103 ถนนกาญจนาภิเษก แขวงดอกไม้ เขตประเวศ กรุงเทพมหานคร 10250',
    notes:['ต้องแนบหลักฐานอ้างอิงระยะทาง (Google Map)',
      'ควรมีภาพโรงงาน/ออฟฟิส ป้ายชื่อบริษัท หรือภาพลูกค้า แนบไว้ในเอกสารแนบเบิก',
      'ควรส่งแผนการเดินทางให้ทราบล่วงหน้า เว้นแต่กรณีนัดเร่งด่วน'],
  };
  return {heading,department,address,notes};
}
export const fuelColumns=['ลำดับ','วันที่','สถานที่ไป','วัตถุประสงค์ / ผลการติดต่อ','ขาไป','ขากลับ','รวม (กม.)','บาท/กม.','ทางด่วน (บาท)','จำนวนเงิน'];
export const fuelFields={no:4,date:10,place:64,purpose:72};
export const fuelNumbers={out:99999,back:99999,rate:9999,toll:100000000};
export function fuelTotal(row) {
  if (row.out==null && row.back==null && row.toll==null) return null;
  const distance=Math.round((row.out??0)*100)+Math.round((row.back??0)*100);
  return Math.round(distance*Math.round((row.rate??0)*100)/100)+Math.round((row.toll??0)*100);
}
export const monthLabel=value=>value?new Intl.DateTimeFormat('th-TH-u-ca-buddhist',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(value+'-01T00:00:00Z')):'';

// Rates are percentages with up to two decimal places. Amounts are satang.
export const rateLabels={fee:'Management Fee',withholding:'หัก ณ ที่จ่าย',vat:'ภาษีมูลค่าเพิ่ม'};
export function breakdown({lines,pricing={},type}) {
  const subtotal=totalCents(lines);
  const discount=pricing.discount ?? 0;
  const percent=(base,rate)=>Math.round(base*Math.round((rate??0)*100)/10000);
  const amounts=lines.map(l=>l.cents??0);
  function calculate(key,bases) {
    const grouped=new Map();
    bases.forEach((base,i)=>{
      const rate=lines[i].rates?.[key] ?? pricing[key] ?? 0;
      grouped.set(rate,(grouped.get(rate)??0)+base);
    });
    return [...grouped].reduce((sum,[rate,base])=>sum+percent(base,rate),0);
  }
  const fee=calculate('fee',amounts);
  const base=subtotal+fee-discount;
  // Allocate rounded fees and discounts by cumulative share, preserving the exact total.
  let cumulative=0,previous=0;
  const bases=amounts.map((amount,i)=>{
    cumulative+=amount*(10000+Math.round((lines[i].rates?.fee??pricing.fee??0)*100));
    return cumulative;
  });
  const allocated=bases.map(share=>{
    const next=cumulative?Math.round(base*(share/cumulative)):0;
    const part=next-previous;
    previous=next;
    return part;
  });
  const withholding=calculate('withholding',allocated),vat=calculate('vat',allocated);
  return {subtotal,fee,discount,base,withholding,vat,net:base+vat-(type==='pr'?0:withholding)};
}
function parseRates(input) {
  if (!input || typeof input!=='object' || Array.isArray(input)) return null;
  const rates={};
  for (const key of Object.keys(rateLabels)) {
    if (!(key in input)) continue;
    const value=input[key];
    if (!Number.isFinite(value)||value<0||value>100||Math.round(value*100)/100!==value) return null;
    rates[key]=value;
  }
  return rates;
}

export const prLimits={name:100,date:10,number:60,vendor:200,remark:300,requester:100,reviewer:100,approver:100,preparedDate:10,reviewDate:10,approvedDate:10};
export const prFields={no:4,description:1800,unit:30};
export const prAmount=row=>Math.round(Math.round(row.qty*100)*Math.round(row.price*100)/100);
export const prColumns=['ลำดับที่ / No.','รายการสินค้า / Description','จำนวน / Qty','หน่วย / Unit','ราคา/หน่วย / Unit Price (Est.)','จำนวนเงิน / Amount (THB)'];
export const prContact='เลขประจำตัวผู้เสียภาษี 0115566037525   โทร. 089-1159393';
