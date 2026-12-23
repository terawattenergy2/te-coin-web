const pageSize = 10;
const searchKey = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase('th');

function recordedProblemBadge() {
  const badge = document.createElement('span');
  badge.className = 'profit-problem-badge';
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '⚠';
  badge.append(icon, ' บันทึกปัญหาแล้ว');
  return badge;
}

export function createProfitIssueList({panel, summary, search, searchLabel, kindSelect, pendingButton, reviewedButton, list, status, paging, previous, next, clearFilter, open}) {
  let issues = [];
  let reviewedRows = [];
  let reviewed = false;
  let page = 0;
  let pendingBase = new Set();
  const expanded = new Set();

  function render() {
    if (!panel.open) return;
    const recordedOption = kindSelect.querySelector('option[value=admin]');
    recordedOption.hidden = recordedOption.disabled = reviewed;
    if (reviewed && kindSelect.value === 'admin') kindSelect.value = '';
    const kind = kindSelect.value;
    const baseOnly = kind === 'base-sales';
    const searchable = search.value.trim();
    clearFilter.hidden = !kind && !searchable;
    pendingButton.setAttribute('aria-pressed', String(!reviewed));
    reviewedButton.setAttribute('aria-pressed', String(reviewed));
    searchLabel.textContent = 'ค้นหารายการ';
    const terms = searchKey(search.value).trim().split(/\s+/).filter(Boolean);
    const documents = new Map();
    let count = 0;
    const available = reviewed ? reviewedRows : issues;
    for (const issue of available) {
      if (baseOnly ? !pendingBase.has(issue.lineKey) : kind && !issue.reasons.has(kind)) continue;
      if (!terms.every(term => issue.search.includes(term))) continue;
      if (!documents.has(issue.documentKey)) documents.set(issue.documentKey, []);
      documents.get(issue.documentKey).push(issue);
      count++;
    }
    const pages = Math.max(1, Math.ceil(documents.size / pageSize));
    page = Math.min(page, pages - 1);
    const formatted = value => value.toLocaleString('th-TH');
    const pageLabel = count
      ? 'เอกสาร ' + formatted(page * pageSize + 1) + '–' + formatted(Math.min((page + 1) * pageSize, documents.size)) +
        ' จาก ' + formatted(documents.size) + ' เอกสาร'
      : '';
    if (kind || searchable) {
      const filterLabel = 'ประเภทที่ตรวจ ' + (kindSelect.selectedOptions[0]?.textContent ?? 'ทุกประเภท');
      const queryLabel = searchable ? 'คำค้น “' + searchable + '”' : '';
      status.textContent = ['แสดง ' + formatted(count) + ' จาก ' + formatted(available.length) + ' รายการ',
        filterLabel, queryLabel, pages > 1 ? pageLabel : ''].filter(Boolean).join(' · ');
    } else {
      status.textContent = count ? 'แสดง' + pageLabel + ' · ' + formatted(count) + ' รายการ'
        : reviewed ? 'ยังไม่มีรายการที่ตรวจแล้วในช่วงนี้' : 'ไม่มีรายการรอตรวจในช่วงนี้';
    }
    list.replaceChildren();
    for (const [key, rows] of [...documents].slice(page * pageSize, (page + 1) * pageSize)) {
      const group = document.createElement('details');
      group.className = 'profit-issue-document';
      group.open = documents.size === 1 || expanded.has(key);
      group.ontoggle = () => {
        if (!group.isConnected || documents.size === 1) return;
        if (group.open) expanded.add(key);
        else expanded.delete(key);
      };
      const heading = document.createElement('summary');
      const number = document.createElement('strong');
      number.textContent = rows[0].number || 'ไม่ระบุเลขเอกสาร';
      const quantity = document.createElement('span');
      quantity.textContent = rows.length + (reviewed ? ' รายการที่ตรวจแล้ว' : ' รายการรอตรวจ');
      heading.append(number, quantity);
      if (!reviewed && rows.some(issue => issue.reasons.has('admin'))) heading.append(recordedProblemBadge());
      const products = document.createElement('ul');
      products.className = 'profit-issue-products';
      for (const issue of rows) {
        const item = document.createElement('li');
        const product = document.createElement('div');
        const name = document.createElement('strong');
        name.textContent = issue.model || 'ไม่ระบุชื่อสินค้า';
        product.append(name);
        if (!reviewed && issue.reasons.has('admin')) product.append(recordedProblemBadge());
        for (const [kind, reason] of issue.reasons) {
          const note = document.createElement('div');
          note.className = 'profit-issue-reason';
          const label = document.createElement('span');
          label.textContent = kind === 'payment' ? 'ชำระเงิน' : kind === 'B' ? 'B · ต้นทุน' : kind === 'F' ? 'F · ต้นทุนนำเข้า' : kind === 'product' ? 'สินค้า' : kind === 'voucher' ? 'เงินชดเชย Sigenergy' : kind === 'admin' ? 'แอดมินบันทึก' : 'C · คอมมิชชัน';
          label.dataset.kind = kind;
          note.append(label, document.createTextNode(reason));
          product.append(note);
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = reviewed ? 'ตรวจซ้ำ / แก้ไข' : 'ตรวจรายการ';
        button.setAttribute('aria-label', button.textContent + ' ' + issue.number + ' ' + issue.model);
        button.onclick = () => open(issue.view, issue.lineKey);
        item.append(product, button);
        products.append(item);
      }
      group.append(heading, products);
      list.append(group);
    }
    paging.hidden = pages <= 1;
    previous.disabled = page === 0;
    next.disabled = page + 1 === pages;
    paging.querySelector('span').textContent = 'หน้า ' + (page + 1) + ' จาก ' + pages;
  }

  panel.ontoggle = render;
  search.oninput = kindSelect.onchange = () => { page = 0; render(); };
  previous.onclick = () => { page--; render(); };
  next.onclick = () => { page++; render(); };
  clearFilter.onclick = () => { search.value = kindSelect.value = ''; page = 0; render(); search.focus(); };
  function showReviewed(value) {
    reviewed = value;
    kindSelect.value = '';
    page = 0;
    expanded.clear();
    render();
  }
  pendingButton.onclick = () => showReviewed(false);
  reviewedButton.onclick = () => showReviewed(true);
  function update(rows, baseKeys = new Set(), confirmed = []) {
    pendingBase = baseKeys;
    const searchable = row => ({...row,
      search: searchKey([row.number, row.model, ...row.reasons.values()].join(' ')),
    });
    issues = [...rows].map(searchable);
    reviewedRows = [...confirmed].map(searchable);
    reviewedButton.textContent = 'ตรวจแล้ว (' + reviewedRows.length.toLocaleString('th-TH') + ')';
    pendingButton.textContent = 'รอตรวจ (' + issues.length.toLocaleString('th-TH') + ')';
    summary.textContent = issues.length.toLocaleString('th-TH') + ' รายการรอตรวจ';
    render();
  }
  return {
    update,
    showBase() {
      reviewed = false;
      kindSelect.value = 'base-sales';
      page = 0;
      search.value = '';
      panel.open = true;
      render();
      search.focus();
    },
    reset() {
      page = 0;
      search.value = '';
      reviewed = false;
      kindSelect.value = '';
      expanded.clear();
      list.replaceChildren();
      update([]);
    },
  };
}
