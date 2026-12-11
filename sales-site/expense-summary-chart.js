const colors = ['#246bb0', '#16877c', '#7955ad', '#b9572b', '#a43e73', '#396f78', '#6d792e', '#665a9c'];
const fullCircle = 2 * Math.PI;

export function createExpenseSummaryChart({canvas, legend, layout, details, heading, subtotal, breakdown, rows, empty, showMoney}) {
  const context = canvas.getContext('2d');
  const center = canvas.width / 2;
  const radius = center - 8;
  const percent = new Intl.NumberFormat('th-TH', {style: 'percent', maximumFractionDigits: 1});
  let slices = [];
  let selected;

  function paint() {
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const multiple = slices.filter(part => part.start < part.end).length > 1;
    for (const slice of slices) {
      if (slice.start === slice.end) continue;
      context.beginPath();
      context.moveTo(center, center);
      context.arc(center, center, radius, slice.start - Math.PI / 2, slice.end - Math.PI / 2);
      context.closePath();
      context.fillStyle = slice.color;
      context.fill();
      if (multiple) {
        context.strokeStyle = '#fff';
        context.lineWidth = 3;
        context.stroke();
      }
    }
  }

  function select(slice) {
    selected = slice;
    for (const part of slices) part.button.setAttribute('aria-pressed', String(part === selected));
    details.hidden = false;
    heading.textContent = slice.name;
    subtotal.textContent = showMoney(slice.cents) + ' บาท';
    const totals = new Map();
    for (const item of slice.items) totals.set(item.description, (totals.get(item.description) ?? 0) + item.cents);
    breakdown.replaceChildren();
    for (const [name, cents] of [...totals].sort((a, b) => b[1] - a[1])) {
      const li = document.createElement('li');
      li.textContent = name + ' · ' + showMoney(cents) + ' บาท';
      breakdown.append(li);
    }
    const items = [...slice.items].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    rows.replaceChildren();
    for (const item of items) {
      const row = rows.insertRow();
      for (const value of [item.date, item.description, item.claimant, item.claimTitle, item.claimPurpose,
        item.claimDetails, showMoney(item.cents)]) {
        row.insertCell().textContent = value || '—';
      }
    }
    rows.closest('.success-table').hidden = !items.length;
    empty.hidden = Boolean(items.length);
  }

  canvas.onclick = event => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left) * canvas.width / rect.width - center;
    const y = (event.clientY - rect.top) * canvas.height / rect.height - center;
    if (Math.hypot(x, y) > radius) return;
    const angle = (Math.atan2(y, x) + Math.PI / 2 + fullCircle) % fullCircle;
    const slice = slices.find(part => angle >= part.start && angle < part.end);
    if (slice) select(slice);
  };

  return {
    render(groups) {
      const previous = selected?.name;
      selected = undefined;
      legend.replaceChildren();
      details.hidden = true;
      const sorted = [...groups].sort(([, a], [, b]) => b.cents - a.cents);
      const total = sorted.reduce((sum, [, group]) => sum + group.cents, 0);
      let position = 0;
      slices = sorted.map(([name, group], index) => {
        const fraction = total > 0 ? group.cents / total : 0;
        const slice = {name, ...group, start: position, end: position + fraction * fullCircle, color: colors[index % colors.length]};
        position = slice.end;
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-pressed', 'false');
        button.setAttribute('aria-controls', details.id);
        const swatch = document.createElement('span');
        swatch.className = 'expense-chart-swatch';
        swatch.style.backgroundColor = slice.color;
        swatch.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = name;
        const amount = document.createElement('strong');
        amount.textContent = showMoney(group.cents) + ' บาท · ' + percent.format(fraction);
        button.append(swatch, label, amount);
        button.onclick = () => select(slice);
        li.append(button);
        legend.append(li);
        slice.button = button;
        return slice;
      });
      layout.hidden = !slices.length;
      canvas.hidden = total <= 0;
      const matching = slices.find(slice => slice.name === previous);
      if (matching) select(matching);
      paint();
    },
  };
}
