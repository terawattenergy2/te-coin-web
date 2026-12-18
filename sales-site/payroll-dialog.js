import {buSigSellers, payrollSellerId} from './profit-sellers.mjs';

export function createPayrollDialog(request, onSaved) {
  const $ = id => document.getElementById(id);
  const dialog = $('payroll-detail');
  const form = $('payroll-auth');
  const status = $('payroll-status');
  const results = $('payroll-results');
  const rows = $('manual-payroll-rows');
  const add = $('manual-payroll-add');
  const change = $('payroll-change');
  const submit = form.querySelector('[type=submit]');
  const {month, password} = form.elements;
  const names = document.createElement('datalist');
  names.id = 'manual-payroll-names';
  names.append(...buSigSellers.map(([, name]) => new Option(name)));
  results.append(names);
  let record;
  let version = 0;

  function reset() {
    version++;
    password.value = '';
    record = undefined;
    results.hidden = true;
    rows.replaceChildren();
    submit.textContent = 'เปิดรายการ';
    status.textContent = '';
  }

  function addRow(data = {}) {
    const row = document.createElement('div');
    row.className = 'manual-payroll-row';
    const input = (caption, type, value) => {
      const label = document.createElement('label');
      label.textContent = caption;
      const field = document.createElement('input');
      field.type = type;
      field.value = value ?? '';
      label.append(field);
      row.append(label);
      return field;
    };
    const recipient = input('ชื่อผู้รับ', 'text', data.recipient);
    recipient.setAttribute('list', names.id);
    recipient.maxLength = 150;
    const date = input('วันที่จ่าย', 'date', data.date || month.value + '-01');
    date.min = month.value + '-01';
    date.max = month.value + '-' + new Date(Number(month.value.slice(0, 4)), Number(month.value.slice(5)), 0).getDate();
    const amount = input('ยอด (บาท)', 'number', data.cents == null ? '' : (data.cents / 100).toFixed(2));
    amount.min = '0';
    amount.max = '1000000000';
    amount.step = '0.01';
    const bu = input('BU SIG', 'checkbox');
    bu.checked = Boolean(data.bu);
    recipient.addEventListener('change', () => {
      if (payrollSellerId(recipient.value)) bu.checked = true;
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'เอาแถวออก';
    remove.onclick = () => row.remove();
    row.append(remove);
    rows.append(row);
  }

  add.onclick = () => addRow();
  month.onchange = reset;
  dialog.addEventListener('close', reset);
  change.onclick = async () => {
    if (!password.reportValidity()) return;
    const value = password.value;
    password.value = '';
    const current = version;
    try {
      await request('save-payroll-access', {password:value});
      if (current === version) status.textContent = 'บันทึกรหัสผ่านแล้ว';
    } catch (error) {
      if (current === version) status.textContent = error.message;
    }
  };

  form.onsubmit = async event => {
    event.preventDefault();
    const payload = {month:month.value, password:password.value};
    const editing = Boolean(record);
    if (editing) {
      payload.revision = record.revision;
      payload.rows = [];
      for (const row of rows.children) {
        const [recipient, date, amount, bu] = row.querySelectorAll('input');
        if (!recipient.value.trim() && !amount.value) continue;
        if (!recipient.value.trim() || !date.value || !date.checkValidity() ||
            !amount.value || !amount.checkValidity()) {
          status.textContent = 'กรอกชื่อ วันที่จ่าย และยอดเงินให้ครบ';
          return;
        }
        payload.rows.push({recipient:recipient.value, date:date.value,
          cents:Math.round(Number(amount.value) * 100), bu:bu.checked});
      }
    }
    password.value = '';
    submit.disabled = month.disabled = change.disabled = true;
    results.inert = true;
    status.textContent = editing ? 'กำลังบันทึก…' : 'กำลังเปิดรายการ…';
    const current = version;
    try {
      const next = await request('payroll-details', payload);
      if (editing) onSaved(payload.month);
      if (current !== version) return;
      record = next;
      rows.replaceChildren();
      next.rows.forEach(addRow);
      if (!next.rows.length) addRow();
      results.hidden = false;
      submit.textContent = 'บันทึกเงินเดือน';
      status.textContent = editing ? 'บันทึกเงินเดือนแล้ว' : 'กรอกรหัสผ่านอีกครั้งเมื่อพร้อมบันทึก';
    } catch (error) {
      if (current === version) status.textContent = error.message;
    } finally {
      submit.disabled = month.disabled = change.disabled = results.inert = false;
    }
  };

  return {
    reset() { reset(); if (dialog.open) dialog.close(); },
    async open(selected) {
      reset();
      month.value = selected;
      dialog.showModal();
      const current = version;
      change.hidden = true;
      try {
        const access = await request('payroll-access');
        if (current !== version) return;
        change.hidden = !access.canManage;
        if (!access.configured) status.textContent = 'ให้เจ้าของบัญชีตั้งรหัสผ่านก่อนเปิดรายการ';
      } catch (error) {
        if (current === version) status.textContent = error.message;
      }
    },
  };
}
