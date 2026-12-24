import {prContact,prColumns,breakdown,template,company,roles,monthLabel,money,thaiDate,totalCents} from './claim-data.mjs';

// Use the browser's Thai shaping engine for both the preview and the single-page PDF.
export function drawClaim(canvas,logo,form) {
  const {heading,address,department,notes}=template(form.type);
  const fuel=form.type==='fuel';
  const scale=3;
  canvas.width=794*scale;
  canvas.height=1123*scale;
  const ctx=canvas.getContext('2d');
  ctx.scale(scale,scale);
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,794,1123);
  const ink='#152435', blue='#164f7c';
  function box(x,y,w,h,fill) {
    if (fill) {ctx.fillStyle=fill;ctx.fillRect(x,y,w,h);}
    ctx.lineWidth=.65;
    ctx.strokeStyle='#59697a';
    ctx.strokeRect(x,y,w,h);
  }
  const words=new Intl.Segmenter('th',{granularity:'word'});
  const chars=new Intl.Segmenter('th',{granularity:'grapheme'});
  function text(value,x,y,w,h,size=13,bold=false,align='center',color=ink) {
    if (!value) return;
    const str=String(value);
    ctx.fillStyle=color;
    ctx.textBaseline='middle';
    ctx.textAlign=align;
    const left=x+(align==='left'?5:align==='right'?w-5:w/2);
    const width=w-8;
    let lines;
    for (; size>=8; size-=.5) {
      ctx.font=(bold?'bold ':'')+size+'px Tahoma, "Thonburi", "Noto Sans Thai", sans-serif';
      lines=[''];
      for (const {segment} of words.segment(str)) {
        if (segment.includes('\n')) { lines.push('');continue; }
        if (lines.at(-1) && ctx.measureText(lines.at(-1)+segment).width>width) lines.push('');
        if (!lines.at(-1) && !segment.trim()) continue;
        if (ctx.measureText(segment).width<=width) lines[lines.length-1]+=segment;
        else for (const part of chars.segment(segment)) {
          if (ctx.measureText(lines.at(-1)+part.segment).width>width) lines.push('');
          lines[lines.length-1]+=part.segment;
        }
      }
      if (lines.length*size*1.35<=h-2) break;
    }
    if (size<8) throw Error('ข้อความยาวเกินช่อง กรุณาย่อข้อความ “'+str.slice(0,22)+'…”');
    lines.forEach((line,i)=>ctx.fillText(line,left,y+h/2+(i-(lines.length-1)/2)*size*1.35));
  }
  if (form.type==='pr') {
    ctx.drawImage(logo,32,34,124,59);
    text(company,165,28,425,23,15,true,'left');
    text(address,165,51,425,23,12,false,'left');
    text(prContact,165,74,425,23,12,false,'left');
    box(598,32,164,54,blue);
    text('ใบขอซื้อ\nPurchase Requisition',598,32,164,54,15,true,'center','white');
    field('วันที่',thaiDate(form.date),32,99,320,60);
    field('เลขที่เอกสาร',form.number,360,99,402,108);
    field('Vendor / Supplier',form.vendor,32,136,730,145);
    field('ผู้ขอซื้อ',form.name,32,173,730,100);
    const widths=[48,309,66,63,120,124];
    function row(y,h,values,header=false) {
      let x=32;
      values.forEach((value,i)=>{
        box(x,y,widths[i],h,header?blue:null);
        text(value,x,y,widths[i],h,header?11:13,header,header?'center':i===1?'left':i>=4?'right':'center',header?'white':ink);
        x+=widths[i];
      });
    }
    row(220,44,prColumns.map(c=>c.replace(' / ','\n')),true);
    const weights=form.lines.map(l=>(l.description||'').split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(line.length/38)),0));
    let y=264;
    const sum=weights.reduce((a,b)=>a+b,0);
    form.lines.forEach((l,i)=>{
      const h=30+(420-30*weights.length)*weights[i]/sum;
      row(y,h,[l.no,l.description,String(l.qty??''),l.unit,l.price==null?'':money(Math.round(l.price*100)),l.cents==null?'':money(l.cents)]);
      y+=h;
    });
    const b=breakdown(form);
    const rate=key=>(form.pricing[key]??0)+'%';
    const labels=['มูลค่าสินค้า / Sub Total','Management Fee '+rate('fee'),'ส่วนลด / Discount','มูลค่าก่อนภาษี / Total without VAT','หัก ณ ที่จ่าย '+rate('withholding'),'ภาษีมูลค่าเพิ่ม '+rate('vat'),'ยอดที่ต้องชำระรวมภาษี / Net Total','จ่ายหลังหัก ณ ที่จ่าย'];
    [b.subtotal,b.fee,b.discount,b.base,b.withholding,b.vat,b.net,b.net-b.withholding].forEach((amount,i)=>{
      const top=684+i*24,fill=i===6?'#d9ebff':null;
      box(325,top,313,24,fill);
      box(638,top,124,24,fill);
      text(labels[i],325,top,313,24,12,i===6,'right');
      text(money(amount),638,top,124,24,13,i===6,'right');
    });
    if (form.lines.some(l=>l.rates)) {
      text('อัตราเฉพาะแถว • ค่าจัดการ / หัก ณ ที่จ่าย / VAT',32,700,290,28,12,true);
      form.lines.forEach((l,i)=>{
        if (l.rates) text('แถว '+(i+1)+'   '+['fee','withholding','vat'].map(k=>(l.rates[k]??form.pricing[k]??0)+'%').join(' / '),32,730+i*25,290,25,12);
      });
    }
    text('หมายเหตุ',32,882,95,60,13,true);
    box(127,882,635,60,'#f3f6fa');
    text(form.remark,127,882,635,60,13,false,'left');
    ctx.fillStyle=blue;
    ctx.fillRect(32,956,730,7);
    ['ผู้จัดทำ','ผู้ตรวจสอบ','ผู้อนุมัติ'].forEach((role,i)=>{
      const x=32+246*i;
      text(form[['requester','reviewer','approver'][i]],x,971,238,34,13);
      ctx.fillStyle=ink;
      ctx.fillRect(x+16,1030,206,1);
      text('วันที่ '+(thaiDate(form[['preparedDate','reviewDate','approvedDate'][i]])||'............................'),x,1034,238,24,12);
      text(role,x,1059,238,25,14,true);
    });
    return canvas;
  }
  ctx.drawImage(logo,38,47,119,56);
  ctx.fillStyle='#c6eaf6';
  ctx.fillRect(168,32,594,38);
  text(heading,168,32,594,38,19,true);
  text(company,168,74,594,26,17,true);
  text(address,168,100,594,25,14);
  ctx.fillStyle=blue;
  ctx.fillRect(32,134,730,2);
  function field(label,value,x,y,width,labelWidth) {
    text(label,x,y,labelWidth,35,14,true,'left');
    text(value,x+labelWidth,y,width-labelWidth,35,14,false,'left');
    ctx.fillStyle='#a9b6c1';
    ctx.fillRect(x+labelWidth,y+35,width-labelWidth,.65);
  }
  field('ชื่อ-สกุล',form.name,32,149,340,78);
  field('ตำแหน่ง',form.position,387,149,375,70);
  field(fuel?'ประจำเดือน':'วันที่เบิก',fuel?monthLabel(form.month):thaiDate(form.date),32,188,340,84);
  field('แผนก',department,387,188,375,70);
  if (fuel) {
    field('ยี่ห้อรถ',form.vehicle,32,227,340,78);
    field('ทะเบียนรถ',form.plate,387,227,375,92);
    const widths=[31,70,122,133,50,50,58,53,75,88];
    const xs=widths.map((_,i)=>32+widths.slice(0,i).reduce((a,b)=>a+b,0));
    const gray='#edf1f5';
    function cell(i,y,h,value,header=false) {
      box(xs[i],y,widths[i],h,header?gray:null);
      text(value,xs[i],y,widths[i],h,header?10:10.5,header||i===9,header?'center':i>=4?'right':i>=2?'left':'center');
    }
    ['ลำดับ','วันที่','สถานที่ไป','วัตถุประสงค์ / ผลการติดต่อ','','','','บาท/กม.','ค่าทางด่วน','จำนวนเงิน'].forEach((v,i)=>{if(v)cell(i,276,48,v,true);});
    box(xs[4],276,158,24,gray);
    text('ระยะทาง (อ้างอิงตาม GPS)',xs[4],276,158,24,10,true);
    ['ขาไป','ขากลับ','รวม กม.'].forEach((v,i)=>cell(4+i,300,24,v,true));
    let distance=0,tolls=0;
    // Borrow space from blank lines when a destination or purpose wraps.
    ctx.font='10.5px Tahoma, "Thonburi", "Noto Sans Thai", sans-serif';
    const heights=Array.from({length:24},(_,i)=>{
      const line=form.lines[i];
      if (!line || !Object.keys(line).length) return 0;
      return 18*Math.max(1,Math.ceil(ctx.measureText(line.place??'').width/108),
        Math.ceil(ctx.measureText(line.purpose??'').width/117));
    });
    const empty=heights.filter(h=>!h).length;
    const factor=Math.min(1,(432-12*empty)/heights.reduce((a,b)=>a+b,0));
    const blankHeight=empty?(432-heights.reduce((a,b)=>a+b*factor,0))/empty:0;
    let y=324;
    for (let i=0;i<24;i++) {
      const height=heights[i]*factor || blankHeight;
      const r=form.lines[i] ?? {};
      const km=Number(((r.out??0)+(r.back??0)).toFixed(2));
      distance+=km;
      tolls+=Math.round((r.toll??0)*100);
      [r.no,thaiDate(r.date),r.place,r.purpose,r.out,r.back,r.cents==null?'':km,r.rate,r.toll,r.cents==null?'':money(r.cents)]
        .forEach((value,j)=>cell(j,y,height,value==null?'':String(value)));
      y+=height;
    }
    box(32,756,xs[6]-32,30,gray);
    text('รวม',32,756,xs[6]-32,30,13,true,'right');
    [String(Number(distance.toFixed(2))),'',money(tolls),money(totalCents(form.lines))].forEach((v,i)=>cell(6+i,756,30,v,true));
  } else {
    field('งบที่เบิก',form.budget,32,227,730,78);
    const widths=[46,80,176,55,55,55,55,104,104];
    const xs=widths.map((_,i)=>32+widths.slice(0,i).reduce((a,b)=>a+b,0));
    function cell(i,y,h,value,fill,align='center',size=12,bold=false) {
      box(xs[i],y,widths[i],h,fill);
      text(value,xs[i],y,widths[i],h,size,bold,align);
    }
    const gray='#edf1f5';
    for (const [i,label] of [[0,'ลำดับ'],[1,'วันที่จ่าย'],[2,'รายการเบิก'],[7,'หมายเหตุ'],[8,'จำนวนเงิน']])
      cell(i,282,72,label,gray,'center',i===0?11:13,true);
    box(xs[3],282,220,27,gray);
    text('หลักฐานประกอบการเบิก',xs[3],282,220,27,12,true);
    [['ใบเสนอ','ราคา'],['สลิป','โอนเงิน'],['ใบเสร็จ /','ใบกำกับภาษี'],['บิลเงินสด','']].forEach(([a,b],i)=>{
      box(xs[i+3],309,55,45,gray);
      text(a,xs[i+3],b?312:320,55,19,10,true);
      text(b,xs[i+3],330,55,19,10,true);
    });
    const h=form.pricing?32:36;
    for (let i=0;i<11;i++) {
      const r=form.lines[i] ?? {};
      [r.no,thaiDate(r.date),r.description,r.quote,r.slip,r.tax,r.bill,r.note,r.cents==null?'':money(r.cents)]
        .forEach((value,j)=>cell(j,354+i*h,h,value,null,j===8?'right':[2,7].includes(j)?'left':'center',j===1?11:12,j===8));
    }
    if (form.pricing) {
      const b=breakdown(form);
      const rate=key=>(form.pricing[key]??0)+'%';
      const labels=['รวม','Management Fee '+rate('fee'),'ส่วนลด / Discount','มูลค่าก่อนภาษี','หัก ณ ที่จ่าย '+rate('withholding'),'ภาษีมูลค่าเพิ่ม '+rate('vat'),'ยอดสุทธิ / Net Total'];
      ['subtotal','fee','discount','base','withholding','vat','net'].forEach((key,i)=>{
        const y=706+18*i;
        box(374,y,284,18,gray);
        text(labels[i],374,y,284,18,11,true,'right');
        cell(8,y,18,money(b[key]),gray,'right',11,true);
      });
      text('อัตราเฉพาะแถว (ค่าจัดการ / หัก ณ ที่จ่าย / VAT)',32,706,340,20,11,true);
      form.lines.forEach((line,i)=>{
        if (!line.rates) return;
        const values=['fee','withholding','vat'].map(key=>(line.rates[key]??form.pricing[key]??0)+'%');
        text('แถว '+(i+1)+'  '+values.join(' / '),32+i%2*169,727+17*Math.floor(i/2),169,17,10);
      });
    } else {
    box(32,750,626,36,gray);
    text('รวม',32,750,626,36,15,true,'right');
    cell(8,750,36,money(totalCents(form.lines)),gray,'right',14,true);
    }
  }
  const noteY=form.pricing?835:800;
  text('หมายเหตุ',32,noteY,96,28,14,true,'left',blue);
  notes.forEach((s,i)=>text((i+1)+')  '+s,120,noteY+24*i,642,24,13,false,'left'));
  const keys=['requester','reviewer','approver'];
  roles.forEach((role,i)=>{
    const x=32+246*i;
    text(role,x,912,238,30,15,true,'center',blue);
    text('ลงชื่อ',x,973,46,24,12);
    ctx.fillStyle=ink;
    ctx.fillRect(x+45,993,182,.75);
    if (fuel && !i && form.date) text('วันที่ '+thaiDate(form.date),x,943,238,24,12);
    text(form[keys[i]],x,1000,238,35,14,true);
    text(form[keys[i]+'Title'],x,1035,238,42,12);
  });
  return canvas;
}

// One JPEG XObject on an ISO A4 page. Byte offsets include the binary image stream.
export function claimPdf(canvas) {
  const bytes=Uint8Array.from(atob(canvas.toDataURL('image/jpeg',.97).split(',')[1]),c=>c.charCodeAt(0));
  const chunks=[],offsets=[0];
  let length=0;
  function add(value) {
    const data=typeof value==='string'?new TextEncoder().encode(value):value;
    chunks.push(data);
    length+=data.length;
  }
  function object(id,body,stream) {
    offsets.push(length);
    add(id+' 0 obj\n<< '+body+' >>\n');
    if (stream) {add('stream\n');add(stream);add('\nendstream\n');}
    add('endobj\n');
  }
  add('%PDF-1.4\n');
  object(1,'/Type /Catalog /Pages 2 0 R');
  object(2,'/Type /Pages /Kids [3 0 R] /Count 1');
  object(3,'/Type /Page /Parent 2 0 R /MediaBox [0 0 595.276 841.89] /Resources << /XObject << /Form 4 0 R >> >> /Contents 5 0 R');
  object(4,'/Type /XObject /Subtype /Image /Width '+canvas.width+' /Height '+canvas.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.length,bytes);
  const command='q 595.276 0 0 841.89 0 0 cm /Form Do Q';
  object(5,'/Length '+command.length,command);
  const start=length;
  add('xref\n0 6\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) add(String(offset).padStart(10,'0')+' 00000 n \n');
  add('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}
