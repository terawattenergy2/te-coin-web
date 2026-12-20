const data = JSON.parse(document.getElementById('dataset').textContent);
const $ = id => document.getElementById(id);
const money = cents => cents == null ? 'รอตรวจ' : (cents / 100).toLocaleString('th-TH', {minimumFractionDigits:2, maximumFractionDigits:2});
const esc = text => String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const productMap = new Map(data.products.map(product => [product.key, product]));
const jobs = (data.jobs ?? []).sort((a, b) => b.date.localeCompare(a.date) || String(b.number).localeCompare(a.number));
const jobMap = new Map(jobs.map(job => [job.id, job]));
const statuses = {invoiceReceived:'เปิดใบเสร็จแล้ว', invoiceDelivered:'ส่งเอกสารแล้ว', awaiting:'รอดำเนินการ', receiptPartials:'เปิดใบเสร็จบางส่วน'};
let page = 0;
let productLimit = 30;
let selectedButton;
const pageSize = 20;

for (const brand of [...new Set(data.products.map(product => product.brand))].sort()) {
  $('brand').add(new Option(brand));
}

function render() {
  $('sync-state').hidden = Boolean(data.meta.ready);
  $('updated').textContent = data.meta.loaded ? 'อัปเดต ' + data.meta.loaded : '';
  const brand = $('brand').value;
  const term = $('search').value.trim().toLowerCase();
  const selected = job => job.lines.filter(line => !brand || productMap.get(line.key)?.brand === brand);
  const matched = jobs.filter(job => (!brand || selected(job).length) &&
    (!term || [job.number, job.customer, ...[...job.invoices, ...job.billing, ...job.receipts].map(doc => doc.number)]
      .some(value => String(value ?? '').toLowerCase().includes(term))));
  const inPeriod = job => (!$('from').value || job.date >= $('from').value) && (!$('to').value || job.date <= $('to').value);
  const totals = new Map();
  let total = 0;
  let count = 0;
  for (const job of matched) {
    if (job.reason || !inPeriod(job)) continue;
    count++;
    for (const line of selected(job)) {
      totals.set(line.key, (totals.get(line.key) ?? 0) + line.cents);
      total += line.cents;
    }
  }
  $('total').textContent = data.meta.ready ? money(total) + ' บาท' : '—';
  $('total').setAttribute('aria-label', count + ' งาน');
  const products = [...totals].sort((a,b) => b[1] - a[1]);
  $('products').innerHTML = products.slice(0, productLimit).map(([key, value]) => {
    const product = productMap.get(key);
    return '<tr><td>' + esc(product.brand) + '</td><td>' + esc(product.name) + '</td><td class="num">' + money(value) + '</td></tr>';
  }).join('') || '<tr><td colspan="3">ไม่มีสินค้าตามตัวกรอง</td></tr>';
  $('more').hidden = products.length <= productLimit;
  const status = $('status').value;
  const listed = matched.filter(job => inPeriod(job) && (status === 'all' || (status === 'pending') === Boolean(job.reason)));
  const pages = Math.max(1, Math.ceil(listed.length / pageSize));
  page = Math.min(page, pages - 1);
  $('jobs').innerHTML = listed.slice(page * pageSize, (page + 1) * pageSize).map(job =>
    '<tr><td><button data-job="' + esc(job.id) + '">' + esc(job.number) + '</button><br>' + esc(job.customer) +
    '</td><td>' + esc(job.reason || 'รับครบ · ' + job.date) + '</td><td class="num">' + money(job.billed) +
    '</td><td class="num">' + money(job.received) + '</td><td class="num">' + money(job.remaining) + '</td></tr>'
  ).join('') || '<tr><td colspan="5">ไม่มีงานตามตัวกรอง</td></tr>';
  $('previous').disabled = page === 0;
  $('next').disabled = page + 1 >= pages;
  $('page').textContent = 'หน้า ' + (page + 1) + ' / ' + pages + ' · ' + listed.length + ' งาน';
  $('unlinked').textContent = data.unlinkedCount ? 'มี RE ที่เก็บเงินแล้วและยังโยง QT ไม่ได้ ' + data.unlinkedCount + ' ใบ ยอดยังไม่เข้ารายงาน' : '';
}

function documentList(title, docs) {
  return '<div><h3>' + title + '</h3><div class="scroll"><table><thead><tr><th>เลขเอกสาร</th><th>สถานะ</th><th class="num">ก่อน VAT</th></tr></thead><tbody>' +
    (docs.map(doc => '<tr><td>' + esc(doc.number) + '<br>' + esc(doc.date) + '</td><td>' +
      esc(doc.type === '9' && doc.paid ? 'เก็บเงินแล้ว' : statuses[doc.status] ?? doc.status) +
      '</td><td class="num">' + money(doc.cents) + '</td></tr>').join('') || '<tr><td colspan="3">ยังไม่พบเอกสารที่อ้างอิง</td></tr>') +
    '</tbody></table></div></div>';
}

$('jobs').addEventListener('click', event => {
  const button = event.target.closest('[data-job]');
  if (!button) return;
  const job = jobMap.get(button.dataset.job);
  selectedButton = button;
  $('detail-title').textContent = job.number + ' · ' + job.customer;
  $('detail-summary').textContent = 'ยอดงาน ' + money(job.expected) + ' บาท · เรียกเก็บ ' + money(job.billed) +
    ' · รับแล้วที่จับคู่ได้ ' + money(job.received) + ' · เหลือ ' + money(job.remaining) + ' · ' + (job.reason || 'รับครบ');
  $('documents').innerHTML = documentList('ใบกำกับภาษี (INV)', job.invoices) + documentList('ใบเสร็จรับเงิน (RE)', job.receipts) +
    (job.billing.length ? '<p>ใบวางบิล (BL) ' + esc(job.billing.map(doc => doc.number).join(', ')) + '</p>' : '');
  $('detail').hidden = false;
  $('detail-title').focus();
});
$('close').onclick = () => { $('detail').hidden = true; selectedButton?.focus(); };
$('previous').onclick = () => { page--; render(); };
$('next').onclick = () => { page++; render(); };
$('more').onclick = () => { productLimit += 30; render(); };
for (const id of ['from','to','brand','search','status']) $(id).addEventListener('input', () => {
  page = 0;
  productLimit = 30;
  $('detail').hidden = true;
  render();
});
new ResizeObserver(() => parent.postMessage({type:'crm-dashboard-height',height:Math.ceil(document.body.getBoundingClientRect().height)}, '*')).observe(document.body);
render();
