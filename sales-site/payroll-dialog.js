import {buSigSellers} from './profit-sellers.mjs';
export function createPayrollDialog(request) {
  const dialog = document.getElementById('payroll-detail');
  const form = document.getElementById('payroll-auth');
  const change = document.getElementById('payroll-change');
  const result = document.getElementById('payroll-results');
  const status = document.getElementById('payroll-status');
  const submit = form.querySelector('[type=submit]');
  const {month, password} = form.elements;
  const money = new Intl.NumberFormat('th-TH', {minimumFractionDigits:2, maximumFractionDigits:2});
  let version = 0;
  let editing = false;

  function configure(value) {
    editing = value;
    password.value = '';
    password.autocomplete = value ? 'new-password' : 'current-password';
    password.minLength = value ? 12 : 0;
    submit.textContent = value ? 'บันทึกรหัสผ่านใหม่' : 'เปิดรายละเอียด';
    month.disabled = value;
    result.replaceChildren();
  }
  change.onclick = () => {
    configure(!editing);
    status.textContent = editing ? 'ตั้งรหัสผ่านรายงานอย่างน้อย 12 ตัวอักษร' : '';
    password.focus();
  };
  function reset() {
    version++;
    status.textContent = '';
    configure(false);
    change.hidden = true;
    submit.disabled = false;
  }
  dialog.addEventListener('close', reset);
  month.onchange = () => { result.replaceChildren(); status.textContent = ''; };
  form.onsubmit = async event => {
    event.preventDefault();
    const current = ++version;
    status.textContent = 'กำลังตรวจสอบ…';
    submit.disabled = change.disabled = month.disabled = true;
    result.replaceChildren();
    try {
      const payload = {password:password.value, month:month.value};
      password.value = '';
      const data = await request(editing ? 'save-payroll-access' : 'payroll-details', payload);
      if (current !== version) return;
      if (editing) {
        configure(false);
        status.textContent = 'บันทึกรหัสผ่านแล้ว';
        return;
      }
      const salary = new Map(data.salary.map(row => [row.number, row]));
      const audit = new Map(data.audit.map(row => [row.number, row]));
      const numbers = new Set([...salary.keys(), ...audit.keys()]);
      const table = document.createElement('table');
      const header = table.createTHead().insertRow();
      for (const label of ['เลขเอกสาร / ผู้รับเงิน','วันที่','ยอด (บาท)','ผลตรวจและคำที่พบ']) {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = label;
        header.append(cell);
      }
      const body = table.createTBody();
      for (const number of numbers) {
        const entry = salary.get(number);
        const candidate = audit.get(number);
        const row = body.insertRow();
        const recipient = entry?.recipients?.join(', ') || candidate?.recipient || 'ไม่พบชื่อผู้รับใน API';
        const reason = entry ? (entry.dateSource === 'document' ? 'รวมใน E · ใช้วันที่เอกสาร' : 'รวมใน E · ใช้วันที่จ่าย') :
          candidate.reason || 'วันที่ที่ใช้คำนวณอยู่คนละเดือน';
        const date = entry?.date || candidate?.paymentDate || candidate?.documentDate || '—';
        const amount = entry?.cents ?? candidate?.documentCents;
        const evidence = candidate?.evidence?.length ? candidate.evidence : candidate?.context;
        for (const [value, note] of [
          [number, recipient],
          [date, candidate?.documentDate && candidate.documentDate !== date ? 'วันเอกสาร ' + candidate.documentDate : ''],
          [amount != null ? money.format(amount / 100) : '—', entry ? 'ยอดรวมใน E' : 'ยอดเอกสาร'],
          [reason, evidence?.join(' / ')],
        ]) {
          const cell = row.insertCell();
          cell.textContent = value;
          if (note) {
            const detail = document.createElement('small');
            detail.className = 'table-secondary';
            detail.textContent = note;
            cell.append(detail);
          }
        }
      }
      const checked = new Set(data.salary.flatMap(entry => entry.allocations.map(part => part.sellerId).filter(Boolean)));
      const missing = buSigSellers.filter(([id]) => !checked.has(id)).map(([,name]) => name);
      const coverage = document.createElement('p');
      coverage.textContent = 'พบบัญชีเงินเดือนของทีม BU SIG ' + checked.size + ' จาก ' + buSigSellers.length +
        ' คน' + (missing.length ? ' · ยังไม่พบในยอด E เดือนนี้: ' + missing.join(', ') : '');
      result.append(coverage);
      if (numbers.size) result.append(table);
      status.textContent = numbers.size ? 'พบ ' + numbers.size + ' เอกสาร' : 'ไม่พบเอกสารที่เกี่ยวข้องในผลจาก API สำหรับเดือนนี้';
    } catch (error) {
      if (current === version) status.textContent = error.message;
    } finally {
      if (current === version) {
        submit.disabled = change.disabled = false;
        month.disabled = editing;
      }
    }
  };
  return {
    reset() { reset(); if (dialog.open) dialog.close(); },
    async open(months) {
      reset();
      const current = version;
      month.replaceChildren(...months.map(value => new Option(value)));
      submit.disabled = true;
      dialog.showModal();
      try {
        const data = await request('payroll-access');
        if (current !== version) return;
        change.hidden = !data.canManage;
        if (!data.configured && data.canManage) {
          configure(true);
          status.textContent = 'ตั้งรหัสผ่านรายงานเพื่อเปิดดูรายละเอียดเงินเดือน';
        } else if (!data.configured) status.textContent = 'เจ้าของบัญชียังไม่ได้ตั้งรหัสผ่าน';
        submit.disabled = !data.configured && !data.canManage;
      } catch (error) {
        if (current === version) status.textContent = error.message;
      }
    },
  };
}
