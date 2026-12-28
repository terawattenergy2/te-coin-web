import {commissionProblems, commissionProblemText} from './commission-problems.mjs';
import {priceTierLabels} from './commission-tier-labels.mjs';

const tierName = ({group, level}) => priceTierLabels[group]?.[level] ?? level;

export function createCommissionReview({getDecisions, checkQuotes, saveDecision, onItemSaved, onResolution}) {
  let epoch = 0;
  let decisionsRequest;
  const quotesByDocument = new Map();
  const checking = new Map();
  const errors = new Map();
  const docKey = item => item.lineKey;
  const amount = cents => new Intl.NumberFormat('th-TH', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(cents / 100);
  const percent = rate => (rate / 100).toFixed(2) + '%';
  function read() {
    if (!decisionsRequest) {
      const pending = getDecisions().then(entries => new Map(entries.map(entry => [entry.key, entry])));
      decisionsRequest = pending;
      pending.catch(() => { if (decisionsRequest === pending) decisionsRequest = undefined; });
    }
    return decisionsRequest.then(decisions => ({decisions, quotesByDocument}));
  }
  async function loadQuotes(item) {
    const key = docKey(item);
    if (checking.has(key) || quotesByDocument.has(key)) return false;
    const version = epoch;
    checking.set(key, version);
    errors.delete(key);
    try {
      const quotes = await checkQuotes(item.source, item.id, [...new Set([item.model, item.matchedModel].filter(Boolean))]);
      if (version !== epoch) return false;
      quotesByDocument.set(key, quotes);
      return true;
    } catch (error) {
      if (version === epoch) errors.set(key, error.message);
      return false;
    } finally {
      if (version === epoch) checking.delete(key);
    }
  }
  async function check(item, button, status) {
    button.disabled = true;
    status.textContent = 'กำลังตรวจใบเสนอราคาต้นทาง…';
    if (await loadQuotes(item)) onResolution();
    else {
      button.disabled = checking.has(docKey(item));
      status.textContent = errors.get(docKey(item)) ?? '';
    }
  }
  async function checkPendingQuotes(items) {
    const version = epoch;
    const pending = [...new Map(items.filter(item => item.needsQuote && /^\d+$/.test(item.id) &&
      !quotesByDocument.has(docKey(item)) && !checking.has(docKey(item)) && !errors.has(docKey(item)))
      .map(item => [docKey(item), item])).values()];
    for (let offset = 0; offset < pending.length && version === epoch; offset += 4) {
      await Promise.all(pending.slice(offset, offset + 4).map(loadQuotes));
    }
    if (version === epoch && pending.length) onResolution();
  }
  function reviewSection(title, description, content) {
    const section = document.createElement('details');
    section.className = 'commission-review-section';
    const summary = document.createElement('summary');
    summary.textContent = title;
    const hint = document.createElement('p');
    hint.className = 'table-secondary';
    hint.textContent = description;
    section.append(summary, hint, content);
    return section;
  }
  function problemAction(item) {
    const form = document.createElement('form');
    form.className = 'cost-version-editor';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'ปัญหาที่ต้องตรวจ');
    select.required = true;
    select.replaceChildren(new Option('เลือกปัญหา', ''), ...Object.entries(commissionProblems)
      .filter(([value]) => value !== 'resolved' || item.reviewProblem)
      .map(([value, label]) => new Option(label, value)));
    select.value = item.reviewProblem?.problem ?? '';
    const details = document.createElement('textarea');
    details.rows = 3;
    details.setAttribute('aria-label', 'รายละเอียดปัญหา');
    details.placeholder = 'โปรดระบุปัญหา';
    details.maxLength = 500;
    details.value = item.reviewProblem?.details ?? '';
    function updateDetails() {
      details.hidden = select.value !== 'other';
      details.required = !details.hidden;
    }
    select.onchange = () => {
      updateDetails();
      save.textContent = select.value === 'resolved' ? 'บันทึกว่าแก้ไขเรียบร้อยแล้ว' : 'บันทึกปัญหา';
    };
    const save = document.createElement('button');
    select.onchange();
    const status = document.createElement('small');
    status.setAttribute('role', 'status');
    status.textContent = commissionProblemText(item.reviewProblem);
    form.append(select, details, save, status);
    form.onsubmit = async event => {
      event.preventDefault();
      const version = epoch;
      select.disabled = details.disabled = save.disabled = true;
      try {
        const {decisions} = await read();
        const saved = await saveDecision({key:item.lineKey, problem:select.value, title:item.reviewProblem?.title ?? '', details:details.value.trim()});
        if (version !== epoch) return;
        decisions.set(saved.key, saved);
        status.textContent = 'บันทึกแล้ว · ' + commissionProblemText(saved);
        onResolution();
      } catch (error) {
        if (version === epoch) status.textContent = error.message;
      } finally {
        if (version === epoch) select.disabled = details.disabled = save.disabled = false;
      }
    };
    return form;
  }
  function costAction(item) {
    const form = document.createElement('form');
    form.className = 'cost-version-editor';
    const select = document.createElement('select');
    select.required = true;
    select.setAttribute('aria-label', 'ฉบับราคาสำหรับ DDP Thailand (บาท)');
    select.append(new Option('เลือกฉบับราคา', ''));
    for (const candidate of item.costChoices) {
      select.add(new Option(candidate.revision + ' · ' + candidate.group + ' · ' +
        amount(Math.round(candidate.cost * 100)) + ' บาท/หน่วย', candidate.choice));
    }
    const preview = document.createElement('div');
    preview.className = 'commission-cost-preview';
    function previewCost() {
      const choice = item.costChoices.find(candidate => candidate.choice === select.value);
      const unit = value => amount(Math.round(value * 100)) + ' บาท/หน่วย';
      const current = item.unitCost == null ? 'ยังไม่มีต้นทุนที่ใช้คำนวณ' : unit(item.unitCost);
      preview.textContent = 'ต้นทุนปัจจุบัน · ' + current + (choice ? ' → ต้นทุนที่เลือก · ' + unit(choice.cost) : '');
    }

    const reference = document.createElement('input');
    reference.placeholder = 'เลขเอกสารอ้างอิง';
    reference.setAttribute('aria-label', 'เลขเอกสารอ้างอิง DDP Thailand (บาท)');
    reference.required = true;
    reference.maxLength = 80;
    const save = document.createElement('button');
    const status = document.createElement('small');
    status.setAttribute('role', 'status');
    const confirmed = item.costConfirmation;
    select.value = confirmed?.choice ?? '';
    reference.value = confirmed?.reference ?? item.decision?.reference ?? '';
    if (confirmed) status.textContent = '✓ ยืนยันแล้ว · ' + confirmed.revision + ' · ' + confirmed.reference;
    previewCost();
    let clearing = false;
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = 'ล้างฉบับราคาที่บันทึก';
    function updateForm() {
      select.required = reference.required = !clearing;
      save.textContent = clearing ? 'บันทึกการล้างต้นทุน B' : 'บันทึกต้นทุน B';
      if (clearing) preview.textContent = 'เมื่อบันทึก ระบบจะคำนวณต้นทุน B จากฉบับราคาอัตโนมัติ';
      else previewCost();
    }
    select.onchange = () => { clearing = false; updateForm(); };
    clear.onclick = () => {
      clearing = true;
      select.value = reference.value = '';
      updateForm();
    };
    updateForm();
    form.append(select, preview, reference);
    if (item.hasSavedCost) form.append(clear);
    form.append(save, status);
    form.onsubmit = async event => {
      event.preventDefault();
      if (!clearing && (!select.value || !reference.value.trim())) return;
      const version = epoch;
      select.disabled = reference.disabled = save.disabled = clear.disabled = true;
      save.textContent = 'กำลังบันทึก…';
      try {
        const {decisions} = await read();
        const saved = await saveDecision({key:item.lineKey, choice:clearing ? null : select.value, reference:reference.value.trim()});
        if (version !== epoch) return;
        decisions.set(saved.key, saved);
        onItemSaved(item);
        onResolution();
      } catch (error) {
        if (version === epoch) status.textContent = error.message;
      } finally {
        if (version === epoch) {
          select.disabled = reference.disabled = save.disabled = clear.disabled = false;
          updateForm();
        }
      }
    };
    return form;
  }
  function voucherAction(item) {
    const form = document.createElement('form');
    form.className = 'cost-version-editor';
    const value = document.createElement('input');
    value.type = 'number';
    value.min = '0';
    value.step = '0.01';
    value.required = true;
    value.placeholder = 'ยอดที่รับแล้ว ไม่รวม VAT';
    value.setAttribute('aria-label', 'ยอดที่รับจาก Sigenergy ไม่รวม VAT');
    if (item.voucherDecision) value.value = String(item.voucherCents / 100);
    const reference = document.createElement('input');
    reference.placeholder = 'เลขหลักฐานการรับเงิน';
    reference.setAttribute('aria-label', 'เลขหลักฐานการรับเงินจาก Sigenergy');
    reference.maxLength = 80;
    reference.value = item.voucherDecision?.reference ?? '';
    const save = document.createElement('button');
    save.textContent = 'บันทึกเงินชดเชย';
    const status = document.createElement('small');
    status.setAttribute('role', 'status');
    const difference = document.createElement('small');
    difference.setAttribute('role', 'status');
    value.oninput = () => {
      reference.required = value.valueAsNumber > 0;
      const excess = Math.round(value.valueAsNumber * 100) - item.allocatedDiscountCents;
      difference.textContent = excess > 0
        ? 'ยอดรับสูงกว่าส่วนลดที่ปันให้บรรทัดนี้ ' + amount(excess) + ' บาท' : '';
    };
    value.oninput();
    form.append(value, difference, reference, save, status);
    form.onsubmit = async event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const version = epoch;
      const voucherCents = Math.round(value.valueAsNumber * 100);
      value.disabled = reference.disabled = save.disabled = true;
      try {
        const {decisions} = await read();
        const saved = await saveDecision({key:item.lineKey, voucherCents, reference:reference.value.trim()});
        if (version !== epoch) return;
        decisions.set(saved.key, saved);
        onResolution();
      } catch (error) {
        if (version === epoch) status.textContent = error.message;
      } finally {
        if (version === epoch) value.disabled = reference.disabled = save.disabled = false;
      }
    };
    return form;
  }
  function action(item, suggestion) {
    const wrapper = document.createElement('div');
    if (item.allocatedDiscountCents > 0) wrapper.append(reviewSection(
      item.voucherCents ? '✓ รับเงินชดเชยจาก Sigenergy แล้ว' : 'บันทึกเงินชดเชยจาก Sigenergy',
      'ระบุเงินที่ BU ได้รับจริงก่อน VAT · ส่วนลดที่ CRM ปันให้ ' + amount(item.allocatedDiscountCents) + ' บาท · ใส่ 0 เพื่อล้างยอด', voucherAction(item)));
    if (item.canWaiveCommission) {
      const promotion = document.createElement('button');
      promotion.type = 'button';
      promotion.textContent = item.commissionWaived ? 'ยกเลิกการยกเว้นค่าคอม' : 'ไม่คิดค่าคอม · ของแถมโปรโมชั่น';
      const message = document.createElement('small');
      message.setAttribute('role', 'status');
      wrapper.append(promotion, message);
      promotion.onclick = async () => {
        const version = epoch;
        promotion.disabled = true;
        message.textContent = 'กำลังบันทึก…';
        try {
          const {decisions} = await read();
          const saved = await saveDecision({key:item.lineKey, noCommission:!item.commissionWaived});
          if (version !== epoch) return;
          decisions.set(saved.key, saved);
          message.textContent = 'บันทึกแล้ว';
          onItemSaved(item);
          onResolution();
        } catch (error) {
          if (version === epoch) message.textContent = error.message;
        } finally {
          if (version === epoch) promotion.disabled = false;
        }
      };
    }
    if (item.decision) {
      const confirmed = document.createElement('div');
      confirmed.textContent = [item.decision.method, item.decision.group + ' · ' + tierName(item.decision),
        item.decision.reference, item.baseCents != null && 'B ' + amount(item.baseCents) + ' บาท'].filter(Boolean).join(' · ');
      wrapper.append(confirmed);
    }
    const deposit = item.depositQuote;
    if (deposit?.id && /^\d+$/.test(deposit.id)) {
      const link = document.createElement('a');
      link.href = 'https://advance.flowaccount.com/N355072/business/quotations/' + deposit.id;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = deposit.number;
      wrapper.append(link);
    }
    if (item.costChoices?.length || item.hasSavedCost) wrapper.append(reviewSection('เลือกฉบับต้นทุน B',
      'เลือกฉบับ DDP Thailand ที่ใช้คำนวณ BaseCost ของสินค้าบรรทัดนี้', costAction(item)));
    const canEditTier = !item.productCommissionExcluded && !item.commissionWaived && (item.needsReview || Boolean(item.savedTier && item.candidates.length));
    if (item.reviewProblem || item.baseNeedsReview || item.commissionCents == null) wrapper.append(reviewSection(
      item.reviewProblem?.problem === 'resolved' ? '✓ แก้ไขปัญหาเรียบร้อยแล้ว' :
        item.reviewProblem ? '⚠ บันทึกปัญหาแล้ว · แก้ไขเหตุผล' : 'บันทึกเหตุผลที่รอตรวจ',
      'เลือกแก้ไขเรียบร้อยแล้วเพื่อปิดปัญหาที่บันทึกไว้และนำออกจากการแจ้งเตือน', problemAction(item)));
    if (!canEditTier && !item.needsQuote && !(deposit && item.unitPrice == null)) return wrapper;
    const key = docKey(item);
    const quotes = quotesByDocument.get(key);
    const status = document.createElement('div');
    status.className = 'table-secondary';
    wrapper.append(status);
    const button = document.createElement('button');
    button.type = 'button';
    if (!quotes && (item.needsQuote || !item.decision && !item.savedTier)) {
      status.textContent = checking.has(key) ? 'กำลังตรวจใบเสนอราคาต้นทาง…' : errors.get(key) ?? '';
      button.textContent = 'ตรวจ INV / QT ของสินค้านี้';
      button.disabled = checking.has(key);
      button.onclick = () => check(item, button, status);
      wrapper.append(button);
      if (deposit && item.unitPrice == null && !checking.has(key) && !errors.has(key))
        queueMicrotask(() => { if (wrapper.isConnected) check(item, button, status); });
      return wrapper;
    }
    const references = quotes ?? [];
    status.textContent = references.length ? 'ตรวจใบเสนอราคาแล้ว' :
      quotes ? 'ยังไม่พบ QT ที่ยืนยันได้สำหรับสินค้านี้' : '';
    for (const quote of references) {
      if (!/^\d+$/.test(quote.id)) continue;
      const link = document.createElement('a');
      link.href = 'https://advance.flowaccount.com/N355072/business/quotations/' + quote.id;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = quote.number;
      if (quote.invoice?.number && /^\d+$/.test(quote.invoice.id)) {
        const invoice = link.cloneNode();
        invoice.href = 'https://advance.flowaccount.com/N355072/business/invoices/' + quote.invoice.id;
        invoice.textContent = quote.invoice.number;
        wrapper.append(invoice, ' → ');
      }
      wrapper.append(link, ' ');
    }
    if (!canEditTier) return wrapper;
    const existing = item.savedTier ?? item.decision;
    const suggested = !existing && suggestion && item.candidates.find(candidate =>
      candidate.group === suggestion.group && candidate.level === suggestion.level);
    button.textContent = existing ? 'แก้ Tier คอมมิชชัน C' : suggested ? 'เลือก Tier ที่เสนอสำหรับ C' : 'เลือก Tier คอมมิชชัน C';
    wrapper.append(button);
    button.onclick = () => {
      const form = document.createElement('form');
      form.dataset.tierEditor = '';
      const sheet = document.createElement('select');
      sheet.required = true;
      sheet.setAttribute('aria-label', 'ชีต BaseCost');
      sheet.append(new Option('เลือกชีต BaseCost', ''), ...[...new Set(item.candidates.map(row => row.group))]
        .map(group => new Option(group)));
      const select = document.createElement('select');
      select.required = true;
      select.setAttribute('aria-label', 'Tier สำหรับ ' + item.model);
      const preview = document.createElement('div');
      preview.className = 'table-secondary';
      const selection = () => item.candidates.find(candidate => candidate.group === sheet.value && candidate.level === select.value);
      const updatePreview = () => {
        const chosen = selection();
        preview.textContent = chosen ? [
          chosen.baseCents == null ? 'B รอข้อมูล' : 'B ' + amount(chosen.baseCents) + ' บาท',
          'C ' + amount(Math.round(item.basis * chosen.rate / 10000)) + ' บาท',
        ].join(' · ') : '';
      };
      function updateTiers() {
        select.replaceChildren(new Option('เลือก Tier', ''), ...item.candidates.filter(row => row.group === sheet.value)
          .map(row => new Option(tierName(row) + ' · ' + percent(row.rate), row.level)));
        updatePreview();
      }
      sheet.value = (existing || suggested)?.group ?? (sheet.options.length === 2 ? sheet.options[1].value : '');
      updateTiers();
      if (existing || suggested) select.value = (existing || suggested).level;
      updatePreview();
      sheet.onchange = updateTiers;
      select.onchange = updatePreview;
      const reference = document.createElement('input');
      reference.placeholder = 'เลขเอกสารอ้างอิง';
      reference.setAttribute('aria-label', 'เลขเอกสารอ้างอิง');
      reference.required = true;
      reference.maxLength = 80;
      reference.value = existing?.reference ?? (references.length === 1 ? references[0].number : '');
      const save = document.createElement('button');
      save.textContent = 'บันทึก Tier คอมมิชชัน C';
      const message = document.createElement('small');
      message.setAttribute('role', 'status');
      const hint = document.createElement('p');
      hint.className = 'table-secondary';
      hint.textContent = 'เลือกกลุ่มราคาเพื่อคำนวณเรตและค่าคอมมิชชัน C ของบรรทัดนี้ ดูยอดก่อนบันทึกด้านล่าง';
      form.append(hint, sheet, select, reference, preview, save, message);
      button.replaceWith(form);
      sheet.focus();
      form.onsubmit = async event => {
        event.preventDefault();
        const chosen = selection();
        if (!chosen || !reference.value.trim()) return;
        const version = epoch;
        sheet.disabled = select.disabled = reference.disabled = save.disabled = true;
        save.textContent = 'กำลังบันทึก…';
        try {
          const {decisions} = await read();
          const saved = await saveDecision({key:item.lineKey, group:chosen.group, level:chosen.level, reference:reference.value, pricingContext:item.pricingContext});
          if (version !== epoch) return;
          decisions.set(saved.key, saved);
          form.remove();
          onItemSaved(item);
          onResolution();
        } catch (error) {
          if (version === epoch) message.textContent = error.message;
        } finally {
          if (version === epoch) {
            sheet.disabled = select.disabled = reference.disabled = save.disabled = false;
            save.textContent = 'บันทึก Tier คอมมิชชัน C';
          }
        }
      };
    };
    return wrapper;
  }
  return {read, action, checkPendingQuotes, reset() {
    epoch++;
    decisionsRequest = undefined;
    quotesByDocument.clear();
    checking.clear();
    errors.clear();
  }};
}
