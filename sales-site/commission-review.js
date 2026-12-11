export function createCommissionReview({getDecisions, checkQuotes, saveDecision, onResolution}) {
  let epoch = 0;
  let decisionsRequest;
  const quotesByDocument = new Map();
  const checking = new Map();
  const errors = new Map();
  const docKey = item => item.source + ':' + item.id;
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
  function action(item) {
    const wrapper = document.createElement('div');
    if (item.decision) {
      wrapper.textContent = [item.decision.method, item.decision.group + ' ' + item.decision.level, item.decision.reference].join(' · ');
      return wrapper;
    }
    if (!item.needsReview) return wrapper;
    const key = docKey(item);
    const quotes = quotesByDocument.get(key);
    const status = document.createElement('div');
    status.className = 'table-secondary';
    wrapper.append(status);
    const button = document.createElement('button');
    button.type = 'button';
    if (!quotes) {
      status.textContent = checking.has(key) ? 'กำลังตรวจใบเสนอราคาต้นทาง…' : errors.get(key) ?? '';
      button.textContent = 'ตรวจใบเสนอราคา';
      button.disabled = checking.has(key);
      button.onclick = () => check(item, button, status);
      wrapper.append(button);
      return wrapper;
    }
    status.textContent = quotes.length ? 'ตรวจใบเสนอราคาแล้ว' : 'ยังไม่พบใบเสนอราคาต้นทางที่ยืนยันได้';
    for (const quote of quotes) {
      if (!/^\d+$/.test(quote.id)) continue;
      const link = document.createElement('a');
      link.href = 'https://advance.flowaccount.com/N355072/business/quotations/' + quote.id;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = quote.number;
      wrapper.append(link, ' ');
    }
    button.textContent = 'ยืนยัน Tier';
    wrapper.append(button);
    button.onclick = () => {
      const form = document.createElement('form');
      form.dataset.tierEditor = '';
      const select = document.createElement('select');
      select.required = true;
      select.setAttribute('aria-label', 'Tier สำหรับ ' + item.model);
      select.append(new Option('เลือก Tier', ''), ...item.candidates.map((candidate, index) =>
        new Option(candidate.group + ' · ' + candidate.level + ' · ' + percent(candidate.rate), String(index))));
      const reference = document.createElement('input');
      reference.placeholder = 'เลขเอกสารอ้างอิง';
      reference.setAttribute('aria-label', 'เลขเอกสารอ้างอิง');
      reference.required = true;
      reference.maxLength = 80;
      reference.value = quotes.length === 1 ? quotes[0].number : '';
      const save = document.createElement('button');
      save.textContent = 'บันทึก Tier';
      const message = document.createElement('small');
      message.setAttribute('role', 'status');
      form.append(select, reference, save, message);
      button.replaceWith(form);
      select.focus();
      form.onsubmit = async event => {
        event.preventDefault();
        const chosen = select.value && item.candidates[Number(select.value)];
        if (!chosen || !reference.value.trim()) return;
        const version = epoch;
        select.disabled = reference.disabled = save.disabled = true;
        save.textContent = 'กำลังบันทึก…';
        try {
          const {decisions} = await read();
          const saved = await saveDecision({key:item.lineKey, group:chosen.group, level:chosen.level, reference:reference.value});
          if (version !== epoch) return;
          decisions.set(saved.key, saved);
          form.remove();
          onResolution();
        } catch (error) {
          if (version === epoch) message.textContent = error.message;
        } finally {
          if (version === epoch) {
            select.disabled = reference.disabled = save.disabled = false;
            save.textContent = 'บันทึก Tier';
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
