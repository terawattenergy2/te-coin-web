import {commissionProblemText, commissionProblems} from './commission-problems.mjs';

function savedIssue(entry) {
  if (entry?.key?.startsWith('H:')) return {entry,number:entry.number,date:entry.date,model:'ตรวจยอดพัก INV / RE'};
  if (!entry?.key?.startsWith('R:') || !Object.hasOwn(commissionProblems, entry.problem)) return null;
  try {
    const [, , number, date, model] = JSON.parse(entry.key.slice(2));
    return {entry, number, date, model};
  } catch {
    return null;
  }
}

export function createIssueNotifications(readDecisions) {
  const $ = id => document.getElementById(id);
  const container = $('crm-notifications');
  const toggle = $('crm-notification-toggle');
  const badge = $('crm-notification-count');
  const panel = $('crm-notification-panel');
  const status = $('crm-notification-status');
  const list = $('crm-notification-list');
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
    status.textContent = state === 'loading' ? 'กำลังโหลดแจ้งเตือน…' : state === 'error'
      ? 'โหลดแจ้งเตือนไม่สำเร็จ เปิดใหม่เพื่อลองอีกครั้ง' : issues.length ? '' : 'ยังไม่มีปัญหาที่บันทึกไว้';
    status.hidden = !status.textContent;
    list.replaceChildren(...issues.map(({entry, number, date, model}) => {
      const item = document.createElement('li');
      const heading = document.createElement('strong');
      heading.textContent = [number, model].filter(Boolean).join(' · ');
      const detail = document.createElement('p');
      detail.textContent = entry.key.startsWith('H:') ? entry.details : commissionProblemText(entry);
      const documentDate = document.createElement('small');
      documentDate.textContent = date ? 'วันที่เอกสาร ' + date : '';
      item.append(heading, detail, documentDate);
      return item;
    }));
  }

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
    if (event.key === 'Escape' && !panel.hidden) {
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
      setOpen(false);
      state = 'loading';
      render();
    },
  };
}
