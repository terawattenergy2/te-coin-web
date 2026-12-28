(() => {
  const matchText = text => String(text ?? '').normalize('NFKC').toLowerCase().trim();
  const matchesTerms = (label, query) => matchText(query).split(/\s+/).every(term => matchText(label).includes(term));
  const keywords = new Set(R.flatMap(row => [row[6], row[3], row[4], row[1]]).filter(Boolean));
  const search = $('search');
  const suggestions = document.createElement('datalist');
  suggestions.id = 'salesSuggestions';
  search.setAttribute('list', suggestions.id);
  search.after(suggestions);
  search.addEventListener('input', () => {
    suggestions.replaceChildren(...(search.value.trim()
      ? [...keywords].filter(label => matchesTerms(label, search.value)).slice(0, 20).map(label => new Option(label))
      : []));
  });

  const businessUnits = ['Inverter', 'PV (แผง)', 'Tlock', 'TCable'];
  const compactName = text => matchText(text).replace(/\s+/g, '');
  let mountNames = new Set();
  let hasBuCatalog = false;

  function businessUnit(row) {
    const name = matchText(row[6]);
    const category = matchText(row[8]);
    if (mountNames.has(compactName(name)) || /(?:^|[^a-z])(?:t[ ._-]*lock\b|tl-[a-z0-9])|ทีล็อ[กค]/i.test(name)) return 'Tlock';
    if (/(?:^|[^a-z])t[ ._-]*cable(?:$|[^a-z])|ที[ -]*เคเบิ[ล้]/i.test(name)) return 'TCable';
    if (/warranty|license|ประกัน|สายไฟ|charger|optimizer|dongle|logger|meter|sensor|connector|battery|แบตเตอร์รี่/i.test(name)) return '';
    if (category === 'แผงโซลาร์' || /แผงโซลาร์|แผงเซลล์แสงอาทิตย์|solar panel|pv module/i.test(name)) return 'PV (แผง)';
    if (category === 'sigenergy · inverter / controller' || /inverter|อินเวอร์เตอร์|sun2000|sun5000/i.test(name)) return 'Inverter';
    return '';
  }

  reportBusinessUnit = row => {
    const unit = businessUnit(row);
    const brand = matchText(row[7]);
    if (brand === 'sigenergy') return 'BU Sig';
    if (brand === 'ja solar') return 'BU JA';
    if (unit === 'Inverter') return 'Inverter อื่น';
    if (unit === 'PV (แผง)') return 'แผงโซลาร์อื่น';
    return unit;
  };

  reportProductTaxonomy = createProductTaxonomy(reportProductSegments);
  useCascadingFilters = true;

  const tabs = document.querySelector('.tabs');
  const section = document.createElement('section');
  const expandIcon = '<span class="dashboard-expand-icon" aria-hidden="true"></span>';
  const chartSources = {
    overview: ['ยอดและจำนวนใบเสร็จใช้ตัวกรองรายงาน ลูกค้าและเซลส์นับตามชื่อในใบเสร็จ'],
    trend: ['แสดงยอดรายเดือนตามวันที่เอกสารและตัวกรองรายงาน'],
    categories: ['ยอดแยกตามหมวดที่ CRM จัดจากชื่อสินค้า และใช้ตัวกรองรายงานด้านบน'],
    bu: ['จัดกลุ่มเป็น Inverter, PV (แผง), Tlock และ TCable จากชื่อสินค้าและหมวดที่ CRM จัดไว้'],
    customers: ['จัดอันดับจากยอดสุทธิของใบเสร็จตามชื่อลูกค้าในเอกสาร ภายใต้ตัวกรองรายงาน'],
    sellers: ['จัดอันดับจากยอดสุทธิของใบเสร็จตามชื่อเซลส์ในเอกสาร โดยใช้ชื่อที่ยืนยันรวมในหน้าตรวจสอบข้อมูล'],
  };
  const source = (key, title) => sourceInfo(key, title, [...receiptSourceNotes, ...chartSources[key]]);
  const comparisonSource = (key, title, method) => {
    const invoice = meta.source === 'invoices';
    const endpoint = '/v1/' + (invoice ? 'tax-invoices' : 'receipts');
    return sourceInfo('compare-' + key, title, [
      'แหล่งข้อมูล FlowAccount Production · GET ' + endpoint + ' · ' +
        (invoice ? 'ใบกำกับภาษีที่ยังมีผล' : 'ใบเสร็จรับเงินที่ชำระครบ'),
      'หน้า CRM อ่านชุดข้อมูลรายงานผ่าน GET /api/report?route=report&source=' + (invoice ? 'invoices' : 'receipts'),
      'ใช้ยอดสุทธิหลังปรับท้ายเอกสารก่อน VAT จากรายการที่ตรงตัวกรองรายงาน คอลัมน์แยกตามกลุ่มที่เลือกเปรียบเทียบ',
      method,
    ]);
  };
  section.className = 'product-analysis sales-dashboard';
  section.innerHTML = `
    <div class="dashboard-heading"><div class="source-heading"><h2>ภาพรวมยอดขาย</h2>${source('overview', 'ภาพรวมยอดขาย')}</div>
      <div class="dashboard-actions">
        <button type="button" id="dashboardCompare" aria-pressed="false" aria-controls="dashboardComparison" hidden>แสดงผลเปรียบเทียบ</button>
        <button type="button" id="dashboardExport">ส่งออก Excel ทั้งหมด</button>
      </div>
    </div>
    <section id="dashboardComparison" class="dashboard-panel dashboard-comparison" hidden aria-labelledby="dashboardCompareTitle">
      <div class="dashboard-compare-heading">
        <div class="source-heading"><h3 id="dashboardCompareTitle">เปรียบเทียบยอดขาย</h3>
          ${comparisonSource('overview', 'เปรียบเทียบยอดขาย', 'รวมยอดรายการตามกลุ่มที่เลือก และนับเลขประจำเอกสารแต่ละใบครั้งเดียวภายในกลุ่ม')}</div>
        <label>เปรียบเทียบตาม<select id="dashboardCompareField"></select></label>
        <label>แยกยอดตาม<select id="dashboardCompareBreakdown"></select></label>
      </div>
      <div id="dashboardCompareResults"></div>
    </section>
    <div id="dashboardOverview">
    <div id="payment-modes" class="dashboard-actions" aria-label="ประเภทของยอดรายงาน" hidden>
      <button type="button" data-payment-mode="complete" aria-pressed="true" class="primary">ยอดที่ชำระครบ</button>
      <button type="button" data-payment-mode="received" aria-pressed="false">ยอดรายรับทั้งหมด</button>
      <button type="button" id="payment-details">ตรวจยอดพัก INV / RE</button>
    </div>
    <p id="payment-basis" class="dashboard-caption" hidden></p>
    <div id="dashboardKpis" class="dashboard-kpis"></div>
    <div id="dashboardMissing" class="muted" role="status"></div>
    <div class="dashboard-grid">
      <article class="dashboard-panel"><div class="dashboard-card-heading"><div class="source-heading"><h3>แนวโน้มยอดขาย</h3>${source('trend', 'แนวโน้มยอดขาย')}</div><button type="button" class="dashboard-icon-button" data-chart="trend" aria-label="ขยายกราฟแนวโน้มยอดขาย" title="ขยายกราฟแนวโน้มยอดขาย">${expandIcon}</button></div><div id="dashboardTrend"></div></article>
      <article class="dashboard-panel"><div class="dashboard-card-heading"><div class="source-heading"><h3>ยอดขายตามหมวดสินค้า</h3>${source('categories', 'ยอดขายตามหมวดสินค้า')}</div><button type="button" class="dashboard-icon-button" data-chart="categories" aria-label="ขยายกราฟยอดขายตามหมวดสินค้า" title="ขยายกราฟยอดขายตามหมวดสินค้า">${expandIcon}</button></div><div id="dashboardCategories"></div></article>
      <article id="dashboardBu" class="dashboard-panel dashboard-bu" hidden><div class="dashboard-card-heading"><div class="source-heading"><h3>ยอดขายตาม BU</h3>${source('bu', 'ยอดขายตาม BU')}</div><button type="button" class="dashboard-icon-button" data-chart="bu" aria-label="ขยายกราฟยอดขายตาม BU" title="ขยายกราฟยอดขายตาม BU">${expandIcon}</button></div>
        <div id="dashboardBuChart"></div><p id="dashboardBuStatus" class="dashboard-caption"></p></article>
      <article class="dashboard-panel"><div class="dashboard-card-heading"><div class="source-heading"><h3>ลูกค้าซื้อสูงสุด 10 อันดับ</h3>${source('customers', 'ลูกค้าซื้อสูงสุด 10 อันดับ')}</div><button type="button" class="dashboard-icon-button" data-chart="customers" aria-label="ขยายกราฟอันดับลูกค้า" title="ขยายกราฟอันดับลูกค้า">${expandIcon}</button></div><div id="dashboardCustomers"></div></article>
      <article class="dashboard-panel"><div class="dashboard-card-heading"><div class="source-heading"><h3>เซลส์ขายสูงสุด 10 อันดับ</h3>${source('sellers', 'เซลส์ขายสูงสุด 10 อันดับ')}</div><button type="button" class="dashboard-icon-button" data-chart="sellers" aria-label="ขยายกราฟอันดับเซลส์" title="ขยายกราฟอันดับเซลส์">${expandIcon}</button></div><div id="dashboardSellers"></div></article>
    </div>
    </div>
    <dialog id="dashboardDetail" class="dashboard-detail" aria-labelledby="dashboardDetailTitle">
      <div class="dialog-head"><h2 id="dashboardDetailTitle"></h2>
        <div class="dashboard-actions"><button type="button" id="dashboardReceiptsBack" hidden>กลับไปที่กราฟ</button><button type="button" id="dashboardDetailExport">ส่งออก Excel</button>
        <button type="button" id="dashboardDetailClose" class="dashboard-icon-button" aria-label="ปิดรายละเอียด" title="ปิดรายละเอียด">×</button></div>
      </div>
      <div id="dashboardDetailBody"></div>
    </dialog>`;
  const disclosure = document.createElement('details');
  disclosure.className = 'sales-dashboard-disclosure';
  disclosure.innerHTML = '<summary>แดชบอร์ดและยอดขายตามช่วงเวลา</summary>';
  disclosure.append(section);
  tabs.parentElement.before(disclosure);

  function table(headings, rows) {
    if (!rows.length) return '<p class="muted">ไม่มีข้อมูลตามตัวกรอง</p>';
    return `<div class="scroll"><table><thead><tr>${headings.map(title => `<th scope="col">${E(title)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${E(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function receiptAction(chart, key) {
    return `data-receipt-chart="${E(chart)}" data-receipt-key="${E(key)}"`;
  }

  function bars(groups, labelOf, chart) {
    if (!groups.length) return '<p class="muted">ไม่มีข้อมูลตามตัวกรอง</p>';
    const max = groups.reduce((highest, group) => Math.max(highest, Math.abs(group.amount)), 1);
    return `<ol class="analysis-chart dashboard-chart">${groups.map((group, index) => `
      <li><button type="button" class="dashboard-receipt-bar" ${receiptAction(chart, group.key)}>
        <strong>${E(labelOf(group, index))}</strong><span>${money(group.amount)} บาท</span>
        <span class="analysis-track" aria-hidden="true"><span style="width:${100 * Math.abs(group.amount) / max}%"></span></span>
      </button></li>`).join('')}</ol>`;
  }

  function pie(groups) {
    const positives = groups.filter(group => group.amount > 0);
    if (!positives.length) return bars(groups, group => group.key, 'categories');
    const palette = ['#2765ce', '#35a6a1', '#8256ce', '#dd8141', '#527ca0', '#b34d8a'];
    const top = positives.slice(0, palette.length - 1);
    const remainder = positives.slice(top.length);
    if (remainder.length) top.push({key: otherCategory, label: 'หมวดอื่น ๆ', amount: remainder.reduce((sum, group) => sum + group.amount, 0)});
    const total = positives.reduce((sum, group) => sum + group.amount, 0);
    receiptGroups.categories.set(otherCategory, remainder.flatMap(group => receiptGroups.categories.get(group.key)));
    let start = 0;
    const stops = top.map((group, index) => {
      const stop = `${palette[index]} ${start}% ${start + group.amount / total * 100}%`;
      start += group.amount / total * 100;
      return stop;
    });
    return `<div class="dashboard-pie">
      <div class="dashboard-donut" data-receipt-pie style="--slices:${stops.join(',')}" aria-hidden="true"></div>
      <ul>${top.map((group, index) => `<li><button type="button" class="dashboard-receipt-slice"
        data-slice-ratio="${group.amount / total}" ${receiptAction('categories', group.key)}>
        <i aria-hidden="true" style="--slice:${palette[index]}"></i>
        <span>${E(group.label ?? group.key)}</span><strong>${(group.amount / total * 100).toFixed(1)}%</strong>
      </button></li>`).join('')}</ul>
    </div>${groups.some(group => group.amount < 0) ? '<p class="dashboard-caption">สัดส่วนคำนวณจากหมวดที่มียอดบวก ยอดติดลบแสดงในรายละเอียด</p>' : ''}`;
  }

  function trend(values) {
    if (!values.length) return '<p class="muted">ไม่มีข้อมูลตามตัวกรอง</p>';
    const recent = [...values].reverse();
    const max = Math.max(1, ...recent.map(([, amount]) => amount));
    const min = Math.min(0, ...recent.map(([, amount]) => amount));
    const scale = max - min;
    return `<p class="dashboard-caption">${recent[0][0]} ถึง ${recent.at(-1)[0]} · บาท</p>
      <div class="dashboard-trend-scroll"><div class="dashboard-columns" style="--periods:${recent.length}" aria-label="กราฟแนวโน้มยอดขาย">
      ${recent.map(([key, amount]) => `<div class="dashboard-point">
        <div class="dashboard-plot">
          <button type="button" class="dashboard-column" ${receiptAction('trend', key)} aria-label="${key} ${money(amount)} บาท"
            style="--bottom:${100 * (Math.min(0, amount) - min) / scale}%;--height:${100 * Math.abs(amount) / scale}%">
            <span>${key}<br>${money(amount)} บาท</span>
          </button></div>
        <small>${key}</small></div>`).join('')}
      </div></div>`;
  }

  const filterSummary = document.createElement('span');
  filterSummary.className = 'dashboard-filter-summary';

  function renderFilterSummary() {
    const fields = [
      ['reportBu', 'BU'], ['reportYear', 'ปี'], ['reportMonth', 'เดือน'], ['brand', 'Brand'], ['reportGrouping', 'Grouping'], ['reportTag', 'Tag'], ['category', 'หมวด'], ['seller', 'เซลส์'],
      ['invoiceStatus', 'สถานะ'], ['reportFrom', 'ตั้งแต่'], ['reportTo', 'ถึง'],
      ['product', 'สินค้า'], ['customer', 'ลูกค้า'], ['reportDocument', 'เลขเอกสาร'], ['search', 'ค้นหา'],
    ];
    const active = fields.flatMap(([id, label]) => {
      const control = $(id);
      const values = control.multiple ? [...control.selectedOptions].filter(option => option.value).map(option => option.textContent) :
        [control.value.trim() && (control.tagName === 'SELECT' ? control.selectedOptions[0]?.textContent : control.value.trim())].filter(Boolean);
      return values.length ? [[label, values.join(', ')]] : [];
    });
    const basis = basisLabel();
    filterSummary.innerHTML = `${active.length ? active.map(([label, selected]) =>
      `<span class="dashboard-filter-chip"><strong>${E(label)}</strong> ${E(selected)}</span>`).join('')
      : '<span class="dashboard-filter-empty">ทุกข้อมูล</span>'}
      <span class="dashboard-filter-chip"><strong>ฐานยอด</strong> ${E(basis)}</span>`;
  }

  let reports;
  let detailKey;
  let receiptExport;
  const otherCategory = 'crm:other-chart-categories';
  const receiptGroups = {};

  function groupReceiptRows(rows, keyOf) {
    const grouped = new Map();
    for (const row of rows) {
      const key = keyOf(row);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(row);
    }
    return grouped;
  }
  const rankHeaders = label => ['อันดับ', label, 'ยอดสุทธิ (ไม่รวม VAT)', 'ใบเสร็จ', 'รายการ'];
  const rankRows = groups => groups.map((group, index) => [index + 1, group.key, group.amount, group.docs.size, group.lines]);
  const chartLabels = {
    trend: 'แนวโน้มยอดขาย', categories: 'ยอดขายตามหมวดสินค้า', bu: 'ยอดขายตาม BU',
    customers: 'ลูกค้าซื้อสูงสุด 10 อันดับ', sellers: 'เซลส์ขายสูงสุด 10 อันดับ',
  };

  function showDetail(key) {
    receiptItemObserver?.disconnect();
    waitingReceiptItems.clear();
    detailKey = key;
    receiptExport = undefined;
    $('dashboardReceiptsBack').hidden = true;
    const report = reports[key];
    $('dashboardDetailTitle').textContent = chartLabels[key];
    $('dashboardDetailBody').innerHTML = `<div class="dashboard-detail-chart">${report.chart}</div>
      ${table(report.headers, report.rows.map(row => row.map((cell, index) => index === report.amountIndex ? money(cell) : cell)))}`;
    const dialog = $('dashboardDetail');
    if (!dialog.open) {
      dialog.showModal();
      parent.postMessage({type: 'crm-dashboard-detail', open: true}, '*');
      $('dashboardDetailClose').focus({preventScroll: true});
    }
    $('dashboardDetailBody').scrollTop = 0;
  }

  const receiptItemCache = new Map();
  const waitingReceiptItems = new Set();
  let activeReceiptItem;
  let receiptItemObserver;

  function requestNextReceiptItems() {
    if (parent === window || activeReceiptItem || !waitingReceiptItems.size) return;
    const [id] = waitingReceiptItems;
    waitingReceiptItems.delete(id);
    activeReceiptItem = id;
    parent.postMessage({type:'crm-receipt-items-request', id}, '*');
  }

  function renderReceiptItems(items) {
    return `<ul class="dashboard-receipt-items">${items.map(({name, quantity, unit, source, quoteAmount, netAmount, creditNote}) =>
      netAmount != null ? '<li>' + E([creditNote ? 'ใบลดหนี้ ' + source : source, name,
        creditNote || !knownQuantity(quantity) ? '' : num(quantity) + (unit ? ' ' + unit : ''),
        money(netAmount) + ' บาทก่อน VAT'].filter(Boolean).join(' · ')) + '</li>' :
      `<li>${E(name)} · ${!knownQuantity(quantity) ? 'ไม่พบจำนวนในเอกสาร' : E(num(quantity)) + (unit ? ' ' + E(unit) : '')}${quoteAmount == null ? '' : ' · ยอดรายการตาม QT ' + E(money(quoteAmount)) + ' บาท'}${source ? ` <small>(${E(source)})</small>` : ''}</li>`
    ).join('')}</ul>`;
  }

  function renderReceiptLookup(result) {
    if (!result) return 'กำลังค้นหารายการจาก FlowAccount…';
    if (result.error) return 'ดึงรายละเอียดจาก FlowAccount ไม่สำเร็จ ลองเปิดกราฟอีกครั้ง';
    const items = result.items?.length ? renderReceiptItems(result.items) : 'ไม่พบชื่อสินค้าในข้อมูลจาก FlowAccount';
    const payment = result.quotePayment ? '<p>' + E(quotePaymentText(result.quotePayment)) + '</p>' : '';
    const reconciliation = result.invoiceReconciliation;
    const total = reconciliation ? '<p>' + E(reconciliation.net == null ? 'ยังตรวจยอดสุทธิจาก INV และ CN ไม่ครบ' :
      (reconciliation.credit ? 'ยอดสุทธิหลังหักใบลดหนี้ ' : 'ยอดสุทธิ ') + money(reconciliation.net) + ' บาทก่อน VAT') + '</p>' : '';
    return payment + total + items + (result.missing?.length ? `<small>ยังไม่ได้รายละเอียดจาก ${E(result.missing.join(', '))}</small>` : '');
  }

  window.addEventListener('message', event => {
    const result = event.data;
    if (event.source !== parent || result?.type !== 'crm-receipt-items-result' || result.id !== activeReceiptItem) return;
    if (!result.error) receiptItemCache.set(result.id, result);
    $('dashboardDetailBody').querySelector(`[data-receipt-items="${result.id}"]`)?.replaceChildren(
      document.createRange().createContextualFragment(renderReceiptLookup(result)));
    activeReceiptItem = undefined;
    requestNextReceiptItems();
  });

  function showReceipts(chart, key, fromDetail) {
    receiptItemObserver?.disconnect();
    waitingReceiptItems.clear();
    const rows = receiptGroups[chart]?.get(key) ?? [];
    const docs = [...groupReceiptRows(rows, row => row[0]).values()].map(lines => {
      const [receiptId, serial, date] = lines[0];
      const id = String(receiptId);
      const items = lines.filter(row => row[5] !== unallocatedKey).map(row => ({
        name: row[6] || 'ไม่ระบุชื่อสินค้า', ...rowQuantity(row),
      }));
      const hasName = lines.some(row => row[5] !== unallocatedKey && row[6]?.trim() && !/^[-–—]+$/.test(row[6].trim()));
      return {id, serial, date, net: receiptSummary(lines).total, items, lookup:parent !== window && (!hasName || lines.some(row => row[5] !== unallocatedKey && rowQuantity(row).quantity == null) || lines.some(row => /มัดจำ|แบ่งจ่าย|แบ่งชำระ|ชำระงวด|ชำระส่วนที่เหลือ/i.test(row[21] || row[6]))) && /^\d{1,20}$/.test(id)};
    }).sort((a, b) => b.date.localeCompare(a.date) || b.serial.localeCompare(a.serial));
    const heading = key === otherCategory ? 'หมวดอื่น ๆ' : key;
    const columns = ['เลขที่เอกสาร', paymentDashboard && paymentDocumentSource === 'invoices' ? 'วันที่ใบกำกับ' : 'วันที่ใบเสร็จ', 'ยอดสุทธิที่ใช้ในกราฟ (ไม่รวม VAT)'];
    receiptExport = () => [
      ['ใบเสร็จที่ใช้ในกราฟ', [columns, ...docs.map(doc => [doc.serial || doc.id, doc.date, doc.net])], [24, 18, 42]],
      ['รายละเอียดสินค้า', [['เลขที่เอกสาร', 'วันที่ใบเสร็จ', 'สินค้า', 'จำนวน', 'หน่วย', 'เอกสารต้นทาง'], ...docs.flatMap(doc =>
        (doc.lookup ? receiptItemCache.get(doc.id)?.items ?? doc.items : doc.items).map(item =>
          [doc.serial || doc.id, doc.date, item.name, item.quantity, item.unit, item.source ?? '']))], [24, 18, 56, 14, 14, 24]],
    ];
    $('dashboardDetailTitle').textContent = (paymentDashboard && paymentDocumentSource === 'invoices' ? 'ใบกำกับ' : paymentDashboard && paymentMode === 'complete' ? 'งานที่รับครบ' : 'ใบเสร็จ') + ' · ' + heading;
    $('dashboardReceiptsBack').hidden = !fromDetail;
    $('dashboardDetailBody').innerHTML = `<p class="dashboard-caption">
      ${num(docs.length)} ใบ · รวม ${money(receiptSummary(rows).total)} บาท
      · ยอดตามตัวกรองของกราฟ รายละเอียดจากใบอ้างอิงจะทยอยโหลดเมื่อเลื่อนดู</p>
      ${docs.length ? `<div class="scroll"><table><thead><tr>${[...columns.slice(0, 2), 'สินค้า / จำนวน', columns[2]].map(text => `<th scope="col">${E(text)}</th>`).join('')}</tr></thead>
        <tbody>${docs.map(({id, serial, date, net, items, lookup}) => {
          const number = E(serial || id);
          const job = paymentJobs.has(id) ? id : (receiptJobs.get(id) ?? []).length === 1
            ? 'qt:' + receiptJobs.get(id)[0].id : null;
          const link = paymentDashboard && job
            ? '<button type="button" data-payment-job="' + E(job) + '">' + number + '</button>'
            : /^\d{1,20}$/.test(id)
            ? `<a href="https://advance.flowaccount.com/N355072/business/${meta.source === 'invoices' ? 'invoices' : 'receipts'}/${id}" target="_blank" rel="noopener noreferrer" aria-label="เปิด ${number} ใน FlowAccount">${number}</a>`
            : number;
          const products = lookup ? renderReceiptLookup(receiptItemCache.get(id))
            : items.length ? renderReceiptItems(items) : 'ไม่พบรายการสินค้า';
          const lookupAttribute = lookup ? ` data-receipt-items="${id}"` : '';
          return `<tr><td>${link}</td><td>${E(date)}</td><td${lookupAttribute}>${products}</td><td>${money(net)}</td></tr>`;
        }).join('')}</tbody></table></div>` : '<p>ไม่มีใบเสร็จตามตัวกรอง</p>'}`;
    if (!detailDialog.open) {
      detailKey = chart;
      detailDialog.showModal();
      parent.postMessage({type: 'crm-dashboard-detail', open: true}, '*');
    }
    receiptItemObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        receiptItemObserver.unobserve(entry.target);
        const id = entry.target.dataset.receiptItems;
        if (id !== activeReceiptItem && !receiptItemCache.has(id)) waitingReceiptItems.add(id);
      }
      requestNextReceiptItems();
    });
    for (const cell of $('dashboardDetailBody').querySelectorAll('[data-receipt-items]')) {
      if (!receiptItemCache.has(cell.dataset.receiptItems)) receiptItemObserver.observe(cell);
    }
    $('dashboardDetailBody').scrollTop = 0;
    $('dashboardDetailClose').focus({preventScroll: true});
  }

  function exportReports(keys) {
    const tabs = keys.map(key => {
      const {headers, rows} = reports[key];
      return [chartLabels[key], [headers, ...rows], headers.map(() => 29)];
    });
    downloadSalesWorkbook(tabs, 'te-crm-dashboard.xlsx');
  }

  function renderBusinessUnits(known, periods, byPeriod, periodLabel) {
    const buTotals = new Map(aggregate(known.filter(businessUnit), businessUnit).map(group => [group.key, group]));
    receiptGroups.bu = groupReceiptRows(known.filter(businessUnit), businessUnit);
    const buChart = bars(businessUnits.filter(key => buTotals.has(key)).map(key => buTotals.get(key)), group => group.key, 'bu');
    $('dashboardBuChart').innerHTML = buChart;
    const buNotes = [];
    if ($('brand').value) buNotes.push('กราฟใช้ตัวกรองยี่ห้อปัจจุบัน เลือก «ดูสินค้าทั้งหมด» เพื่อเทียบข้ามยี่ห้อ');
    if (!hasBuCatalog) buNotes.push('รอข้อมูลรหัสสินค้าจากแค็ตตาล็อกเพื่อระบุ Tlock เพิ่มเติม');
    $('dashboardBuStatus').textContent = buNotes.join(' · ');
    const buRows = [];
    for (const key of periods) {
      const groups = new Map();
      for (const row of byPeriod.get(key)) {
        const bu = businessUnit(row);
        if (!bu) continue;
        if (!groups.has(bu)) groups.set(bu, []);
        groups.get(bu).push(row);
      }
      for (const bu of businessUnits) {
        if (!groups.has(bu)) continue;
        for (const item of aggregate(groups.get(bu), row => row[6])) {
          buRows.push([key, bu, item.key, item.amount, item.docs.size, item.lines]);
        }
      }
    }
    return {headers: [periodLabel, 'BU', 'สินค้า', 'ยอดสุทธิ (ไม่รวม VAT)', 'ใบเสร็จ', 'รายการ'],
      amountIndex: 3, rows: buRows, chart: buChart};
  }

  const comparisonFields = [
    ['brand', 'ยี่ห้อ / กลุ่ม', row => row[7]],
    ['reportBu', 'BU', reportBusinessUnit],
    ['seller', 'เซลส์', row => row[3]],
    ['reportGrouping', 'Grouping', facetValue.reportGrouping],
    ['reportTag', 'Tag', facetValue.reportTag],
    ['category', 'หมวดสินค้า', row => row[8]],
    ['product', 'สินค้า', row => productMap.get(row[5])?.name],
    ['customer', 'ลูกค้า', row => row[4]?.trim()],
    ['reportYear', 'ปี', row => row[2]?.slice(0, 4)],
    ['reportMonth', 'เดือน', row => row[2]?.slice(5, 7)],
  ];
  const compare = $('dashboardCompare');
  const compareField = $('dashboardCompareField');
  const breakdownField = $('dashboardCompareBreakdown');
  let comparisonDimensions = [];
  let comparisonSheets = [];
  let comparing = false;
  let preferredBreakdown;

  function comparisonOptions() {
    const dimensions = comparisonFields.flatMap(([id, name, read]) => {
      const groups = [...$(id).selectedOptions].filter(option => option.value)
        .map(option => [option.value, option.textContent]);
      return groups.length > 1 ? [{id, name, read, groups}] : [];
    });
    if ($('reportFrom').value || $('reportTo').value) {
      const days = [...new Set(filtered.map(row => row[2]).filter(Boolean))].sort();
      if (days.length > 1) dimensions.push({id: 'day', name: 'วันที่', read: row => row[2], groups: days.map(day => [day, day])});
    }
    return dimensions;
  }

  let includeVat = false;
  let grossDocuments, grossLines;
  const bangkokMonth = () => new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit',
  }).format(new Date());
  function salesWindows(rows, month) {
    const [year, monthNumber] = month.split('-').map(Number);
    const firstMonth = new Date(Date.UTC(year, monthNumber - 7, 1)).toISOString().slice(0, 7);
    const lastMonth = new Date(Date.UTC(year, monthNumber - 2, 1)).toISOString().slice(0, 7);
    const six = rows.filter(row => row[2]?.slice(0, 7) >= firstMonth && row[2]?.slice(0, 7) <= lastMonth);
    const current = rows.filter(row => row[2]?.slice(0, 7) === month);
    return {firstMonth, lastMonth, six: receiptSummary(six).total, current: receiptSummary(current).total};
  }

  function grossSales(rows) {
    if (!grossDocuments) {
      grossDocuments = new Map([...(DATA.receiptTotals ?? []).map(row => [row[0], row[14]]),
        ...(DATA.completedGross ?? [])]);
      grossLines = groupReceiptRows(R.filter(row => !row[14]), row => row[0]);
    }
    let result = 0;
    for (const [id, selected] of groupReceiptRows(rows.filter(row => !row[14]), row => row[0])) {
      const gross = grossDocuments.get(id);
      const lines = grossLines.get(id);
      if (!Number.isFinite(gross) || !lines) return null;
      const grossCents = cents(gross);
      // A complete document needs no product allocation, even for batch receipts.
      if (selected.length === lines.length) {
        result += grossCents;
        continue;
      }
      // Only product subsets need allocation. Keep rounding stable across filters.
      const chosen = new Set(selected);
      const total = lines.reduce((sum, row) => sum + cents(value(row) ?? 0), 0);
      if (selected.some(row => !Number.isFinite(value(row))) ||
          (total === 0 && grossCents !== 0)) return null;
      if (lines.some(row => !Number.isFinite(value(row))) &&
          (!Number.isFinite(lines[0][16]) || cents(lines[0][16]) !== total)) return null;
      let accrued = 0;
      let allocated = 0;
      for (const row of lines) {
        accrued += cents(value(row) ?? 0);
        const share = total ? Math.round(grossCents * (accrued / total)) : 0;
        if (chosen.has(row)) result += share - allocated;
        allocated = share;
      }
    }
    return result / 100;
  }

  function comparisonMetrics(dimension, byGroup) {
    const monthFormat = new Intl.DateTimeFormat('th-TH', {month: 'short', timeZone: 'UTC'});
    const period = dimension.id === 'reportYear' ? row => row[2]?.slice(5, 7) :
      dimension.id === 'reportMonth' ? row => row[2]?.slice(0, 4) : row => row[2]?.slice(0, 7);
    const periodLabel = dimension.id === 'reportYear' ? key => monthFormat.format(new Date(Date.UTC(2026, Number(key) - 1, 1))) : key => key;
    const metrics = [
      ['sellers', 'เซลส์ขายสูงสุด 10 อันดับ', 'เซลส์', row => row[3]?.trim(), 'จัดอันดับ 10 คนในแต่ละกลุ่มตามยอดขายของชื่อเซลส์บนเอกสาร โดยใช้ชื่อที่รวมไว้ใน CRM', true],
      ['customers', 'ลูกค้าซื้อสูงสุด 10 อันดับ', 'ลูกค้า', row => row[4]?.trim(), 'จัดอันดับ 10 ลูกค้าในแต่ละกลุ่มตามยอดของชื่อลูกค้าบนเอกสาร', true],
      ['trend', 'แนวโน้มยอดขาย', 'ช่วงเวลา', row => /^\d{4}-\d{2}-\d{2}$/.test(row[2]) ? period(row) : '', 'รวมตามวันที่เอกสาร เมื่อเทียบปีจะวางเดือนเดียวกันไว้แถวเดียว เมื่อเทียบเดือนจะจัดแถวตามปี', false, periodLabel],
      ['categories', 'ยอดขายตามหมวดสินค้า', 'หมวดสินค้า', row => row[8], 'ใช้หมวดสินค้าที่ CRM จัดให้แต่ละรายการ รวมถึงหมวดที่บันทึกแก้ไขใน CRM'],
      ['bu', 'ยอดขายตาม BU', 'BU', reportBusinessUnit, 'CRM จัด BU ตามแบรนด์และประเภทสินค้า เช่น Sigenergy อยู่ใน BU Sig และ JA Solar อยู่ใน BU JA'],
    ];
    return metrics.map(([key, title, heading, read, method, top, label]) => {
      const columns = [];
      const keys = new Set();
      for (const [group] of dimension.groups) {
        const groups = groupReceiptRows(byGroup.get(group) ?? [], read);
        groups.delete('');
        groups.delete(undefined);
        groups.delete(null);
        const totals = new Map([...groups].map(([key, rows]) => [key, receiptSummary(rows).total]));
        const ordered = [...totals].filter(([, amount]) => amount != null).sort((a, b) => b[1] - a[1]);
        const ranks = new Map(ordered.slice(0, 10).map(([key], index) => [key, index + 1]));
        for (const key of (top ? ranks : totals).keys()) keys.add(key);
        columns.push({totals, ranks});
      }
      const sorted = [...keys];
      if (label) sorted.sort();
      if (top) {
        const largest = key => Math.max(...columns.map(column => column.totals.get(key) ?? -Infinity));
        sorted.sort((a, b) => largest(b) - largest(a) || String(a).localeCompare(String(b), 'th'));
      }
      const headers = [heading, ...dimension.groups.map(([, name]) => name)];
      const amounts = sorted.map(key => [label ? label(key) : key, ...columns.map(column =>
        column.totals.has(key) ? column.totals.get(key) : 0)]);
      const display = amounts.map(([name, ...values], index) => [name, ...values.map((amount, column) => {
        const rank = top && columns[column].ranks.get(sorted[index]);
        return (amount == null ? 'รอตรวจยอด' : money(amount)) + (rank ? ' · #' + rank : '');
      })]);
      return {
        html: '<div class="dashboard-compare-section"><details class="dashboard-compare-metric"' +
          (top ? ' open' : '') + '><summary>' + E(title) + '</summary>' + table(headers, display) +
          '</details><div class="source-heading dashboard-compare-source">' + comparisonSource(key, title, method) + '</div></div>',
        sheet: [title, [headers, ...amounts], headers.map(() => 28)],
      };
    });
  }

  function renderComparison() {
    comparisonSheets = [];
    if (!comparing) return;
    const dimension = comparisonDimensions.find(field => field.id === compareField.value);
    const splits = comparisonDimensions.filter(field => field !== dimension);
    breakdownField.replaceChildren(new Option('รวมช่วงที่เลือก', ''), ...splits.map(field => new Option(field.name, field.id)));
    breakdownField.value = splits.some(field => field.id === preferredBreakdown) ? preferredBreakdown : '';
    const split = splits.find(field => field.id === breakdownField.value);
    const byGroup = new Map();
    const bySplit = new Map();
    for (const row of filtered) {
      const key = dimension.read(row);
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(row);
      if (!split) continue;
      const segment = split.read(row);
      if (!bySplit.has(key)) bySplit.set(key, new Map());
      const groups = bySplit.get(key);
      if (!groups.has(segment)) groups.set(segment, []);
      groups.get(segment).push(row);
    }
    const month = bangkokMonth();
    const comparisons = dimension.groups.map(([key, name]) => {
      const rows = byGroup.get(key) ?? [];
      return {key, name, ...receiptSummary(rows), windows: salesWindows(rows, month)};
    });
    const ranked = comparisons.filter(item => item.total != null).sort((a, b) => b.total - a.total);
    const leader = ranked[0];
    const max = comparisons.reduce((highest, item) => Math.max(highest, Math.abs(item.total ?? 0)), 1);
    const palette = ['#2166b3', '#118071', '#7853b6', '#ad581c'];
    const cards = comparisons.map((item, index) => {
      const difference = item.total == null || !leader ? null : (cents(leader.total) - cents(item.total)) / 100;
      const gap = difference == null ? '' : difference === 0 ? 'ยอดสูงสุดในกลุ่มที่เลือก' :
        'ต่ำกว่ายอดสูงสุด ' + money(difference) + ' บาท' +
          (leader.total > 0 ? ' (' + (difference / leader.total * 100).toFixed(2) + '%)' : '');
      return '<article class="dashboard-compare-card" style="--compare-color:' + palette[index % palette.length] + '">' +
        '<h4>' + E(item.name) + '</h4><strong>' + (item.total == null ? 'รอตรวจยอด' : money(item.total) + ' บาท') +
        '</strong><div class="dashboard-compare-track" aria-hidden="true"><span style="width:' +
        (100 * Math.abs(item.total ?? 0) / max) + '%"></span></div><div class="dashboard-compare-meta">' +
        '<span>' + num(item.count) + ' เอกสาร</span>' + (gap ? '<span>' + E(gap) + '</span>' : '') + '</div><dl class="dashboard-compare-periods">' +
        '<div><dt>ย้อนหลัง 6 เดือน</dt><dd>' + (item.windows.six == null ? 'รอตรวจยอด' : money(item.windows.six)) + '</dd></div>' +
        '<div><dt>เดือนปัจจุบัน</dt><dd>' + (item.windows.current == null ? 'รอตรวจยอด' : money(item.windows.current)) + '</dd></div>' +
        '</dl></article>';
    }).join('');
    const headers = [dimension.name, ...(split ? [split.name] : []), 'ยอดสุทธิก่อน VAT (บาท)', 'จำนวนเอกสาร'];
    const rows = split ? comparisons.flatMap(({key, name}) => split.groups.map(([segment, label]) => {
      const summary = receiptSummary(bySplit.get(key)?.get(segment) ?? []);
      return [name, label, summary.total, summary.count];
    })) : comparisons.map(item => [item.name, item.total, item.count]);
    const metrics = comparisonMetrics(dimension, byGroup);
    $('dashboardCompareResults').innerHTML = '<div class="dashboard-compare-cards">' + cards + '</div>' +
      table(headers, rows.map(row => [...row.slice(0, -2), row.at(-2) == null ? 'รอตรวจยอด' : money(row.at(-2)), num(row.at(-1))])) +
      '<div class="dashboard-compare-metrics"><h4>เปรียบเทียบรายละเอียด · บาทก่อน VAT</h4>' +
      (split ? '<p class="muted">รายละเอียดรวมทุกค่าในช่วงที่เลือก</p>' : '') +
      metrics.map(metric => metric.html).join('') + '</div>';
    comparisonSheets = [['เปรียบเทียบ', [headers, ...rows], headers.map(() => 28)],
      ...metrics.map(({sheet: [title, rows, widths]}) => ['เทียบ ' + title, rows, widths])];
  }

  function updateComparison() {
    const previous = compareField.value;
    comparisonDimensions = comparisonOptions();
    compare.hidden = !comparisonDimensions.length;
    if (compare.hidden) comparing = false;
    compare.setAttribute('aria-pressed', String(comparing));
    compare.textContent = comparing ? 'กลับไปภาพรวม' : 'แสดงผลเปรียบเทียบ';
    $('dashboardComparison').hidden = !comparing;
    $('dashboardOverview').hidden = comparing;
    compareField.replaceChildren(...comparisonDimensions.map(field => new Option(field.name, field.id)));
    if (comparisonDimensions.some(field => field.id === previous)) compareField.value = previous;
    renderComparison();
  }
  compare.onclick = () => {
    comparing = !comparing;
    updateComparison();
  };
  compareField.onchange = renderComparison;
  breakdownField.onchange = () => {
    preferredBreakdown = breakdownField.value;
    renderComparison();
  };

  const paymentDashboard = meta.source === 'completed';
  const detailDialog = $('dashboardDetail');
  function updatePaymentMode() {
    const complete = paymentMode === 'complete';
    const invoices = paymentDocumentSource === 'invoices';
    const basis = invoices
      ? (complete ? 'ยอด INV ที่รับชำระครบ' : 'มูลค่าสินค้าหลังส่วนลด · ใบแบ่งชำระใช้มูลค่างวด') + ' ไม่รวม VAT · ตามวันที่ออก INV'
      : (complete ? 'ยอด INV ที่รับครบ ไม่รวม VAT · ตามวันที่ออก RE งวดสุดท้าย'
        : 'ยอดรับแล้วไม่รวม VAT · รวมมัดจำและแต่ละงวดตามวันที่ออก RE');
    $('amountLabel').textContent = basis;
    $('payment-basis').textContent = basis;
    for (const button of $('payment-modes').querySelectorAll('[data-payment-mode]')) {
      const active = button.dataset.paymentMode === paymentMode;
      button.classList.toggle('primary', active);
      button.setAttribute('aria-pressed', String(active));
    }
    $('scope').textContent = 'FlowAccount Production · อัปเดต ' + meta.loaded;
    update();
  }

  function paymentDocuments(title, documents) {
    return '<h3>' + E(title) + '</h3>' + table(['เลขเอกสาร', 'วันที่', 'สถานะ', 'ยอดไม่รวม VAT'],
      documents.map(doc => [doc.number, doc.date, doc.paid ? 'เก็บเงินแล้ว' : invoicePaymentStatus[doc.status] ?? doc.status,
        doc.cents == null ? 'รอตรวจ' : money(doc.cents / 100)]));
  }

  function showPaymentJob(job) {
    if (!job) return;
    const fmt = value => value == null ? 'รอตรวจ' : money(value / 100);
    $('dashboardDetailTitle').textContent = job.number + ' · ' + job.customer;
    const invoices = paymentDocuments('ใบกำกับภาษี (INV)', job.invoices);
    const receipts = paymentDocuments('ใบเสร็จรับเงิน (RE)', job.receipts);
    $('dashboardDetailBody').innerHTML = '<p>เรียกเก็บ ' + fmt(job.billed) + ' · รับแล้ว ' + fmt(job.received) +
      ' · เหลือรับ ' + fmt(job.remaining) + ' บาท ก่อน VAT</p><p>' + E(job.reason || (job.archived ? 'ไม่พบในรายการพักยอดล่าสุด' : 'รับครบ')) + '</p>' +
      '<div class="payment-document-pair">' + (paymentDocumentSource === 'invoices' ?
        '<section>' + invoices + '</section><section>' + receipts + '</section>' :
        '<section>' + receipts + '</section><section>' + invoices + '</section>') + '</div>' +
      (job.quoteNumber ? '<p>สินค้าอ้างอิงจาก '+E(job.quoteNumber)+'</p>' : '') +
      (job.billing.length ? '<p>ใบวางบิล (BL) ' + E(job.billing.map(doc => doc.number).join(', ')) + '</p>' : '');
  }

  if (paymentDashboard) {
    $('payment-modes').hidden = $('payment-basis').hidden = false;
    $('payment-modes').addEventListener('click', event => {
      const mode = event.target.closest('[data-payment-mode]')?.dataset.paymentMode;
      if (!mode || mode === paymentMode) return;
      paymentMode = mode;
      updatePaymentMode();
    });
    const body = $('dashboardDetailBody');
    const cases = new Map([...paymentJobs].map(([key,job])=>[job.invoiceBased?'inv:'+job.id:key,job]));
    for (const job of DATA.unmatchedPayments ?? []) cases.set(job.id,job);
    const notes = new Map();
    const requests = new Map();
    let serial = 0;
    const state = {query:'', scope:'filtered', status:'held', page:0};
    const fmt = value => value == null ? '—' : money(value / 100);
    const documents = job => [...job.invoices,...job.receipts,...job.billing,...(job.quoteNumber?[{number:job.quoteNumber}]:[])];
    const statusOf = id => !notes.has(id) ? 'new' : notes.get(id).problem === 'resolved' ? 'resolved' : 'open';
    const labels = {new:'ยังไม่แจ้ง',open:'แจ้งแล้ว',resolved:'ปิดปัญหาแล้ว'};
    function request(issue) {
      return new Promise((resolve,reject) => {
        const requestId = ++serial;
        const timer = setTimeout(() => {
          requests.delete(requestId);
          reject(Error('หมดเวลารอข้อมูล กรุณาเปิดรายการใหม่เพื่อตรวจสอบ'));
        },60000);
        requests.set(requestId, data => {
          clearTimeout(timer);
          if (data.error) return reject(Error(data.error));
          for (const entry of data.entries) {
            const id = entry.key.slice(2);
            notes.set(id,entry);
            // Keep an issue accessible after the next sync links an orphan to a job.
            if (!cases.has(id)) cases.set(id,{number:entry.number,date:entry.date,archived:true,
              customer:'ไม่พบในรายการพักยอดล่าสุด',invoices:[],receipts:[],billing:[]});
          }
          resolve();
        });
        parent.postMessage({type:'crm-hold-review',requestId,issue},'*');
      });
    }
    window.addEventListener('message', event => {
      if (event.source !== parent || event.data?.type !== 'crm-hold-result') return;
      const id = event.data.requestId;
      requests.get(id)?.(event.data);
      requests.delete(id);
    });
    function scopedDocuments() {
      const inv = paymentDocumentSource === 'invoices';
      let rows = R.filter(row => !row[14] && (inv ? String(row[0]).startsWith('inv:') : !String(row[0]).includes(':')));
      if (inv && invoiceStatus.value) rows = rows.filter(row => row[13] === invoiceStatus.value);
      for (const field of multiFilterIds) {
        const values = new Set(selectedValues(field));
        if (values.size) rows = rows.filter(row => values.has(facetValue[field](row)));
      }
      return new Set(filterReportSearch(rows).map(row => String(row[0])));
    }
    function openQueue() {
      $('dashboardDetailTitle').textContent = 'ตรวจยอดพัก INV / RE';
      $('dashboardReceiptsBack').hidden = $('dashboardDetailExport').hidden = true;
      const inv = paymentDocumentSource === 'invoices';
      const ids = scopedDocuments();
      body.innerHTML = `<div class="hold-controls">
        <label>ค้นหาเอกสาร ลูกค้า หรือปัญหา<input type="search" id="hold-query" placeholder="QT / BL / INV / RE"></label>
        <label>ขอบเขต<select id="hold-scope"><option value="filtered">ตามตัวกรอง ${inv?'INV':'RE'} บนแดชบอร์ด</option>
        <option value="all">ทุกงาน INV และ RE รวมเอกสารที่ไม่มีคู่</option></select></label>
        <label>สถานะ<select id="hold-status"><option value="held">ยอดพักทั้งหมด</option><option value="new">ยังไม่แจ้ง</option>
        <option value="open">แจ้งแล้ว</option><option value="resolved">ปิดปัญหาแล้ว</option></select></label></div>
        <div id="hold-results" aria-live="polite">กำลังอ่านปัญหาที่บันทึกไว้…</div>`;
      const results = $('hold-results');
      function render() {
        const terms = searchKey(state.query).split(/\s+/).filter(Boolean);
        const matches = [...cases].filter(([id,job]) => {
          if (state.status === 'held' ? !job.reason : statusOf(id) !== state.status || (!job.reason && !notes.has(id))) return false;
          if (state.scope === 'filtered' && !(inv ? job.invoices : job.receipts).some(doc => ids.has((inv?'inv:':'')+doc.id))) return false;
          const text = searchKey([job.number,job.customer,job.reason,notes.get(id)?.details,...documents(job).map(d=>d.number)].join(' '));
          return terms.every(term=>text.includes(term));
        }).sort((a,b)=>String(b[1].date).localeCompare(String(a[1].date)));
        const pages = Math.max(1,Math.ceil(matches.length/25));
        state.page = Math.min(state.page,pages-1);
        results.innerHTML = `<p>พบ ${num(matches.length)} รายการ · ยอดก่อน VAT · การปิดปัญหาไม่มีผลต่อยอดขาย</p>` +
          (matches.length ? `<div class="scroll"><table class="hold-table"><thead><tr><th>เอกสาร / วันที่</th><th>ลูกค้า</th><th>เรียกเก็บ</th><th>รับแล้ว</th><th>เหตุผลที่พักยอด</th><th>สถานะ</th></tr></thead><tbody>` +
          matches.slice(state.page*25,state.page*25+25).map(([id,job]) => `<tr><td><button type="button" data-payment-job="${E(id)}">${E(job.number)}</button><br>${E(job.date)}</td>
          <td>${E(job.customer)}<small>${E(documents(job).map(d=>d.number).filter(n=>n!==job.number).join(' · '))}</small></td>
          <td>${fmt(job.billed)}</td><td>${fmt(job.received)}</td><td>${E(job.reason || (job.archived ? 'ตรวจเอกสารอีกครั้ง' : 'รับครบแล้ว'))}</td>
          <td><button type="button" data-payment-job="${E(id)}" class="${notes.has(id)?'':'primary'}">${notes.has(id)?labels[statusOf(id)]:'ตรวจ / แจ้งปัญหา'}</button></td></tr>`).join('')+
          `</tbody></table></div><div class="dashboard-actions"><button id="hold-prev" ${state.page?'':'disabled'}>ก่อนหน้า</button> หน้า ${state.page+1} / ${pages} <button id="hold-next" ${state.page+1<pages?'':'disabled'}>ถัดไป</button></div>` :
          '<p>ไม่พบรายการ ลองเลือกทุกงาน INV และ RE เพื่อดูเอกสารที่ไม่มีคู่หรืออยู่นอกตัวกรอง</p>');
        for (const [name,delta] of [['prev',-1],['next',1]]) {
          const button = $('hold-'+name);
          if (button) button.onclick = () => { state.page+=delta; render(); body.scrollTop=0; };
        }
      }
      for (const field of ['query','scope','status']) {
        const el = $('hold-'+field);
        el.value = state[field];
        el.oninput = () => { state[field]=el.value; state.page=0; render(); };
      }
      render();
      body.scrollTop=0;
    }
    $('payment-details').onclick = async () => {
      state.page=0; state.query=''; state.status='held'; state.scope='filtered';
      $('dashboardDetailTitle').textContent='ตรวจยอดพัก INV / RE';
      $('dashboardReceiptsBack').hidden = $('dashboardDetailExport').hidden = true;
      body.innerHTML='<p role="status">กำลังอ่านปัญหาที่บันทึกไว้…</p>';
      const loading=body.firstChild;
      detailDialog.showModal();
      parent.postMessage({type:'crm-dashboard-detail',open:true},'*');
      try { await request(); if (loading.isConnected) openQueue(); }
      catch(error) { loading.textContent=error.message+' · ปิดแล้วลองใหม่'; }
    };
    function openCase(id) {
      const job = cases.get(id) ?? paymentJobs.get(id);
      if (!job) return;
      showPaymentJob(job);
      body.scrollTop=0;
      body.insertAdjacentHTML('afterbegin','<button type="button" id="payment-back">กลับไปรายการพักยอด</button>');
      $('payment-back').onclick = openQueue;
      if (!job.reason && !notes.has(id)) return;
      body.insertAdjacentHTML('beforeend',`<div class="hold-edit"><label>รายละเอียดปัญหาสำหรับแอดมิน<textarea rows="3" maxlength="1000" id="hold-text" placeholder="เช่น ยังขาดใบเสร็จงวดสุดท้าย ระบุเลขเอกสารที่ต้องตรวจ"></textarea></label>
        <div class="dashboard-actions"><button type="button" class="primary" id="hold-save">บันทึกและแจ้งปัญหา</button>
        <button type="button" id="hold-close">ปิดปัญหา</button><span role="status" id="hold-message"></span></div>
        <small>บันทึกลงกระดิ่งแจ้งเตือนของ CRM เท่านั้น การปิดปัญหาไม่เปลี่ยนสถานะการชำระเงิน</small></div>`);
      const text=$('hold-text'),message=$('hold-message'),save=$('hold-save'),close=$('hold-close'),back=$('payment-back');
      text.value=notes.get(id)?.details ?? '';
      function updateStatus() {
        close.hidden=statusOf(id)!=='open';
        message.textContent=labels[statusOf(id)] + (notes.has(id)?' · '+new Date(notes.get(id).updatedAt).toLocaleString('th-TH'):'');
      }
      updateStatus();
      async function record(problem) {
        if (problem==='other' && !text.value.trim()) {message.textContent='กรุณากรอกรายละเอียดปัญหา';text.focus();return;}
        save.disabled=close.disabled=text.disabled=back.disabled=true;
        message.textContent='กำลังบันทึก…';
        try {
          const existing = notes.get(id);
          await request({id,problem,details:text.value.trim(),date:job.date,number:job.number,
            title:existing?.title,category:existing?.category});
          updateStatus();
        } catch(error) {message.textContent=error.message;}
        finally {save.disabled=close.disabled=text.disabled=back.disabled=false;}
      }
      save.onclick=()=>record('other');
      close.onclick=()=>record('resolved');
    }
    body.addEventListener('click', event => {
      const id = event.target.closest('[data-payment-job]')?.dataset.paymentJob;
      if (id) openCase(id);
    });
    window.addEventListener('message', async event => {
      const id = event.data?.id;
      if (event.source !== parent || event.data?.type !== 'crm-open-hold-issue' ||
          !/^(qt|inv|re):\d{1,20}$/.test(id ?? '')) return;
      state.page=0; state.query=''; state.status='open'; state.scope='all';
      $('dashboardDetailTitle').textContent='ตรวจยอดพัก INV / RE';
      $('dashboardReceiptsBack').hidden = $('dashboardDetailExport').hidden = true;
      body.innerHTML='<p role="status">กำลังอ่านปัญหาที่บันทึกไว้…</p>';
      if (!detailDialog.open) detailDialog.showModal();
      parent.postMessage({type:'crm-dashboard-detail',open:true},'*');
      const loading=body.firstChild;
      try {
        await request();
        if (!loading.isConnected || !detailDialog.open) return;
        if (cases.has(id) || paymentJobs.has(id)) openCase(id);
        else loading.textContent='ไม่พบรายละเอียดของปัญหานี้';
      } catch (error) { if (loading.isConnected) loading.textContent=error.message; }
    });
    detailDialog.addEventListener('close', () => { $('dashboardDetailExport').hidden = false; });
  }

  function renderKpis(dated) {
    const month = bangkokMonth();
    const {firstMonth, lastMonth, six, current} = salesWindows(dated, month);
    const total = paymentDashboard && paymentMode === 'complete' && !DATA.completedSales ? null :
      includeVat ? grossSales(filtered) : receiptSummary(filtered).total;
    const vatLabel = includeVat ? '(รวม VAT)' : '(ไม่รวม VAT)';
    const kpis = [
      [paymentDashboard ? (paymentMode === 'complete' ? 'ยอดที่ชำระครบ' : 'ยอดรายรับทั้งหมด') + ' ' + vatLabel :
        'ยอดขายสุทธิ ' + vatLabel, total, 'ตามตัวกรองที่เลือก'],
      ['ยอดขายย้อนหลัง 6 เดือน', six, firstMonth + ' ถึง ' + lastMonth + ' · ไม่รวม VAT'],
      ['ยอดขายเดือนปัจจุบัน', current, month + ' · ไม่รวม VAT'],
    ];
    $('dashboardKpis').innerHTML = kpis.map(([label, amount, period], index) =>
      '<article class="dashboard-kpi"><div class="dashboard-kpi-heading"><small>' + E(label) + '</small>' +
      (index === 0 ? '<button id="dashboardVat" type="button" aria-pressed="' + includeVat +
        '" aria-label="รวม VAT" title="สลับยอดรวม VAT"><span aria-hidden="true">%</span> VAT</button>' : '') +
      '</div><strong>' + (amount == null ? 'รอข้อมูล' : money(amount)) + '</strong><small class="dashboard-kpi-period">' +
      E(index === 0 && includeVat && total == null ? 'ตรวจยอดเอกสารหรือการปันยอดตามตัวกรองสินค้า' : period) + '</small></article>').join('');
    if ($('dashboardVat')) $('dashboardVat').onclick = () => {
      includeVat = !includeVat;
      render();
      $('dashboardVat').focus();
    };
    return kpis;
  }

  function render() {
    if (!disclosure.open && !document.body.classList.contains('crm-sales-view')) return;
    const dated = filtered.filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row[2]) && Number.isFinite(Date.parse(row[2])));
    const kpis = renderKpis(dated);
    if (filterSummary.isConnected) renderFilterSummary();
    if (!disclosure.open) return;
    updateComparison();
    const known = filtered.filter(row => value(row) != null);
    const recovered = receiptSummary(filtered.filter(row => row[22]));
    $('dashboardMissing').textContent = [
      known.length !== filtered.length ? `${num(filtered.length - known.length)} รายการรอตรวจการปันยอดก่อน VAT ลงสินค้า` : '',
      recovered.count ? `ยอดจากสินค้าบนใบกำกับอ้างอิง ${money(recovered.total)} บาท · ${num(recovered.count)} ใบเสร็จ` : '',
    ].filter(Boolean).join(' · ');

    const byPeriod = new Map();
    for (const row of dated) {
      const key = row[2].slice(0, 7);
      if (!byPeriod.has(key)) byPeriod.set(key, []);
      byPeriod.get(key).push(row);
    }
    receiptGroups.trend = byPeriod;
    const periods = [...byPeriod.keys()].sort().reverse();
    const periodLabel = 'เดือน';
    const values = periods.map(key => [key, receiptSummary(byPeriod.get(key)).total]);
    $('dashboardTrend').innerHTML = trend(values);
    const trendScroll = $('dashboardTrend').querySelector('.dashboard-trend-scroll');
    if (trendScroll) trendScroll.scrollLeft = trendScroll.scrollWidth;
    const categories = aggregate(known, row => row[8]);
    const customerRows = known.filter(row => row[4]?.trim());
    const sellerRows = known.filter(row => row[3]?.trim());
    receiptGroups.customers = groupReceiptRows(customerRows, row => row[4].trim());
    receiptGroups.sellers = groupReceiptRows(sellerRows, row => row[3].trim());
    const customers = aggregate(customerRows, row => row[4].trim());
    const sellers = aggregate(sellerRows, row => row[3].trim());
    reports = {
      ...(!$('dashboardBu').hidden ? {bu: renderBusinessUnits(known, periods, byPeriod, periodLabel)} : {}),
      trend: {headers: [periodLabel, 'ยอดสุทธิ (ไม่รวม VAT)', 'ใบเสร็จ', 'รายการ'], amountIndex: 1,
        rows: values.map(([key, amount]) => [key, amount, new Set(byPeriod.get(key).map(row => row[0])).size, byPeriod.get(key).length]),
        chart: $('dashboardTrend').innerHTML},
      categories: {headers: ['หมวดสินค้า', 'ยอดสุทธิ (ไม่รวม VAT)', 'ใบเสร็จ', 'รายการ'], amountIndex: 1,
        rows: categories.map(group => [group.key, group.amount, group.docs.size, group.lines])},
      customers: {headers: rankHeaders('ลูกค้า'), rows: rankRows(customers), amountIndex: 2},
      sellers: {headers: rankHeaders('เซลส์'), rows: rankRows(sellers), amountIndex: 2},
    };
    for (const [key, groups] of [['customers', customers], ['sellers', sellers]]) {
      const label = (group, index) => `${index + 1}. ${group.key}`;
      reports[key].chart = bars(groups.slice(0, 10), label, key);
      $(key === 'customers' ? 'dashboardCustomers' : 'dashboardSellers').innerHTML = reports[key].chart;
    }
    receiptGroups.categories = groupReceiptRows(known, row => row[8]);
    reports.categories.chart = pie(categories);
    $('dashboardCategories').innerHTML = reports.categories.chart;
    $('dashboardExport').onclick = () => {
      const summary = ['สรุปยอดขาย', [['ตัวชี้วัด', 'ค่า'], ...kpis.map(([label, amount]) => [label, amount]), ['ช่วงเวลา', 'รายเดือน'],
        ['ตัวกรอง', filterSummary.textContent.trim().replace(/\s+/g, ' ')]], [48, 66]];
      const tabs = Object.entries(reports).map(([key, {headers, rows}]) => [chartLabels[key], [headers, ...rows], headers.map(() => 29)]);
      downloadSalesWorkbook([summary, ...tabs, ...comparisonSheets], 'te-crm-dashboard.xlsx', true);
    };
  }

  section.addEventListener('click', event => {
    const chart = event.target.closest('[data-chart]')?.dataset.chart;
    if (chart) return showDetail(chart);
    let action = event.target.closest('[data-receipt-chart]');
    const pie = event.target.closest('[data-receipt-pie]');
    if (pie) {
      const bounds = pie.getBoundingClientRect();
      const x = event.clientX - bounds.left - bounds.width / 2;
      const y = event.clientY - bounds.top - bounds.height / 2;
      if (Math.hypot(x, y) < bounds.width * .28) return;
      const index = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
      let end = 0;
      action = [...pie.parentElement.querySelectorAll('[data-slice-ratio]')].find(button => {
        end += Number(button.dataset.sliceRatio);
        return index <= end;
      });
    }
    if (action) showReceipts(action.dataset.receiptChart, action.dataset.receiptKey, detailDialog.open);
  });
  $('dashboardReceiptsBack').onclick = () => showDetail(detailKey);
  $('dashboardDetailExport').onclick = () => receiptExport
    ? downloadSalesWorkbook(receiptExport(), 'crm-chart-receipts.xlsx')
    : exportReports([detailKey]);
  $('dashboardDetailClose').onclick = () => detailDialog.close();
  detailDialog.addEventListener('close', () => {
    receiptItemObserver?.disconnect();
    waitingReceiptItems.clear();
    parent.postMessage({type: 'crm-dashboard-detail', open: false}, '*');
  });

  disclosure.addEventListener('toggle', render);
  if (parent !== window) {
    const filters = document.querySelector('[aria-label="ตัวกรองรายงาน"]');
    const filterDisclosure = document.createElement('details');
    filterDisclosure.className = 'dashboard-filters';
    filterDisclosure.innerHTML = '<summary><span class="dashboard-filter-toggle">ตัวกรองรายงาน</span></summary>';
    filterDisclosure.firstElementChild.append(filterSummary);
    filters.before(filterDisclosure);
    const reportMain = filters.parentElement;
    const reportHeader = document.querySelector('header');
    const salesMetrics = reportMain.querySelector('.metrics');
    const cards = $('dashboardKpis');
    function reportHeight() {
      if (!document.body.classList.contains('crm-dashboard-view') || detailDialog.open) return;
      const height = Math.ceil(reportMain.getBoundingClientRect().bottom + window.scrollY);
      parent.postMessage({type: 'crm-dashboard-height', height}, '*');
    }
    const resize = new ResizeObserver(reportHeight);
    resize.observe(reportMain);
    if (reportHeader) resize.observe(reportHeader);
    window.addEventListener('message', event => {
      if (event.source !== parent) return;
      if (event.data?.type === 'crm-dashboard-bu-catalog' && Array.isArray(event.data.mountNames)) {
        mountNames = new Set(event.data.mountNames.filter(name => typeof name === 'string').map(compactName));
        hasBuCatalog = true;
        update();
        return;
      }
      if (event.data?.type !== 'crm-report-view') return;
      if (paymentDashboard) {
        setPaymentDocumentSource(event.data.dashboardSource === 'receipts' ? 'receipts' : 'invoices');
        updatePaymentMode();
      }
      const dashboard = event.data.view === 'dashboard';
      $('dashboardBu').hidden = !dashboard;
      disclosure.style.display = dashboard ? '' : 'none';
      disclosure.firstElementChild.hidden = true;
      disclosure.open = dashboard;
      tabs.parentElement.hidden = dashboard;
      document.body.classList.toggle('crm-dashboard-view', dashboard);
      document.body.classList.toggle('crm-sales-view', !dashboard);
      if (filters.parentElement !== filterDisclosure) filterDisclosure.append(filters);
      if (dashboard && paymentDashboard) $('payment-basis').after(cards);
      else if (dashboard) $('dashboardOverview').prepend(cards);
      else salesMetrics.before(cards);
      render();
      if (dashboard) reportHeight();
      window.scrollTo(0, 0);
    });
  }
  const updateReport = update;
  update = () => { updateReport(); render(); };
  update();
})();
