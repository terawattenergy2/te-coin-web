import {claimTypes,thaiDate} from './claim-data.mjs';
import {openClaim} from './claim-editor.mjs';
import {createPayrollDialog} from './payroll-dialog.js';
import {commissionProblemText} from './commission-problems.mjs';
import {createProductTaxonomy} from './product-taxonomy.mjs';
import {readBaseCostWorkbook, workbookModel} from './basecost-workbook.mjs';
import {createBaseCostEditor} from './basecost-editor.js';
import {createProfitIssueList} from './profit-issue-list.js';
import {createExpenseSummaryChart} from './expense-summary-chart.js';
import {createExpenseGroupEditor} from './expense-group-editor.js';
import {calculateImportEntry, calculateImportProduct, importProductUnits, claimFields, defaultExpenseGroups, importTaxFields, resolveExpenseNames, parseExpenseItems} from './company-expenses.mjs';
import {containsFullMonth, lastDayOfMonth, matchesDateRange, monthsInRange} from './date-range.mjs';
import {buSigSellerId, buSigSellers} from './profit-sellers.mjs';
import {priceSchedule, validPriceDate} from './price-schedule.mjs';
import {reconcileInstallments} from './profit-deposits.mjs';
import {priceSigSales} from './profit-pricing.mjs';
import {adminExpensesForRange, calculateProfit, estimateGrossProfit, quarterMonths, importFields, sumKnown, validMonth} from './profit-calculation.mjs';

const money = new Intl.NumberFormat('th-TH', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const showMoney = cents => cents == null ? 'รอข้อมูล' : money.format(cents / 100);
const currentMonth = () => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit',
}).format(new Date());

const rowsByReportMonth = new WeakMap();
const paymentsByReport = new WeakMap();

function reportMonth(report, month, reconcilePayments = true) {
  if (!report) return report;
  if (!rowsByReportMonth.has(report)) {
    const months = new Map();
    for (const row of report.rows ?? []) {
      if (typeof row[2] !== 'string') continue;
      const key = row[2].slice(0, 7);
      if (!months.has(key)) months.set(key, []);
      months.get(key).push(row);
    }
    rowsByReportMonth.set(report, months);
    paymentsByReport.set(report, reconcilePayments ? reconcileInstallments(report) : {payments:report.payments, costDeposits:report.costDeposits});
  }
  return {meta: report.meta, rows: rowsByReportMonth.get(report).get(month) ?? [], ...paymentsByReport.get(report)};
}

export function createProfit({getRecord, saveRecord, readReport, readSalesReport, readProductsReport, currentSource, canonicalSeller, getCatalog, saveCatalog, getCatalogSource, saveCatalogSource, getExpenses, getExpenseGroups, saveExpenseGroups, commissionUI, payrollRequest}) {
  const $ = id => document.getElementById(id);
  const payrollDialog = createPayrollDialog(payrollRequest, month => records.delete(month));
  $('manual-payroll-open').onclick = () => payrollDialog.open(editMonth.value || currentMonth());
  const issueList = createProfitIssueList({
    panel: $('profit-issue-panel'), summary: $('profit-issue-count'), search: $('profit-issue-search'),
    searchLabel: $('profit-issue-search-label'), kindSelect: $('profit-issue-kind'), pendingButton: $('profit-issue-pending'), reviewedButton: $('profit-issue-reviewed'),
    list: $('profit-issues'), status: $('profit-issue-status'), paging: $('profit-issue-paging'),
    previous: $('profit-issue-prev'), next: $('profit-issue-next'), clearFilter: $('profit-issue-clear'),
    open: (view, lineKey) => commissionUI.openDetails(view, lineKey),
  });
  const inputFields = ['bu', ...importFields];
  const catalogForm = $('profit-catalog-form');
  const catalogStatus = $('profit-catalog-status');
  let catalogRequest;
  let expenseRequest;
  let expenseLoadedAt = 0;
  let generation = 0;
  const readCatalog = () => catalogRequest ??= getCatalog().catch(error => { catalogRequest = undefined; throw error; });
  const baseCostEditor = getCatalogSource && createBaseCostEditor({
    getCatalog,
    saveCatalog: async draft => {
      const saved = await saveCatalog(draft);
      catalogRequest = Promise.resolve(saved);
      return saved;
    },
    getSource: getCatalogSource,
    saveSource: saveCatalogSource,
  });
  function readExpenses() {
    if (!expenseRequest || expenseLoadedAt && Date.now() - expenseLoadedAt >= 300000) {
      expenseLoadedAt = 0;
      expenseRequest = getExpenses().then(data => { expenseLoadedAt = Date.now(); return data; })
        .catch(error => { expenseRequest = undefined; throw error; });
    }
    return expenseRequest;
  }
  const form = $('profit-form');
  const expenseRows = $('company-expense-rows');
  const expenseFields = $('company-expense-fields');
  const expenseGroups = new Map();
  let groupDefinitions = defaultExpenseGroups;
  let expenseCategories = new Map();
  let legacyExpenseRows;
  const expenseRowList = () => [...expenseRows.querySelectorAll('.company-expense-row')];

  function createExpenseGroup(category, descriptions = []) {
    const section = document.createElement('section');
    section.className = 'company-expense-group';
    const title = document.createElement('h3');
    title.textContent = category;
    const heading = document.createElement('div');
    heading.className = 'company-expense-heading';
    heading.append(title);
    if (descriptions.length) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = 'แก้หมวดและรายการย่อย';
      edit.onclick = () => groupEditor.edit(category);
      heading.append(edit);
    }
    const rows = document.createElement('div');
    rows.className = 'company-expense-items';
    section.append(heading, rows);
    expenseRows.append(section);
    return rows;
  }

  function renderExpenseGroups(groups, rows = []) {
    groupDefinitions = groups;
    expenseGroups.clear();
    expenseRows.replaceChildren();
    expenseCategories = new Map(groups.map(group => [group.name, group.items.map(item => item.name)]));
    for (const [category, descriptions] of expenseCategories) {
      expenseGroups.set(category, createExpenseGroup(category, descriptions));
    }
    legacyExpenseRows = createExpenseGroup('หมวดเดิม');
    legacyExpenseRows.parentElement.hidden = true;
    for (const row of rows) addExpenseRow(resolveExpenseNames(row, groups));
  }
  renderExpenseGroups(groupDefinitions);
  const groupEditor = createExpenseGroupEditor({
    readGroups: getExpenseGroups,
    saveGroups: saveExpenseGroups,
    onChange(groups) {
      renderExpenseGroups(groups, expenseItems());
      renderExpenseChart();
      if (!$('expense-summary-panel').hidden) renderExpenseSummary();
    },
  });
  const clearExpenseRows = () => {
    for (const group of [...expenseGroups.values(), legacyExpenseRows]) group.replaceChildren();
  };
  const importFieldsPanel = $('profit-import-fields');
  const importToggle = $('profit-import-convert');
  const importNumbers = ['cifUsd', 'exchangeRate', 'operationsAmount',
    ...importTaxFields.flatMap(field => [field + 'Rate', field + 'Base'])];
  const importValues = () => ({
    ...Object.fromEntries(importNumbers.map(field => {
      const value = form.elements[field].value;
      return [field, value === '' ? null : Number(value)];
    })),
    operationsCurrency: form.elements.operationsCurrency.value,
  });
  let editorData = null;

  function expenseItems() {
    return expenseRowList().map(row => {
      const category = row.querySelector('.company-expense-category-field select').value;
      const description = row.querySelector('.expense-description').value;
      const amount = row.querySelector('input[type="number"]').value;
      const date = row.querySelector('input[type="date"]').value;
      const claim = {...row.claimMeta,recordIndex:row.recordIndex};
      return {category, description, cents: amount === '' ? null : Math.round(Number(amount) * 100), date, ...claim, ...(row.claimForm && {claimForm:row.claimForm})};
    });
  }

  function renderExpenseChart() {
    $('company-expense-legacy').hidden = expenseRowList().length > 0 || (!form.elements.bu.value && !editorData?.bu);
    $('company-expense-confirm-empty').hidden = expenseRowList().length > 0 || !$('company-expense-legacy').hidden;
    legacyExpenseRows.parentElement.hidden = !legacyExpenseRows.children.length;
    const items = expenseItems();
    for (const rows of expenseGroups.values()) rows.parentElement.hidden=!rows.children.length;
    $('claim-empty').hidden=!!items.length || !!editorData?.bu;
    $('company-expense-batch').textContent = items.length + ' รายการในเดือนนี้';
    const groups = new Map();
    for (const {category, cents} of items) {
      const label = category.trim();
      if (label && Number.isSafeInteger(cents) && cents >= 0) groups.set(label, (groups.get(label) ?? 0) + cents);
    }
    const total = [...groups.values()].reduce((sum, value) => sum + value, 0);
    $('company-expense-total').textContent = groups.size ? 'ยอดรวมในฟอร์ม ' + showMoney(total) + ' บาท' : '';
  }

  async function persistClaim(month,version,index,category,description,date,data,total) {
    if (saving || loadedMonth!==month || version!==editVersion) throw Error('กรุณาโหลดเดือนที่ต้องการอีกครั้ง');
    const lines=data.lines.filter(line=>line.cents!=null);
    const firstDate=[data.date,...lines.map(line=>line.date)].find(d=>d?.startsWith(month+'-'));
    const meta={claimant:data.name ?? '',claimTitle:claimTypes[data.type],
      claimPurpose:(data.type==='fuel'?lines.map(l=>l.purpose).filter(Boolean).join(' · '):data.budget ?? '').slice(0,250),
      claimDetails:lines.map(l=>l.place || l.description).filter(Boolean).join(' · ').slice(0,500)};
    const next={category,description,date:date || firstDate || '',
      cents:total,claimForm:data,...meta};
    if (!parseExpenseItems([next],month)) throw Error('กรุณาตรวจหมวดและรายการย่อยก่อนบันทึก');
    const saveClaim={index,revision:editorData?.updatedAt ?? null,item:next};
    const record=await saveRecord(month,{month,saveClaim});
    if (version!==editVersion) return;

    editorData=record;
    records.delete(month);
    return {meta,next};
  }
  $('quick-expense').onclick=()=>{
    if (expenseRowList().length>=100) { saveStatus.textContent='เพิ่มได้สูงสุด 100 รายการต่อเดือน'; return; }
    const row=addExpenseRow({category:'',description:''});
    row.querySelector('.claim-bar button:last-child').click();
    renderExpenseChart();
    row.querySelector('select').focus();
  };
  const newType=$('new-claim-type');
  for (const [key,label] of Object.entries(claimTypes)) if (key!=='purchase') newType.add(new Option(label,key));
  $('new-claim').onclick=()=>{
    const month=editMonth.value,version=editVersion;
    openClaim(null,{type:newType.value,month,groups:expenseCategories},async(data,total,choice)=>{
      const saved=await persistClaim(month,version,-1,choice.category,choice.description,'',data,total);
      if (!saved) return;
      const row=addExpenseRow({...saved.next,recordIndex:editorData.expenseItems.length-1});
      form.elements.bu.value='';
      $('company-expense-zero').checked=false;
      summaryMonth.value=month;
      renderExpenseChart();
      saveStatus.textContent='บันทึกใบเบิกเข้า CRM แล้ว';
      row.scrollIntoView?.({block:'nearest'});
    },()=>{saveStatus.textContent='ส่งออก PDF เท่านั้น ไม่ได้บันทึกเข้า CRM';});
  };

  function addExpenseRow(item) {
    const row = document.createElement('div');
    row.className = 'company-expense-row';
    const category = document.createElement('select');
    const description = document.createElement('select');
    description.className='expense-description';
    const amount = document.createElement('input');
    const date = document.createElement('input');
    const month = $('profit-edit-month').value;
    Object.assign(date, {type: 'date', value: item.date ?? '',
      min: validMonth(month) ? month + '-01' : '',
      max: validMonth(month) ? lastDayOfMonth(month) : '',
    });

    function setOptions(select, placeholder, choices, saved = '') {
      select.replaceChildren(new Option(placeholder, ''), ...choices.map(choice => new Option(choice)));
      if (saved && !choices.includes(saved)) select.add(new Option(saved));
      select.value = saved;
    }

    setOptions(category, 'เลือกหมวดหลัก', [...expenseCategories.keys()], item.category);
    const updateDescriptions = saved => {
      setOptions(description, 'เลือกรายการย่อย', expenseCategories.get(category.value) ?? [], saved);
    };
    updateDescriptions(item.description);
    category.onchange = () => {
      updateDescriptions('');
      (expenseGroups.get(category.value) ?? legacyExpenseRows).append(row);
      category.focus();
      renderExpenseChart();
    };
    Object.assign(amount, {
      type: 'number', min: '0', max: '100000000', step: '0.01',
      value: item.cents == null ? '' : item.cents / 100,
    });
    for (const [caption, control] of [
      ['หมวดหลัก', category], ['รายการย่อย', description], ['วันที่ค่าใช้จ่าย', date], ['จำนวนเงิน (บาท)', amount],
    ]) {
      const label = document.createElement('label');
      label.textContent = caption;
      if (control === category) label.className = 'company-expense-category-field';
      label.append(control);
      row.append(label);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'เอาออก';
    remove.onclick = () => { row.remove(); renderExpenseChart(); };
    row.append(remove);
    row.recordIndex=item.recordIndex ?? -1;
    row.claimMeta=Object.fromEntries(claimFields.filter(({key})=>item[key]).map(({key})=>[key,item[key]]));
    const summary=document.createElement('div');
    summary.className='claim-overview';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = 'เปิดแบบเบิก / บันทึก PDF (A4)';
    row.claimForm = item.claimForm;
    function syncClaim() {
      const doc=row.claimForm;
      amount.readOnly=Boolean(doc);
      if (doc) amount.title='แก้ยอดในแบบเบิก';
      const heading=document.createElement('strong');
      heading.textContent=[row.recordIndex<0?'รอบันทึก':(claimTypes[doc?.type] || 'ค่าใช้จ่าย'),description.value,showMoney(Math.round(Number(amount.value)*100))+' บาท'].join(' • ');
      const detail=document.createElement('span');
      detail.textContent=[doc?.name || row.claimMeta.claimant,thaiDate(doc?.date || date.value),doc?.number,doc?.vendor,doc?.budget || doc?.lines.find(l=>l.description)?.description || doc?.lines.find(l=>l.place)?.place,
        doc ? doc.lines.filter(line=>line.cents!=null).length+' รายการ' : row.claimMeta.claimTitle]
        .filter(Boolean).join(' · ') || 'เลือกประเภทเอกสารเพื่อเริ่มกรอก';
      summary.replaceChildren(heading,detail);
      if (!doc && (row.claimMeta.claimPurpose || row.claimMeta.claimDetails)) {
        const old=document.createElement('small');
        old.textContent=[...new Set([row.claimMeta.claimPurpose,row.claimMeta.claimDetails].filter(Boolean))].join(' · ');
        summary.append(old);
      }
    }
    const type=document.createElement('select');
    type.setAttribute('aria-label','ประเภทเอกสารเบิก');
    for (const [key,label] of Object.entries(claimTypes)) if (key!=='purchase' || item.claimForm?.type==='purchase') type.add(new Option(label,key));
    type.value=row.claimForm?.type ?? (row.claimForm?'cash': /น้ำมัน|ทางด่วน/.test(description.value)?'fuel':
      /ที่พัก|ทริป|เดินทาง/.test(description.value)?'cash':'pr');
    edit.onclick = () => {
      const existing=row.claimForm;
      const changed=existing && ((existing.type==='pr') !== (type.value==='pr') || (existing.type==='fuel') !== (type.value==='fuel') || (existing.pricing && type.value!==existing.type));
      if (changed && !confirm('การใช้แบบใหม่จะแทนที่รายละเอียดแบบเดิมเมื่อเลือกบันทึกเข้า CRM ต้องการเปิดแบบใหม่หรือไม่')) return;
      const version=editVersion;
      openClaim(changed?null:existing, {
        type:type.value,month,replacing:row.recordIndex!==-1, name:(row.claimMeta.claimant || '').split(' / ')[0],
        date:date.value,budget:category.value,description:description.value,
        cents:amount.value===''?null:Math.round(Number(amount.value)*100),
      }, async (data,total) => {
        const saved=await persistClaim(month,version,row.recordIndex,category.value,description.value,date.value,data,total);
        if (!saved) return;
        const {meta,next}=saved;
        if (row.recordIndex===-1) row.recordIndex=editorData.expenseItems.length-1;
        row.claimForm=data;
        row.claimMeta=meta;
        date.value=next.date;
        amount.value=(total/100).toFixed(2);
        form.elements.bu.value='';
        summaryMonth.value=month;
        syncClaim();
        renderExpenseChart();
        saveStatus.textContent='บันทึกใบเบิกนี้เข้า CRM แล้ว';
      }, () => {
        if (row.recordIndex===-1 && !amount.value && !row.claimForm) {row.remove();renderExpenseChart();}
        if (existing) type.value=existing.type ?? 'cash';
        saveStatus.textContent='ส่งออก PDF เท่านั้น ไม่ได้บันทึกใบเบิกเข้า CRM';
      });
    };
    const bar=document.createElement('div');
    bar.className='claim-bar';
    const settings=document.createElement('button');
    settings.type='button';
    settings.textContent='จัดการ';
    settings.setAttribute('aria-expanded','false');
    settings.onclick=()=>{
      const open=row.classList.toggle('managing');
      settings.setAttribute('aria-expanded',String(open));
      settings.textContent=open?'ปิด':'จัดการ';
      syncClaim();
    };
    row.refreshSummary=syncClaim;
    row.addEventListener('change',syncClaim);
    bar.append(summary,type,edit,settings);
    row.append(bar);
    syncClaim();
    (expenseGroups.get(item.category) ?? legacyExpenseRows).append(row);
    return row;
  }

  expenseRows.oninput = event => {
    if (!event.target.dataset.claimField && event.target.type !== 'date') renderExpenseChart();
  };

  const cifItems = $('profit-cif-items');
  let cifModelsRequest;
  let cifProducts = [];
  const cifFacets = ['brand', 'grouping', 'tag', 'model'].map(key => [key, $('profit-cif-' + key)]);
  const productNames = values => [...new Set(values)].sort((a, b) => a.localeCompare(b, 'th'));
  function renderCifFilters() {
    let matches = cifProducts;
    for (const [key, select] of cifFacets) {
      const selected = select.value;
      const values = productNames(matches.map(product => product[key]));
      select.replaceChildren(new Option(key === 'model' ? 'เลือกรุ่น' : 'ทั้งหมด', ''), ...values.map(value => new Option(value)));
      select.value = values.includes(selected) ? selected : '';
      if (select.value) matches = matches.filter(product => product[key] === select.value);
    }
    $('profit-cif-models').replaceChildren(...productNames(matches.map(product => product.model)).map(name => new Option(name)));
  }
  cifFacets.forEach(([, select], index) => {
    select.onchange = () => {
      for (const [, child] of cifFacets.slice(index + 1)) child.value = '';
      renderCifFilters();
    };
  });
  function loadCifModels() {
    if (cifModelsRequest) return cifModelsRequest;
    const version = generation;
    const request = Promise.allSettled([readCatalog(), readProductsReport('receipts'), readProductsReport('invoices')]).then(([catalog, ...reports]) => {
      if (version !== generation) return;
      const segments = reports.find(report => report.value?.segments.length)?.value.segments ?? [];
      const taxonomy = createProductTaxonomy(segments);
      const products = new Map();
      function add(row) {
        const model = row[6].trim();
        if (!model) return;
        const brand = row[7] || 'ยังไม่ระบุ';
        const {grouping, tag} = taxonomy(row);
        products.set(JSON.stringify([brand, grouping, tag, model]), {brand, grouping, tag, model});
      }
      for (const report of reports) for (const row of report.value?.rows ?? []) {
        if (!row[14] && !row[21] && typeof row[6] === 'string') add(row);
      }
      const known = new Set([...products.values()].map(product => product.model));
      for (const {model, group} of [...(catalog.value?.products ?? []), ...(catalog.value?.historicalPrices ?? [])]) {
        if (known.has(model)) continue;
        const row = [];
        row[6] = model;
        row[7] = 'Sigenergy';
        row[17] = group === 'C&I Utility' ? 'C&I' : 'Residential';
        add(row);
      }
      cifProducts = [...products.values()];
      renderCifFilters();
      if (reports.some(report => report.status === 'rejected')) cifModelsRequest = undefined;
    });
    return cifModelsRequest = request;
  }
  function addCifRow(saved = {}) {
    const row = cifItems.insertRow();
    row.setAttribute('role', 'row');
    const model = document.createElement('input');
    Object.assign(model, {type:'search', placeholder:'พิมพ์ชื่อสินค้าหรือรุ่น', value:saved.model ?? '', maxLength:300});
    model.setAttribute('aria-label', 'ค้นหารุ่นสินค้า');
    model.setAttribute('list', 'profit-cif-models');
    const modelCell = row.insertCell();
    modelCell.dataset.caption = 'รุ่นสินค้า';
    modelCell.append(model);
    const exchangeLabel = document.createElement('label');
    exchangeLabel.hidden = true;
    const exchange = document.createElement('input');
    Object.assign(exchange, {type:'number', min:'.000001', max:'1000', step:'.000001', value:saved.exchangeRate ?? ''});
    exchange.dataset.exchangeRate = '';
    exchangeLabel.append('บาทต่อ USD', exchange);
    modelCell.append(exchangeLabel);
    const legacy = Object.hasOwn(saved, 'cif') && !Object.hasOwn(saved, 'cost');
    row.dataset.legacy = String(legacy);
    for (const [key, caption, percentage] of [
      ['cost', 'Cost', false], ['freight', 'Freight', true], ['insurance', 'Insurance', true],
      ['cif', 'CIF (บาท)', false], ['tax', 'Tax', true], ['operations', 'ค่าดำเนินการ', false],
      ['total', 'F (บาท)', false],
    ]) {
      const cell = row.insertCell();
      cell.dataset.caption = caption;
      cell.dataset.column = key;
      if (key === 'total' || (key === 'cif' && !legacy)) {
        const output = document.createElement('output');
        output.dataset.amount = key;
        output.setAttribute('aria-label', caption);
        cell.className = 'profit-cif-result';
        cell.append(output);
        continue;
      }
      if (legacy && key !== 'cif') {
        cell.textContent = '—';
        continue;
      }
      const input = document.createElement('input');
      Object.assign(input, {type:'number', min:'0', max:percentage ? '100' : '10000000000', step:'.01'});
      input.setAttribute('aria-label', caption);
      input.dataset.importField = key;
      const currency = saved.units?.[key] ?? importProductUnits[key];
      input.value = saved[key] == null ? '' : String(currency === '%' ? saved[key] : saved[key] / 100);
      const control = document.createElement('div');
      control.className = 'profit-cif-value';
      control.append(input);
      cell.append(control);
      if (legacy) continue;
      const unit = document.createElement('select');
      unit.dataset.importUnit = key;
      unit.setAttribute('aria-label', 'หน่วย ' + caption);
      const options = [new Option('บาท', 'THB'), new Option('USD', 'USD')];
      if (key !== 'cost') options.push(new Option('%', '%'));
      unit.append(...options);
      unit.value = currency;
      control.append(unit);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'ลบรายการ';
    remove.onclick = () => { row.remove(); renderImport(); };
    row.insertCell().append(remove);
    for (const cell of row.cells) cell.setAttribute('role', 'cell');
    renderImport();
  }
  function readCifRow(row) {
    const model = row.querySelector('input[type=search]').value.trim();
    const units = Object.fromEntries([...row.querySelectorAll('[data-import-unit]')].map(select => [select.dataset.importUnit, select.value]));
    const exchange = row.querySelector('[data-exchange-rate]');
    const hasUsd = Object.values(units).includes('USD');
    if (hasUsd && (!exchange.value || !exchange.validity.valid)) return null;
    const values = {model, units, exchangeRate:hasUsd ? Number(exchange.value) : null};
    for (const field of row.querySelectorAll('[data-import-field]')) {
      const key = field.dataset.importField;
      if (!field.validity.valid || (field.value === '' && key !== 'operations')) return null;
      const value = Number(field.value);
      values[key] = units[key] === '%' ? value : Math.round(value * 100);
    }
    return values;
  }

  $('profit-cif-add').onclick = () => {
    if (cifItems.children.length >= 100) return;
    if (cifItems.querySelector('[data-legacy="true"]')) {
      saveStatus.textContent = 'เดือนนี้มี CIF แบบเดิม กรุณาลบรายการเดิมก่อนเปลี่ยนไปใช้สูตรรายรุ่น';
      return;
    }
    importToggle.checked = false;
    const model = $('profit-cif-model').value;
    addCifRow({model});
    void loadCifModels();
    cifItems.lastElementChild.querySelector(model ? '[data-import-field=cost]' : 'input[type=search]').focus();
  };

  function renderImport() {
    importToggle.disabled = cifItems.children.length > 0;
    form.elements.cif.closest('label').hidden = cifItems.children.length > 0;
    $('profit-import-conversion').hidden = !importToggle.checked;
    const calculated = Boolean(cifItems.querySelector('[data-legacy="false"]'));
    $('profit-import-options').hidden = calculated;
    $('profit-import-legacy').hidden = importToggle.checked || calculated;
    $('profit-cif-empty').hidden = cifItems.children.length > 0;
    const totals = [];
    for (const row of cifItems.children) {
      const selectors = [...row.querySelectorAll('[data-import-unit]')];
      for (const select of selectors) {
        const input = row.querySelector('[data-import-field="' + select.dataset.importUnit + '"]');
        input.max = select.value === '%' ? '100' : '10000000000';
      }
      row.querySelector('[data-exchange-rate]').parentElement.hidden = !selectors.some(select => select.value === 'USD');
      const data = readCifRow(row);
      const amounts = data && row.dataset.legacy === 'false' ? calculateImportProduct(data) : null;
      const cif = row.querySelector('[data-amount="cif"]');
      if (cif) cif.textContent = amounts ? showMoney(amounts.cif) : '—';
      row.querySelector('[data-amount="total"]').textContent = amounts ? showMoney(amounts.total) : '—';
      totals.push(data?.model ? (calculated ? amounts?.total : data.cif) : null);
    }
    const legacyAmounts = importFields.map(field => {
      const value = form.elements[field].value;
      return value === '' ? null : Math.round(Number(value) * 100);
    });
    if (totals.length && !calculated) legacyAmounts[0] = sumKnown(totals);
    const converted = importToggle.checked ? calculateImportEntry(importValues()) : null;
    const total = calculated ? sumKnown(totals) : importToggle.checked
      ? (converted ? sumKnown(Object.values(converted)) : null) : sumKnown(legacyAmounts);
    $('profit-cif-grand-total').textContent = total == null ? '—' : showMoney(total) + ' บาท';
    $('profit-cif-status').textContent = total == null ? 'กรอกข้อมูลให้ครบเพื่อดูยอดรวม' : '';
    for (const field of importNumbers) form.elements[field].disabled = !importToggle.checked;
    for (const field of importFields) form.elements[field].disabled = importToggle.checked || calculated;
    const amounts = calculateImportEntry(importValues());
    $('profit-import-total').textContent = amounts
      ? 'CIF ' + showMoney(amounts.cif) + ' · อากร ' + showMoney(amounts.duty) +
        ' · สรรพสามิต ' + showMoney(amounts.excise) + ' · VAT ' + showMoney(amounts.vat) +
        ' · ค่าดำเนินการ ' + showMoney(amounts.operations) + ' · รวม ' +
        showMoney(Object.values(amounts).reduce((sum, value) => sum + value, 0)) + ' บาท'
      : 'กรอกยอด อัตราแลกเปลี่ยน อัตราภาษี และฐานภาษีที่เกี่ยวข้องให้ครบ';
  }
  importFieldsPanel.oninput = renderImport;

  const submit = form.querySelector('button[type="submit"]');
  const controls = [...form.elements].filter(element => element !== $('profit-edit-month') && !expenseRows.contains(element));
  const editMonth = $('profit-edit-month');
  const seller = $('profit-seller');
  for (const [id, th, en] of buSigSellers) seller.add(new Option(th + ' / ' + en, id));
  const fromField = $('profit-from');
  const toField = $('profit-to');
  const cashFromField = $('profit-cash-from');
  const cashToField = $('profit-cash-to');
  const dates = [fromField, toField, cashFromField, cashToField];
  const saveStatus = $('profit-save-status');
  const records = new Map();
  let reportVersion = 0;
  let editVersion = 0;
  let loadedMonth;
  let saving = false;

  async function get(month) {
    if (records.has(month)) return records.get(month);
    const pending = getRecord(month);
    records.set(month, pending);
    try { return await pending; }
    catch (error) {
      if (records.get(month) === pending) records.delete(month);
      throw error;
    }
  }

  function appendRow(body, values, total = false) {
    const row = body.insertRow();
    if (total) row.className = 'profit-total';
    for (const value of values) row.insertCell().textContent = value;
    return row;
  }

  async function render() {
    const version = ++reportVersion;
    const [from, to, cashFrom, cashTo] = dates.map(field => field.value);
    const scope = seller.value;
    const individual = scope && scope !== 'bu';
    const sellerMatches = name => {
      if (!scope) return true;
      const id = buSigSellerId(name) ?? buSigSellerId(canonicalSeller(name));
      return scope === 'bu' ? Boolean(id) : id === scope;
    };
    const status = $('profit-status');
    $('profit-results').hidden = true;
    if (dates.some(field => !field.value || !field.validity.valid) || from > to || cashFrom > cashTo) {
      status.textContent = 'กรุณาเลือกวันที่เริ่มต้นและสิ้นสุดให้ถูกต้องทั้งสองช่วง';
      return;
    }
    status.textContent = 'กำลังอ่านข้อมูลกำไร…';
    const source = currentSource();
    const salesMonths = monthsInRange(from, to);
    const months = monthsInRange(cashFrom, cashTo);
    const inputMonths = [...new Set([...salesMonths, ...months])];
    async function loadInputs() {
      const inputs = new Map();
      for (let offset = 0; offset < inputMonths.length; offset += 6) {
        if (version !== reportVersion) break;
        await Promise.all(inputMonths.slice(offset, offset + 6).map(async key => inputs.set(key, await get(key))));
      }
      return inputs;
    }
    const expenseResult = readExpenses().then(costs => ({costs}), error => ({error}));
    const renderStarted = performance.now();
    try {
      const [cashReport, salesReport, inputs, catalog, rules, review, workbook] = await Promise.all([
        readReport('receipts'), readSalesReport(source), loadInputs(), readCatalog(), commissionUI.readRules(), commissionUI.readReview(), baseCostEditor?.loadSource(),
      ]);
      if (version !== reportVersion) return;
      const selected = salesMonths.map(key => priceSigSales(reportMonth(salesReport, key, false), key, catalog, {from, to, sellerMatches, rules, workbook, datedPricing:true, ...review, dashboardRevenue:true}));
      const adminExpenses = individual ? null : adminExpensesForRange(salesMonths, inputs, from, to);
      const dashboardSales = salesReport.dashboardRows.filter(row =>
        !row[14] && row[7] === 'Sigenergy' && matchesDateRange(row[2], from, to) && sellerMatches(row[3]));
      const monthly = {
        sales: sumKnown(dashboardSales.map(row => Number.isFinite(row[12]) ? Math.round(row[12] * 100) : null)),
        base: sumKnown(selected.map(row => row.base)),
        commission: sumKnown(selected.map(row => row.commission)),
        bu: adminExpenses && !adminExpenses.undated ? adminExpenses.subtotal ?? 0 : null,
      };
      const referenceCostLines = selected.reduce((total, row) => total + row.referenceCostLines, 0);
      const partial = field => {
        const values = selected.map(row => row[field]).filter(Number.isSafeInteger);
        return values.length ? sumKnown(values) : null;
      };
      const heldInstallments = new Set(salesReport.heldInstallmentReceiptIds);
      const eligibleCash = heldInstallments.size ? {...cashReport,
        rows:cashReport.rows.filter(row => !heldInstallments.has(String(row[0]))),
        receiptTotals:cashReport.receiptTotals.filter(row => !heldInstallments.has(String(row[0]))),
      } : cashReport;
      const cashPricing = months.map(key => ({
        ...inputs.get(key),
        ...priceSigSales(reportMonth(eligibleCash, key), key, catalog, {from: cashFrom, to: cashTo, sellerMatches, rules, workbook, datedPricing:true, ...review}),
      }));
      const issueRows = new Map();
      for (const [view, periods] of [['sales', selected], ['cash', cashPricing]]) {
        for (const issue of periods.flatMap(row => row.issues)) {
          if (!issueRows.has(issue.lineKey)) issueRows.set(issue.lineKey, {...issue, view, reasons: new Map()});
          issueRows.get(issue.lineKey).reasons.set(issue.kind, issue.reason);
        }
      }
      const pendingBase = new Set(selected.flatMap(row => row.issues)
        .filter(issue => issue.kind === 'B').map(issue => issue.lineKey));
      const reviewedRows = new Map();
      for (const [view, periods] of [['sales', selected], ['cash', cashPricing]]) {
        for (const item of periods.flatMap(row => row.commissionItems)) {
          const pending = issueRows.get(item.lineKey);
          if (pending && item.reviewProblem && item.reviewProblem.problem !== 'resolved') pending.reasons.set('admin', commissionProblemText(item.reviewProblem));
          if (!item.reviewNotes.length || pending || reviewedRows.has(item.lineKey)) continue;
          reviewedRows.set(item.lineKey, {...item, view, documentKey: item.source + ':' + item.id,
            reasons: new Map(item.reviewNotes)});
        }
      }
      issueList.update(issueRows.values(), pendingBase, reviewedRows.values());
      $('profit-sales-basis').textContent = source === 'invoices'
        ? 'ยอดขายสุทธิ Sigenergy จากแดชบอร์ด · ชำระครบ 100% ก่อน VAT · ต้นทุนและค่าคอมรวมงวดตามสินค้า · ตามวันที่ออก INV'
        : 'ยอดขายสุทธิ Sigenergy จากแดชบอร์ด · ชำระครบ 100% ก่อน VAT · ต้นทุนและค่าคอมรวมงวดตามสินค้า · ตามวันที่ออก RE งวดสุดท้าย';
      function renderTotals(costs, expenseError) {
        const recordedSalaryMonths = salesMonths.filter(key => Array.isArray(inputs.get(key)?.manualSalary)).length;
        const salaryDocs = salesMonths.flatMap(key => inputs.get(key)?.manualSalary ?? [])
          .filter(doc => matchesDateRange(doc.date, from, to));
        const salarySubtotal = recordedSalaryMonths ? sumKnown(salaryDocs.flatMap(doc => scope
          ? doc.allocations.filter(part => part.sellerId && (scope === 'bu' || part.sellerId === scope)).map(part => part.cents)
          : [doc.cents])) : null;
        const cashMonths = cashPricing.map((priced, index) => {
          const month = months[index];
          const excluded = new Set(priced.excludedExpenseNumbers ?? []);
          const expenses = (costs?.months[month]?.expenses ?? []).filter(doc =>
            matchesDateRange(doc.date, cashFrom, cashTo) && !excluded.has(doc.number?.toUpperCase()));
          const importExpenses = costs && !individual ? (costs.months[month]?.importExpenses ?? [])
            .filter(doc => matchesDateRange(doc.date, cashFrom, cashTo)) : null;
          return {...priced, importExpenses, expenses: costs && !individual ? expenses : null};
        });
        const result = calculateProfit({...monthly, salary: recordedSalaryMonths === salesMonths.length ? salarySubtotal : null}, cashMonths);
        const operating = $('profit-operating');
        operating.replaceChildren();
        const matchedBase = partial('matchedBase');
        const matchedCommission = partial('matchedCommission');
        function addReviewAction(cell, label, count, open) {
          if (!count) return;
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'profit-review-action';
          button.textContent = label;
          button.setAttribute('aria-label', label + ' ' + count + ' รายการ');
          const badge = document.createElement('span');
          badge.textContent = count.toLocaleString('th-TH');
          button.append(badge);
          button.onclick = open;
          const actions = document.createElement('div');
          actions.className = 'profit-review-actions';
          actions.append(button);
          cell.append(actions);
        }
        function addNote(cell, message) {
          const note = document.createElement('small');
          note.className = 'profit-base-note';
          note.textContent = message;
          cell.append(note);
        }
        function commissionReview(cell, periods, mode, month) {
          const pending = periods.reduce((sum, period) => sum +
            period.commissionItems.filter(item => !item.paymentPending && item.commissionCents == null).length, 0);
          if (pending && periods.some(period => period.matchedCommission != null)) addNote(cell, 'ยอดบางส่วน');
          addReviewAction(cell, 'ตรวจค่าคอม', pending,
            () => commissionUI.openDetails(mode, undefined, {pendingCommission:true, month}));
        }
        const baseLabel = referenceCostLines ? 'B · Base Cost (รวมต้นทุนอ้างอิง)' : 'B · Base Cost';
        const shownBase = monthly.base ?? matchedBase;
        const shownCommission = monthly.commission ?? matchedCommission;
        const provisionalGross = estimateGrossProfit(monthly.sales, shownBase, shownCommission);
        const shownD = adminExpenses ? adminExpenses.subtotal ?? 0 : null;
        const provisionalNet = estimateGrossProfit(result.gross ?? provisionalGross, shownD, salarySubtotal);
        for (const [label, value, total] of [
          ['A · ยอดขายสุทธิ', monthly.sales], [baseLabel, shownBase],
          ['C · ค่าคอมมิชชัน', shownCommission],
          [referenceCostLines ? 'Gross Profit อ้างอิง (A − B − C)' : 'Gross Profit (A − B − C)', result.gross ?? provisionalGross, true], ['D · ค่าใช้จ่ายที่แอดมินบันทึก', shownD],
          ['E · เงินเดือน', salarySubtotal], [referenceCostLines ? 'Net Profit อ้างอิง (Gross Profit − D − E)' : 'Net Profit (Gross Profit − D − E)', result.operatingNet ?? provisionalNet, true],
        ]) {
          const row = appendRow(operating, [label, showMoney(value)], total);
          if (label.startsWith('Gross Profit') && result.gross == null) {
            addNote(row.cells[1], 'เบื้องต้น · รอตรวจให้ครบ');
          }
          if (label.startsWith('Net Profit') && result.operatingNet == null && provisionalNet != null) {
            addNote(row.cells[1], 'เบื้องต้น · รอตรวจให้ครบ');
          }
          if (label.startsWith('D ·') && adminExpenses) {
            if (adminExpenses.missingMonths) addNote(row.cells[1], adminExpenses.subtotal == null
              ? 'ยังไม่มีค่าใช้จ่ายที่แอดมินบันทึกในเดือนที่เลือก' : 'ยังมีเดือนที่ไม่มีบันทึกค่าใช้จ่าย');
            if (adminExpenses.undated) addNote(row.cells[1],
              'ค่าใช้จ่ายรายเดือนที่ไม่ระบุวัน ' + showMoney(adminExpenses.undated) + ' บาท');
          }
          if (label.startsWith('E ·')) addNote(row.cells[1], recordedSalaryMonths === salesMonths.length
            ? 'ยอดที่แอดมินบันทึกตามวันที่จ่าย' : recordedSalaryMonths
              ? 'ยอดบางส่วน · ยังบันทึกไม่ครบทุกเดือน' : 'ยังไม่มีเงินเดือนที่แอดมินบันทึก');
          if (label === 'C · ค่าคอมมิชชัน') commissionReview(row.cells[1], selected, 'sales');
          if (label !== baseLabel) continue;
          if (monthly.base == null) {
            const note = document.createElement('small');
            note.className = 'profit-base-note';
            note.textContent = matchedBase != null ? 'ยอดเฉพาะรายการที่ผ่านตรวจ' :
              catalog ? 'ยังไม่มีรายการที่คำนวณต้นทุนได้' : 'ยังไม่มีตาราง BaseCost ที่ใช้คำนวณ';
            row.cells[1].append(note);
          }
          addReviewAction(row.cells[1], 'ตรวจต้นทุน', pendingBase.size, () => issueList.showBase());
        }
        const cash = $('profit-cash');
        cash.replaceChildren();
        const knownSubtotal = values => {
          const known = values.filter(Number.isSafeInteger);
          return known.length ? sumKnown(known) : null;
        };
        const cashCommission = (row, periods) => row.commission ?? knownSubtotal(periods.map(period => period.matchedCommission));
        const cashRow = (label, row, periods, month, importExpenses, total = false) => {
          const shownCommission = cashCommission(row, periods);
          const rendered = appendRow(cash, [label, ...[row.sales, shownCommission, row.importCost, row.expenses].map(showMoney)], total);
          commissionReview(rendered.cells[2], periods, 'cash', month);
          if (!importExpenses.length) return;
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = 'ดูรายละเอียด F (' + importExpenses.length.toLocaleString('th-TH') + ' บรรทัด)';
          const list = document.createElement('ul');
          for (const doc of importExpenses) {
            const item = document.createElement('li');
            const status = {awaiting: 'รอดำเนินการ', paid: 'จ่ายแล้ว', paidByPaymentSlip: 'จ่ายแล้ว'}[doc.status] ?? doc.status;
            item.textContent = [doc.group, doc.number, doc.date, status, doc.category, doc.project, doc.description,
              showMoney(doc.cents) + (doc.cents == null ? '' : ' บาทก่อน VAT')].filter(Boolean).join(' · ');
            list.append(item);
          }
          details.append(summary, list);
          rendered.cells[3].append(details);
        };
        months.forEach((key, i) => cashRow(key, result.cash[i], [cashPricing[i]], key, cashMonths[i].importExpenses ?? []));
        cashRow('รวมช่วงที่เลือก', result.cashTotals, cashPricing, undefined,
          cashMonths.flatMap(row => row.importExpenses ?? []), true);
        const cashNet = $('profit-cash-net');
        const cashSales = result.cashTotals.sales ?? knownSubtotal(result.cash.map(row => row.sales));
        const cashCosts = result.cashTotals.importCost ?? knownSubtotal(result.cash.map(row => row.importCost));
        const cashExpenses = result.cashTotals.expenses ?? knownSubtotal(result.cash.map(row => row.expenses));
        const preliminaryCashNet = estimateGrossProfit(cashSales,
          (cashCommission(result.cashTotals, cashPricing) ?? 0) + (cashCosts ?? 0), cashExpenses);
        cashNet.textContent = showMoney(result.cashNet ?? preliminaryCashNet);
        if (result.cashNet == null && preliminaryCashNet != null) addNote(cashNet, 'เบื้องต้น · รอตรวจให้ครบ');
        $('profit-expense-links').replaceChildren(...[...cashMonths.flatMap(row => (row.expenses ?? []).map(doc => ({...doc, type: 'G'})))].map(doc => {
          const item = document.createElement('li');
          item.textContent = doc.type + ' · ' + doc.number + ' · ' + doc.date +
            (doc.dateSource === 'document' ? ' (วันที่เอกสาร)' : '') + ' · ' + showMoney(doc.cents) + ' บาท';
          return item;
        }));
        const notes = [];
        if (expenseError) notes.push('อ่านค่าใช้จ่ายจาก FlowAccount ไม่สำเร็จ · ' + expenseError.message);
        else if (!costs) notes.push('แสดงยอดขายและต้นทุนแล้ว · กำลังอ่านค่าใช้จ่ายจาก FlowAccount…');
        const paymentsPending = new Set([...selected, ...cashPricing].flatMap(period =>
          period.issues.filter(issue => issue.kind === 'payment').map(issue => issue.documentKey)));
        if (paymentsPending.size) notes.push('รายรับและรายจ่ายจริง · พักยอด ' + paymentsPending.size + ' เอกสารที่ยังยืนยันชำระครบ 100% ไม่ได้');
        if (referenceCostLines) notes.push('B ใช้ราคา DDP ใน BaseCost เป็นราคาอ้างอิงสำหรับ ' +
          referenceCostLines.toLocaleString('th-TH') + ' รายการที่ขายก่อนวันที่ตารางมีผล');
        if (individual) notes.push('D, F และ G เป็นยอดรวมของ BU จึงยังไม่มีส่วนจัดสรรรายบุคคล');
        if (salesMonths.some(key => !containsFullMonth(key, from, to)) ||
            months.some(key => !containsFullMonth(key, cashFrom, cashTo))) {
          notes.push('ยอดรายเดือนที่ไม่ระบุวันจะแสดงเป็นยอดอ้างอิงเมื่อเลือกไม่เต็มเดือน');
        }
        if (costs && (result.operatingNet == null || result.cashNet == null)) notes.push('กำไรสุทธิเป็นยอดเบื้องต้นระหว่างรอตรวจ');
        status.textContent = notes.join(' · ');
      }
      const sortedItems = periods => periods.flatMap(period => period.commissionItems)
        .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
      commissionUI.setReports({
        sales: {title: 'ยอดขาย', items: sortedItems(selected), source, from, to},
        cash: {title: 'รายรับจริง', items: sortedItems(cashPricing), source: 'receipts', from: cashFrom, to: cashTo},
      });
      $('profit-commission-sales').onclick = () => commissionUI.openDetails('sales');
      $('profit-commission-cash').onclick = () => commissionUI.openDetails('cash');
      renderTotals();
      $('profit-results').hidden = false;
      performance.measure('crm:profit:sales-ready', {start:renderStarted, end:performance.now()});
      const {costs, error} = await expenseResult;
      if (version !== reportVersion) return;
      renderTotals(costs, error);
      performance.measure('crm:profit:expenses-finished', {start:renderStarted, end:performance.now()});
    } catch (error) {
      if (version === reportVersion) status.textContent = error.message;
    }
  }

  async function loadEditor() {
    const version = ++editVersion;
    const month = editMonth.value;
    loadedMonth = undefined;
    for (const control of controls) control.disabled = true;
    if (!validMonth(month)) { saveStatus.textContent = 'กรุณาเลือกเดือนที่จะบันทึก'; return; }
    saveStatus.textContent = 'กำลังอ่านข้อมูลเดือนที่เลือก…';
    try {
      const data = await get(month);
      if (!importFieldsPanel.hidden) void loadCifModels();
      if (version !== editVersion) return;
      cifItems.replaceChildren();
      for (const item of data?.importItems ?? []) addCifRow(item);
      const calculatedItems = data?.importItems?.some(item => Object.hasOwn(item, 'cost'));
      for (const field of inputFields) {
        const value = calculatedItems && importFields.includes(field) ? null : data?.[field];
        form.elements[field].value = value == null ? '' : (value / 100).toFixed(2);
      }
      if (cifItems.children.length) form.elements.cif.value = '';
      editorData = data;
      $('profit-import-options').open = Boolean(!calculatedItems && importFields.some(field => data?.[field] != null));
      $('company-expense-zero').checked = data?.bu === 0 && !data?.expenseItems?.length;
      clearExpenseRows();
      for (const [recordIndex,item] of (data?.expenseItems ?? []).entries())
        addExpenseRow({...resolveExpenseNames(item, groupDefinitions),recordIndex});
      if (expenseRowList().length) form.elements.bu.value = '';
      renderExpenseChart();
      importToggle.checked = !cifItems.children.length && (Boolean(data?.importEntry) || !importFields.some(field => data?.[field] != null));
      for (const field of importNumbers) form.elements[field].value = data?.importEntry?.[field] ?? '';
      form.elements.operationsCurrency.value = data?.importEntry?.operationsCurrency ?? 'THB';
      form.elements.excludedExpenseNumbers.value = (data?.excludedExpenseNumbers ?? []).join('\n');
      loadedMonth = month;
      for (const control of controls) {
        control.disabled = control.tagName === 'FIELDSET' && control.hidden;
      }
      renderImport();
      saveStatus.textContent = data ? 'แก้ไขรายการของเดือนนี้ได้' : 'ยังไม่มีข้อมูลเดือนนี้';
    } catch (error) {
      if (version === editVersion) saveStatus.textContent = error.message;
    }
  }

  const scheduleDialog = $('profit-price-schedule-dialog');
  const scheduleForm = $('profit-price-schedule-form');
  const scheduleRows = $('profit-price-schedule-rows');
  const scheduleStatus = $('profit-price-schedule-status');

  function addScheduleRow(period = {}) {
    const row = document.createElement('div');
    row.className = 'profit-price-period';
    const revision = document.createElement('input');
    Object.assign(revision, {type:'text', maxLength:80, required:true, readOnly:Boolean(period.revision), value:period.revision ?? ''});
    const from = document.createElement('input');
    Object.assign(from, {type:'date', required:true, value:period.from ?? ''});
    const file = document.createElement('input');
    Object.assign(file, {type:'file', accept:'.xlsx', required:!period.revision});
    for (const [caption, field] of [['ฉบับราคา', revision], ['เริ่มใช้วันที่', from], ['แทนที่หรือเพิ่มไฟล์ Excel', file]]) {
      const label = document.createElement('label');
      label.append(caption, field);
      row.append(label);
    }
    if (period.filename) {
      const filename = document.createElement('small');
      filename.textContent = period.filename;
      row.append(filename);
    }
    if (!period.revision) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'ลบแถว';
      remove.onclick = () => row.remove();
      row.append(remove);
    }
    scheduleRows.append(row);
  }

  $('profit-price-schedule-open').onclick = async () => {
    const version = generation;
    scheduleDialog.showModal();
    scheduleRows.replaceChildren();
    scheduleStatus.textContent = 'กำลังอ่านฉบับราคา…';
    const buttons = scheduleForm.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    try {
      const catalog = await readCatalog();
      if (version !== generation) return;
      if (!catalog) throw Error('กรุณานำเข้าตาราง BaseCost ก่อนตั้งฉบับราคา');
      for (const period of priceSchedule(catalog)) addScheduleRow(period);
      scheduleStatus.textContent = '';
      for (const button of buttons) button.disabled = false;
    } catch (error) {
      if (version === generation) scheduleStatus.textContent = error.message;
    }
  };
  $('profit-price-schedule-add').onclick = () => {
    if (scheduleRows.children.length < 25) addScheduleRow();
  };
  scheduleForm.onsubmit = async event => {
    event.preventDefault();
    const version = generation;
    const controls = [...scheduleForm.elements];
    if (!scheduleRows.children.length || controls.some(control => control.disabled)) return;
    for (const control of controls) control.disabled = true;
    scheduleStatus.textContent = 'กำลังบันทึกฉบับราคา…';
    try {
      const periods = [...scheduleRows.children].map(row => {
        const [revision, from, file] = row.querySelectorAll('input');
        return {revision:revision.value.trim(), from:from.value, file:file.files[0]};
      });
      if (periods.some(period => !period.revision || !validPriceDate(period.from)) ||
          ['revision', 'from'].some(key => new Set(periods.map(period => period[key])).size !== periods.length)) {
        throw Error('กรุณาตั้งชื่อฉบับและวันเริ่มใช้ให้ครบและไม่ซ้ำกัน');
      }
      const latest = await getCatalog();
      const priceSchedule = [];
      let historicalPrices = [...(latest.historicalPrices ?? [])];
      for (const {revision, from, file} of periods) {
        let filename = latest.priceSchedule?.find(period => period.revision === revision)?.filename;
        if (file) {
          if (file.size > 500000) throw Error('ไฟล์ Excel ต้องมีขนาดไม่เกิน 500 KB');
          const bytes = new Uint8Array(await file.arrayBuffer());
          const products = await readBaseCostWorkbook(btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')), true);
          historicalPrices = historicalPrices.filter(product => product.revision !== revision);
          historicalPrices.push(...products.map(product => ({...product, revision})));
          filename = file.name;
        }
        priceSchedule.push({revision, from, filename});
      }
      if (version !== generation) return;
      const saved = await saveCatalog({...latest, priceSchedule, historicalPrices});
      if (version !== generation) return;
      catalogRequest = Promise.resolve(saved);
      scheduleDialog.close();
      render();
    } catch (error) {
      if (version === generation) scheduleStatus.textContent = error.message;
    } finally {
      for (const control of controls) control.disabled = false;
    }
  };

  catalogForm.onsubmit = async event => {
    event.preventDefault();
    const button = catalogForm.querySelector('button');
    const version = generation;
    button.disabled = true;
    catalogStatus.textContent = 'กำลังบันทึกตารางราคา…';
    try {
      const file = $('profit-catalog-file').files[0];
      if (!file || file.size > 150000) throw Error('กรุณาเลือกไฟล์ JSON ขนาดไม่เกิน 150 KB');
      const catalog = JSON.parse(await file.text());
      const historical = !catalog.products && Array.isArray(catalog.historicalPrices);
      const current = await getCatalog();
      if (historical && !current) throw Error('ต้องมีตารางราคา BaseCost ปัจจุบันก่อนนำเข้าราคาอ้างอิง Q3');
      const draft = historical ? {...current, historicalPrices: catalog.historicalPrices} :
        {...catalog, effectiveFrom: $('profit-catalog-date').value,
          historicalPrices: catalog.historicalPrices ?? current?.historicalPrices, priceSchedule: current?.priceSchedule};
      const saved = await saveCatalog(draft);
      if (version !== generation) return;
      catalogRequest = Promise.resolve(saved);
      catalogForm.reset();
      if ($('basecost-panel').open) baseCostEditor?.load();
      catalogStatus.textContent = historical ? 'นำเข้าราคาอ้างอิง Q3 แล้ว · ' + saved.historicalPrices.length + ' รายการ' : 'นำเข้าตารางราคา ' + saved.version + ' แล้ว · ' + saved.products.length + ' รายการ';
    } catch (error) {
      if (version === generation) catalogStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };

  for (const filter of [...dates, seller]) filter.onchange = render;
  editMonth.onchange = loadEditor;
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving || loadedMonth !== editMonth.value) return;
    const month = loadedMonth;
    const version = editVersion;
    const company = !expenseFields.hidden;
    const payload = {month, expenseNumbers: null, excludedExpenseNumbers: editorData?.excludedExpenseNumbers ?? [],
      expenseItems: editorData?.expenseItems ?? [], importItems: editorData?.importItems ?? [], importEntry: editorData?.importEntry ?? null};
    for (const field of inputFields) payload[field] = editorData?.[field] ?? null;
    if (company) {
      const items = expenseItems();
      const invalid = items.findIndex(item => !parseExpenseItems([item], month));
      if (invalid !== -1) {
        const row = expenseRowList()[invalid];
        const item = items[invalid];
        const missing = item.category ? item.description ? 'input[type="number"]' : '.expense-description' :
          '.company-expense-category-field select';
        if (!row.classList.contains('managing')) row.querySelector('.claim-bar button:last-child').click();
        row.querySelector(missing).focus();
        saveStatus.textContent = 'กรุณาเลือกหมวด รายการย่อย และกรอกจำนวนเงินให้ครบในรายการที่ ' + (invalid + 1);
        return;
      }
      payload.expenseItems = parseExpenseItems(items, month);
      const value = form.elements.bu.value;
      payload.bu = payload.expenseItems.length ? null :
        !$('company-expense-legacy').hidden && value !== '' ? Math.round(Number(value) * 100) :
          $('company-expense-zero').checked ? 0 : null;
    } else {
      payload.excludedExpenseNumbers = form.elements.excludedExpenseNumbers.value.trim().toUpperCase().split(/[\s,]+/).filter(Boolean);
      payload.importItems = [...cifItems.children].map(readCifRow);
      if (payload.importItems.some(item => !item?.model || (Object.hasOwn(item, 'cost') && !calculateImportProduct(item)))) {
        saveStatus.textContent = 'กรุณากรอกสินค้าและต้นทุนให้ครบ รวมถึงอัตราแลกเปลี่ยนสำหรับแถวที่ใช้ USD';
        return;
      }
      payload.importEntry = importToggle.checked ? importValues() : null;
      if (payload.importEntry && !calculateImportEntry(payload.importEntry)) {
        saveStatus.textContent = 'กรุณากรอกข้อมูลต้นทุนนำเข้าให้ครบ หรือเลือกบันทึกยอดเป็นบาท';
        return;
      }
      for (const field of importFields) {
        const value = field === 'cif' && payload.importItems.length ? '' : form.elements[field].value;
        payload[field] = value === '' ? null : Math.round(Number(value) * 100);
      }
    }
    saving = true;
    for (const input of expenseRows.querySelectorAll('select, input, textarea, button')) input.disabled = true;
    editMonth.disabled = true;
    for (const control of controls) control.disabled = true;
    saveStatus.textContent = 'กำลังบันทึกและตรวจเอกสารค่าใช้จ่าย…';
    try {
      const data = await saveRecord(month, payload);
      if (version !== editVersion) return;
      records.delete(month);
      editorData = data;
      if (company && data.expenseItems.length) {
        form.elements.bu.value = '';
        expenseRowList().forEach((row,index)=>{row.recordIndex=index;row.refreshSummary();});
      }
      if (!company) {
        fromField.value = month + '-01';
        toField.value = lastDayOfMonth(month);
      }
      if (company) {
        summaryMonth.value = month;
        if (!$('expense-summary-panel').hidden) renderExpenseSummary();
      }
      saveStatus.textContent = company ? 'บันทึกแล้ว ' + data.expenseItems.length + ' รายการ' : 'บันทึกใน CRM แล้ว';
    } catch (error) {
      if (version === editVersion) saveStatus.textContent = error.message;
    } finally {
      if (version === editVersion) {
        saving = false;
        for (const input of expenseRows.querySelectorAll('select, input, textarea, button'))
          input.disabled = false;
        editMonth.disabled = false;
        for (const control of controls) {
          control.disabled = control.tagName === 'FIELDSET' && control.hidden;
        }
        renderImport();
      }
    }
  };
  let summaryVersion = 0;
  const summaryMonth = $('expense-summary-month');
  const summaryChart = createExpenseSummaryChart({
    canvas: $('expense-pie'), legend: $('company-expense-chart'), layout: $('expense-chart-layout'),
    details: $('expense-chart-details'), heading: $('expense-chart-heading'), subtotal: $('expense-chart-subtotal'),
    breakdown: $('expense-chart-breakdown'), rows: $('expense-chart-rows'), empty: $('expense-chart-empty'), showMoney,
  });
  async function renderExpenseSummary() {
    const version = ++summaryVersion;
    const month = summaryMonth.value;
    const total = $('expense-summary-total');
    summaryChart.render(new Map());
    if (!validMonth(month)) {
      total.textContent = 'เลือกเดือนที่ต้องการดู';
      return;
    }
    total.textContent = 'กำลังอ่านยอดค่าใช้จ่าย…';
    try {
      const data = await get(month);
      if (version !== summaryVersion) return;
      const groups = new Map();
      for (const item of data?.expenseItems ?? []) {
        const resolved = resolveExpenseNames(item, groupDefinitions);
        const {category, cents} = resolved;
        if (!groups.has(category)) groups.set(category, {cents: 0, items: []});
        const group = groups.get(category);
        group.cents += cents;
        group.items.push(resolved);
      }
      if (!groups.size && data?.bu != null) groups.set('ยอดรวมแบบเดิม', {cents: data.bu, items: []});
      total.textContent = data?.bu == null ? 'ยังไม่มีค่าใช้จ่ายที่บันทึกสำหรับเดือนนี้' :
        showMoney(data.bu) + ' บาท';
      summaryChart.render(groups);
    } catch (error) {
      if (version === summaryVersion) total.textContent = error.message;
    }
  }

  const page = {
    async catalogForMapping() {
      const [catalog, workbook] = await Promise.all([getCatalog(), baseCostEditor?.loadSource()]);
      return catalog && {...catalog, products: catalog.products.map(product => ({
        ...product, displayName: workbookModel(workbook, catalog, product),
      }))};
    },
    showCompanyExpenses(view) {
      const summary = view === 'summary';
      $('expense-summary-panel').hidden = !summary;
      $('expense-entry-panel').hidden = summary;
      for (const button of $('company-expense-tabs').querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.dataset.expenseView === view));
      }
      if (summary) {
        summaryMonth.value ||= editMonth.value || currentMonth();
        groupEditor.load();
        renderExpenseSummary();
      } else {
        editMonth.value ||= summaryMonth.value;
        page.open(true, true);
      }
    },
    async openIssue(date, lineKey) {
      const month = date.slice(0,7);
      if (!validMonth(month)) return false;
      seller.value = '';
      fromField.value = cashFromField.value = month + '-01';
      toField.value = cashToField.value = lastDayOfMonth(month);
      await render();
      return commissionUI.openIssue(lineKey);
    },
    open(editing, company = false) {
      if (editing) {
        $(company ? 'company-expense-host' : 'profit-input-host').append(form);
        form.hidden = false;
        if (!company) baseCostEditor?.loadSource();
        expenseFields.hidden = !company;
        $('company-expense-batch').hidden = !company;
        $('profit-save-bar').classList.toggle('company-expense-save-bar', company);
        submit.textContent = company ? 'บันทึกทั้งหมด' : 'บันทึกใน CRM';
        importFieldsPanel.hidden = $('profit-import-exclusions').hidden = company;
        for (const fieldset of [expenseFields, importFieldsPanel, $('profit-import-exclusions')]) {
          fieldset.disabled = fieldset.hidden;
        }
        editMonth.value ||= toField.value.slice(0, 7) || currentMonth();
        if (!saving && loadedMonth !== editMonth.value) loadEditor();
        if (company) groupEditor.load();
      } else {
        const month = currentMonth();
        fromField.value ||= month + '-01';
        toField.value ||= lastDayOfMonth(month);
        cashFromField.value ||= quarterMonths(month)[0] + '-01';
        cashToField.value ||= lastDayOfMonth(month);
        render();
      }
    },
    reset() {
      reportVersion++;
      editVersion++;
      summaryVersion++;
      summaryMonth.value = '';
      summaryChart.render(new Map());
      records.clear();
      generation++;
      catalogRequest = expenseRequest = undefined;
      expenseLoadedAt = 0;
      catalogForm.reset();
      if (scheduleDialog.open) scheduleDialog.close();
      scheduleRows.replaceChildren();
      catalogStatus.textContent = '';
      baseCostEditor?.reset();
      issueList.reset();
      payrollDialog.reset();
      form.reset();
      cifItems.replaceChildren();
      cifModelsRequest = undefined;
      cifProducts = [];
      renderCifFilters();
      groupEditor.reset();
      renderExpenseGroups(defaultExpenseGroups);
      editorData = null;
      renderExpenseChart();
      for (const filter of [...dates, seller]) filter.value = '';
      loadedMonth = undefined;
      saving = false;
      editMonth.disabled = false;
      submit.disabled = true;
      $('profit-operating').replaceChildren();
      $('profit-cash').replaceChildren();
      $('profit-expense-links').replaceChildren();
      $('profit-commission-sales').onclick = $('profit-commission-cash').onclick = null;
    },
  };
  summaryMonth.onchange = renderExpenseSummary;
  $('company-expense-tabs').onclick = event => {
    const view = event.target.closest('button')?.dataset.expenseView;
    if (view) page.showCompanyExpenses(view);
  };
  return page;
}
