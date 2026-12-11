import {parseExpenseGroups} from './company-expenses.mjs';

export function createExpenseGroupEditor({readGroups, saveGroups, onChange}) {
  const $ = id => document.getElementById(id);
  const panel = $('expense-group-settings');
  const form = $('expense-group-form');
  const editor = $('expense-group-editor');
  const status = $('expense-group-status');
  const add = $('expense-add-group');
  let version = 0;
  let groups;
  let request;
  let saving = false;

  function nameField(entry, caption, maxLength) {
    const label = document.createElement('label');
    label.textContent = caption;
    const input = document.createElement('input');
    Object.assign(input, {value: entry.name, required: true, maxLength});
    label.append(input);
    return {label, input};
  }

  function renamed(entry, name) {
    const aliases = new Set(entry.aliases);
    if (entry.name && entry.name !== name) aliases.add(entry.name);
    aliases.delete(name);
    return {name, aliases: [...aliases]};
  }

  function addGroup(group = {name: '', aliases: [], items: []}) {
    const card = document.createElement('fieldset');
    card.className = 'expense-group-editor-card';
    card.dataset.category = group.name;
    const legend = document.createElement('legend');
    legend.textContent = group.name || 'หมวดใหม่';
    const {label, input} = nameField(group, 'ชื่อหมวดหลัก', 80);
    const items = document.createElement('div');
    items.className = 'expense-group-editor-items';
    const addItem = document.createElement('button');
    addItem.type = 'button';
    addItem.textContent = 'เพิ่มรายการย่อย';
    function itemField(entry = {name: '', aliases: []}) {
      const field = nameField(entry, 'ชื่อรายการย่อย', 160);
      field.label.readEntry = () => renamed(entry, field.input.value.trim());
      items.append(field.label);
      return field.input;
    }
    for (const item of group.items) itemField(item);
    addItem.onclick = () => {
      if (items.children.length < 30) itemField().focus();
    };
    card.readGroup = () => ({
      ...renamed(group, input.value.trim()),
      items: [...items.children].map(label => label.readEntry()),
    });
    card.append(legend, label, items, addItem);
    editor.append(card);
    return input;
  }

  function render() {
    editor.replaceChildren();
    for (const group of groups) addGroup(group);
    form.hidden = false;
  }

  function load() {
    if (!readGroups || request) return request;
    const current = version;
    request = readGroups().then(result => {
      if (current !== version) return;
      groups = result;
      onChange(groups);
      render();
      status.textContent = '';
    }).catch(error => {
      if (current !== version) return;
      request = undefined;
      status.textContent = error.message;
    });
    return request;
  }

  add.onclick = () => {
    if (editor.children.length < 30) addGroup().focus();
  };
  panel.ontoggle = () => { if (panel.open) load(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!groups || saving) return;
    const draft = parseExpenseGroups([...editor.children].map(card => card.readGroup()));
    if (!draft) {
      status.textContent = 'แต่ละหมวดต้องมีรายการย่อย และชื่อควรต่างจากชื่อปัจจุบันและชื่อเดิมของรายการอื่น';
      return;
    }
    const current = version;
    const controls = [...form.elements];
    saving = true;
    for (const control of controls) control.disabled = true;
    try {
      const result = await saveGroups(draft);
      if (current !== version) return;
      groups = result;
      onChange(groups);
      render();
      status.textContent = 'บันทึกหมวดหมู่แล้ว';
    } catch (error) {
      if (current === version) status.textContent = error.message;
    } finally {
      if (current === version) {
        saving = false;
        for (const control of controls) control.disabled = false;
      }
    }
  };
  form.hidden = true;
  return {
    load,
    async edit(category) {
      panel.open = true;
      await load();
      const card = [...editor.children].find(card => card.dataset.category === category);
      if (card) card.querySelector('input').focus();
      else panel.querySelector('summary').focus();
    },
    reset() {
      version++;
      request = groups = undefined;
      saving = false;
      add.disabled = false;
      form.querySelector('button[type="submit"]').disabled = false;
      panel.open = false;
      form.hidden = true;
      editor.replaceChildren();
      status.textContent = '';
    },
  };
}
