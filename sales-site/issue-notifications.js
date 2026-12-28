import {commissionProblems} from './commission-problems.mjs';

import {paymentIssueCategories} from './issue-classification.mjs';

function savedIssue(entry) {
  if (entry?.key?.startsWith('H:')) {
    const category = Object.hasOwn(paymentIssueCategories, entry.category) ? entry.category : 'payment';
    return {entry, number:entry.number, date:entry.date, model:'', category, filterKey:'H:'+category,
      categoryLabel:paymentIssueCategories[category], title:entry.title || paymentIssueCategories[category]};
  }
  if (!entry?.key?.startsWith('R:') || !Object.hasOwn(commissionProblems, entry.problem)) return null;
  try {
    const [source, , number, date, model] = JSON.parse(entry.key.slice(2));
    return {entry, source, number, date, model, category:entry.problem, filterKey:'R:'+entry.problem,
      categoryLabel:commissionProblems[entry.problem], title:entry.title || commissionProblems[entry.problem]};
  } catch {
    return null;
  }
}

export function createIssueNotifications(readDecisions, saveDecision, openSource) {
  const $ = id => document.getElementById(id);
  const container = $('crm-notifications');
  const toggle = $('crm-notification-toggle');
  const badge = $('crm-notification-count');
  const panel = $('crm-notification-panel');
  const status = $('crm-notification-status');
  const list = $('crm-notification-list');
  const filter = $('crm-notification-type');
  const editor = $('crm-issue-editor');
  const form = $('crm-issue-form');
  const fields = form.elements;
  const editStatus = $('crm-issue-status');
  let editing;
  let focusButton;
  const local = new Map();
  let saved = [];
  let state = 'loading';
  let requestVersion = 0;

  function render() {
    const issues = [...new Map([...saved, ...local.values()].map(issue => [issue.entry.key, issue])).values()]
      .filter(({entry}) => entry.problem !== 'resolved')
      .sort((a, b) => String(b.entry.updatedAt ?? '').localeCompare(String(a.entry.updatedAt ?? '')));
    badge.hidden = !issues.length;
    badge.textContent = issues.length.toLocaleString('th-TH');
    toggle.classList.toggle('has-issues', issues.length > 0);
    toggle.setAttribute('aria-label', issues.length ? 'แจ้งเตือนปัญหา ' + badge.textContent + ' รายการ' : 'แจ้งเตือนปัญหา');
    const categories = new Map(issues.map(issue => [issue.filterKey,issue.categoryLabel]));
    const currentFilter = filter.value;
    filter.replaceChildren(new Option('ทุกประเภท',''), ...[...categories]
      .sort((a,b) => a[1].localeCompare(b[1],'th')).map(([key,label]) => new Option(label,key)));
    filter.value = categories.has(currentFilter) ? currentFilter : '';
    const visible = issues.filter(issue => !filter.value || issue.filterKey === filter.value);
    status.textContent = state === 'loading' ? 'กำลังโหลดแจ้งเตือน…' : state === 'error'
      ? 'โหลดแจ้งเตือนไม่สำเร็จ เปิดใหม่เพื่อลองอีกครั้ง' : visible.length ? '' : 'ยังไม่มีปัญหาที่บันทึกไว้';
    status.hidden = !status.textContent;
    list.replaceChildren(...visible.map(issue => {
      const {entry, number, date, model, title, categoryLabel} = issue;
      const item = document.createElement('li');
      const heading = document.createElement('strong');
      heading.textContent = title;
      const context = document.createElement('p');
      context.textContent = [number, model, date].filter(Boolean).join(' · ');
      const category = document.createElement('span');
      category.className = 'crm-issue-category';
      category.textContent = categoryLabel;
      const detail = document.createElement('p');
      detail.textContent = entry.details || '';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = 'เปิดแก้ไขปัญหา';
      edit.setAttribute('aria-label', 'เปิดแก้ไขปัญหา ' + number + ' ' + title);
      edit.onclick = () => openEditor(issue, edit);
      item.append(heading, context, category);
      if (entry.details) item.append(detail);
      item.append(edit);
      return item;
    }));
  }

  function openEditor(issue, button) {
    editing = issue;
    focusButton = button;
    const payment = issue.entry.key.startsWith('H:');
    $('crm-issue-reference').textContent = [issue.number, issue.model, issue.date].filter(Boolean).join(' · ');
    fields.title.value = issue.title;
    fields.category.replaceChildren(...Object.entries(payment ? paymentIssueCategories : commissionProblems)
      .filter(([key]) => key !== 'resolved').map(([key,label]) => new Option(label,key)));
    fields.category.value = issue.category;
    fields.details.maxLength = payment ? 1000 : 500;
    fields.details.value = issue.entry.details ?? '';
    editStatus.textContent = '';
    editor.showModal();
  }

  async function saveEditor(resolved) {
    if (!editing || !form.reportValidity()) return;
    const issue = editing;
    const details = fields.details.value.trim();
    const title = fields.title.value.trim();
    const payment = issue.entry.key.startsWith('H:');
    if (!title || (!resolved && !details && (payment || fields.category.value === 'other'))) {
      editStatus.textContent = 'กรุณากรอกหัวข้อและรายละเอียดของปัญหา';
      return;
    }
    const problem = resolved ? 'resolved' : payment ? 'other' : fields.category.value;
    const payload = payment ? {paymentIssue:{id:issue.entry.key.slice(2), number:issue.number,
      date:issue.date, problem, title, details, category:fields.category.value}} :
      {key:issue.entry.key.slice(2), problem, title, details};
    const controls = [...form.elements, $('crm-issue-dismiss')];
    controls.forEach(control => { control.disabled = true; });
    editStatus.textContent = 'กำลังบันทึก…';
    try {
      const entry = await saveDecision(payload);
      if (editing !== issue) return;
      const saved = savedIssue(entry);
      if (saved) local.set(entry.key, saved);
      render();
      editor.close();
    } catch (error) {
      if (editing === issue) editStatus.textContent = error.message;
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  }

  filter.onchange = render;
  form.onsubmit = event => { event.preventDefault(); void saveEditor(false); };
  $('crm-issue-resolve').onclick = () => saveEditor(true);
  $('crm-issue-dismiss').onclick = () => editor.close();
  $('crm-issue-source').onclick = () => {
    const issue = editing;
    editor.close();
    setOpen(false);
    void openSource(issue);
  };
  editor.addEventListener('close', () => {
    editing = undefined;
    if (!panel.hidden) (focusButton?.isConnected ? focusButton : filter).focus();
    focusButton = undefined;
  });
  editor.addEventListener('cancel', event => {
    if (fields.title.disabled) event.preventDefault();
  });

  async function refresh() {
    const current = ++requestVersion;
    state = 'loading';
    render();
    try {
      const next = await readDecisions();
      if (current !== requestVersion) return;
      saved = next.map(savedIssue).filter(Boolean);
      const loaded = new Map(saved.map(issue => [issue.entry.key, issue]));
      for (const [key, issue] of local) {
        if (loaded.has(key) && loaded.get(key).entry.updatedAt >= issue.entry.updatedAt) local.delete(key);
      }
      state = 'ready';
    } catch {
      if (current !== requestVersion) return;
      state = 'error';
    }
    render();
  }

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }

  toggle.onclick = () => {
    const open = panel.hidden;
    setOpen(open);
    if (open) refresh();
  };
  document.addEventListener('click', event => {
    if (!panel.hidden && !container.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden && !editor.open) {
      setOpen(false);
      toggle.focus();
    }
  });

  return {
    start() {
      container.hidden = false;
      refresh();
    },
    record(entry) {
      const issue = savedIssue(entry);
      if (!issue) return;
      local.set(entry.key, issue);
      render();
    },
    reset() {
      requestVersion++;
      local.clear();
      saved = [];
      container.hidden = true;
      editing = undefined;
      if (editor.open) editor.close();
      form.reset();
      $('crm-issue-reference').textContent = '';
      setOpen(false);
      state = 'loading';
      render();
    },
  };
}
