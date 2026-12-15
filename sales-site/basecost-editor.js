import {readBaseCostWorkbook, workbookModel, workbookPrices} from './basecost-workbook.mjs';
import {priceTierLabels, separateCustomerGroups} from './commission-tier-labels.mjs';
import {commissionGroups, commissionLevels} from './commission-rules.mjs';

export function createBaseCostEditor({getCatalog, saveCatalog, getSource, saveSource}) {
  const $ = id => document.getElementById(id);
  const panel = $('basecost-panel');
  const editor = $('basecost-editor-form');
  const source = $('basecost-source-form');
  const download = $('basecost-source-download');
  const sourceStatus = $('basecost-source-status');
  const status = $('basecost-editor-status');
  const search = $('basecost-search');
  const sheet = $('basecost-sheet');
  const model = $('basecost-model');
  const fields = $('basecost-values');
  const save = editor.querySelector('button[type="submit"]');
  let catalog;
  let file;
  let workbook;
  let dirty = false;
  let epoch = 0;

  for (const group of commissionGroups) sheet.add(new Option(priceTierLabels[group].title, group));
  const tierFields = $('basecost-tier-fields');
  let priceInputs = [];

  function addPriceInput(level, labelText, cents, customer = '') {
    const label = document.createElement('label');
    const caption = document.createElement('span');
    caption.textContent = labelText;
    const input = document.createElement('input');
    input.inputMode = 'decimal';
    input.placeholder = 'ยังไม่ได้ระบุ';
    input.setAttribute('aria-describedby', 'basecost-tier-hint');
    input.value = cents.map(value => value / 100).join(' ');
    label.append(caption, input);
    tierFields.append(label);
    priceInputs.push({level, customer, labelText, input});
    return label;
  }

  const displayName = product => workbookModel(workbook, catalog, product);
  function fillPrice() {
    const product = model.value === '' ? null : catalog?.products[Number(model.value)];
    dirty = false;
    fields.hidden = !product;
    save.disabled = !product;
    if (!product) return;
    $('basecost-selected-model').textContent = displayName(product) + (product.sku ? ' · SKU ' + product.sku : '');
    editor.elements.cost.value = product.cost;
    tierFields.replaceChildren();
    priceInputs = [];
    const fromExcel = workbookPrices(workbook, catalog, product);
    for (const level of commissionLevels) {
      const subgroups = separateCustomerGroups[product.group]?.[level];
      const existing = product.prices[level] ?? [];
      if (!subgroups) {
        addPriceInput(level, priceTierLabels[product.group][level], existing);
        continue;
      }
      const saved = product.customerPrices?.[level];
      const columns = fromExcel?.[level] ?? {};
      const assigned = saved ?? Object.fromEntries(Object.entries(columns)
        .map(([name, values]) => [name, values.filter(value => existing.includes(value))]));
      const names = [...new Set([...Object.keys(columns), ...Object.keys(saved ?? {})])];
      for (const subgroup of names.length ? names : subgroups) {
        addPriceInput(level, subgroup, assigned[subgroup] ?? [], subgroup);
      }
      const assignedValues = new Set(Object.values(assigned).flat());
      const remaining = existing.filter(value => !assignedValues.has(value));
      if (remaining.length) {
        addPriceInput(level, 'ราคาเดิมที่ยังไม่แยก · ' + priceTierLabels[product.group][level], remaining)
          .classList.add('basecost-unallocated');
      }
    }
  }

  function showProducts() {
    const query = search.value.trim().toLowerCase();
    const selected = model.value;
    const choices = [];
    for (const [index, product] of (catalog?.products ?? []).entries()) {
      if (product.group === sheet.value && [displayName(product), product.model, product.sku].some(value => String(value ?? '').toLowerCase().includes(query))) {
        choices.push(new Option(displayName(product) + (product.sku ? ' · ' + product.sku : ''), String(index)));
      }
    }
    model.replaceChildren(new Option(choices.length ? 'เลือกรุ่นสินค้า' : 'ไม่พบรุ่นสินค้า', ''), ...choices);
    model.value = choices.some(choice => choice.value === selected) ? selected : '';
    fillPrice();
  }

  async function load() {
    const token = ++epoch;
    status.textContent = 'กำลังอ่านตาราง BaseCost…';
    try {
      const result = await getCatalog();
      if (token !== epoch) return;
      catalog = result;
      editor.hidden = !catalog;
      status.textContent = catalog ? 'ฉบับ ' + catalog.version + ' · ' + catalog.products.length + ' รายการ' :
        'ยังไม่มีตาราง BaseCost ที่ใช้งาน กรุณานำเข้าข้อมูลราคา';
      showProducts();
    } catch (error) {
      if (token === epoch) status.textContent = error.message;
    }
  }

  async function parseSource(sourceFile, request) {
    const parsed = sourceFile ? await readBaseCostWorkbook(sourceFile.content) : undefined;
    if (sourceRequest !== request) return;
    workbook = parsed;
    if (!dirty && panel.open && catalog) showProducts();
  }

  let sourceRequest, parsedSource;
  function loadSource() {
    if (sourceRequest) return parsedSource;
    const request = getSource();
    sourceRequest = request;
    parsedSource = request.then(async result => {
      if (sourceRequest !== request) return;
      file = result;
      download.disabled = !file;
      sourceStatus.textContent = file ? 'ไฟล์ต้นฉบับ · ' + file.filename : 'ยังไม่มีไฟล์ Excel ต้นฉบับใน CRM';
      await parseSource(file, request);
      return workbook;
    }).catch(error => {
      if (sourceRequest !== request) return;
      sourceRequest = undefined;
      sourceStatus.textContent = error.message;
    });
    return parsedSource;
  }

  panel.ontoggle = () => { if (panel.open) { load(); loadSource(); } };
  fields.oninput = () => { dirty = true; };
  search.oninput = sheet.onchange = showProducts;
  model.onchange = fillPrice;
  editor.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const token = epoch;
    const index = Number(model.value);
    const before = catalog.products[index];
    const prices = {};
    const customerPrices = {};
    for (const {level, customer, labelText, input} of priceInputs) {
      const tokens = input.value.trim().split(/\s+/).filter(Boolean);
      if (tokens.length > 12 || tokens.some(value => !/^\d+(?:\.\d{1,2})?$/.test(value) ||
          !Number.isSafeInteger(Math.round(Number(value) * 100)) || Number(value) <= 0)) {
        status.textContent = 'ตรวจราคา ' + labelText + ' อีกครั้ง ใช้ตัวเลขและคั่นแต่ละราคาด้วยช่องว่าง';
        input.focus();
        return;
      }
      if (!tokens.length) continue;
      const values = [...new Set(tokens.map(value => Math.round(Number(value) * 100)))];
      prices[level] = [...new Set([...(prices[level] ?? []), ...values])].sort((a, b) => a - b);
      if (prices[level].length > 12) {
        status.textContent = 'ราคาภายใต้ระดับ ' + priceTierLabels[sheet.value][level] + ' รวมกันได้สูงสุด 12 ราคา';
        return;
      }
      if (customer) (customerPrices[level] ??= {})[customer] = values;
    }
    const cost = Number(editor.elements.cost.value);
    if (!(cost > 0 && cost <= 100000000)) {
      status.textContent = 'กรุณาระบุต้นทุน DDP Thailand เป็นบาท';
      return;
    }
    const controls = [...editor.elements];
    for (const control of controls) control.disabled = true;
    status.textContent = 'กำลังบันทึกราคา…';
    try {
      const latest = await getCatalog();
      if (token !== epoch) return;
      if (latest?.version !== catalog.version || JSON.stringify(latest?.products[index]) !== JSON.stringify(before)) {
        throw Error('ตารางราคาเปลี่ยนแล้ว กรุณาปิดและเปิดส่วน BaseCost อีกครั้งก่อนแก้ไข');
      }
      const products = latest.products.slice();
      products[index] = {...before, cost, prices, customerPrices};
      const result = await saveCatalog({...latest, products});
      if (token !== epoch) return;
      catalog = result;
      fillPrice();
      status.textContent = 'บันทึกราคาของ ' + displayName(before) + ' แล้ว';
    } catch (error) {
      if (token === epoch) status.textContent = error.message;
    } finally {
      if (token === epoch) for (const control of controls) control.disabled = false;
    }
  };

  source.onsubmit = async event => {
    event.preventDefault();
    const selected = $('basecost-source-file').files[0];
    if (!selected || selected.size > 100000) {
      sourceStatus.textContent = 'กรุณาเลือกไฟล์ .xlsx ขนาดไม่เกิน 100 KB';
      return;
    }
    const token = epoch;
    const button = source.querySelector('button');
    button.disabled = true;
    try {
      const bytes = new Uint8Array(await selected.arrayBuffer());
      const content = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
      const parsed = await readBaseCostWorkbook(content);
      if (token !== epoch) return;
      await saveSource({filename: selected.name, content});
      if (token !== epoch) return;
      file = {filename: selected.name, content};
      sourceRequest = Promise.resolve(file);
      workbook = parsed;
      download.disabled = false;
      sourceStatus.textContent = 'เก็บไฟล์ต้นฉบับใน CRM แล้ว · ' + selected.name;
      source.reset();
      parsedSource = Promise.resolve(parsed);
      if (catalog && panel.open) {
        if (!dirty) showProducts();
        const count = catalog.products.filter(p => displayName(p) !== p.model).length;
        sourceStatus.textContent += ' · ใช้ชื่อจาก Excel แทนชื่อเดิม ' + count + ' รุ่น';
      }
    } catch (error) {
      if (token === epoch) sourceStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
  download.onclick = () => {
    if (!file) return;
    const bytes = Uint8Array.from(atob(file.content), char => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = file.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return {load, loadSource, reset() {
    epoch++;
    catalog = file = workbook = parsedSource = sourceRequest = undefined;
    dirty = false;
    panel.open = false;
    editor.reset();
    source.reset();
    for (const control of editor.elements) control.disabled = false;
    editor.hidden = download.disabled = save.disabled = true;
    status.textContent = sourceStatus.textContent = '';
  }};
}
