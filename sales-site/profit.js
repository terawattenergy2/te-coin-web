import {containsFullMonth, lastDayOfMonth, matchesDateRange, monthsInRange} from './date-range.mjs';
import {buSigSellerId, buSigSellers} from './profit-sellers.mjs';
import {priceSigSales} from './profit-pricing.mjs';
import {calculateProfit, quarterMonths, importFields, sumKnown, validMonth} from './profit-calculation.mjs';

const money = new Intl.NumberFormat('th-TH', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const showMoney = cents => cents == null ? 'รอข้อมูล' : money.format(cents / 100);
const currentMonth = () => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit',
}).format(new Date());

export function createProfit({getRecord, saveRecord, readReport, currentSource, canonicalSeller, getCatalog, saveCatalog, getExpenses, commissionUI}) {
  const $ = id => document.getElementById(id);
  const inputFields = ['bu', ...importFields];
  const catalogForm = $('profit-catalog-form');
  const catalogStatus = $('profit-catalog-status');
  let catalogRequest;
  let expenseRequest;
  let expenseLoadedAt = 0;
  let generation = 0;
  const readCatalog = () => catalogRequest ??= getCatalog().catch(error => { catalogRequest = undefined; throw error; });
  function readExpenses() {
    if (!expenseRequest || expenseLoadedAt && Date.now() - expenseLoadedAt >= 300000) {
      expenseLoadedAt = 0;
      expenseRequest = getExpenses().then(data => { expenseLoadedAt = Date.now(); return data; })
        .catch(error => { expenseRequest = undefined; throw error; });
    }
    return expenseRequest;
  }
  const form = $('profit-form');
  const submit = form.querySelector('button[type="submit"]');
  const controls = [...form.elements].filter(element => element !== $('profit-edit-month'));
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
    const inputMonths = [...new Set([...salesMonths.filter(key => containsFullMonth(key, from, to)),
      ...months])];
    async function loadInputs() {
      const inputs = new Map();
      for (let offset = 0; offset < inputMonths.length; offset += 6) {
        if (version !== reportVersion) break;
        await Promise.all(inputMonths.slice(offset, offset + 6).map(async key => inputs.set(key, await get(key))));
      }
      return inputs;
    }
    try {
      const [cashReport, salesReport, inputs, catalog, costs, rules, review] = await Promise.all([
        readReport('receipts'), readReport(source), loadInputs(), readCatalog(), readExpenses(), commissionUI.readRules(), commissionUI.readReview(),
      ]);
      if (version !== reportVersion) return;
      const selected = salesMonths.map(key => priceSigSales(salesReport, key, catalog, {from, to, sellerMatches, rules, ...review}));
      const allSalaryDocs = salesMonths.flatMap(key => costs.months[key]?.salary ?? [])
        .filter(doc => matchesDateRange(doc.date, from, to));
      const salaryDocs = scope ? allSalaryDocs.flatMap(doc => (doc.allocations ?? [])
        .filter(part => part.sellerId && (scope === 'bu' || part.sellerId === scope))
        .map(part => ({...doc, cents: part.cents}))) : allSalaryDocs;
      const salaryPending = Boolean(scope && allSalaryDocs.some(doc => !doc.allocations?.length ||
        doc.allocations.some(part => !part.sellerId)));
      const salarySubtotal = sumKnown(salaryDocs.map(doc => doc.cents));
      const monthly = {
        ...Object.fromEntries(['sales', 'base', 'commission'].map(key => [key, sumKnown(selected.map(row => row[key]))])),
        bu: individual ? null : sumKnown(salesMonths.map(key => containsFullMonth(key, from, to) ? inputs.get(key)?.bu : null)),
        salary: salaryPending ? null : salarySubtotal,
      };
      const referenceCostLines = selected.reduce((total, row) => total + row.referenceCostLines, 0);
      const partial = field => {
        const values = selected.map(row => row[field]).filter(Number.isSafeInteger);
        return values.length ? sumKnown(values) : null;
      };
      const cashMonths = months.map(key => {
        const input = inputs.get(key);
        const priced = priceSigSales(cashReport, key, catalog, {from: cashFrom, to: cashTo, sellerMatches, rules, ...review});
        const excluded = new Set(input?.excludedExpenseNumbers ?? []);
        const expenses = (costs.months[key]?.expenses ?? []).filter(doc =>
          matchesDateRange(doc.date, cashFrom, cashTo) && !excluded.has(doc.number?.toUpperCase()));
        return {...input, ...priced, expenses: individual ? null : expenses,
          includeImport: !individual && containsFullMonth(key, cashFrom, cashTo)};
      });
      const result = calculateProfit(monthly, cashMonths);
      const issues = [...new Map([...selected.flatMap(row => row.issues), ...cashMonths.flatMap(row => row.issues)]
        .map(issue => [JSON.stringify(issue), issue])).values()];
      $('profit-issue-count').textContent = 'รายการขายรอตรวจ (' + issues.length + ')';
      $('profit-issues').replaceChildren(...issues.map(issue => {
        const item = document.createElement('li');
        item.textContent = [issue.number, issue.model, issue.reason].join(' · ');
        return item;
      }));
      $('profit-sales-basis').textContent = source === 'invoices'
        ? 'ยอดขาย Sigenergy ก่อน VAT จากใบกำกับภาษีที่ยังมีผล'
        : 'ยอดขาย Sigenergy ก่อน VAT จากใบเสร็จที่ชำระครบ';
      const operating = $('profit-operating');
      operating.replaceChildren();
      for (const [label, value, total] of [
        ['A · ยอดขาย', monthly.sales], [referenceCostLines ? 'B · Base Cost (รวมต้นทุนอ้างอิง)' : 'B · Base Cost', monthly.base],
        ['C · ค่าคอมมิชชัน', monthly.commission],
        [referenceCostLines ? 'Gross Profit อ้างอิง (A − B − C)' : 'Gross Profit (A − B − C)', result.gross, true], ['D · ค่าใช้จ่าย BU ที่แอดมินบันทึก', monthly.bu],
        ['E · เงินเดือน' + (salaryPending ? ' ที่ระบุผู้รับได้' : ''), salarySubtotal], [referenceCostLines ? 'Net Profit อ้างอิง (Gross Profit − D − E)' : 'Net Profit (Gross Profit − D − E)', result.operatingNet, true],
      ]) appendRow(operating, [label, showMoney(value)], total);
      for (const [label, total, matched] of [
        ['B · ต้นทุนเฉพาะรายการที่จับคู่ได้', monthly.base, partial('matchedBase')],
        ['C · คอมมิชชันเฉพาะรายการที่จับคู่ได้', monthly.commission, partial('matchedCommission')],
      ]) {
        if (total == null && matched != null) appendRow(operating, [label, showMoney(matched)]);
      }
      const cash = $('profit-cash');
      cash.replaceChildren();
      const amounts = row => [row.sales, row.commission, row.importCost, row.expenses].map(showMoney);
      months.forEach((key, i) => appendRow(cash, [key, ...amounts(result.cash[i])]));
      appendRow(cash, ['รวมช่วงที่เลือก', ...amounts(result.cashTotals)], true);
      $('profit-cash-net').textContent = showMoney(result.cashNet);
      $('profit-expense-links').replaceChildren(...[...salaryDocs.map(doc => ({...doc, type: 'E'})), ...cashMonths.flatMap(row => (row.expenses ?? []).map(doc => ({...doc, type: 'G'})))].map(doc => {
        const item = document.createElement('li');
        item.textContent = doc.type + ' · ' + doc.number + ' · ' + doc.date + ' · ' + showMoney(doc.cents) + ' บาท';
        return item;
      }));
      const sortedItems = periods => periods.flatMap(period => period.commissionItems)
        .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
      commissionUI.setReports({
        sales: {title: 'ยอดขาย', items: sortedItems(selected), source, from, to},
        cash: {title: 'รายรับจริง', items: sortedItems(cashMonths), source: 'receipts', from: cashFrom, to: cashTo},
      });
      $('profit-commission-sales').onclick = () => commissionUI.openDetails('sales');
      $('profit-commission-cash').onclick = () => commissionUI.openDetails('cash');
      $('profit-results').hidden = false;
      const notes = [];
      if (referenceCostLines) notes.push('B ใช้ราคา DDP ใน BaseCost เป็นราคาอ้างอิงสำหรับ ' +
        referenceCostLines.toLocaleString('th-TH') + ' รายการที่ขายก่อนวันที่ตารางมีผล');
      if (individual) notes.push('D, F และ G เป็นค่าใช้จ่ายรวมของ BU จึงยังไม่มีส่วนจัดสรรรายบุคคล');
      if (salaryPending) notes.push('มีเอกสารเงินเดือนที่ยังระบุผู้รับไม่ได้');
      if (salesMonths.some(key => !containsFullMonth(key, from, to)) ||
          months.some(key => !containsFullMonth(key, cashFrom, cashTo))) {
        notes.push('ค่าใช้จ่ายที่บันทึกเป็นรายเดือนจะแสดงเมื่อเลือกครอบคลุมทั้งเดือน');
      }
      if (result.operatingNet == null || result.cashNet == null) notes.push('ยังสรุปกำไรสุทธิไม่ได้จนกว่าข้อมูลจะครบ');
      status.textContent = notes.join(' · ');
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
      if (version !== editVersion) return;
      for (const field of inputFields) form.elements[field].value = data?.[field] == null ? '' : (data[field] / 100).toFixed(2);
      form.elements.excludedExpenseNumbers.value = (data?.excludedExpenseNumbers ?? []).join('\n');
      loadedMonth = month;
      for (const control of controls) control.disabled = false;
      saveStatus.textContent = data ? 'แก้ไขรายการของเดือนนี้ได้' : 'ยังไม่มีข้อมูลเดือนนี้';
    } catch (error) {
      if (version === editVersion) saveStatus.textContent = error.message;
    }
  }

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
      catalog.effectiveFrom = $('profit-catalog-date').value;
      const saved = await saveCatalog(catalog);
      if (version !== generation) return;
      catalogRequest = Promise.resolve(saved);
      catalogForm.reset();
      catalogStatus.textContent = 'นำเข้าตารางราคา ' + saved.version + ' แล้ว · ' + saved.products.length + ' รายการ';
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
    const excludedExpenseNumbers = form.elements.excludedExpenseNumbers.value.trim().toUpperCase().split(/[\s,]+/).filter(Boolean);
    const payload = {month, expenseNumbers: null, excludedExpenseNumbers};
    for (const field of inputFields) {
      const value = form.elements[field].value;
      payload[field] = value === '' ? null : Math.round(Number(value) * 100);
    }
    saving = true;
    editMonth.disabled = true;
    for (const control of controls) control.disabled = true;
    saveStatus.textContent = 'กำลังบันทึกและตรวจเอกสารค่าใช้จ่าย…';
    try {
      const data = await saveRecord(month, payload);
      if (version !== editVersion) return;
      records.set(month, data);
      fromField.value = month + '-01';
      toField.value = lastDayOfMonth(month);
      saveStatus.textContent = 'บันทึกใน CRM แล้ว';
    } catch (error) {
      if (version === editVersion) saveStatus.textContent = error.message;
    } finally {
      if (version === editVersion) {
        saving = false;
        editMonth.disabled = false;
        for (const control of controls) control.disabled = false;
      }
    }
  };
  return {
    open(editing) {
      if (editing) {
        editMonth.value ||= toField.value.slice(0, 7) || currentMonth();
        if (!saving && loadedMonth !== editMonth.value) loadEditor();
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
      records.clear();
      generation++;
      catalogRequest = expenseRequest = undefined;
      expenseLoadedAt = 0;
      catalogForm.reset();
      catalogStatus.textContent = '';
      $('profit-issues').replaceChildren();
      form.reset();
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
}
