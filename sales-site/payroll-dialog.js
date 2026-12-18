import {buSigSellers} from './profit-sellers.mjs';
export function createPayrollDialog(request) {
  const dialog = document.getElementById('payroll-detail');
  const form = document.getElementById('payroll-auth');
  const change = document.getElementById('payroll-change');
  const result = document.getElementById('payroll-results');
  const status = document.getElementById('payroll-status');
  const search = document.getElementById('payroll-search');
  const searchLabel = document.getElementById('payroll-search-label');
  const submit = form.querySelector('[type=submit]');
  const {month, password} = form.elements;
  const money = new Intl.NumberFormat('th-TH', {minimumFractionDigits:2, maximumFractionDigits:2});
  let version = 0;
  let editing = false;
  let loaded;
  let availableMonths = [];
  const formatMonth = value => new Intl.DateTimeFormat('th-TH', {month:'long', year:'numeric', timeZone:'UTC'})
    .format(new Date(value + '-01T00:00:00Z'));

  function configure(value) {
    editing = value;
    password.value = '';
    password.autocomplete = value ? 'new-password' : 'current-password';
    password.minLength = value ? 12 : 0;
    submit.textContent = value ? 'บันทึกรหัสผ่านใหม่' : 'เปิดรายละเอียด';
    month.disabled = value;
    result.replaceChildren();
    searchLabel.hidden = true;
    search.value = '';
    loaded = undefined;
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
  function render() {
    if (!loaded) return;
    const months = month.value === 'all' ? Object.keys(loaded) : [month.value];
    let total = 0;
    let visible = 0;
    result.replaceChildren();
    for (const key of months) {
      const data = loaded[key];
      if (!data) continue;
      const salary = new Map(data.salary.map(row => [row.number, row]));
      const audit = new Map(data.audit.map(row => [row.number, row]));
      const recipientFor = number => salary.get(number)?.recipients?.join(', ') ||
        audit.get(number)?.recipient || 'ไม่พบชื่อผู้รับใน API';
      const query = search.value.normalize('NFKC').trim().toLowerCase();
      const numbers = [...new Set([...salary.keys(), ...audit.keys()])]
        .sort((a,b) => recipientFor(a).localeCompare(recipientFor(b), 'th') || a.localeCompare(b));
      const shownNumbers = numbers.filter(number => {
        const candidate = audit.get(number);
        return [recipientFor(number), candidate?.recipient, number, ...(candidate?.evidence ?? []),
          ...(candidate?.context ?? [])].join(' ').normalize('NFKC').toLowerCase().includes(query);
      });
      total += numbers.length;
      visible += shownNumbers.length;
      const section = document.createElement('section');
      section.className = 'payroll-month-card';
      const title = document.createElement('h3');
      title.textContent = formatMonth(key);
      section.append(title);
      const table = document.createElement('table');
      const header = table.createTHead().insertRow();
      for (const label of ['ผู้รับเงิน / เลขเอกสาร','วันที่','ยอด (บาท)','ผลตรวจและคำที่พบ']) {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = label;
        header.append(cell);
      }
      const body = table.createTBody();
      for (const number of shownNumbers) {
        const entry = salary.get(number);
        const candidate = audit.get(number);
        const row = body.insertRow();
        const recipient = recipientFor(number);
        const reason = entry ? (entry.dateSource === 'document' ? 'รวมใน E · ใช้วันที่เอกสาร' : 'รวมใน E · ใช้วันที่จ่าย') :
          candidate.reason || 'วันที่ที่ใช้คำนวณอยู่คนละเดือน';
        const date = entry?.date || candidate?.paymentDate || candidate?.documentDate || '—';
        const amount = entry?.cents ?? candidate?.documentCents;
        const breakdown = entry?.allocations?.length > 1
          ? entry.allocations.map(part => (part.recipient || 'ไม่พบชื่อผู้รับใน API') +
            ' · ' + (part.cents == null ? 'ไม่พบยอด' : money.format(part.cents / 100) + ' บาท'))
          : [];
        const evidence = candidate?.evidence?.length ? candidate.evidence : candidate?.context;
        for (const [value, note] of [
          [recipient, [number, ...breakdown]],
          [date, candidate?.documentDate && candidate.documentDate !== date ? 'วันเอกสาร ' + candidate.documentDate : ''],
          [amount != null ? money.format(amount / 100) : '—', entry ? 'ยอดรวมใน E' : 'ยอดเอกสาร'],
          [reason, evidence?.join(' / ')],
        ]) {
          const cell = row.insertCell();
          cell.dataset.label = header.cells[cell.cellIndex].textContent;
          cell.textContent = value;
          for (const line of (Array.isArray(note) ? note : [note]).filter(Boolean)) {
            const detail = document.createElement('small');
            detail.className = 'table-secondary';
            detail.textContent = line;
            cell.append(detail);
          }
        }
      }
      const checked = new Set(data.salary.flatMap(entry => entry.allocations.map(part => part.sellerId).filter(Boolean)));
      const missing = buSigSellers.filter(([id]) => !checked.has(id)).map(([,name]) => name);
      const coverage = document.createElement('p');
      coverage.textContent = 'พบบัญชีเงินเดือนของทีม BU SIG ' + checked.size + ' จาก ' + buSigSellers.length +
        ' คน' + (missing.length ? ' · ยังไม่พบในยอด E เดือนนี้: ' + missing.join(', ') : '');
      section.append(coverage);
      if (shownNumbers.length) {
        const scroll = document.createElement('div');
        scroll.className = 'success-table payroll-table';
        scroll.append(table);
        section.append(scroll);
      }
      result.append(section);
    }
    status.textContent = !total ? 'ไม่พบเอกสารที่เกี่ยวข้องในผลจาก API' :
      search.value.trim() ? 'แสดง ' + visible + ' จาก ' + total + ' เอกสาร' : 'พบ ' + total + ' เอกสาร';
  }
  month.onchange = search.oninput = render;
  form.onsubmit = async event => {
    event.preventDefault();
    const current = ++version;
    status.textContent = 'กำลังตรวจสอบ…';
    submit.disabled = change.disabled = month.disabled = true;
    result.replaceChildren();
    try {
      const payload = editing ? {password:password.value} : {password:password.value, months:availableMonths};
      password.value = '';
      const data = await request(editing ? 'save-payroll-access' : 'payroll-details', payload);
      if (current !== version) return;
      if (editing) {
        configure(false);
        status.textContent = 'บันทึกรหัสผ่านแล้ว';
        return;
      }
      loaded = data.months;
      searchLabel.hidden = false;
      render();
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
      availableMonths = months.slice(-12);
      month.replaceChildren(...(availableMonths.length > 1 ? [new Option('ทุกเดือนในช่วงที่เปิด', 'all')] : []),
        ...availableMonths.map(value => new Option(formatMonth(value), value)));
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
