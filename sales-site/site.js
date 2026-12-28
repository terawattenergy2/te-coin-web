import {completedProfitReport} from './profit-completed.mjs';
import {createIssueNotifications} from './issue-notifications.js';
import {createCommissionUI} from './commission-ui.js';
import {buSigSellerId, buSigSellers} from './profit-sellers.mjs';
import {createProfit} from './profit.js';
import {createSellerReview} from './seller-review.js';
import {createSaleSuccess} from './sale-success.js';
import {authUrl, publishableKey} from './auth-config.js';

const $ = id => document.getElementById(id);
const loaders = new Map();
function beginLoading(area, title, description) {
  const slot = $(area + '-loading');
  const card = $('loading-template').content.firstElementChild.cloneNode(true);
  card.querySelector('strong').textContent = title;
  card.querySelector('small').textContent = description;
  if (!loaders.has(slot)) loaders.set(slot, new Set());
  const active = loaders.get(slot);
  active.add(card);
  slot.replaceChildren(card);
  slot.hidden = false;
  return () => {
    active.delete(card);
    if (loaders.get(slot) !== active) return;
    if (active.size) slot.replaceChildren([...active].at(-1));
    else {
      slot.replaceChildren();
      slot.hidden = true;
      loaders.delete(slot);
    }
  };
}

async function withLoading(area, title, description, action) {
  const finish = beginLoading(area, title, description);
  try { return await action(); }
  finally { finish(); }
}

const storageKey = 'terawatt.sales.session';
const quoteCacheKey = 'terawatt.crm.sale-success.2026.v1';
try { sessionStorage.removeItem('terawatt.crm.sale-success.v3'); } catch {}
const frame = $('frame');
let session;
let refreshPromise;
let loginEpoch = 0;
let selectedView = 'dashboard';
let auditRows;
let auditBusy = false;
let auditPage = 0;
const auditPageSize = 50;
const views = $('views');
const navToggle = $('nav-toggle');
function setNavigationOpen(open) {
  navToggle.setAttribute('aria-expanded', String(open));
}
navToggle.onclick = () => setNavigationOpen(navToggle.getAttribute('aria-expanded') === 'false');
document.addEventListener('click', event => {
  if (!event.target.closest('.crm-navbar')) setNavigationOpen(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && navToggle.getAttribute('aria-expanded') === 'true') {
    setNavigationOpen(false);
    navToggle.focus();
  }
});
const audit = $('audit');
const success = $('success');
const sellerGroupsPanel = $('seller-groups');
const customerGroupsPanel = $('customer-groups');
const reviewPanel = $('review');
const reviewViews = $('review-views');
let selectedReview = 'products';
let sellerAliases = new Map();
let customerAliases = new Map();
let customerGroupsRequest;
let rawReport;
let completedReport;
const sourceReports = new Map();
let sellerGroupsRequest;
let productGroupsRequest;
let reportOpenVersion = 0;

function readSourceReport(source) {
  if (sourceReports.has(source)) return sourceReports.get(source);
  const epoch = loginEpoch;
  const start = performance.now();
  const request = reportRequest('report', 'GET', undefined, undefined, source).then(async response => {
    if (!response.ok) await json(response);
    const html = await response.text();
    if (epoch !== loginEpoch) throw Error('กรุณาเข้าสู่ระบบ');
    const match = html.match(datasetPattern);
    if (!match) throw Error('ไม่พบข้อมูลรายงาน');
    const dataset = JSON.parse(match[2]);
    if ((dataset.meta.source ?? 'receipts') !== source) throw Error('แหล่งรายงานยอดขายไม่ถูกต้อง');
    performance.measure('crm:report:' + source, {start, end:performance.now()});
    return {html, dataset};
  }).catch(error => {
    if (sourceReports.get(source) === request) sourceReports.delete(source);
    throw error;
  });
  sourceReports.set(source, request);
  return request;
}

function readSellerGroups() {
  if (groupReadSucceeded) return Promise.resolve();
  if (sellerGroupsRequest) return sellerGroupsRequest;
  const epoch = loginEpoch;
  const request = reportRequest('seller-groups').then(json).then(({groups}) => {
    if (epoch !== loginEpoch) return;
    groupReadSucceeded = true;
    sellerAliases = new Map(groups.flatMap(group => group.names.map(name => [name, group.canonical])));
    sellerReview.showGroups(groups);
  }).finally(() => {
    if (sellerGroupsRequest === request) sellerGroupsRequest = undefined;
  });
  return sellerGroupsRequest = request;
}

function readProductGroups() {
  if (productGroupsRequest) return productGroupsRequest;
  const epoch = loginEpoch;
  const version = productGroupVersion;
  const request = reportRequest('product-groups').then(json).then(({groups}) => {
    if (epoch === loginEpoch && version === productGroupVersion) {
      productGroups = new Map(groups.map(group => [group.productKey, group]));
    }
  }).catch(error => {
    if (productGroupsRequest === request) productGroupsRequest = undefined;
    throw error;
  });
  return productGroupsRequest = request;
}
let productGroups = new Map();
let productGroupVersion = 0;
let editingProduct;
let savingProduct = false;
const productKey = name => String(name ?? '').normalize('NFKC').trim().toLowerCase()
  .replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/\s+/g, ' ');
let quotePending;
let quoteNamesLoaded = false;
let groupReadSucceeded = false;
const canonicalSeller = name => sellerAliases.get(String(name ?? '').trim()) ?? name;
const defaultReportSource = 'invoices';
let selectedSource = defaultReportSource;
let profitSource = 'receipts';
let dashboardSource = defaultReportSource;
const sourceTabs = $('report-sources');
const invoiceMode = () => selectedSource === 'invoices';
const documentLabel = () => invoiceMode() ? 'ใบกำกับภาษี' : 'ใบเสร็จ';
sourceTabs.addEventListener('click', async event => {
  const source = event.target.closest('button')?.dataset.source;
  if (!source) return;
  if (selectedView === 'profit') {
    if (source !== profitSource) {
      profitSource = source;
      updateSourceButtons();
      profit.open(false);
    }
    return;
  }
  if (selectedView === 'dashboard') {
    dashboardSource = source;
    updateSourceButtons();
    showReportView();
    return;
  }
  if (source === selectedSource) return;
  const epoch = loginEpoch;
  const finish = beginLoading('source', 'กำลังสลับแหล่งข้อมูล', 'กำลังอ่านเอกสารจาก FlowAccount');
  for (const button of sourceTabs.querySelectorAll('button')) button.disabled = true;
  try { await openReport(source); }
  finally {
    finish();
    if (epoch === loginEpoch) for (const button of sourceTabs.querySelectorAll('button')) button.disabled = false;
  }
});
const saleSuccess = createSaleSuccess(loadQuotes, canonicalSeller, readCachedQuotes, showReceiptProducts, () => rawReport?.dataset);
const sellerReview = createSellerReview(payload => withLoading('seller', 'กำลังบันทึกกลุ่มชื่อเซลส์',
  'กำลังอัปเดตชื่อหลักในรายงาน CRM', async () => json(await reportRequest('confirm-sellers', 'POST', undefined, payload))), updateGroups);

const customerReview = createSellerReview(payload => withLoading('customer', 'กำลังบันทึกกลุ่มชื่อลูกค้า',
  'กำลังอัปเดตชื่อหลักในรายงาน CRM', async () => json(await reportRequest('confirm-customers', 'POST', undefined, payload))),
  updateCustomerGroups, {kind:'customer'});

function updateCustomerGroups(groups) {
  customerAliases = new Map(groups.flatMap(group => group.names.map(name => [name, group.canonical])));
  customerReview.showGroups(groups);
}

function readCustomerGroups() {
  if (customerGroupsRequest) return customerGroupsRequest;
  const epoch = loginEpoch;
  const request = reportRequest('customer-groups').then(json).then(({groups}) => {
    if (epoch !== loginEpoch) return;
    updateCustomerGroups(groups);
  }).catch(error => {
    if (customerGroupsRequest === request) customerGroupsRequest = undefined;
    throw error;
  });
  return customerGroupsRequest = request;
}

async function reviewCustomerNames() {
  const epoch = loginEpoch;
  return withLoading('customer', 'กำลังโหลดชื่อลูกค้า', 'กำลังอ่านชื่อจากใบเสร็จและใบกำกับภาษี', async () => {
    try {
      const [report] = await Promise.all([readSourceReport('completed'), readCustomerGroups()]);
      if (epoch !== loginEpoch) return;
      customerReview.addNames([...report.dataset.rows.map(row => row[4]), ...(report.dataset.receiptTotals ?? []).map(row => row[4])]);
      customerReview.status('');
    } catch (error) {
      if (epoch === loginEpoch) customerReview.status(error.message);
    }
  });
}

const getCommissionDecisions = async () => (await json(await reportRequest('commission-decisions'))).decisions;
const notifications = createIssueNotifications(getCommissionDecisions,
  async payload => (await json(await reportRequest('save-commission-decision', 'POST', undefined, payload))).decision,
  async issue => {
    if (issue.entry.key.startsWith('H:')) {
      if (!completedReport) {
        try { completedReport = await readSourceReport('completed'); }
        catch (error) { status(error.message); return; }
      }
      const open = () => {
        if (selectedView === 'dashboard') frame.contentWindow.postMessage({
          type:'crm-open-hold-issue', id:issue.entry.key.slice(2),
        }, '*');
      };
      // Listen for the populated report rather than the blank iframe during navigation.
      const ready = event => {
        if (event.source !== frame.contentWindow || event.data?.type !== 'crm-dashboard-height') return;
        window.removeEventListener('message', ready);
        clearTimeout(timer);
        open();
      };
      const timer = setTimeout(() => {
        window.removeEventListener('message', ready);
        if (selectedView === 'dashboard') status('เปิดรายการต้นทางไม่สำเร็จ กรุณาลองเปิดปัญหาอีกครั้ง');
      },10000);
      window.addEventListener('message', ready);
      showView('dashboard');
    } else {
      profitSource = issue.source;
      showView('profit');
      if (!await profit.openIssue(issue.date, issue.entry.key.slice(2))) {
        $('profit-status').textContent = 'ไม่พบบรรทัดของ ' + issue.number + ' ในรายงานกำไรปัจจุบัน';
      }
    }
  });
const commissionUI = createCommissionUI({
  showReceiptProducts,
  productOptions: {
    getProducts: async () => auditRows ?? (await json(await reportRequest('audit'))).rows,
    getCatalog: () => profit.catalogForMapping(),
    getMappings: async () => (await json(await reportRequest('commission-products'))).mappings,
    saveMapping: async mapping => (await json(await reportRequest('save-commission-product', 'POST', undefined, mapping))).mapping,
  },
  getDecisions: getCommissionDecisions,
  checkQuotes: async (source, id, models) => (await json(await reportRequest('commission-quotes', 'GET', id, undefined, source, false, models))).quotes,
  saveDecision: async decision => {
    const epoch = loginEpoch;
    const saved = (await json(await reportRequest('save-commission-decision', 'POST', undefined, decision))).decision;
    if (epoch === loginEpoch) notifications.record(saved);
    return saved;
  },
  onResolution: () => { if (selectedView === 'profit') profit.open(false); },
  getRules: async () => json(await reportRequest('commission-rules')),
  saveExclusions: async commissionExclusions => (await json(await reportRequest('save-commission-rules', 'POST', undefined, {commissionExclusions}))).commissionExclusions,
  saveRule: async rule => (await json(await reportRequest('save-commission-rules', 'POST', undefined, rule))).rule,
  sellerName: name => {
    const canonical = canonicalSeller(name);
    const id = buSigSellerId(name) ?? buSigSellerId(canonical);
    return id ? buSigSellers.find(([seller]) => seller === id)[1] : canonical;
  },
});
const profit = createProfit({
  commissionUI,
  getCatalog: async () => (await json(await reportRequest('profit-catalog'))).catalog,
  getCatalogSource: async () => (await json(await reportRequest('profit-catalog-source'))).file,
  saveCatalogSource: async file => json(await reportRequest('save-profit-catalog-source', 'POST', undefined, file)),
  saveCatalog: async catalog => (await json(await reportRequest('save-profit-catalog', 'POST', undefined, catalog))).catalog,
  getExpenseGroups: async () => (await json(await reportRequest('expense-groups'))).groups,
  saveExpenseGroups: async groups => (await json(await reportRequest('save-expense-groups', 'POST', undefined, {groups}))).groups,
  getExpenses: async () => json(await reportRequest('profit-expenses')),
  payrollRequest: async (route, payload) => json(await reportRequest(route, payload ? 'POST' : 'GET', undefined, payload)),
  getRecord: async month => (await json(await reportRequest('profit-inputs', 'GET', month))).record,
  saveRecord: async (month, payload) => (await json(await reportRequest('save-profit-inputs', 'POST', month, payload))).record,
  readProductsReport: async source => {
    const [report] = await Promise.all([readSourceReport(source), readProductGroups().catch(() => {})]);
    const segments = JSON.parse(report.html.match(/const reportProductSegments = ([^\n]+)\s*;/)?.[1] ?? '[]');
    const rows = report.dataset.rows.map(row => {
      const override = productGroups.get(row[5]);
      if (!override) return row;
      const classified = [...row];
      classified[7] = override.brand;
      classified[8] = override.category;
      return classified;
    });
    return {rows, segments};
  },
  currentSource: () => profitSource,
  canonicalSeller,
  readSalesReport: async source => {
    const [report] = await Promise.all([readSourceReport('completed'), readProductGroups(), readSellerGroups()]);
    const receiptGroups = new Map([...productGroups.values()].filter(group => group.receiptId).map(group => [String(group.receiptId), group]));
    return completedProfitReport(report.dataset, source, row => {
      const grouped = classifyReportRow(row);
      const receiptGroup = source === 'receipts' && receiptGroups.get(String(row[0]));
      if (!receiptGroup) return grouped;
      const line = [...grouped];
      line[7] = receiptGroup.brand;
      line[8] = receiptGroup.category;
      return line;
    }, classifyReportRow);
  },
  readReport: async source => {
    const [report] = await Promise.all([readSourceReport(source), readSellerGroups()]);
    return report.dataset;
  },
});

function readCachedQuotes() {
  const owner = session?.user?.id;
  if (!owner) return;
  try {
    const cached = JSON.parse(sessionStorage.getItem(quoteCacheKey));
    if (cached?.owner === owner && Array.isArray(cached.data?.rows) &&
        Number.isFinite(Date.parse(cached.data.loadedAt))) return cached.data;
  } catch {
    // A missing or unreadable cache falls through to the report request.
  }
}

function cacheQuotes(data) {
  const owner = session?.user?.id;
  if (!owner) return;
  try {
    sessionStorage.setItem(quoteCacheKey, JSON.stringify({owner, data}));
  } catch {
    // Keep working in memory if browser storage is unavailable or full.
  }
}

async function loadQuotes(refresh = false) {
  if (quotePending) return quotePending;
  const epoch = loginEpoch;
  const request = reportRequest('sale-success', 'GET', undefined, undefined, selectedSource, refresh).then(json).then(data => {
    if (epoch === loginEpoch) {
      quoteNamesLoaded = true;
      cacheQuotes(data);
      sellerReview.addNames(data.rows.map(row => row.seller));
      sellerReview.status('');
    }
    return data;
  }).finally(() => { if (quotePending === request) quotePending = undefined; });
  quotePending = request;
  return request;
}
function updateGroups(groups) {
  sellerAliases = new Map(groups.flatMap(group => group.names.map(name => [name, group.canonical])));
  sellerReview.showGroups(groups);
  saleSuccess.regroup();
  if (rawReport && selectedView === 'sales') setReportFrame();
}
async function reviewSellerNames() {
  if (groupReadSucceeded && quoteNamesLoaded) return;
  return withLoading('seller', 'กำลังโหลดชื่อเซลส์', 'กำลังอ่านชื่อจากใบเสร็จและใบเสนอราคา', readSellerNames);
}

async function readSellerNames() {
  const epoch = loginEpoch;
  if (!groupReadSucceeded) {
    try {
      await readSellerGroups();
      if (epoch !== loginEpoch) return;
    } catch (error) {
      if (epoch === loginEpoch) sellerReview.status(error.message);
      return;
    }
  }
  if (!quoteNamesLoaded) {
    sellerReview.status('');
    try { await loadQuotes(); }
    catch (error) { if (epoch === loginEpoch) sellerReview.status(error.message); }
  }
}
const labels = new Map([
  ['matched', 'จับคู่แล้ว'],
  ['flow-only', 'มีใน FlowAccount เท่านั้น'],
  ['sheet-only', 'มีใน Sheet เท่านั้น'],
  ['conflict', 'พบหลายกลุ่มใน Sheet'],
  ['receipt-only', 'พบชื่อในใบเสร็จ'],
]);
for (const [value, label] of labels) $('audit-filter').add(new Option(label, value));

const projectMoney = new Intl.NumberFormat('th-TH', {minimumFractionDigits:2, maximumFractionDigits:2});

async function showReceiptProducts(number, receiptId) {
  if (!receiptId && /^INV/i.test(number) && invoiceMode()) {
    const match = rawReport?.dataset.receiptTotals.find(doc => doc[1] === number);
    if (!match) return;
    const dialog = $('receipt-products');
    $('receipt-products-title').textContent = 'สินค้าในใบกำกับภาษี ' + number;
    const items = rawReport.dataset.rows.filter(row => row[0] === match[0] && row[6]);
    $('receipt-products-status').textContent = items.length ? 'รายการตามใบกำกับภาษี' : 'ไม่พบรายการสินค้า';
    $('receipt-products-list').replaceChildren(...items.map(row => {
      const li = document.createElement('li');
      li.textContent = [row[6], row[9] == null ? 'ไม่ระบุจำนวน' : [row[9], row[10]].filter(Boolean).join(' ')].join(' · ');
      return li;
    }));
    if (!dialog.open) dialog.showModal();
    return;
  }
  const receipts = (selectedView === 'dashboard' ? completedReport : rawReport)?.dataset.receiptTotals ?? [];
  const matches = receiptId ? [[receiptId, number]] : receipts.filter(receipt => receipt[1] === number);
  const dialog = $('receipt-products');
  const status = $('receipt-products-status');
  const list = $('receipt-products-list');
  $('receipt-products-title').textContent = 'สินค้าในใบเสร็จ ' + number;
  list.replaceChildren();
  status.textContent = matches.length === 1 ? 'กำลังอ่านรายการจาก FlowAccount…' : 'ไม่พบใบเสร็จที่ระบุได้ในรายงาน CRM';
  if (!dialog.open) dialog.showModal();
  if (matches.length !== 1) return;
  const epoch = loginEpoch;
  try {
    const {items, missing, quotePayment, invoiceReconciliation} = await json(await reportRequest('receipt-items', 'GET', matches[0][0], undefined, 'receipts'));
    if (epoch !== loginEpoch || !dialog.open || $('receipt-products-title').textContent !== 'สินค้าในใบเสร็จ ' + number) return;
    status.textContent = items.length ? 'จำนวนสินค้าตามเอกสารที่แสดงในวงเล็บ' : 'ยังไม่พบรายการสินค้าจากเอกสารต้นทาง';
    if (invoiceReconciliation) {
      const {net, gross, credit} = invoiceReconciliation;
      status.textContent = net == null ? 'ยังตรวจยอดสุทธิจาก INV และ CN ไม่ครบ' :
        (credit ? 'ยอดสุทธิหลังหักใบลดหนี้ ' : 'ยอดสุทธิ ') + projectMoney.format(net) + ' บาทก่อน VAT · รวม VAT ' +
        projectMoney.format(gross) + ' บาท';
    }
    if (quotePayment) {
      const {number, net, paid, remaining, receipts, invoices = [], depositPercent} = quotePayment;
      const outstanding = invoices.some(invoice => invoice.awaiting);
      const state = remaining == null ? 'รอตรวจยอดใบเสนอราคา'
        : remaining === 0 ? 'ชำระครบ' : outstanding ? 'รอเก็บเงิน'
        : 'ยังไม่พบใบเสร็จครบตาม QT';
      status.textContent = [number, ...(depositPercent ? ['รับมัดจำ ' + depositPercent + '% แล้ว'] : []),
        remaining > 0 && net > 0 ? 'งวดคงเหลือ ' + projectMoney.format(100 * remaining / net).replace(/\.00$/, '') + '% ' + state : state, ...[
        ['ยอด QT', net], ['ยอดรับแล้วที่จับคู่ได้', paid], ['ยอดคงเหลือตามเอกสารที่จับคู่ได้', remaining],
      ].filter(([, value]) => value != null).map(([label, value]) => label + ' ' + projectMoney.format(value) + ' บาท (ไม่รวม VAT)'),
      'ใบเสร็จที่พบ ' + receipts.map(receipt => receipt.number).join(', ')].join(' · ');
      for (const invoice of invoices) {
        if (!/^\d{1,20}$/.test(invoice.id)) continue;
        const link = document.createElement('a');
        link.href = 'https://advance.flowaccount.com/N355072/business/invoices/' + invoice.id;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = invoice.number;
        status.append(' · ', link);
      }
    }
    if (missing?.length) status.textContent += ' · ยังอ่านรายละเอียดไม่ได้จาก ' + missing.join(', ');
    list.replaceChildren(...items.map(item => {
      const li = document.createElement('li');
      if (item.netAmount != null) {
        const quantity = item.creditNote ? '' : [item.quantity, item.unit].filter(Boolean).join(' ');
        li.textContent = [item.creditNote ? 'ใบลดหนี้ ' + item.source : item.source,
          item.name, quantity, projectMoney.format(item.netAmount) + ' บาทก่อน VAT'].filter(Boolean).join(' · ');
        return li;
      }
      li.textContent = [item.name, !Number.isFinite(Number(item.quantity)) || Number(item.quantity) === 0 ? 'ไม่พบจำนวนในเอกสาร' : [item.quantity, item.unit].filter(value => value != null).join(' ')]
        .join(' · ') + (item.quoteAmount != null ? ' · ยอดรายการตาม QT ' + projectMoney.format(item.quoteAmount) + ' บาท' : '') +
        (item.source ? ' (' + item.source + ')' : '');
      return li;
    }));
  } catch {
    if (epoch === loginEpoch && $('receipt-products-title').textContent === 'สินค้าในใบเสร็จ ' + number) {
      status.textContent = 'อ่านรายละเอียดไม่สำเร็จ กรุณาลองเปิดอีกครั้ง';
    }
  }
}

function showView(view) {
  selectedView = view;
  if (navToggle.getAttribute('aria-expanded') === 'true') {
    setNavigationOpen(false);
    if (navToggle.getClientRects().length) navToggle.focus();
  }
  frame.classList.toggle('dashboard-frame', view === 'dashboard');
  if (view !== 'dashboard') document.body.classList.remove('dashboard-detail-open');
  for (const button of views.querySelectorAll('button')) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  const reviewing = view === 'review';
  const profitView = view === 'profit';
  const companyExpenses = view === 'company-expenses';
  const profitAdmin = view === 'profit-admin' || companyExpenses;
  const commissionAdmin = view === 'commission-admin';
  $('open-invoice-reconciliation').hidden = view !== 'dashboard';
  sourceTabs.hidden = reviewing || profitAdmin || commissionAdmin;
  $('receipt-refresh-note').hidden = view !== 'dashboard' && invoiceMode();
  updateSourceButtons();
  $('profit').hidden = !profitView;
  $('profit-admin').hidden = view !== 'profit-admin';
  $('company-expenses').hidden = $('company-expense-tabs').hidden = !companyExpenses;
  $('commission-admin').hidden = !commissionAdmin;
  if (commissionAdmin) commissionUI.openAdmin();
  if (companyExpenses) profit.showCompanyExpenses('entry');
  else if (profitView || profitAdmin) profit.open(profitAdmin);
  const measuring = view === 'success';
  $('title').textContent = views.querySelector('[aria-current="page"]').textContent;
  $('report').hidden = reviewing || measuring || profitView || profitAdmin || commissionAdmin;
  frame.hidden = false;
  success.hidden = !measuring;
  reviewPanel.hidden = !reviewing;
  if (reviewing) showReview(selectedReview);
  if (view === 'dashboard' && !auditRows) loadAudit();
  if (measuring) {
    saleSuccess.regroup();
    saleSuccess.open();
  }
  if (view === 'dashboard') {
    frame.removeAttribute('srcdoc');
    if (completedReport) setReportFrame();
    else void withLoading('report', 'กำลังโหลดรายงานยอดขาย', 'กำลังอ่านยอดขายที่รับครบ', openCompletedReport);
  } else if (view === 'sales') {
    frame.removeAttribute('srcdoc');
    if (rawReport) setReportFrame();
    else void openReport();
  }
}

function showReview(view) {
  selectedReview = view;
  for (const button of reviewViews.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.review === view));
  }
  const products = view === 'products';
  audit.hidden = !products;
  sellerGroupsPanel.hidden = view !== 'sellers';
  customerGroupsPanel.hidden = view !== 'customers';
  if (products) {
    if (auditRows) renderAudit();
    else loadAudit();
  } else if (view === 'sellers') {
    reviewSellerNames();
  } else {
    reviewCustomerNames();
  }
}

reviewViews.addEventListener('click', event => {
  const view = event.target.closest('button')?.dataset.review;
  if (view) showReview(view);
});

function showReportView() {
  frame.contentWindow?.postMessage({type: 'crm-report-view', view: selectedView, dashboardSource}, '*');
  sendDashboardCatalog();
}
function sendDashboardCatalog() {
  if (selectedView !== 'dashboard' || !auditRows) return;
  const mountNames = auditRows.filter(row => /^TL-/i.test(row.code || '')).map(row => row.name).filter(Boolean);
  frame.contentWindow?.postMessage({type: 'crm-dashboard-bu-catalog', mountNames}, '*');
}
frame.addEventListener('load', showReportView);
views.addEventListener('click', event => {
  const view = event.target.closest('button')?.dataset.view;
  if (view) showView(view);
});

function reportProducts() {
  return new Map((rawReport?.dataset.products ?? []).map(product => [productKey(product.name), product]));
}

function effectiveProduct(name, fallback, catalog = auditRows?.find(row => row.name === name)) {
  const key = productKey(name);
  return productGroups.get(key) ?? fallback.get(key) ??
    (catalog?.crmBrand ? {brand:catalog.crmBrand, category:catalog.crmCategory} : undefined);
}

function renderAudit() {
  const query = $('audit-search').value.trim().normalize('NFKC').toLowerCase();
  const filter = $('audit-filter').value;
  const fallback = reportProducts();
  const catalogNames = new Set(auditRows.map(row => productKey(row.name)).filter(Boolean));
  const entries = [...auditRows, ...[...fallback].filter(([key]) => key && !catalogNames.has(key) && !/^[–—-]+$/.test(key))
    .map(([, product]) => ({name: product.name, status: 'receipt-only'}))];
  const brandFilter = $('audit-brand');
  const selectedBrand = brandFilter.value;
  const needsBrand = new Set(['', 'ไม่ระบุยี่ห้อ', 'ระบุไม่ได้', 'รอยืนยัน Sigenergy']);
  const brands = new Set(entries.map(row => effectiveProduct(row.name, fallback, row)?.brand || ''));
  brandFilter.replaceChildren(new Option('ทั้งหมด', ''), new Option('ยังไม่ระบุ / รอยืนยัน', ':unassigned'),
    ...[...brands].filter(Boolean).sort().map(brand => new Option(brand)));
  brandFilter.value = [...brandFilter.options].some(option => option.value === selectedBrand) ? selectedBrand : '';
  const rows = entries.filter(row => {
    const grouping = effectiveProduct(row.name, fallback, row);
    const brand = grouping?.brand || '';
    const matchesBrand = brandFilter.value === ':unassigned' ? needsBrand.has(brand)
      : !brandFilter.value || brandFilter.value === brand;
    return matchesBrand && (!filter || row.status === filter) &&
      [row.name, row.code, row.category, row.model, row.main, row.group, grouping?.brand, grouping?.category]
        .some(value => String(value ?? '').normalize('NFKC').toLowerCase().includes(query));
  });
  const pages = Math.max(1, Math.ceil(rows.length / auditPageSize));
  auditPage = Math.min(auditPage, pages - 1);
  const offset = auditPage * auditPageSize;
  const fragment = document.createDocumentFragment();
  for (const row of rows.slice(offset, offset + auditPageSize)) {
    const tr = document.createElement('tr');
    const group = effectiveProduct(row.name, fallback, row);
    for (const value of [row.name, row.code, row.category, row.model, row.main, row.group, labels.get(row.status),
      group ? group.brand + ' / ' + group.category : null]) {
      const td = document.createElement('td');
      td.textContent = value || '—';
      tr.append(td);
    }
    const editCell = document.createElement('td');
    if (productKey(row.name)) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.dataset.productName = row.name;
      edit.textContent = 'จัดประเภท';
      edit.setAttribute('aria-label', 'จัดประเภท ' + row.name);
      editCell.append(edit);
    }
    tr.append(editCell);
    fragment.append(tr);
  }
  $('audit-rows').replaceChildren(fragment);
  $('audit-pages').hidden = pages <= 1;
  $('audit-prev').disabled = auditPage === 0;
  $('audit-next').disabled = auditPage + 1 >= pages;
  $('audit-page').textContent = 'หน้า ' + (auditPage + 1) + ' / ' + pages;
  $('audit-status').textContent = rows.length ? `แสดง ${offset + 1}–${Math.min(offset + auditPageSize, rows.length)} จาก ${rows.length.toLocaleString('th-TH')} รายการ` : 'ไม่พบรายการตามตัวกรอง';
}

const productEditor = $('product-group-editor');
$('audit-rows').addEventListener('click', event => {
  const name = event.target.closest('[data-product-name]')?.dataset.productName;
  if (!name || savingProduct) return;
  openGroupEditor(name);
});
$('receipt-group-search').onsubmit = event => {
  event.preventDefault();
  if (savingProduct) return;
  const number = $('receipt-group-number').value.trim().toUpperCase();
  const matches = (rawReport?.dataset.receiptTotals ?? []).filter(receipt => receipt[1].toUpperCase() === number);
  if (matches.length !== 1) {
    $('receipt-group-status').textContent = matches.length ? 'พบเลขเอกสารซ้ำ กรุณาตรวจสอบใบเสร็จ' : 'ไม่พบใบเสร็จนี้ในรายงานใบเสร็จที่ชำระครบ';
    return;
  }
  $('receipt-group-status').textContent = '';
  openGroupEditor(matches[0][1], String(matches[0][0]));
};

function openGroupEditor(name, receiptId) {
  const key = receiptId ? 'receipt:' + receiptId : productKey(name);
  editingProduct = {name, receiptId, key};
  const fallback = reportProducts();
  const group = receiptId ? productGroups.get(key) : effectiveProduct(name, fallback);
  $('product-group-title').textContent = receiptId ? 'จัดประเภทใบเสร็จใน CRM' : 'จัดประเภทสินค้าใน CRM';
  $('product-group-scope').textContent = receiptId
    ? 'หมวดนี้มีผลกับยอดทั้งใบและมีผลเหนือหมวดตามชื่อสินค้าในใบเสร็จนี้'
    : 'ใช้กับบรรทัดที่มีชื่อสินค้านี้ในรายงาน CRM';
  const catalog = (auditRows ?? []).map(row => ({brand:row.crmBrand, category:row.crmCategory}));
  const options = [...fallback.values(), ...catalog, ...productGroups.values()];
  for (const field of ['brand', 'category']) {
    const select = $('product-group-' + field);
    const choices = new Set(options.map(option => option[field]).filter(Boolean));
    if (field === 'brand') choices.add('Sigenergy');
    if (group?.[field]) choices.add(group[field]);
    select.replaceChildren(new Option('เลือกจากรายการ', ''),
      ...[...choices].sort((a, b) => a.localeCompare(b, 'th')).map(value => new Option(value)),
      new Option('กำหนดชื่อใหม่…', newGroupOption));
    select.value = group?.[field] ?? '';
    $('product-group-' + field + '-new').value = '';
    updateGroupInput(field);
  }
  $('product-group-name').textContent = name;
  $('product-group-status').textContent = '';
  $('product-group-reset').disabled = !productGroups.has(key);
  productEditor.showModal();
}

const newGroupOption = ':new-group';
function updateGroupInput(field) {
  const id = 'product-group-' + field;
  const isNew = $(id).value === newGroupOption;
  $(id + '-new-label').hidden = !isNew;
  $(id + '-new').disabled = !isNew;
}

function selectedGroupValue(field) {
  const id = 'product-group-' + field;
  const select = $(id);
  if (select.value !== newGroupOption) return select.value;
  const value = $(id + '-new').value.trim();
  return [...select.options].find(option => option.value !== newGroupOption &&
    productKey(option.value) === productKey(value))?.value ?? value;
}

for (const field of ['brand', 'category']) {
  $('product-group-' + field).onchange = () => updateGroupInput(field);
}

async function saveProductGroup(reset) {
  if (savingProduct || !editingProduct) return;
  const epoch = loginEpoch;
  const payload = {name:editingProduct.name, receiptId:editingProduct.receiptId, brand:selectedGroupValue('brand'),
    category:selectedGroupValue('category'), reset};
  savingProduct = true;
  for (const id of ['product-group-save', 'product-group-reset', 'product-group-close']) $(id).disabled = true;
  $('product-group-status').textContent = 'กำลังบันทึกหมวดสินค้า…';
  try {
    const {group} = await json(await reportRequest('save-product-group', 'POST', undefined, payload));
    if (epoch !== loginEpoch) return;
    productGroupVersion++;
    if (group.reset) productGroups.delete(group.productKey);
    else productGroups.set(group.productKey, group);
    if (rawReport) setReportFrame();
    if (auditRows) renderAudit();
    productEditor.close();
    $(group.receiptId ? 'receipt-group-status' : 'audit-status').textContent = group.reset ? 'คืนค่าจัดประเภทอัตโนมัติแล้ว' : 'บันทึกหมวดสินค้าและอัปเดตรายงาน CRM แล้ว';
  } catch (error) {
    if (epoch === loginEpoch) $('product-group-status').textContent = error.message;
  } finally {
    if (epoch === loginEpoch) {
      savingProduct = false;
      $('product-group-save').disabled = $('product-group-close').disabled = false;
      $('product-group-reset').disabled = !productGroups.has(editingProduct?.key);
    }
  }
}
$('product-group-form').onsubmit = event => { event.preventDefault(); saveProductGroup(false); };
$('product-group-reset').onclick = () => saveProductGroup(true);
$('product-group-close').onclick = () => productEditor.close();
productEditor.addEventListener('cancel', event => { if (savingProduct) event.preventDefault(); });

async function loadAudit() {
  if (auditBusy) return;
  const epoch = loginEpoch;
  auditBusy = true;
  $('audit-refresh').disabled = true;
  $('audit-status').textContent = '';
  const finish = beginLoading('audit', 'กำลังโหลดรายการสินค้า',
    'กำลังเทียบสินค้าใน FlowAccount กับกลุ่มใน Stock Profit');
  try {
    const {rows} = await json(await reportRequest('audit'));
    if (epoch !== loginEpoch) return;
    auditRows = rows.filter(row => !/^[–—-]+$/.test(String(row.name ?? '').trim()));
    sendDashboardCatalog();
    if (selectedView === 'review' && selectedReview === 'products') renderAudit();
  } catch (error) {
    if (epoch === loginEpoch) $('audit-status').textContent = error.message;
  } finally {
    finish();
    if (epoch === loginEpoch) {
      auditBusy = false;
      $('audit-refresh').disabled = false;
    }
  }
}
$('audit-search').oninput = $('audit-filter').onchange = $('audit-brand').onchange = () => {
  auditPage = 0;
  if (auditRows) renderAudit();
};
$('audit-prev').onclick = () => { auditPage--; renderAudit(); };
$('audit-next').onclick = () => { auditPage++; renderAudit(); };
$('audit-refresh').onclick = () => { auditPage = 0; loadAudit(); };
try { session = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
const status = text => {
  const signingIn = !$('login-panel').hidden;
  $('login-status').textContent = signingIn ? text : '';
  $('status').textContent = signingIn ? '' : text;
};
function setLoginVisible(visible) {
  $('login-panel').hidden = !visible;
  document.body.classList.toggle('login-mode', visible);
}
function save(next) {
  session = next;
  if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
  else sessionStorage.removeItem(storageKey);
}
async function json(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(data.message || data.msg || data.error_description || 'ทำรายการไม่สำเร็จ'), {status: response.status});
  return data;
}
function tokenRequest(grant, body) {
  return fetch(authUrl + '/auth/v1/token?grant_type=' + grant, {method:'POST',
    headers:{apikey:publishableKey,'Content-Type':'application/json'},body:JSON.stringify(body)}).then(json);
}
async function reportRequest(route, method = 'GET', id, payload, source = selectedSource, refresh = false, models = []) {
  if (!session?.access_token) throw Error('กรุณาเข้าสู่ระบบ');
  if (session.expires_at * 1000 <= Date.now() + 30000) {
    const epoch = loginEpoch;
    refreshPromise ??= tokenRequest('refresh_token', {refresh_token:session.refresh_token})
      .then(next => { if (epoch === loginEpoch) save(next); }).finally(() => { refreshPromise = undefined; });
    await refreshPromise;
    if (epoch !== loginEpoch || !session) throw Error('กรุณาเข้าสู่ระบบ');
  }
  const params = new URLSearchParams({route});
  if (refresh) params.set('refresh', '1');
  for (const model of models) params.append('model', model);
  if (id) params.set('id', id);
  if (source === 'invoices' || source === 'completed') params.set('source', source);
  const headers = {Authorization:'Bearer '+session.access_token};
  if (payload) headers['Content-Type'] = 'application/json';
  return fetch('/api/report?' + params, {method, headers, body:payload && JSON.stringify(payload), cache:'no-store'});
}
function showLogin(message = '') {
  loginEpoch++;
  for (const slot of loaders.keys()) { slot.hidden = true; slot.replaceChildren(); }
  loaders.clear();
  try { sessionStorage.removeItem(quoteCacheKey); } catch {}
  save(null);
  $('invoice-reconciliation').close();
  selectedView = 'dashboard';
  selectedSource = defaultReportSource;
  profitSource = 'receipts';
  dashboardSource = defaultReportSource;
  sourceTabs.hidden = $('company-expense-tabs').hidden = true;
  for (const button of sourceTabs.querySelectorAll('button')) button.disabled = false;
  auditRows = undefined;
  auditPage = 0;
  $('audit-pages').hidden = true;
  auditBusy = false;
  $('audit-refresh').disabled = false;
  $('audit-rows').replaceChildren();
  $('audit-search').value = $('audit-filter').value = $('audit-brand').value = '';
  $('title').textContent = 'แดชบอร์ด';
  selectedReview = 'products';
  setNavigationOpen(false);
  navToggle.hidden = true;
  views.hidden = audit.hidden = success.hidden = sellerGroupsPanel.hidden = customerGroupsPanel.hidden = reviewPanel.hidden = true;
  rawReport = completedReport = quotePending = undefined;
  sourceReports.clear();
  sellerGroupsRequest = productGroupsRequest = undefined;
  productGroups.clear();
  productGroupVersion++;
  editingProduct = undefined;
  savingProduct = false;
  $('product-group-save').disabled = $('product-group-close').disabled = false;
  if (productEditor.open) productEditor.close();
  if ($('receipt-products').open) $('receipt-products').close();
  quoteNamesLoaded = groupReadSucceeded = false;
  sellerAliases.clear();
  customerAliases.clear();
  customerGroupsRequest = undefined;
  customerReview.reset();
  sellerReview.reset();
  saleSuccess.reset();
  profit.reset();
  commissionUI.reset();
  notifications.reset();
  $('profit').hidden = $('profit-admin').hidden = $('company-expenses').hidden = $('commission-admin').hidden = true;
  setLoginVisible(true);
  $('logout').hidden = true;
  $('report').hidden = true;
  document.body.classList.remove('dashboard-detail-open');
  frame.removeAttribute('srcdoc');
  frame.hidden = true;
  status(message);
}
const datasetPattern = /(<script id="dataset" type="application\/json">)([\s\S]*?)(<\/script>)/;
const canonicalCustomer = name => customerAliases.get(String(name ?? '').trim()) ?? name;
function classifyReportRow(row) {
  const seller = canonicalSeller(row[3]);
  const customer = canonicalCustomer(row[4]);
  const override = productGroups.get(row[5]);
  if (seller === row[3] && customer === row[4] && !override) return row;
  const classified = [...row];
  classified[3] = seller;
  classified[4] = customer;
  if (override) {
    classified[7] = override.brand;
    classified[8] = override.category;
  }
  return classified;
}

function setReportFrame() {
  const report = selectedView === 'dashboard' ? completedReport : rawReport;
  if (!report) return;
  const {html, dataset} = report;
  const rows = dataset.rows.map(classifyReportRow);
  const products = dataset.products.map(product => {
    const override = productGroups.get(product.key);
    return override ? {...product, brand:override.brand, category:override.category, reason:'จัดประเภทใน CRM'} : product;
  });
  const receiptGroups = [...productGroups.values()].filter(group => group.receiptId);
  const payload = JSON.stringify({...dataset, rows, products, receiptGroups, customerAliases:[...customerAliases], receiptTotals: dataset.receiptTotals?.map(receipt => {
    const grouped = [...receipt];
    grouped[3] = canonicalSeller(receipt[3]);
    grouped[4] = canonicalCustomer(receipt[4]);
    return grouped;
  })}).replace(/</g, '\\u003c');
  const groupedHtml = html.replace(datasetPattern, (_, start, original, end) => start + payload + end);
  frame.srcdoc = groupedHtml.replace(/<head>/i, '<head><meta name="crm-report" content="all-brands"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'">');
}
function updateSourceButtons() {
  const displayedSource = selectedView === 'profit' ? profitSource :
    selectedView === 'dashboard' ? dashboardSource : selectedSource;
  for (const button of sourceTabs.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.source === displayedSource));
  }
}
async function showReceiptSyncStatus() {
  const note = $('receipt-refresh-note');
  const label = 'กำหนดซิงก์ทุกวันช่วง 03:00–03:59 น. เวลาไทย';
  const epoch = loginEpoch;
  note.textContent = label;
  try {
    const {scheduled} = await json(await reportRequest('status'));
    if (epoch !== loginEpoch || selectedView !== 'dashboard' && selectedSource !== 'receipts') return;
    const started = Date.parse(scheduled?.startedAt);
    if (!Number.isFinite(started)) {
      note.textContent = label + ' · ยังไม่มีบันทึกผลรอบอัตโนมัติ';
      return;
    }
    const when = new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
      timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short',
    }).format(started);
    const result = scheduled.state === 'succeeded' ? 'สำเร็จ' : scheduled.state === 'failed' ? 'ไม่สำเร็จ' :
      Date.now() - started <= 10 * 60 * 1000 ? 'กำลังซิงก์' : 'ยังไม่มีผลยืนยัน';
    note.textContent = label + ' · รอบอัตโนมัติล่าสุด ' + when + ' (' + result + ')';
  } catch {
    if (epoch === loginEpoch && (selectedView === 'dashboard' || selectedSource === 'receipts')) note.textContent = label + ' · อ่านสถานะรอบอัตโนมัติไม่ได้';
  }
}
function useSourceReport(source, report) {
  selectedSource = source;
  if (selectedView !== 'dashboard') {
    $('receipt-refresh-note').hidden = invoiceMode();
    if (source === 'receipts') void showReceiptSyncStatus();
  }
  rawReport = report;
  if (selectedView === 'success') saleSuccess.regroup();
  if (auditRows && selectedView === 'review') renderAudit();
  sellerReview.addNames(report.dataset.rows.map(row => row[3]));
  if (selectedView === 'sales') {
    setReportFrame();
    frame.hidden = false;
    showReportView();
  }
  updateSourceButtons();
}
async function openReport(source = selectedSource) {
  const epoch = loginEpoch;
  const version = ++reportOpenVersion;
  try {
    const [report, sellerResult, productResult] = await Promise.all([
      readSourceReport(source), readSellerGroups().catch(error => ({error})),
      readProductGroups().catch(error => ({error})),
      readCustomerGroups().catch(() => null),
    ]);
    if (epoch !== loginEpoch || version !== reportOpenVersion) return;
    useSourceReport(source, report);
    status([sellerResult?.error && 'โหลดกลุ่มชื่อเซลส์ไม่ได้', productResult?.error && 'โหลดหมวดสินค้าที่บันทึกไว้ไม่ได้'].filter(Boolean).join(' · '));
  } catch (error) {
    if (epoch !== loginEpoch || version !== reportOpenVersion) return;
    if (error.status === 401 || error.status === 403) showLogin(error.message);
    else status(error.message);
  }
}

async function openCompletedReport() {
  const epoch = loginEpoch;
  try {
    const [report] = await Promise.all([readSourceReport('completed'), readProductGroups().catch(() => null), readCustomerGroups().catch(() => null)]);
    if (epoch !== loginEpoch || selectedView !== 'dashboard') return;
    completedReport = report;
    setReportFrame();
    status('');
    void showReceiptSyncStatus();
  } catch (error) {
    if (epoch !== loginEpoch || selectedView !== 'dashboard') return;
    if (error.status === 401 || error.status === 403) showLogin(error.message);
    else status(error.message);
  }
}

function openWorkspace() {
  views.hidden = navToggle.hidden = $('logout').hidden = false;
  setLoginVisible(false);
  notifications.start();
  showView(selectedView);
  void openReport();
}

$('login').onsubmit = async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  status('');
  const finish = beginLoading('login', 'กำลังเข้าสู่ระบบ', 'กำลังตรวจสอบบัญชีและเตรียมรายงาน CRM');
  try {
    save(await tokenRequest('password', {email:$('email').value.trim(), password:$('password').value}));
    $('password').value = '';
    await openWorkspace();
  } catch (error) { showLogin(error.message); }
  finally { finish(); button.disabled = false; }
};
$('logout').onclick = () => showLogin();
$('invoice-payment-search').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const number = form.elements.number.value.trim().toUpperCase();
  const button = form.querySelector('button');
  const output = $('invoice-payment-status');
  const list = $('invoice-payment-results');
  const epoch = loginEpoch;
  list.replaceChildren();
  button.disabled = true;
  output.textContent = 'กำลังตรวจบันทึกการรับชำระเงิน…';
  try {
    const history = await json(await reportRequest('invoice-payment-history', 'GET', number));
    if (epoch !== loginEpoch) return;
    output.textContent = history.number + ' · ' + history.receipts.length + ' ใบ · รวมรับชำระ ' +
      projectMoney.format(history.paid) + ' บาทรวม VAT · ' + (history.complete ? 'ยอดตรงกับ INV' : 'ยอดยังรอตรวจ') +
      (history.unresolved.length ? ' · รอตรวจ ' + history.unresolved.join(', ') : '');
    list.replaceChildren(...history.receipts.map(receipt => {
      const item = document.createElement('li');
      item.textContent = [receipt.number, receipt.date, projectMoney.format(receipt.amount) + ' บาท'].filter(Boolean).join(' · ');
      return item;
    }));
  } catch (error) {
    if (epoch === loginEpoch) output.textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

const reconciliationDialog = $('invoice-reconciliation');
const reconciliationEntries = $('invoice-reconciliation-entries');
const reconciliationStatus = $('invoice-reconciliation-status');
function showInvoiceReconciliation(entries) {
  const sorted = [...entries].sort((a, b) => Number(Boolean(a.serial)) - Number(Boolean(b.serial)) || a.date.localeCompare(b.date));
  reconciliationEntries.replaceChildren(...sorted.map(entry => {
    const article = document.createElement('article');
    const description = document.createElement('p');
    description.textContent = [entry.date, entry.customer, entry.product,
      entry.amount.toLocaleString('th-TH', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' บาท'].join(' · ');
    article.append(description);
    if (entry.serial) {
      const confirmed = document.createElement('strong');
      confirmed.textContent = 'ยืนยันแล้ว · ' + entry.serial + ' · ' + entry.invoiceDate;
      article.append(confirmed);
    } else {
      const form = document.createElement('form');
      form.innerHTML = '<label>เลข INV <input name="serial" placeholder="INV…" pattern="INV[0-9]{5,20}" required></label> <button>ยืนยันเลข INV</button>';
      form.onsubmit = event => {
        event.preventDefault();
        void saveInvoiceReconciliation(form, {action:'confirm', id:entry.id, serial:form.elements.serial.value});
      };
      article.append(form);
    }
    return article;
  }));
  if (!sorted.length) reconciliationEntries.textContent = 'ไม่มีรายการรอยืนยัน';
}
async function loadInvoiceReconciliation() {
  const epoch = loginEpoch;
  reconciliationStatus.textContent = 'กำลังโหลดรายการ…';
  try {
    const result = await json(await reportRequest('invoice-reconciliation'));
    if (epoch !== loginEpoch || !reconciliationDialog.open) return;
    showInvoiceReconciliation(result.entries);
    reconciliationStatus.textContent = '';
  } catch (error) {
    if (epoch === loginEpoch) reconciliationStatus.textContent = error.message;
  }
}
async function saveInvoiceReconciliation(form, input) {
  const epoch = loginEpoch;
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await json(await reportRequest('save-invoice-reconciliation', 'POST', undefined, input));
    if (epoch !== loginEpoch) return;
    form.reset();
    await loadInvoiceReconciliation();
  } catch (error) {
    if (epoch === loginEpoch) reconciliationStatus.textContent = error.message;
  } finally { button.disabled = false; }
}
$('open-invoice-reconciliation').onclick = () => {
  reconciliationEntries.replaceChildren();
  reconciliationDialog.showModal();
  void loadInvoiceReconciliation();
};
$('invoice-reconciliation-add').onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  void saveInvoiceReconciliation(form, Object.fromEntries(new FormData(form)));
};

$('refresh').onclick = async () => {
  $('refresh').disabled = true;
  status('');
  const finish = beginLoading('report', selectedView === 'dashboard' ? 'กำลังดึงข้อมูลยอดขายล่าสุด' : 'กำลังดึง' + documentLabel() + 'ล่าสุด',
    'กำลังซิงก์ข้อมูลจาก FlowAccount และคำนวณยอดรายงานใหม่');
  const epoch = loginEpoch;
  const source = selectedView === 'dashboard' ? 'completed' : selectedSource;
  try {
    await json(await reportRequest('refresh','POST', undefined, undefined, source));
    if (epoch !== loginEpoch) return;
    sourceReports.delete(source);
    if (source === 'completed') {
      sourceReports.delete('receipts');
      completedReport = undefined;
      if (selectedView === 'dashboard') await openCompletedReport();
    } else if (selectedSource === source) await openReport(source);
  } catch (error) { if (epoch === loginEpoch) status(error.message); }
  finally { finish(); $('refresh').disabled = false; }
};
window.addEventListener('message', async event => {
  if (event.source !== frame.contentWindow || !session) return;
  if (selectedView === 'dashboard' && event.data?.type === 'crm-hold-review') {
    const epoch = loginEpoch;
    const {requestId, issue} = event.data;
    const send = payload => {
      if (epoch === loginEpoch && event.source === frame.contentWindow)
        event.source.postMessage({type:'crm-hold-result',requestId,...payload}, '*');
    };
    try {
      if (issue) {
        const {decision} = await json(await reportRequest('save-commission-decision','POST',undefined,{paymentIssue:issue}));
        if (epoch === loginEpoch) notifications.record(decision);
        send({entries:[decision]});
      } else {
        const entries = (await getCommissionDecisions()).filter(item => item.key.startsWith('H:'));
        send({entries});
      }
    } catch (error) { send({error:error.message}); }
    return;
  }
  if (selectedView === 'dashboard' && event.data?.type === 'crm-dashboard-height') {
    const {height} = event.data;
    if (Number.isInteger(height) && height > 0 && height <= 50000) {
      $('report').style.setProperty('--dashboard-height', height + 'px');
    }
    return;
  }
  if (selectedView === 'dashboard' && event.data?.type === 'crm-dashboard-detail') {
    document.body.classList.toggle('dashboard-detail-open', event.data.open === true);
    return;
  }
  if (event.data?.type === 'crm-open-receipt-products') {
    if (typeof event.data.number === 'string' && /^(RE|INV)[0-9]+$/i.test(event.data.number)) showReceiptProducts(event.data.number);
    return;
  }
  if (event.data?.type === 'crm-receipt-items-request') {
    const {id} = event.data;
    if (typeof id !== 'string' || !/^\d{1,20}$/.test(id)) return;
    const detailsReport = selectedView === 'dashboard' ? completedReport : rawReport;
    if (!detailsReport?.dataset.receiptTotals?.some(receipt => String(receipt[0]) === id)) {
      event.source.postMessage({type:'crm-receipt-items-result', id, error:true}, '*');
      return;
    }
    if (selectedView !== 'dashboard' && invoiceMode()) {
      const number = rawReport.dataset.receiptTotals.find(doc => String(doc[0]) === id)[1];
      const items = rawReport.dataset.rows.filter(row => String(row[0]) === id && row[6])
        .map(row => ({name: row[6], quantity: row[9], unit: row[10], source: number}));
      event.source.postMessage({type:'crm-receipt-items-result', id, items, missing:[]}, '*');
      return;
    }
    const epoch = loginEpoch;
    try {
      const {items, missing, quotePayment, invoiceReconciliation} = await json(await reportRequest('receipt-items', 'GET', id, undefined, 'receipts'));
      if (epoch === loginEpoch) event.source.postMessage({type:'crm-receipt-items-result', id, items, missing, quotePayment, invoiceReconciliation}, '*');
    } catch {
      if (epoch === loginEpoch) event.source.postMessage({type:'crm-receipt-items-result', id, error:true}, '*');
    }
    return;
  }
  if (invoiceMode() || event.data?.type !== 'teracoin-deposit-request' ||
      typeof event.data.id !== 'string' || !/^\d{1,20}$/.test(event.data.id)) return;
  const {id} = event.data;
  try {
    const {sources} = await json(await reportRequest('deposit','GET',id));
    if (session) event.source.postMessage({type:'teracoin-deposit-result',id,sources}, '*');
  } catch {
    event.source.postMessage({type:'teracoin-deposit-result',id,error:true}, '*');
  }
});
if (session) openWorkspace();
else showLogin();
