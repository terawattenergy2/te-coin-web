import {defaultCommissionExclusions} from './commission-exclusions.mjs';
import {suggestDocumentTier} from './commission-price-evidence.mjs';
import {priceTierLabels} from './commission-tier-labels.mjs';
import {createCommissionProducts} from './commission-products.js';
import {createCommissionReview} from './commission-review.js';
import {commissionGroups, commissionLevels, defaultCommissionRule, commissionRuleForDate, commissionRate, parseCommissionRule} from './commission-rules.mjs';

const $ = id => document.getElementById(id);
const formatter = new Intl.NumberFormat('th-TH', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const money = cents => Number.isFinite(cents) ? formatter.format(cents / 100) : '—';
const percentage = rate => money(rate) + '%';

export function createCommissionUI({getRules, saveRule, saveExclusions, sellerName, productOptions, showReceiptProducts, ...reviewOptions}) {
  const confirmation = $('commission-cost-confirmation');
  let confirmationTimer;
  let savedDocument;
  const sameDocument = (a, b) => a.source === b.source && a.id === b.id && a.number === b.number;
  const review = createCommissionReview({...reviewOptions, onItemSaved(item) {
    if (dialog.open && selectedDocument && sameDocument(selectedDocument, item)) savedDocument = selectedDocument;
  }});
  const products = productOptions && createCommissionProducts({...productOptions, onResolution() {
    if (dialog.open && selectedDocument) savedDocument = selectedDocument;
    reviewOptions.onResolution();
  }});
  const admin = $('commission-rules-form');
  const version = $('commission-rule-version');
  const effective = $('commission-effective');
  const specialFrom = $('commission-special-from');
  const specialTo = $('commission-special-to');
  const fields = [];
  const tables = $('commission-tier-tables');
  for (const group of commissionGroups) {
    const labels = priceTierLabels[group];
    const section = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = labels.title;
    const container = document.createElement('div');
    container.className = 'success-table';
    const table = document.createElement('table');
    table.setAttribute('aria-label', labels.title);
    const header = table.createTHead().insertRow();
    for (const label of ['ระดับราคา', 'กลุ่มลูกค้า', 'เรตปกติ (%)', 'เรตพิเศษ (%)', 'เรตที่ใช้วันนี้']) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = label;
      header.append(cell);
    }
    const body = table.createTBody();
    for (const level of commissionLevels) {
      const row = body.insertRow();
      const tier = document.createElement('th');
      tier.scope = 'row';
      tier.textContent = level;
      row.append(tier);
      row.insertCell().textContent = labels[level];
      const normal = buildRateInput(row, labels.title, level, 'ปกติ');
      const special = buildRateInput(row, labels.title, level, 'พิเศษ');
      normal.required = true;
      const current = row.insertCell();
      fields.push({group, level, normal, special, current});
    }
    container.append(table);
    section.append(title, container);
    tables.append(section);
  }
  function buildRateInput(row, group, level, kind) {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.max = '100';
    input.step = '0.01';
    input.setAttribute('aria-label', [group, level, 'เรต' + kind].join(' '));
    row.insertCell().append(input);
    return input;
  }
  const exclusionsForm = $('commission-exclusions-form');
  const exclusionsField = $('commission-exclusions');
  const exclusionsButton = exclusionsForm.querySelector('button');
  const exclusionsStatus = $('commission-exclusions-status');
  let commissionExclusions = defaultCommissionExclusions;
  let rulesRequest;
  let rules = [];
  let epoch = 0;
  let editorReady = false;
  let editorLoading = false;
  let saving = false;

  function readRules() {
    if (rulesRequest) return rulesRequest;
    const version = epoch;
    const pending = getRules().then(data => {
      if (version === epoch) commissionExclusions = data.commissionExclusions ?? defaultCommissionExclusions;
      return data.rules;
    });
    rulesRequest = pending;
    pending.catch(() => { if (rulesRequest === pending) rulesRequest = undefined; });
    return pending;
  }
  function updateVersions(selected) {
    const dates = [...new Set([defaultCommissionRule.effectiveFrom, ...rules.map(rule => rule.effectiveFrom)])].sort().reverse();
    version.replaceChildren(...dates.map(date => new Option(date, date)));
    const today = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Bangkok',
      year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
    const active = commissionRuleForDate(today, rules);
    version.value = selected || active?.effectiveFrom || dates[0];
    for (const option of version.options) {
      if (option.value === active?.effectiveFrom) option.textContent += ' · ใช้อยู่';
      else if (option.value > today) option.textContent += ' · ยังไม่เริ่มใช้';
    }
    for (const {group, level, current} of fields) {
      const applied = active && commissionRate(active, group, level, today);
      current.textContent = applied ? percentage(applied.rate) + (applied.special ? ' · พิเศษ' : '') : '—';
    }
  }
  function fillRule(rule, copying = false) {
    effective.value = copying ? '' : rule.effectiveFrom;
    specialFrom.value = copying ? '' : rule.specialFrom;
    specialTo.value = copying ? '' : rule.specialTo;
    for (const {group, level, normal, special} of fields) {
      normal.value = rule.rates[group][level] / 100;
      const override = rule.special?.[group]?.[level];
      special.value = copying || override == null ? '' : override / 100;
    }
  }
  function fillSelected() {
    fillRule(rules.find(rule => rule.effectiveFrom === version.value) ?? defaultCommissionRule);
  }
  const setEditorDisabled = disabled => {
    for (const element of admin.elements) element.disabled = disabled;
  };
  setEditorDisabled(true);
  async function openAdmin() {
    if (editorReady || editorLoading || saving) return;
    const currentEpoch = epoch;
    editorLoading = true;
    $('commission-rule-status').textContent = 'กำลังอ่านตารางเรต…';
    try {
      const next = await readRules();
      if (currentEpoch !== epoch) return;
      rules = next;
      exclusionsField.value = commissionExclusions.join('\n');
      exclusionsField.disabled = exclusionsButton.disabled = false;
      updateVersions();
      fillSelected();
      editorReady = true;
      setEditorDisabled(false);
      $('commission-rule-status').textContent = '';
    } catch (error) {
      if (currentEpoch === epoch) $('commission-rule-status').textContent = error.message;
    } finally {
      if (currentEpoch === epoch) editorLoading = false;
    }
  }
  exclusionsForm.onsubmit = async event => {
    event.preventDefault();
    const currentEpoch = epoch;
    exclusionsField.disabled = exclusionsButton.disabled = true;
    try {
      const saved = await saveExclusions(exclusionsField.value.split(/\r?\n/).map(name => name.trim()).filter(Boolean));
      if (currentEpoch !== epoch) return;
      commissionExclusions = saved;
      exclusionsField.value = saved.join('\n');
      exclusionsStatus.textContent = 'บันทึกแล้ว ' + saved.length + ' รายการ';
    } catch (error) {
      if (currentEpoch === epoch) exclusionsStatus.textContent = error.message;
    } finally {
      if (currentEpoch === epoch) exclusionsField.disabled = exclusionsButton.disabled = false;
    }
  };
  version.onchange = fillSelected;
  $('commission-rule-new').onclick = () => {
    fillRule(rules.find(rule => rule.effectiveFrom === version.value) ?? defaultCommissionRule, true);
    effective.focus();
  };
  admin.onsubmit = async event => {
    event.preventDefault();
    if (!editorReady || saving) return;
    const rates = Object.fromEntries(commissionGroups.map(group => [group, {}]));
    const special = Object.fromEntries(commissionGroups.map(group => [group, {}]));
    for (const {group, level, normal, special: override} of fields) {
      rates[group][level] = normal.value === '' ? null : Math.round(Number(normal.value) * 100);
      if (override.value !== '') special[group][level] = Math.round(Number(override.value) * 100);
    }
    const rule = parseCommissionRule({effectiveFrom: effective.value, specialFrom: specialFrom.value,
      specialTo: specialTo.value, rates, special});
    const status = $('commission-rule-status');
    if (!rule) { status.textContent = 'ตรวจวันที่และเปอร์เซ็นต์ค่าคอมมิชชันอีกครั้ง'; return; }
    const currentEpoch = epoch;
    saving = true;
    setEditorDisabled(true);
    status.textContent = 'กำลังบันทึกตารางเรต…';
    try {
      const saved = await saveRule(rule);
      if (currentEpoch !== epoch) return;
      rules = [...rules.filter(entry => entry.effectiveFrom !== saved.effectiveFrom), saved];
      rulesRequest = Promise.resolve(rules);
      updateVersions(saved.effectiveFrom);
      fillSelected();
      status.textContent = 'บันทึกตารางเรตวันที่ ' + saved.effectiveFrom + ' แล้ว';
    } catch (error) {
      if (currentEpoch === epoch) status.textContent = error.message;
    } finally {
      if (currentEpoch === epoch) {
        saving = false;
        setEditorDisabled(false);
      }
    }
  };

  const dialog = $('commission-detail');
  const people = $('commission-detail-seller');
  const filter = $('commission-detail-state');
  const previous = $('commission-detail-prev');
  const next = $('commission-detail-next');
  const pageSize = 50;
  let data;
  let reports;
  let mode;
  let selectedDocument;
  let detailMonth;
  let page = 0;
  const nameFor = item => sellerName(item.seller) || 'ไม่ระบุเซลส์';
  function stacked(value, secondary) {
    const fragment = document.createDocumentFragment();
    fragment.append(value);
    if (secondary) {
      const note = document.createElement('div');
      note.className = 'table-secondary';
      note.textContent = secondary;
      fragment.append(note);
    }
    return fragment;
  }
  function appendReviewStatus(content, item) {
    if (item.paymentPending) return;
    const savedKinds = new Set(item.reviewNotes?.map(([kind]) => kind));
    const statuses = [];
    if (savedKinds.has('B')) statuses.push(item.baseNeedsReview ? ['บันทึก B แล้ว · ยังรอตรวจ B', true] : ['แก้ B แล้ว', false]);
    if (item.productCommissionExcluded) statuses.push(['สินค้าไม่คิดค่าคอม', false]);
    if (item.commissionWaived) statuses.push(['ยืนยัน C แล้ว · ไม่คิดค่าคอม', false]);
    else if (savedKinds.has('C')) statuses.push(item.commissionCents == null
      ? ['บันทึก C แล้ว · ยังรอตรวจ C', true] : ['แก้ C แล้ว', false]);
    if (item.voucherCents) statuses.push(['รับเงินชดเชย Sigenergy แล้ว', false]);
    if (savedKinds.has('product')) statuses.push(['จับคู่สินค้าแล้ว', false]);
    if (!statuses.length) return;
    const badges = document.createElement('div');
    badges.className = 'commission-line-status';
    for (const [label, pending] of statuses) {
      const badge = document.createElement('span');
      badge.className = pending ? 'is-pending' : 'is-resolved';
      badge.textContent = (pending ? '⚠ ' : '✓ ') + label;
      badges.append(badge);
    }
    content.append(badges);
  }
  function docLink(item) {
    if (!/^\d+$/.test(item.id)) return item.number;
    const link = document.createElement('a');
    link.href = 'https://advance.flowaccount.com/N355072/business/' +
      (data.source === 'invoices' ? 'invoices/' : 'receipts/') + item.id;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = item.number;
    return link;
  }
  function renderCostDeposits(items) {
    const section = $('commission-cost-deposits');
    const cards = $('commission-cost-deposit-cards');
    const receipts = new Map();
    for (const item of items) {
      if (!item.costDeposit) continue;
      if (!receipts.has(item.id)) receipts.set(item.id, []);
      receipts.get(item.id).push(item);
    }
    section.hidden = receipts.size === 0;
    if (selectedDocument && receipts.size) section.open = true;
    $('commission-cost-deposits-title').textContent = 'มัดจำที่ใช้เทียบต้นทุน · ' + receipts.size + ' ใบเสร็จ';
    cards.replaceChildren();
    for (const lines of receipts.values()) {
      const [first] = lines;
      const deposit = first.costDeposit;
      const subtotal = read => lines.reduce((sum, item) => sum + read(item), 0);
      const card = document.createElement('article');
      const title = document.createElement('h3');
      title.textContent = 'งวดปิด ' + first.number;
      const source = document.createElement('p');
      source.textContent = 'มัดจำจาก ' + deposit.receipts.join(', ') + ' · ' + deposit.quote;
      const figures = document.createElement('dl');
      for (const [label, value] of [
        ['ยอดงวดปิดก่อน VAT', money(subtotal(item => item.basis)) + ' บาท'],
        ['มัดจำที่ปันให้สินค้า', money(subtotal(item => item.costDeposit.amount)) + ' บาท'],
        ['ฐานเทียบต้นทุน', money(subtotal(item => item.costBasis)) + ' บาท'],
        ['รอตรวจ B ในกลุ่มนี้', lines.filter(item => item.baseNeedsReview).length + ' จาก ' + lines.length + ' รายการ'],
      ]) {
        const term = document.createElement('dt');
        term.textContent = label;
        const amount = document.createElement('dd');
        amount.textContent = value;
        figures.append(term, amount);
      }
      card.append(title, source, figures);
      cards.append(card);
    }
  }
  function priceComparison(item, suggestion) {
    const cell = stacked(money(item.unitPrice), item.depositQuote && (item.unitPrice == null
      ? 'รอราคาจากใบเสนอราคา' : 'ราคาก่อน VAT จาก ' + (item.depositQuote.number || 'ใบเสนอราคา')));
    if (item.unitPrice == null) return cell;
    const slots = item.readPriceSlots?.() ?? [];
    const exact = slots.filter(slot => slot.cents === item.unitPrice);
    const mismatch = !item.tierEvidence.length || suggestion && !item.tierEvidence.some(tier =>
      tier.group === suggestion.group && tier.level === suggestion.level);
    const details = document.createElement('details');
    details.className = 'commission-price-slots';
    if (mismatch) {
      const state = document.createElement('span');
      state.className = 'commission-price-warning';
      state.textContent = exact.length ? 'พบราคาในช่องอื่น' : 'ราคาไม่แมตช์';
      cell.append(state);
    }
    const highlights = [...new Set(exact.map(slot =>
      slot.revision + (slot.column ? ' · คอลัมน์ ' + slot.column : '') + ' · ' + slot.label))];
    for (const value of highlights.slice(0, 2)) {
      const highlight = document.createElement('div');
      highlight.className = 'commission-price-highlight';
      highlight.textContent = value;
      cell.append(highlight);
    }
    const title = document.createElement('summary');
    title.textContent = mismatch ? 'เทียบทุกฉบับ' : 'ดูหลักฐานราคา' + (highlights.length > 2 ? ' (' + highlights.length + ' ช่อง)' : '');
    details.append(title);
    function appendSlots(choices, heading) {
      if (!choices.length) return;
      const label = document.createElement('strong');
      label.textContent = heading;
      const list = document.createElement('ul');
      const labels = new Set(choices.map(slot => [
        slot.revision, slot.group, slot.label, slot.column && 'คอลัมน์ ' + slot.column,
        money(slot.cents) + ' บาท',
      ].filter(Boolean).join(' · ')));
      for (const value of labels) {
        const entry = document.createElement('li');
        entry.textContent = value;
        list.append(entry);
      }
      details.append(label, list);
    }
    appendSlots(exact, 'ช่องที่ราคาตรง');
    if (mismatch) appendSlots(slots.filter(slot => slot.cents !== item.unitPrice), 'ช่องราคาอื่นของรุ่นนี้');
    if (!slots.length) details.append('ไม่พบรุ่นในฉบับราคาที่ตรวจ');
    cell.append(details);
    return cell;
  }
  function renderDetails() {
    const documentItems = selectedDocument
      ? data.items.filter(item => sameDocument(item, selectedDocument))
      : detailMonth ? data.items.filter(item => item.date.startsWith(detailMonth + '-')) : data.items;
    const suggestion = selectedDocument ? suggestDocumentTier(documentItems) : undefined;
    const notice = $('commission-tier-suggestion');
    notice.hidden = !selectedDocument || documentItems.every(item => item.paymentPending);
    notice.textContent = suggestion
      ? 'Tier ที่เสนอ · ' + suggestion.group + ' · ' + (priceTierLabels[suggestion.group]?.[suggestion.level] ?? suggestion.level) +
        ' · ตรง ' + suggestion.count + ' จาก ' + suggestion.total + ' รายการที่มีราคาเทียบ'
      : 'ยังไม่มี Tier ที่ตรงกับรายการส่วนใหญ่ในใบนี้';
    renderCostDeposits(documentItems.filter(item => !people.value || nameFor(item) === people.value));
    const deposit = documentItems.find(item => item.depositQuote);
    const depositNotice = $('commission-detail-deposit');
    depositNotice.hidden = !selectedDocument || !deposit || deposit.source !== 'receipts';
    $('commission-detail-deposit-text').textContent = depositNotice.hidden ? '' : 'ใบเสร็จรับเงินมัดจำ ' +
      deposit.number + (deposit.depositQuote.number ? ' · อ้างอิง ' + deposit.depositQuote.number : '') +
      ' · ฐานก่อน VAT ในตารางเป็นยอดมัดจำที่ปันให้แต่ละรายการ';
    $('commission-detail-quote-products').onclick = depositNotice.hidden ? null :
      () => showReceiptProducts(deposit.number, deposit.id);
    const items = documentItems.filter(item => {
      const complete = item.commissionCents != null && (!selectedDocument || !item.baseNeedsReview);
      return (!people.value || nameFor(item) === people.value) &&
        (!filter.value || (filter.value === 'pending-commission' ? !item.paymentPending && item.commissionCents == null :
          (filter.value === 'matched') === complete));
    });
    const matched = items.filter(item => item.commissionCents != null);
    const sum = matched.reduce((total, item) => total + item.commissionCents, 0);
    $('commission-detail-summary').textContent = (detailMonth || data.from + ' ถึง ' + data.to) + ' · ' + items.length +
      ' รายการ · ค่าคอมที่คำนวณได้ ' + money(sum) + ' บาท (' + matched.length + ' รายการ) · รอชำระครบ ' + items.filter(item => item.paymentPending).length + ' · รอตรวจ B ' +
      items.filter(item => item.baseNeedsReview).length + ' · รอตรวจ C ' + items.filter(item => !item.paymentPending && item.commissionCents == null).length;
    const pages = Math.max(1, Math.ceil(items.length / pageSize));
    page = Math.min(page, pages - 1);
    const body = $('commission-detail-rows');
    body.replaceChildren();
    for (const item of items.slice(page * pageSize, (page + 1) * pageSize)) {
      const row = body.insertRow();
      const values = [
        stacked(docLink(item), [item.date, item.depositQuote && 'เงินมัดจำ'].filter(Boolean).join(' · ')), stacked(nameFor(item), item.customer),
        stacked(item.model, item.paymentPending ? 'พักยอดขาย ต้นทุน และค่าคอมมิชชัน' : [item.payment?.complete && 'รับครบ 100% · ' + item.payment.numbers.join(', '), item.baseCents == null ? 'B · ' + item.baseIssue : 'B · ' + money(item.baseCents) + ' บาท', item.unitCost != null && 'DDP Thailand ' + money(Math.round(item.unitCost * 100)) + ' บาท/หน่วย',
          item.voucherCents > 0 && 'รับชดเชย ' + money(item.voucherCents) + ' บาท · ฐานเทียบต้นทุน ' + money(item.costBasis) + ' บาท',
          item.costDeposit && 'ฐานเทียบต้นทุน ' + money(item.costBasis) + ' บาท · รวมมัดจำ ' +
            money(item.costDeposit.amount) + ' บาท จาก ' + item.costDeposit.receipts.join(', ') +
            (item.costDeposit.quote ? ' · ' + item.costDeposit.quote : ''),
          item.baseNeedsReview && item.baseCents != null && 'รอตรวจ B · ' + item.baseIssue,
          item.matchedModel && 'Model ใน BaseCost: ' + item.matchedModel,
          item.depositQuote?.quantity ? 'ตาม QT ' + [item.depositQuote.quantity, item.depositQuote.unit].filter(Boolean).join(' ') : item.quantity == null ? 'รอจำนวน' : [item.quantity, item.unit].filter(Boolean).join(' ')].filter(Boolean).join(' · ')),
        item.paymentPending ? '—' : item.commissionWaived ? money(item.unitPrice) : priceComparison(item, suggestion),
        stacked(money(item.basis), item.depositQuote && 'ยอดมัดจำก่อน VAT ของรายการ'), item.groupsAndLevels?.join(' / ') || '—',
        item.appliedRate == null ? '—' : stacked(percentage(item.appliedRate), item.rateKinds.join(' / ') + ' · ' + item.ruleDate),
        stacked(item.commissionCents == null ? 'รอตรวจ' : money(item.commissionCents),
          item.commissionDeferred ? 'ค่าคอมรวมในงวดสุดท้าย' : item.productCommissionExcluded ? 'สินค้าไม่คิดค่าคอม' : item.commissionWaived ? 'ไม่คิดค่าคอม · ของแถมโปรโมชั่น' : item.issue || money(item.basis) + ' × ' + percentage(item.appliedRate)),
      ];
      const headings = body.closest('table').tHead.rows[0].cells;
      for (const [index, value] of values.entries()) {
        const cell = row.insertCell();
        cell.dataset.label = headings[index].textContent;
        const content = document.createElement('div');
        content.append(value);
        if (index === 2) appendReviewStatus(content, item);
        cell.append(content);
      }
      const cell = row.insertCell();
      cell.dataset.label = 'การตรวจและเอกสารอ้างอิง';
      cell.append(review.action(item, suggestion));
      for (const evidence of item.priceEvidence ?? []) {
        const note = document.createElement('div');
        note.className = 'table-secondary';
        note.textContent = evidence;
        cell.append(note);
      }
      if (item.priceEdition && (!item.priceEvidence.length || item.matchedPriceEdition !== item.priceEdition)) {
        const note = document.createElement('div');
        note.className = 'table-secondary';
        note.textContent = 'ฉบับราคา ณ วันที่เปิด RE · ' + item.priceEdition +
          (item.matchedPriceEdition && item.matchedPriceEdition !== item.priceEdition
            ? ' · ราคาตรงใน ' + item.matchedPriceEdition + ' ตาม ' + item.sourceQuote.number + ' (' + item.sourceQuote.date + ')' : '');
        cell.append(note);
      }
      if (products && item.model && (item.needsProductMapping || item.hasProductMapping)) {
        const match = document.createElement('button');
        match.type = 'button';
        match.textContent = item.hasProductMapping ? 'แก้การจับคู่สินค้า' : 'จับคู่สินค้า';
        match.onclick = () => products.open(item.model);
        cell.append(match);
      }
    }
    if (!items.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = 9;
      cell.textContent = filter.value === 'pending-commission' ? 'ไม่มีค่าคอมมิชชันรอตรวจในช่วงนี้' : 'ไม่พบรายการที่ตรงตัวกรอง';
    }
    previous.disabled = page === 0;
    next.disabled = page + 1 >= pages;
    $('commission-detail-page').textContent = 'หน้า ' + (page + 1) + ' / ' + pages;
  }
  people.onchange = filter.onchange = () => { page = 0; renderDetails(); };
  previous.onclick = () => { page--; renderDetails(); };
  next.onclick = () => { page++; renderDetails(); };
  function setReports(next) {
    reports = next;
    void review.checkPendingQuotes([...next.sales.items, ...next.cash.items]);
    if (dialog.open && mode) {
      data = reports[mode];
      if (savedDocument && selectedDocument && sameDocument(savedDocument, selectedDocument)) {
        const items = data.items.filter(item => sameDocument(item, savedDocument));
        savedDocument = undefined;
        if (items.length && items.every(item => !item.baseNeedsReview && item.commissionCents != null)) {
          dialog.close();
          clearTimeout(confirmationTimer);
          confirmation.hidden = false;
          confirmation.textContent = '✓ ตรวจครบทุกสินค้าใน ' + selectedDocument.number + ' แล้ว';
          confirmationTimer = setTimeout(() => {
            confirmation.hidden = true;
            confirmation.textContent = '';
          }, 5000);
          return;
        }
      }
      if (!dialog.querySelector('[data-tier-editor]')) renderDetails();
    }
  }
  dialog.addEventListener('close', () => { savedDocument = undefined; });
  $('commission-detail-show-all').onclick = () => {
    selectedDocument = savedDocument = detailMonth = undefined;
    filter.value = '';
    $('commission-detail-show-all').hidden = true;
    page = 0;
    renderDetails();
  };
  function openDetails(nextMode, lineKey, {pendingCommission = false, month} = {}) {
    mode = nextMode;
    const report = reports[mode];
    data = report;
    detailMonth = month;
    selectedDocument = lineKey ? report.items.find(item => item.lineKey === lineKey) : undefined;
    $('commission-detail-show-all').hidden = !selectedDocument && !pendingCommission && !month;
    people.value = '';
    const names = [...new Set(report.items.map(nameFor))].sort((a, b) => a.localeCompare(b, 'th'));
    people.replaceChildren(new Option('ทุกคนในรายงาน', ''), ...names.map(name => new Option(name, name)));
    filter.value = pendingCommission ? 'pending-commission' : '';
    page = 0;
    $('commission-detail-title').textContent = selectedDocument ? 'ตรวจรายการขาย · ' + selectedDocument.number : 'ค่าคอมมิชชัน · ' + report.title;
    renderDetails();
    dialog.showModal();
  }
  function openIssue(lineKey) {
    for (const view of ['sales','cash']) {
      if (!reports?.[view]?.items.some(item => item.lineKey === lineKey)) continue;
      openDetails(view,lineKey);
      return true;
    }
    return false;
  }
  function reset() {
    epoch++;
    review.reset();
    clearTimeout(confirmationTimer);
    confirmation.hidden = true;
    confirmation.textContent = '';
    products?.reset();
    reports = mode = selectedDocument = savedDocument = undefined;
    rulesRequest = undefined;
    exclusionsField.value = exclusionsStatus.textContent = '';
    exclusionsField.disabled = exclusionsButton.disabled = true;
    rules = [];
    editorReady = editorLoading = saving = false;
    admin.reset();
    for (const {current} of fields) current.textContent = '';
    setEditorDisabled(true);
    if (dialog.open) dialog.close();
    $('commission-detail-rows').replaceChildren();
    $('commission-detail-summary').textContent = '';
    people.replaceChildren();
    data = undefined;
  }
  return {readRules, async readReview() {
    const [evidence, productMappings] = await Promise.all([review.read(), products?.read()]);
    await readRules();
    return {...evidence, productMappings, commissionExclusions};
  }, openAdmin, openDetails, openIssue, setReports, reset};
}
