import {buSigSellers} from './profit-sellers.mjs';
import {heading,company,address,department,roles,notes,columns,titles,limits,lineLimits,totalCents,money,parseClaim} from './claim-data.mjs';
import {drawClaim,claimPdf} from './claim-pdf.mjs';

const names=[...buSigSellers.map(([,name])=>name),'นายชวนันท์ ทองผา','นายชัยยศ ทองแพง'];
const logoUrl=new URL('./claim-logo.png',import.meta.url).href;
export function openClaim(saved,seed,apply) {
  const dialog=document.createElement('dialog');
  dialog.className='claim-dialog';
  dialog.setAttribute('aria-label',heading);
  dialog.innerHTML=`<form class="claim-workspace">
    <div class="claim-actions"><strong>แบบเบิกเงิน • A4 แนวตั้ง</strong>
      <button type="button" data-preview>ดูตัวอย่าง</button><button type="button" data-download>บันทึก PDF</button>
      <button type="submit">ใช้ข้อมูลในรายการ</button><button type="button" data-cancel>ยกเลิก</button></div>
    <p role="status">กรอกช่องสีเหลือง กดใช้ข้อมูลในรายการ แล้วกดบันทึกทั้งหมดเพื่อเก็บใน CRM</p>
    <div class="claim-scroll"><article class="claim-paper">
      <div class="claim-head"><img alt="Terawatt Energy"><div><h2>${heading}</h2><strong>${company}</strong><div>${address}</div></div></div>
      <div class="claim-info"></div>
      <table><colgroup>${[5,13,22,7,7,7,7,13,19].map(w=>'<col style="width:'+w+'%">').join('')}</colgroup>
        <thead><tr><th rowspan="2">ลำดับ</th><th rowspan="2">วันที่จ่าย</th><th rowspan="2">รายการเบิก</th>
        <th colspan="4">หลักฐานประกอบการเบิก</th><th rowspan="2">หมายเหตุ</th><th rowspan="2">จำนวนเงิน</th></tr>
        <tr>${columns.slice(3,7).map(c=>'<th>'+c+'</th>').join('')}</tr></thead>
        <tbody></tbody><tfoot><tr><th colspan="8">รวม</th><th><output></output></th></tr></tfoot>
      </table>
      <div class="claim-notes"><b>หมายเหตุ</b><ol>${notes.map(note=>'<li>'+note+'</li>').join('')}</ol></div>
      <div class="claim-sign"></div>
    </article><canvas hidden></canvas></div>
    <datalist id="evidence-marks"><option value="✓"></option><option value="–"></option></datalist>
  </form>`;
  const find=selector=>dialog.querySelector(selector);
  const form=find('form'), paper=find('article'),canvas=find('canvas'),message=find('p'),logo=find('img');
  logo.src=logoUrl;
  const initial=saved ?? {name:seed.name,date:seed.date,budget:seed.budget,requester:seed.name,
    reviewer:'นายชวนันท์ ทองผา',reviewerTitle:'Head of Inverter BU',approver:'นายชัยยศ ทองแพง',approverTitle:'กรรมการผู้จัดการ',
    lines:[{no:'1',date:seed.date,description:seed.description,cents:seed.cents}]};
  const controls={};
  function field(container,caption,key,options) {
    const group=document.createElement('div');
    const label=document.createElement('label');
    label.textContent=caption;
    const input=document.createElement('input');
    input.maxLength=limits[key];
    input.setAttribute('aria-label',caption);
    if (key==='date') Object.assign(input,{type:'date',min:'2026-01-01',max:'2099-12-31'});
    let select;
    if (options) {
      select=document.createElement('select');
      select.append(new Option('เลือก'+caption,''),...options.map(s=>new Option(s)),new Option('อื่น ๆ (พิมพ์เอง)','custom'));
      label.append(select);
      input.placeholder='พิมพ์'+caption;
      select.onchange=()=>{
        input.hidden=select.value!=='custom';
        input.value=input.hidden?select.value:'';
        if (!input.hidden) input.focus();
        input.dispatchEvent(new Event('input',{bubbles:true}));
      };
      group.append(label,input);
    } else {label.append(input);group.append(label);}
    const set=value=>{
      input.value=value ?? '';
      if (select) {
        select.value=!input.value || options.includes(input.value)?input.value:'custom';
        input.hidden=select.value!=='custom';
      }
    };
    set(initial[key]);
    controls[key]={input,set};
    container.append(group);
  }
  const info=find('.claim-info');
  field(info,'ชื่อ-สกุล','name',names);
  field(info,'ตำแหน่ง','position',titles);
  field(info,'วันที่เบิก','date');
  const dept=document.createElement('div');
  dept.textContent='แผนก • '+department;
  info.append(dept);
  field(info,'งบที่เบิก','budget');
  ['requester','reviewer','approver'].forEach((key,i)=>{
    const section=document.createElement('section');
    section.innerHTML='<strong>'+roles[i]+'</strong><div>ลงชื่อ _______________________</div>';
    field(section,'ชื่อ'+roles[i],key,names);
    field(section,'ตำแหน่ง'+roles[i],key+'Title',titles);
    find('.claim-sign').append(section);
  });
  for (const [source,target] of [['name','requester'],['position','requesterTitle']]) {
    let previous=controls[source].input.value;
    controls[source].input.oninput=()=>{
      const value=controls[source].input.value;
      if (!controls[target].input.value || controls[target].input.value===previous) controls[target].set(value);
      previous=value;
    };
  }
  const rows=Array.from({length:11},(_,i)=>{
    const tr=find('tbody').insertRow();
    const line=initial.lines[i] ?? {};
    const cells={};
    [...Object.keys(lineLimits),'cents'].forEach((key,j)=>{
      const cell=tr.insertCell();
      const el=document.createElement('input');
      el.setAttribute('aria-label',columns[j]+' แถว '+(i+1));
      if (key==='date') Object.assign(el,{type:'date',min:'2026-01-01',max:'2099-12-31'});
      if (key==='cents') Object.assign(el,{type:'number',min:0,max:100000000,step:0.01,value:line.cents==null?'':(line.cents/100).toFixed(2)});
      else {el.maxLength=lineLimits[key];el.value=line[key] ?? '';}
      if (j>=3 && j<=6) el.setAttribute('list','evidence-marks');
      cell.append(el);
      cells[key]=el;
    });
    return cells;
  });
  const lines=()=>rows.map(cells=>{
    const line={};
    for (const [key,input] of Object.entries(cells)) {
      if (input.value.trim()) line[key]=key==='cents'?Math.round(input.valueAsNumber*100):input.value.trim();
    }
    return line;
  });
  const update=()=>{find('output').textContent=money(totalCents(lines()));};
  form.oninput=update;
  update();
  function read() {
    if (!form.reportValidity()) return;
    const data=Object.fromEntries(Object.entries(controls).map(([key,control])=>[key,control.input.value]));
    data.lines=lines();
    const total=totalCents(data.lines);
    const result=parseClaim(data,total);
    if (!result) message.textContent='ตรวจวันที่และยอดรวม ต้องไม่เกิน 100,000,000 บาท';
    return result;
  }
  const preview=find('[data-preview]');
  async function show(download) {
    if (!download && paper.hidden) {
      paper.hidden=false;canvas.hidden=true;preview.textContent='ดูตัวอย่าง';return;
    }
    const data=read();
    if (!data) return;
    try {
      await Promise.all([logo.decode(),document.fonts.ready]);
      drawClaim(canvas,logo,data);
      if (download) {
        const link=document.createElement('a');
        link.href=URL.createObjectURL(claimPdf(canvas));
        link.download='ใบเบิก-'+(data.date || 'A4')+'-'+(data.name || 'BU SIGENERGY')+'.pdf';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        message.textContent='สร้าง PDF แล้ว หากต้องการเก็บใน CRM ให้กดใช้ข้อมูลในรายการ แล้วบันทึกทั้งหมด';
      } else {
        paper.hidden=true;canvas.hidden=false;preview.textContent='กลับไปแก้ไข';
        find('.claim-scroll').scrollTo(0,0);
      }
    } catch(error) {message.textContent='สร้าง PDF ไม่สำเร็จ • '+error.message;}
  }
  preview.onclick=()=>show(false);
  find('[data-download]').onclick=()=>show(true);
  form.onsubmit=event=>{
    event.preventDefault();
    const data=read();
    if (!data) return;
    if (!data.lines.some(line=>line.cents!=null)) {message.textContent='กรุณากรอกจำนวนเงินอย่างน้อยหนึ่งรายการ';return;}
    apply(data,totalCents(data.lines));
    dialog.close();
  };
  find('[data-cancel]').onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
