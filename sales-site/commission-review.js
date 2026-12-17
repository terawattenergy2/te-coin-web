import {priceTierLabels} from './commission-tier-labels.mjs';

const tierName = ({group, level}) => priceTierLabels[group]?.[level] ?? level;

export function createCommissionReview({getDecisions, checkQuotes, saveDecision, onItemSaved, onResolution}) {
  let epoch = 0;
  let decisionsRequest;
  const quotesByDocument = new Map();
  const checking = new Map();
  const errors = new Map();
  const docKey = item => item.source + ':' + item.id;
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
  function check(item, button, status) {
    const key = docKey(item);
    if (checking.has(key) || quotesByDocument.has(key)) return;
    const version = epoch;
    checking.set(key, version);
    errors.delete(key);
    button.disabled = true;
    status.textContent = 'กำลังตรวจใบเสนอราคาต้นทาง…';
    checkQuotes(item.source, item.id).then(quotes => {
      if (version !== epoch) return;
      checking.delete(key);
      quotesByDocument.set(key, quotes);
      onResolution();
    }).catch(error => {
      if (version !== epoch) return;
      checking.delete(key);
      errors.set(key, error.message);
      button.disabled = false;
      status.textContent = error.message;
    });
  }
  function costAction(item) {
    const form = document.createElement('form');
    form.className = 'cost-version-editor';
    const title = document.createElement('strong');
    title.textContent = 'ยืนยัน DDP Thailand (บาท)';
    const select = document.createElement('select');
    select.required = true;
    select.setAttribute('aria-label', 'ฉบับราคาสำหรับ DDP Thailand (บาท)');
    select.append(new Option('เลือกฉบับราคา', ''));
    form.append(title);
    for (const candidate of item.costChoices) {
      const note = document.createElement('div');
      note.className = 'table-secondary';
      note.textContent = candidate.revision + ' · ' + candidate.group + ' · ' +
        amount(Math.round(candidate.cost * 100)) + ' บาท/หน่วย';
      form.append(note);
      select.add(new Option(note.textContent, candidate.choice));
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
    const buttonLabel = confirmed ? 'บันทึกการแก้ไข DDP Thailand (บาท)' : 'ยืนยัน DDP Thailand (บาท)';
    save.textContent = buttonLabel;
    form.append(select, reference, save, status);
    form.onsubmit = async event => {
      event.preventDefault();
      if (!select.value || !reference.value.trim()) return;
      const version = epoch;
      select.disabled = reference.disabled = save.disabled = true;
      save.textContent = 'กำลังบันทึก…';
      try {
        const {decisions} = await read();
        const saved = await saveDecision({key:item.lineKey, choice:select.value, reference:reference.value.trim()});
        if (version !== epoch) return;
        decisions.set(saved.key, saved);
        onItemSaved(item);
        onResolution();
      } catch (error) {
        if (version === epoch) status.textContent = error.message;
      } finally {
        if (version === epoch) {
          select.disabled = reference.disabled = save.disabled = false;
          save.textContent = buttonLabel;
        }
      }
    };
    return form;
  }
  function action(item) {
    const wrapper = document.createElement('div');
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
    if (item.costChoices?.length) wrapper.append(costAction(item));
    const canEditTier = item.needsReview || Boolean(item.savedTier && item.candidates.length);
    if (!canEditTier && !(deposit && item.unitPrice == null)) return wrapper;
    const key = docKey(item);
    const quotes = quotesByDocument.get(key);
    const status = document.createElement('div');
    status.className = 'table-secondary';
    wrapper.append(status);
    const button = document.createElement('button');
    button.type = 'button';
    if (!quotes && !item.decision && !item.savedTier) {
      status.textContent = checking.has(key) ? 'กำลังตรวจใบเสนอราคาต้นทาง…' : errors.get(key) ?? '';
      button.textContent = 'ตรวจใบเสนอราคา';
      button.disabled = checking.has(key);
      button.onclick = () => check(item, button, status);
      wrapper.append(button);
      if (deposit && item.unitPrice == null && !checking.has(key) && !errors.has(key))
        queueMicrotask(() => { if (wrapper.isConnected) check(item, button, status); });
      return wrapper;
    }
    const references = quotes ?? [];
    status.textContent = references.length ? 'ตรวจใบเสนอราคาแล้ว' :
      quotes ? 'ยังไม่พบใบเสนอราคาต้นทางที่ยืนยันได้' : '';
    for (const quote of references) {
      if (!/^\d+$/.test(quote.id)) continue;
      const link = document.createElement('a');
      link.href = 'https://advance.flowaccount.com/N355072/business/quotations/' + quote.id;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = quote.number;
      wrapper.append(link, ' ');
    }
    if (!canEditTier) return wrapper;
    const existing = item.savedTier ?? item.decision;
    button.textContent = existing ? 'แก้ชีตและ Tier' : 'เลือกชีตและ Tier';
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
      sheet.value = existing?.group ?? (sheet.options.length === 2 ? sheet.options[1].value : '');
      updateTiers();
      if (existing) select.value = existing.level;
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
      save.textContent = 'บันทึกชีตและ Tier';
      const message = document.createElement('small');
      message.setAttribute('role', 'status');
      form.append(sheet, select, reference, preview, save, message);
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
            save.textContent = 'บันทึกชีตและ Tier';
          }
        }
      };
    };
    return wrapper;
  }
  return {read, action, reset() {
    epoch++;
    decisionsRequest = undefined;
    quotesByDocument.clear();
    checking.clear();
    errors.clear();
  }};
}
