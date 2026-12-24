import {heading,company,address,department,roles,notes,money,thaiDate,totalCents} from './claim-data.mjs';

// Use the browser's Thai shaping engine for both the preview and the single-page PDF.
export function drawClaim(canvas,logo,form) {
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
  field('วันที่เบิก',thaiDate(form.date),32,188,340,78);
  field('แผนก',department,387,188,375,70);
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
  for (let i=0;i<11;i++) {
    const r=form.lines[i] ?? {};
    [r.no,thaiDate(r.date),r.description,r.quote,r.slip,r.tax,r.bill,r.note,r.cents==null?'':money(r.cents)]
      .forEach((value,j)=>cell(j,354+i*36,36,value,null,j===8?'right':[2,7].includes(j)?'left':'center',j===1?11:12,j===8));
  }
  box(32,750,626,36,gray);
  text('รวม',32,750,626,36,15,true,'right');
  cell(8,750,36,money(totalCents(form.lines)),gray,'right',14,true);
  text('หมายเหตุ',32,800,96,28,14,true,'left',blue);
  notes.forEach((s,i)=>text((i+1)+')  '+s,120,800+28*i,642,28,13,false,'left'));
  const keys=['requester','reviewer','approver'];
  roles.forEach((role,i)=>{
    const x=32+246*i;
    text(role,x,912,238,30,15,true,'center',blue);
    text('ลงชื่อ',x,973,46,24,12);
    ctx.fillStyle=ink;
    ctx.fillRect(x+45,993,182,.75);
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
