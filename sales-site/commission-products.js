import {commissionGroups} from './commission-rules.mjs';

const key = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

export function createCommissionProducts({getProducts, getCatalog, getMappings, saveMapping, onResolution}) {
  const $ = id => document.getElementById(id);
  const dialog = $('commission-product-dialog');
  const form = $('commission-product-form');
  const search = $('commission-product-search');
  const name = $('commission-product-name');
  const sheet = $('commission-product-group');
  const modelSearch = $('commission-product-model-search');
  const model = $('commission-product-model');
  const current = $('commission-product-current');
  const status = $('commission-product-status');
  const save = form.querySelector('button[type="submit"]');
  sheet.replaceChildren(new Option('เลือกชีต BaseCost', ''), ...commissionGroups.map(group => new Option(group)));
  let mappingRequest;
  let productRequest;
  let products = [];
  let catalog = [];
  let mappings;
  let version = 0;

  function read() {
    if (!mappingRequest) {
      const request = getMappings().then(rows => new Map(rows.map(row => [row.key, row])));
      mappingRequest = request;
      request.catch(() => { if (mappingRequest === request) mappingRequest = undefined; });
    }
    return mappingRequest;
  }

  function showProducts(selected = name.value) {
    const query = key(search.value);
    const matches = products.filter(product => key([product.name, product.code].join(' ')).includes(query));
    const visible = matches.slice(0, 150);
    name.replaceChildren(new Option(matches.length > 150 ? 'พิมพ์ค้นหาเพื่อดูสินค้าเพิ่มเติม' : 'เลือกสินค้า', ''), ...visible.map(product =>
      new Option(product.name + (product.code ? ' · ' + product.code : ''), product.name)));
    name.value = visible.some(item => item.name === selected) ? selected : '';
  }

  const displayModel = (group, value) => catalog.find(p => p.group === group && p.model === value)?.displayName ?? value;

  function showModels(selected = model.value) {
    const query = key(modelSearch.value);
    const matches = catalog.filter(product => product.group === sheet.value &&
      key([product.displayName, product.model, product.sku].join(' ')).includes(query));
    model.replaceChildren(new Option('เลือกรุ่น BaseCost', ''), ...[...new Set(matches.map(product => product.model))]
      .map(value => new Option(displayModel(sheet.value, value), value)));
    model.value = matches.some(product => product.model === selected) ? selected : '';
    save.disabled = !(name.value && sheet.value && model.value);
  }

  function showMapping() {
    const existing = mappings?.get(key(name.value));
    current.textContent = existing ? 'จับคู่ไว้แล้ว · ' + existing.group + ' · ' + displayModel(existing.group, existing.model) : '';
    sheet.value = existing?.group ?? '';
    modelSearch.value = '';
    showModels(existing?.model ?? '');
  }

  async function open(preselected = '') {
    const token = ++version;
    for (const control of form.elements) control.disabled = false;
    save.disabled = true;
    name.replaceChildren();
    model.replaceChildren();
    sheet.value = modelSearch.value = current.textContent = '';
    search.value = preselected;
    status.textContent = 'กำลังอ่านสินค้า FlowAccount และ BaseCost…';
    if (!dialog.open) dialog.showModal();
    try {
      if (!productRequest) {
        const request = getProducts();
        productRequest = request;
        request.catch(() => { if (productRequest === request) productRequest = undefined; });
      }
      const [source, costs, saved] = await Promise.all([productRequest, getCatalog(), read()]);
      if (token !== version) return;
      products = source.filter(product => product.name);
      if (preselected && !products.some(product => product.name === preselected)) products = [
        {name: preselected, code: 'ชื่อบนเอกสารขาย'}, ...products,
      ];
      catalog = costs?.products ?? [];
      mappings = saved;
      showProducts(preselected);
      showMapping();
      status.textContent = catalog.length ? '' : 'กรุณานำเข้าไฟล์ BaseCost ก่อนจับคู่สินค้า';
    } catch (error) {
      if (token === version) status.textContent = error.message;
    }
  }

  search.oninput = () => { const selected = name.value; showProducts(selected); if (name.value !== selected) showMapping(); };
  name.onchange = showMapping;
  sheet.onchange = () => { modelSearch.value = ''; showModels(''); };
  modelSearch.oninput = () => showModels();
  model.onchange = () => { save.disabled = !(name.value && sheet.value && model.value); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const token = version;
    const draft = {name: name.value, group: sheet.value, model: model.value};
    const controls = [...form.elements];
    const savedMappings = mappings;
    for (const control of controls) control.disabled = true;
    status.textContent = 'กำลังบันทึกใน CRM…';
    try {
      const entry = await saveMapping(draft);
      if (mappings !== savedMappings) return;
      savedMappings.set(entry.key, entry);
      if (token !== version) return;
      showMapping();
      status.textContent = 'บันทึกการจับคู่ใน CRM แล้ว';
      onResolution();
    } catch (error) {
      if (token === version) status.textContent = error.message;
    } finally {
      if (token === version) {
        for (const control of controls) control.disabled = false;
        save.disabled = !(name.value && sheet.value && model.value);
      }
    }
  };
  $('commission-product-open').onclick = () => open();
  return {read, open, reset() {
    version++;
    if (dialog.open) dialog.close();
    form.reset();
    for (const control of form.elements) control.disabled = false;
    name.replaceChildren();
    model.replaceChildren();
    save.disabled = true;
    status.textContent = current.textContent = '';
    products = catalog = [];
    mappingRequest = productRequest = mappings = undefined;
  }};
}
