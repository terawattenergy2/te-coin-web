import {buSigSellers} from './profit-sellers.mjs';
import {prColumns,prAmount,prContact,prLimits,template,company,roles,fuelColumns,fuelNumbers,fuelFields,fuelTotal,columns,titles,limits,lineLimits,totalCents,breakdown,rateLabels,money,parseClaim} from './claim-data.mjs';
import {drawClaim,claimPdf} from './claim-pdf.mjs';

const names=[...buSigSellers.map(([,name])=>name),'นายชวนันท์ ทองผา','นายชัยยศ ทองแพง'];
const logoUrl=new URL('./claim-logo.png',import.meta.url).href;
export function openClaim(saved,seed,apply,pdfOnly=()=>{}) {
  const type=seed.type ?? saved?.type ?? 'cash';
  const fuel=type==='fuel',pr=type==='pr';
  const {heading,address,department,notes}=template(type);
  const dialog=document.createElement('dialog');
  dialog.className='claim-dialog';
  dialog.setAttribute('aria-label',heading);
  dialog.innerHTML=`<form class="claim-workspace">
    <div class="claim-actions"><strong>แบบเบิกเงิน • A4 แนวตั้ง</strong>
      <button type="button" data-preview>ดูตัวอย่าง</button><button type="button" data-download>Export PDF</button>
      <button type="button" data-cancel>ยกเลิก</button></div>
    <p role="status">กรอกช่องสีเหลือง แล้วกด Export PDF จากนั้นเลือกว่าจะบันทึกเข้า CRM หรือไม่</p>
    <div class="claim-decision" hidden>
      <strong>ดาวน์โหลด PDF แล้ว ต้องการบันทึกใบเบิกนี้เข้า CRM ด้วยหรือไม่?</strong>
      <span></span>
      <div data-classify hidden><label>หมวดหลัก<select></select></label><label>รายการย่อย<select></select></label></div>
      <div><button type="button" data-only>เฉพาะ PDF ไม่บันทึกเข้า CRM</button>
      <button type="button" data-save>บันทึกเข้า CRM ด้วย</button>
      <button type="button" data-return>กลับไปแก้ไข</button></div>
      <div role="alert"></div>
    </div>
    <div class="claim-scroll"><article class="claim-paper">
      <div class="claim-head"><img alt="Terawatt Energy"><div><h2>${heading}</h2><strong>${company}</strong><div>${address}</div></div></div>
      <div class="claim-info"></div>
      <div class="claim-table-wrap"><table><colgroup>${[5,13,22,7,7,7,7,13,19].map(w=>'<col style="width:'+w+'%">').join('')}</colgroup>
        <thead><tr><th rowspan="2">ลำดับ</th><th rowspan="2">วันที่จ่าย</th><th rowspan="2">รายการเบิก</th>
        <th colspan="4">หลักฐานประกอบการเบิก</th><th rowspan="2">หมายเหตุ</th><th rowspan="2">จำนวนเงิน</th></tr>
        <tr>${columns.slice(3,7).map(c=>'<th>'+c+'</th>').join('')}</tr></thead>
        <tbody></tbody><tfoot><tr><th colspan="8">รวม</th><th><output></output></th></tr></tfoot>
      </table></div>
      <div class="claim-notes"><b>หมายเหตุ</b><ol>${notes.map(note=>'<li>'+note+'</li>').join('')}</ol></div>
      <div class="claim-sign"></div>
    </article><canvas hidden></canvas></div>
    <datalist id="evidence-marks"><option value="✓"></option><option value="–"></option></datalist>
  </form>`;
  const find=selector=>dialog.querySelector(selector);
  const form=find('form'), paper=find('article'),canvas=find('canvas'),message=find('p'),logo=find('img');
  logo.src=logoUrl;
  if (fuel) {
    const table=find('table');
    table.className='fuel-table';
    table.innerHTML='<colgroup>'+[4,13,15,17,7,7,8,7,10,12].map(w=>'<col style="width:'+w+'%">').join('')+
      '</colgroup><thead><tr><th rowspan="2">ลำดับ</th><th rowspan="2">วันที่</th><th rowspan="2">สถานที่ไป</th><th rowspan="2">วัตถุประสงค์ / ผลการติดต่อ</th><th colspan="3">ระยะทาง (อ้างอิงตาม GPS)</th><th rowspan="2">บาท/กม.</th><th rowspan="2">ค่าทางด่วน</th><th rowspan="2">จำนวนเงิน</th></tr><tr><th>ขาไป</th><th>ขากลับ</th><th>รวม (กม.)</th></tr></thead><tbody></tbody><tfoot><tr><th colspan="6">รวม</th><th id="fuel-distance"></th><th></th><th id="fuel-tolls"></th><th><output></output></th></tr></tfoot>';
  }
  const initial=saved ?? {name:seed.name,date:seed.date,budget:seed.budget,requester:seed.name,
    reviewer:'นายชวนันท์ ทองผา',reviewerTitle:'Head of Inverter BU',approver:'นายชัยยศ ทองแพง',approverTitle:'กรรมการผู้จัดการ',
    month:seed.month,lines:[{no:'1',date:seed.date,description:seed.description,cents:seed.cents}]};
  if (pr) {
    paper.classList.add('pr-form');
    find('.claim-head div').append(document.createElement('br'),prContact);
    find('table').innerHTML='<colgroup>'+[7,40,10,10,16,17].map(w=>'<col style="width:'+w+'%">').join('')+
      '</colgroup><thead><tr>'+prColumns.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody></tbody><tfoot><tr><th colspan="5">มูลค่าสินค้า / Sub Total</th><th><output></output></th></tr></tfoot>';
    find('.claim-notes').replaceChildren();
    if (!saved) {
      initial.approver='';
      initial.pricing=seed.cents==null?{fee:10,vat:7,withholding:0}:{};
      initial.lines=Array.from({length:4},(_,i)=>({no:String(i+1),...(i===0 && {description:seed.description,qty:seed.cents==null?'':1,price:seed.cents==null?'':seed.cents/100})}));
    }
  }
  const controls={};
  function field(container,caption,key,options) {
    const group=document.createElement('div');
    const label=document.createElement('label');
    label.textContent=caption;
    const input=document.createElement('input');
    input.maxLength=(pr?prLimits:limits)[key] ?? (key==='plate'?30:60);
    if(key==='month') Object.assign(input,{type:'month',min:'2026-01',max:'2099-12',required:true});
    input.setAttribute('aria-label',caption);
    if (key==='date'||key.endsWith('Date')) Object.assign(input,{type:'date',min:'2026-01-01',max:'2099-12-31'});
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
  if (pr) {
    field(info,'วันที่','date');
    field(info,'เลขที่เอกสาร','number');
    field(info,'ผู้ขาย / Vendor','vendor');
    field(info,'ผู้ขอซื้อ','name',names);
    field(find('.claim-notes'),'หมายเหตุ','remark');
    ['requester','reviewer','approver'].forEach((key,i)=>{
      const section=document.createElement('section');
      const title=['ผู้จัดทำ','ผู้ตรวจสอบ','ผู้อนุมัติ'][i];
      field(section,title,key,names);
      field(section,'วันที่'+title,['preparedDate','reviewDate','approvedDate'][i]);
      find('.claim-sign').append(section);
    });
  } else {
  field(info,'ชื่อ-สกุล','name',fuel?[...names,...buSigSellers.map(([, ,en])=>en)]:names);
  field(info,'ตำแหน่ง','position',titles);
  if (fuel) field(info,'ประจำเดือน','month'); else field(info,'วันที่เบิก','date');
  const dept=document.createElement('div');
  dept.textContent='แผนก • '+department;
  info.append(dept);
  if (fuel) {
    field(info,'ยี่ห้อรถ','vehicle');
    field(info,'ทะเบียนรถ','plate');
    field(info,'วันที่เบิก','date');
  } else field(info,'งบที่เบิก','budget');
  ['requester','reviewer','approver'].forEach((key,i)=>{
    const section=document.createElement('section');
    section.innerHTML='<strong>'+roles[i]+'</strong><div>ลงชื่อ _______________________</div>';
    field(section,'ชื่อ'+roles[i],key,fuel?[...names,...buSigSellers.map(([, ,en])=>en)]:names);
    field(section,'ตำแหน่ง'+roles[i],key+'Title',titles);
    find('.claim-sign').append(section);
  });
  }
  for (const [source,target] of [['name','requester'],['position','requesterTitle']]) {
    if (!controls[source]) continue;
    let previous=controls[source].input.value;
    controls[source].input.oninput=()=>{
      const value=controls[source].input.value;
      if (!controls[target].input.value || controls[target].input.value===previous) controls[target].set(value);
      previous=value;
    };
  }
  const rows=Array.from({length:fuel?24:pr?4:11},(_,i)=>{
    const tr=find('tbody').insertRow();
    const line=initial.lines[i] ?? {};
    const cells={};
    const keys=fuel?[...Object.keys(fuelFields),'out','back','distance','rate','toll','amount']:pr?['no','description','qty','unit','price','amount']:[...Object.keys(lineLimits),'cents'];
    keys.forEach((key,j)=>{
      const cell=tr.insertCell();
      if (key==='distance' || key==='amount') {
        cell.append(document.createElement('output'));
        return;
      }
      const el=document.createElement(pr && key==='description'?'textarea':'input');
      el.setAttribute('aria-label',(fuel?fuelColumns:pr?prColumns:columns)[j]+' แถว '+(i+1));
      if (key==='date') Object.assign(el,{type:'date',min:'2026-01-01',max:'2099-12-31'});
      if (pr) {
        if (key==='price'||key==='qty') Object.assign(el,{type:'number',min:0,max:1e8,step:.01});
        else el.maxLength=key==='description'?1800:key==='unit'?30:4;
        el.value=line[key]??'';
      } else if (fuel && Object.hasOwn(fuelNumbers,key)) Object.assign(el,{type:'number',min:0,max:fuelNumbers[key],step:0.01,value:line[key] ?? (key==='rate'?5.5:'')});
      else if (key==='cents') Object.assign(el,{type:'number',min:0,max:100000000,step:0.01,value:line.cents==null?'':(line.cents/100).toFixed(2)});
      else {el.maxLength=(fuel?fuelFields:lineLimits)[key];el.value=line[key] ?? '';}
      if (!fuel && !pr && j>=3 && j<=6) el.setAttribute('list','evidence-marks');
      cell.append(el);
      cells[key]=el;
    });
    return cells;
  });
  const purchase=pr || type==='purchase';
  const rateKeys=Object.keys(rateLabels);
  const overrides=[];
  let pricing=()=>undefined;
  if (purchase) {
    const panel=document.createElement('section');
    panel.className='claim-pricing';
    const rates=rateKeys.map(key=>'<label>'+rateLabels[key]+' (%)<input type="number" min="0" max="100" step=".01" data-rate="'+key+'"></label>').join('');
    panel.innerHTML=(pr?'<p>ยอดบันทึกเข้า CRM เป็นยอดรวมภาษีตามใบ PR ก่อนหัก ณ ที่จ่าย</p>':'')+'<strong>อัตราทั้งใบ</strong><div>'+rates+'<label>ส่วนลด (บาท)<input type="number" min="0" step=".01" data-discount></label></div>'+
      '<details><summary>กำหนดอัตราเฉพาะรายการ · เว้นว่างเพื่อใช้อัตราทั้งใบ</summary></details>'+
      '<div data-totals aria-live="polite"></div>';
    find('.claim-table-wrap').after(panel);
    const inputs=panel.querySelectorAll('[data-rate]');
    inputs.forEach(el=>el.value=initial.pricing?.[el.dataset.rate]??0);
    find('[data-discount]').value=(initial.pricing?.discount??0)/100;
    const readRates=elements=>Object.fromEntries([...elements].filter(el=>el.value!=='').map(el=>[el.dataset.rate,Number(el.value)]));
    pricing=()=>({...readRates(inputs),discount:Math.round(Number(find('[data-discount]').value)*100)});
    rows.forEach((row,i)=>{
      const group=document.createElement('div');
      group.innerHTML='<b>แถว '+(i+1)+'</b>'+rates;
      panel.querySelector('details').append(group);
      const fields=group.querySelectorAll('input');
      fields.forEach(el=>el.value=initial.lines[i]?.rates?.[el.dataset.rate]??'');
      overrides.push(()=>readRates(fields));
    });
  }
  const lines=()=>rows.map((cells,i)=>{
    const line={};
    for (const [key,input] of Object.entries(cells)) {
      if (input.value.trim()) line[key]=key==='cents'?Math.round(input.valueAsNumber*100):input.type==='number'?input.valueAsNumber:input.value.trim();
    }
    if (fuel) {
      if (Object.keys(line).every(key=>key==='rate')) return {};
      const cents=fuelTotal(line);
      if (cents!=null) line.cents=cents;
    }
    if (pr && line.qty!=null && line.price!=null) line.cents=prAmount(line);
    if (purchase && line.cents!=null) {
      const rates=overrides[i]();
      if (Object.keys(rates).length) line.rates=rates;
    }
    return line;
  });
  const update=()=>{
    const items=lines();
    if (fuel) {
      let distance=0,tolls=0;
      items.forEach((line,i)=>{
        const km=(line.out??0)+(line.back??0);
        distance+=km;
        tolls+=Math.round((line.toll??0)*100);
        const [d,a]=find('tbody').rows[i].querySelectorAll('output');
        d.textContent=line.cents==null?'':String(Number(km.toFixed(2)));
        a.textContent=line.cents==null?'':money(line.cents);
      });
      find('#fuel-distance').textContent=Number(distance.toFixed(2));
      find('#fuel-tolls').textContent=money(tolls);
    }
    if (purchase) {
      if (pr) items.forEach((item,i)=>{
        find('tbody').rows[i].querySelector('output').textContent=item.cents==null?'':money(item.cents);
      });
      const b=breakdown({type,lines:items,pricing:pricing()});
      find('[data-totals]').textContent='ค่าจัดการ '+money(b.fee)+' • ก่อนภาษี '+money(b.base)+' • หัก ณ ที่จ่าย '+money(b.withholding)+' • VAT '+money(b.vat)+' • รวมภาษี '+money(b.net)+' บาท'+(pr?' • จ่ายหลังหัก '+money(b.net-b.withholding)+' บาท':'');
    }
    find('tfoot output').textContent=money(totalCents(items));
  };
  form.oninput=update;
  update();
  function read() {
    if (!form.reportValidity()) return;
    const data=Object.fromEntries(Object.entries(controls).map(([key,control])=>[key,control.input.value]));
    data.type=type;
    data.lines=lines();
    if (pr && data.lines.some(l=>(l.qty!=null || l.price!=null || l.description || l.unit) && l.cents==null)) {
      message.textContent='กรอกจำนวนและราคาต่อหน่วยให้ครบทุกแถวที่มีสินค้า';return;
    }
    if (purchase) data.pricing=pricing();
    const {net:total,base}=breakdown(data);
    if (base<0) {message.textContent='ส่วนลดเกินยอดรวมค่าจัดการ';return;}
    const result=parseClaim(data,total);
    if (!result) message.textContent='ตรวจวันที่ อัตราต่อกิโลเมตร และยอดรวม ต้องไม่เกิน 100,000,000 บาท';
    return result;
  }
  if (fuel && !saved && seed.cents) message.textContent='ยอดเดิม '+money(seed.cents)+' บาท • กรอกระยะทางและค่าทางด่วนเพื่อคำนวณยอดใหม่ก่อนส่งออก';
  const decision=find('.claim-decision');
  const preview=find('[data-preview]');
  let exported, busy=false;
  const classify=find('[data-classify]');
  const [category,description]=classify.querySelectorAll('select');
  if (seed.groups) {
    category.add(new Option('เลือกหมวดหลัก',''));
    for (const key of seed.groups.keys()) category.add(new Option(key,key));
    category.onchange=()=>description.replaceChildren(new Option('เลือกรายการย่อย',''),
      ...(seed.groups.get(category.value)??[]).map(key=>new Option(key,key)));
    category.onchange();
  }
  function choosing(active) {
    classify.hidden=true;
    find('[data-save]').textContent='บันทึกเข้า CRM ด้วย';
    decision.hidden=!active;
    find('.claim-actions').hidden=message.hidden=active;
    find('.claim-scroll').inert=active;
    if (active) find('[data-only]').focus();
  }
  find('[data-only]').onclick=()=>{pdfOnly();dialog.close();};
  find('[data-return]').onclick=()=>{
    choosing(false);
    if (paper.hidden) show(false);
  };
  dialog.oncancel=event=>{if (busy) event.preventDefault();};
  find('[data-save]').onclick=async()=>{
    if (busy || !exported) return;
    const error=find('[role=alert]');
    if (!exported.lines.some(line=>line.cents!=null)) {error.textContent='กรุณากลับไปกรอกจำนวนเงินอย่างน้อยหนึ่งรายการ';return;}
    if (seed.groups && classify.hidden) {
      classify.hidden=false;
      find('[data-save]').textContent='ยืนยันบันทึกเข้า CRM';
      category.focus();
      return;
    }
    if (seed.groups && (!category.value || !description.value)) {
      error.textContent='กรุณาเลือกหมวดหลักและรายการย่อย';return;
    }
    busy=true;
    for (const button of decision.querySelectorAll('button')) button.disabled=true;
    error.textContent='กำลังบันทึก…';
    try {
      await apply(exported,breakdown(exported).net,{category:category.value,description:description.value});
      dialog.close();
    } catch(e) {error.textContent='ยังไม่ได้บันทึกใน CRM • '+e.message;}
    finally {
      busy=false;
      for (const button of decision.querySelectorAll('button')) button.disabled=false;
    }
  };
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
        link.download=pr?'PR-'+(data.number||data.date||'A4')+'.pdf':(purchase?'ขอซื้อ-':'')+heading+'-'+(data.date || 'A4')+'-'+(data.name || 'BU SIGENERGY')+'.pdf';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        exported=data;
        find('[role=alert]').textContent='';
        find('.claim-decision span').textContent=[data.name,seed.month,money(breakdown(data).net)+' บาท',
          seed.replacing?'แทนที่รายการเดิม':'เพิ่มรายการใหม่'].filter(Boolean).join(' · ');
        choosing(true);
      } else {
        paper.hidden=true;canvas.hidden=false;preview.textContent='กลับไปแก้ไข';
        find('.claim-scroll').scrollTo(0,0);
      }
    } catch(error) {message.textContent='สร้าง PDF ไม่สำเร็จ • '+error.message;}
  }
  preview.onclick=()=>show(false);
  find('[data-download]').onclick=()=>show(true);
  form.onsubmit=event=>event.preventDefault();
  find('[data-cancel]').onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
