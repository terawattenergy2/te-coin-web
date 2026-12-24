import {matchesDateRange} from './date-range.mjs';
const $ = id => document.getElementById(id);
const outcomes = {won: 'ปิดได้', lost: 'ปิดไม่ได้', open: 'ยังเปิดอยู่'};
const missingSeller = 'ไม่ระบุเซลส์';
const thaiNumber = new Intl.NumberFormat('th-TH');
const money = new Intl.NumberFormat('th-TH', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const receiptNet = cents => cents == null ? 'ยังไม่พบใบเสร็จที่เชื่อมได้' : money.format(cents / 100);
const salesNet = cents => cents == null ? '—' : money.format(cents / 100);
const percent = new Intl.NumberFormat('th-TH', {style: 'percent', maximumFractionDigits: 1});
const bangkokDate = new Intl.DateTimeFormat('th-TH', {dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Bangkok'});
const pageSize = 50;

function renderTable(target, records) {
  const body = document.createDocumentFragment();
  for (const record of records) {
    const row = document.createElement('tr');
    for (const [index, value] of record.entries()) {
      const cell = document.createElement('td');
      if (target === 'success-team' && index > 0 || target === 'success-quotes' && index === 3) {
        cell.classList.add('table-number');
      }
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value || '—';
      row.append(cell);
    }
    body.append(row);
  }
  $(target).replaceChildren(body);
}

function counts(rows) {
  const result = {total: rows.length, won: 0, lost: 0, open: 0};
  for (const row of rows) result[row.outcome]++;
  return result;
}

export function summarizeReceiptSales(receipts, canonicalSeller, from, to, sellers) {
  const bySeller = new Map();
  const added = new Set();
  let total = 0;
  for (const [id, , date, seller, , , , net] of receipts) {
    const name = canonicalSeller(seller) || missingSeller;
    if (added.has(String(id)) || !Number.isFinite(net) ||
        !matchesDateRange(date, from, to) || sellers.size && !sellers.has(name)) continue;
    added.add(String(id));
    const cents = Math.round(net * 100);
    bySeller.set(name, (bySeller.get(name) ?? 0) + cents);
    total += cents;
  }
  return {bySeller, total};
}

const flowPaths = {'3': 'quotations', '5': 'billing-notes', '7': 'invoices', '9': 'receipts', '35': 'cash-invoices'};
function documentLink(doc) {
  const path = flowPaths[doc.type];
  if (!path || !/^\d+$/.test(doc.id)) return document.createTextNode(doc.number);
  const link = document.createElement('a');
  link.href = 'https://advance.flowaccount.com/N355072/business/' + path + '/' + doc.id;
  link.textContent = doc.number;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function paymentSummary(audit) {
  if (!audit) return '—';
  const wrapper = document.createElement('div');
  const title = document.createElement('strong');
  const labels = {confirmed:'ยืนยันแบ่งจ่าย', deposit:'รับมัดจำแล้ว', linked:'พบใบเสร็จชำระครบ', fullValue:'พบใบเสร็จยอดเต็มหลายใบ · รอตรวจ', review:'รอตรวจ'};
  title.className = 'quote-state quote-state-' + audit.status;
  title.textContent = labels[audit.status];
  wrapper.append(title);
  const balance = document.createElement('div');
  balance.className = 'table-secondary quote-balance';
  if (audit.remainingCents != null) {
    balance.textContent = audit.remainingCents < 0
      ? 'รอตรวจ · ยอดรับสูงกว่า QT ' + money.format(-audit.remainingCents / 100) + ' บาท (ไม่รวม VAT)'
      : audit.remainingCents === 0 ? 'ชำระครบ · คงเหลือ 0.00 บาท (ไม่รวม VAT)' :
        'คงเหลือ ' + money.format(audit.remainingCents / 100) + ' บาท (ไม่รวม VAT)';
  } else if (audit.status !== 'linked') {
    balance.textContent = 'รอตรวจยอดคงเหลือ';
  }
  if (balance.textContent) wrapper.append(balance);
  return wrapper;
}

function paymentDetails(audit) {
  if (!audit) return document.createTextNode('');
  const wrapper = document.createElement('div');
  wrapper.append(paymentSummary(audit));
  if (!audit.installments.length && !audit.pending.length) return wrapper;
  const list = document.createElement('ul');
  list.className = 'quote-installments';
  for (const [index, row] of audit.installments.entries()) {
    const item = document.createElement('li');
    const stages = {deposit:'มัดจำ', balance:'งวดถัดไป', installment:'งวดที่ ' + (index + 1), receipt:'ใบเสร็จ'};
    const heading = document.createElement('div');
    heading.className = 'quote-installment-heading';
    const amount = document.createElement('strong');
    amount.className = 'table-number';
    amount.textContent = row.netCents == null ? 'รอตรวจยอดเฉพาะ QT' : money.format(row.netCents / 100) + ' บาท';
    heading.append(stages[row.stage] + ' · ชำระแล้ว', amount);
    const docs = document.createElement('div');
    docs.className = 'quote-documents';
    docs.append(documentLink(row));
    for (const doc of row.sources) docs.append(documentLink(doc));
    if (row.date) docs.append(document.createTextNode(row.date));
    item.append(heading, docs);
    list.append(item);
  }
  for (const doc of audit.pending) {
    const item = document.createElement('li');
    item.append('รอตรวจการชำระ · ', documentLink(doc));
    list.append(item);
  }
  wrapper.append(list);
  return wrapper;
}

export function createSaleSuccess(request, canonicalSeller, readCache, showReceiptProducts, readReceiptReport) {
  const sellerOf = row => canonicalSeller(row.seller) || missingSeller;
  let data;
  let pending = false;
  let epoch = 0;
  let page = 0;
  const status = $('success-status');
  const refresh = $('success-refresh');
  const from = $('success-from');
  const to = $('success-to');
  const seller = $('success-seller');
  const sellerSearch = $('success-seller-search');
  const sellerOptions = $('success-seller-options');
  const selectedSellers = new Set();
  const collator = new Intl.Collator('th');
  let sellerNames = [];
  const query = $('success-search');
  const outcome = $('success-outcome');
  const receiptBasis = $('success-basis').textContent;

  function render() {
    const invalidRange = from.validity.rangeUnderflow || to.validity.rangeUnderflow || Boolean(from.value && to.value && from.value > to.value);
    $('success-date-error').hidden = !invalidRange;
    for (const field of [from, to]) field.setAttribute('aria-invalid', String(invalidRange));
    const inRange = date => !invalidRange && matchesDateRange(date, from.value, to.value);
    const term = query.value.trim().toLowerCase();
    const receiptReport = readReceiptReport();
    const invoiceMode = receiptReport?.meta?.source === 'invoices';
    const invoices = new Map(invoiceMode ? (receiptReport.receiptTotals ?? []).map(doc => [String(doc[0]), doc]) : []);
    const linkedInvoices = row => (row.invoices ?? []).filter(doc => invoices.has(doc.id));
    const linkedInvoiceTotal = row => {
      const values = linkedInvoices(row).map(doc => invoices.get(doc.id)[7]);
      return values.length && values.every(Number.isFinite) ? values.reduce((sum, v) => sum + Math.round(v * 100), 0) : null;
    };
    $('success-basis').textContent = invoiceMode
      ? 'ยอดใช้ใบกำกับภาษีที่ยังมีผลตามชื่อเซลส์และวันที่บนใบกำกับภาษี (ไม่รวม VAT) ผลปิดการขายใช้สถานะบนใบเสนอราคา'
      : receiptBasis;
    $('success-sales-header').textContent = 'ยอดสุทธิ' + (invoiceMode ? 'ใบกำกับภาษี' : 'ใบเสร็จ') + ' (ไม่รวม VAT)';
    $('success-linked-header').textContent = (invoiceMode ? 'ยอด INV' : 'ยอด RE') + ' ที่เชื่อม (ไม่รวม VAT)';
    $('success-payment-header').textContent = invoiceMode ? 'ใบกำกับภาษี' : 'การชำระ';
    $('success-unlinked-panel').hidden = invoiceMode;
    const filtered = (data?.rows ?? []).filter(row =>
      inRange(row.date) &&
      (!selectedSellers.size || selectedSellers.has(sellerOf(row))) &&
      [row.customer, row.number, ...(invoiceMode ? linkedInvoices(row) : row.paymentAudit?.installments ?? []).map(item => item.number)]
        .some(value => value.toLowerCase().includes(term)));
    const selected = sellerNames.filter(name => selectedSellers.has(name));
    $('success-seller-summary').textContent = selected.length ? `เลือก ${thaiNumber.format(selected.length)} คน` : 'ทุกคน';
    const selectedLabel = $('success-selected');
    selectedLabel.hidden = !selected.length;
    selectedLabel.textContent = selected.length ? 'กำลังดู ' + selected.join(' · ') : '';
    const total = counts(filtered);
    const sales = receiptReport && !invalidRange ? summarizeReceiptSales(receiptReport.receiptTotals ?? [], canonicalSeller, from.value, to.value, selectedSellers) : null;
    $('success-receipt-date').textContent = receiptReport?.meta?.loaded
      ? 'ข้อมูลยอดขายตาม' + (invoiceMode ? 'ใบกำกับภาษี' : 'ใบเสร็จ') + ' ณ ' + receiptReport.meta.loaded : '';
    const metrics = [['ใบเสนอราคา', data ? thaiNumber.format(total.total) : '—'], ...Object.entries(outcomes).map(([key, label]) =>
      [label, `${data ? thaiNumber.format(total[key]) : '—'} · ${total.total ? percent.format(total[key] / total.total) : '—'}`])];
    metrics.push([$('success-sales-header').textContent, salesNet(sales?.total)]);
    $('success-metrics').replaceChildren(...metrics.map(([label, value]) => {
      const card = document.createElement('div');
      const heading = document.createElement('span');
      const number = document.createElement('strong');
      heading.textContent = label;
      number.textContent = value;
      card.append(heading, number);
      return card;
    }));
    const grouped = new Map();
    for (const row of filtered) {
      const name = sellerOf(row);
      if (!grouped.has(name)) grouped.set(name, []);
      grouped.get(name).push(row);
    }
    for (const name of sales?.bySeller.keys() ?? []) if (!grouped.has(name)) grouped.set(name, []);
    const team = [...grouped].map(([name, rows]) => ({name, ...counts(rows)}));
    team.sort((a, b) => (b.total ? b.won / b.total : -1) - (a.total ? a.won / a.total : -1) || b.total - a.total || a.name.localeCompare(b.name, 'th'));
    renderTable('success-team', team.map(r => [r.name, ...[r.total, r.won, r.lost, r.open].map(n => thaiNumber.format(n)), r.total ? percent.format(r.won / r.total) : '—', r.total ? percent.format(r.lost / r.total) : '—', salesNet(sales?.bySeller.get(r.name))]));
    const detail = filtered.filter(row => !outcome.value || row.outcome === outcome.value);
    const pages = Math.max(1, Math.ceil(detail.length / pageSize));
    page = Math.min(page, pages - 1);
    function receiptLinks(row) {
      if (invoiceMode) {
        const links = document.createDocumentFragment();
        for (const doc of linkedInvoices(row)) {
          const line = document.createElement('div');
          line.append(documentLink(doc), ' · ' + salesNet(invoices.get(doc.id)[7] == null ? null : Math.round(invoices.get(doc.id)[7] * 100)));
          links.append(line);
        }
        return links;
      }
      if (!row.receipts?.length) return row.receiptIssue;
      const links = document.createDocumentFragment();
      for (const [index, receipt] of row.receipts.entries()) {
        if (index) links.append(' · ');
        if (receipt.invoiceNumbers.length) links.append(receipt.invoiceNumbers.join(' / ') + ' → ');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = receipt.number;
        button.onclick = () => showReceiptProducts(receipt.number);
        links.append(button);
      }
      return links;
    }
    function stacked(primary, secondary) {
      const cell = document.createElement('div');
      const note = document.createElement('div');
      note.className = 'table-secondary';
      note.textContent = secondary;
      cell.append(primary, note);
      return cell;
    }
    function openQuote(row) {
      $('quote-payment-title').textContent = row.number;
      const content = $('quote-payment-content');
      const heading = stacked(row.customer, sellerOf(row) + ' · ' + row.date);
      const sourceStatus = document.createElement('p');
      sourceStatus.className = 'table-secondary';
      sourceStatus.textContent = 'สถานะ FlowAccount · ' + row.status;
      const linked = receiptLinks(row);
      const related = document.createElement('div');
      related.className = 'quote-documents';
      if (linked) related.append(linked);
      if (row.paymentAudit) related.prepend(documentLink(row.paymentAudit.quote));
      content.replaceChildren(heading, sourceStatus, invoiceMode ? document.createTextNode('ใบกำกับภาษีอ้างอิง · ยอดไม่รวม VAT') : paymentDetails(row.paymentAudit), related);
      $('quote-payment-dialog').showModal();
    }
    renderTable('success-quotes', detail.slice(page * pageSize, (page + 1) * pageSize).map(row => {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'quote-detail-button';
      action.textContent = 'ดูเอกสาร';
      action.setAttribute('aria-label', 'ดูเอกสาร ' + row.number);
      action.onclick = () => openQuote(row);
      const result = document.createElement('span');
      result.className = 'quote-state quote-state-' + row.outcome;
      result.textContent = outcomes[row.outcome];
      return [stacked(row.paymentAudit ? documentLink(row.paymentAudit.quote) : row.number, row.date),
        stacked(row.customer, sellerOf(row)), result, salesNet(invoiceMode ? linkedInvoiceTotal(row) : row.receiptNetCents),
        invoiceMode ? (linkedInvoices(row).length ? linkedInvoices(row).length + ' ใบ' : 'ยังไม่พบใบกำกับอ้างอิง') : paymentSummary(row.paymentAudit), action];
    }));
    const unlinked = (data?.unlinkedReceipts ?? []).filter(row =>
      inRange(row.date) &&
      (!selectedSellers.size || selectedSellers.has(sellerOf(row))) &&
      (!term || row.number.toLowerCase().includes(term)));
    $('success-unlinked-count').textContent = 'ใบเสร็จรอตรวจ QT (' + thaiNumber.format(unlinked.length) + ')';
    renderTable('success-unlinked', unlinked.map(row => {
      const refs = document.createDocumentFragment();
      for (const [index, source] of row.sources.entries()) {
        if (index) refs.append(' · ');
        refs.append(documentLink(source));
      }
      if (row.unresolvedQuotes?.length) {
        if (row.sources.length) refs.append(' · ');
        refs.append('เลข QT ที่ระบุ: ' + row.unresolvedQuotes.join(', '));
      }
      return [sellerOf(row), row.date, documentLink({...row, type:'9'}),
        refs.childNodes.length ? refs : '—', 'รอตรวจ QT'];
    }));
    $('success-prev').disabled = page === 0;
    $('success-next').disabled = page + 1 >= pages;
    $('success-page').textContent = detail.length ? `หน้า ${page + 1} จาก ${pages} · ${thaiNumber.format(detail.length)} ใบ` : (data ? 'ไม่มีใบเสนอราคาที่ตรงตัวกรอง' : 'กำลังรอข้อมูลใบเสนอราคา');
  }

  function useReport(next) {
    data = next;
    updateSellerOptions();
    render();
  }

  function reportTime() {
    return `ข้อมูล ณ ${bangkokDate.format(new Date(data.loadedAt))} (เวลาไทย)`;
  }

  async function load(refreshRequested = false) {
    if (pending) return;
    const requestEpoch = epoch;
    pending = true;
    refresh.disabled = true;
    const showingPrevious = Boolean(data);
    status.classList.toggle('success-updating', showingPrevious);
    status.textContent = showingPrevious ? reportTime() + ' · กำลังตรวจข้อมูลใหม่…' : '';
    if (!showingPrevious) status.textContent = 'กำลังโหลดการจับคู่เอกสารจาก FlowAccount · ยอดขายแสดงแล้ว';
    try {
      const next = await request(refreshRequested);
      if (requestEpoch !== epoch) return;
      if (!data || Date.parse(next.loadedAt) > Date.parse(data.loadedAt)) useReport(next);
      status.textContent = reportTime();
    } catch (error) {
      if (requestEpoch === epoch) {
        status.textContent = data ? reportTime() + ' · อัปเดตไม่สำเร็จ ' + error.message : error.message;
      }
    } finally {
      if (requestEpoch === epoch) {
        status.classList.remove('success-updating');
        pending = false;
        refresh.disabled = false;
      }
    }
  }

  function updateSellerOptions() {
    if (!data) return;
    const nextSelected = [...selectedSellers].map(canonicalSeller);
    sellerNames = [...new Set([...data.rows.map(sellerOf), ...(readReceiptReport()?.receiptTotals ?? [])
      .map(row => canonicalSeller(row[3]) || missingSeller)])].sort(collator.compare);
    selectedSellers.clear();
    for (const name of nextSelected) if (sellerNames.includes(name)) selectedSellers.add(name);
    renderSellerOptions();
  }

  function renderSellerOptions() {
    const term = sellerSearch.value.trim().toLowerCase();
    const names = sellerNames.filter(name => name.toLowerCase().includes(term));
    sellerOptions.replaceChildren(...names.map(name => {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = name;
      checkbox.checked = selectedSellers.has(name);
      label.append(checkbox, document.createTextNode(name));
      return label;
    }));
    $('success-seller-empty').hidden = names.length > 0;
  }

  sellerSearch.addEventListener('input', renderSellerOptions);
  sellerOptions.addEventListener('change', event => {
    const {value, checked} = event.target;
    if (checked) selectedSellers.add(value);
    else selectedSellers.delete(value);
    page = 0;
    render();
  });
  $('success-seller-clear').onclick = () => {
    selectedSellers.clear();
    page = 0;
    renderSellerOptions();
    render();
  };
  $('success-seller-done').onclick = () => {
    seller.open = false;
    seller.querySelector('summary').focus();
  };

  for (const control of [from, to, query, outcome]) {
    control.addEventListener(control === query ? 'input' : 'change', () => { page = 0; render(); });
  }
  $('success-prev').onclick = () => { page--; render(); };
  $('success-next').onclick = () => { page++; render(); };
  refresh.onclick = () => load(true);

  return {
    open() {
      if (!data && !pending) {
        const cached = readCache();
        if (cached) {
          useReport(cached);
          status.textContent = reportTime();
          if (Date.now() - Date.parse(cached.loadedAt) >= 300000) load();
        }
      }
      if (!data) { render(); load(); }
    },
    regroup() { if (data) useReport(data); else render(); },
    reset() {
      epoch++;
      status.classList.remove('success-updating');
      data = undefined;
      pending = false;
      page = 0;
      refresh.disabled = false;
      from.value = to.value = '';
      $('success-date-error').hidden = true;
      sellerNames = [];
      selectedSellers.clear();
      seller.open = false;
      sellerSearch.value = '';
      sellerOptions.replaceChildren();
      $('success-seller-summary').textContent = 'ทุกคน';
      $('success-selected').hidden = true;
      $('success-selected').textContent = '';
      query.value = outcome.value = status.textContent = $('success-page').textContent = $('success-receipt-date').textContent = '';
      for (const id of ['success-metrics', 'success-team', 'success-quotes', 'success-unlinked']) $(id).replaceChildren();
      $('success-unlinked-count').textContent = 'ใบเสร็จรอตรวจ QT';
      $('success-prev').disabled = $('success-next').disabled = true;
    },
  };
}
