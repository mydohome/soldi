// Original hand-built SVG charts — no external libraries.

// Importi sempre con il separatore delle migliaia (it-IT lo omette sotto i 10.000: «2630,00» → «2.630,00»).
const fmtEur = (n) =>
  new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' }).format(n || 0);

/**
 * Donut chart for a category breakdown.
 * data: [{ name, color, total }]  (already sorted desc)
 */
export function donut(data, { size = 180, thickness = 26 } = {}) {
  const total = data.reduce((s, d) => s + d.total, 0);
  const r = (size - thickness) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circ = 2 * Math.PI * r;

  if (total <= 0) {
    return `
      <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Nessun dato">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--line)" stroke-width="${thickness}" />
        <text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central"
              fill="var(--ink-faint)" font-size="12">nessuna spesa</text>
      </svg>`;
  }

  let offset = 0;
  const arcs = data
    .filter((d) => d.total > 0)
    .map((d) => {
      const frac = d.total / total;
      const dash = frac * circ;
      const pct = Math.round(frac * 100);
      const seg = `
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none"
          class="donut-arc"
          data-category-id="${d.categoryId || ''}"
          data-category-name="${escapeHtml(d.name)}"
          stroke="${d.color}" stroke-width="${thickness}"
          stroke-dasharray="${dash} ${circ - dash}"
          stroke-dashoffset="${-offset}"
          transform="rotate(-90 ${cx} ${cy})"
          stroke-linecap="butt"
          style="cursor:pointer;">
          <title>${escapeHtml(d.name)}: ${fmtEur(d.total)} (${pct}%) · Clicca per vedere i movimenti</title>
        </circle>`;
      offset += dash;
      return seg;
    })
    .join('');

  return `
    <svg class="donut-svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Spese per categoria">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--bg-sunken)" stroke-width="${thickness}" />
      ${arcs}
      <text x="${cx}" y="${cy - 8}" text-anchor="middle" dominant-baseline="middle" fill="var(--ink-faint)" font-size="11" font-weight="700"
            letter-spacing="0.08em">USCITE</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" dominant-baseline="middle" fill="var(--ink)" font-size="16" font-weight="800">
        ${fmtEur(total)}
      </text>
    </svg>`;
}

// Senza centesimi (riepilogo iniziale della dashboard); «+ 0» evita «-0 €» per i valori tra -0,5 e 0.
const fmtEur0 = (n) =>
  new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' }).format(Math.round(n || 0) + 0);

// Importo compatto per le etichette del grafico: 3.500 € → «3,5 k€», 850 € → «850 €».
export const fmtK = (n) => {
  const r = Math.round(Math.abs(n || 0));
  if (r < 1000) return `${r} €`;
  return `${(Math.round(r / 100) / 10).toLocaleString('it-IT', { maximumFractionDigits: 1 })} k€`;
};

/**
 * Grouped income/expense bars over time.
 * series: [{ label, income, expense }]
 */
export function bars(series, { width = 640, height = 200, avgExpense = null, labelMax = true } = {}) {
  // più spazio in alto: serve per il valore sopra la barra più alta
  const pad = { top: labelMax ? 24 : 12, right: 8, bottom: 26, left: 8 };
  const iw = width - pad.left - pad.right;
  const ih = height - pad.top - pad.bottom;
  const max = Math.max(1, ...series.map((d) => Math.max(d.income, d.expense)));
  const n = series.length || 1;
  const slot = iw / n;
  // Con pochi periodi (fino a 12) ogni barra porta la sua cifra, in k€; con molti (30 giorni) solo il picco delle uscite.
  const labelAll = labelMax && n <= 12;
  const barW = labelAll ? Math.min(16, slot * 0.26) : Math.min(14, slot * 0.32);
  const gap = labelAll ? 20 : 3;
  const maxExpenseIdx = labelMax && !labelAll ? series.reduce((best, d, i) => (d.expense > (series[best]?.expense ?? 0) ? i : best), -1) : -1;
  const valueText = (cx, h, v, color) =>
    v > 0
      ? `<text x="${cx}" y="${Math.max(10, pad.top + ih - h - 5)}" text-anchor="middle" fill="${color}" font-size="9.5" font-weight="600">${fmtK(v)}</text>`
      : '';

  const cols = series
    .map((d, i) => {
      const x = pad.left + i * slot + slot / 2;
      const ih1 = (d.income / max) * ih;
      const eh1 = (d.expense / max) * ih;
      const showLabel = n <= 12 || i % Math.ceil(n / 12) === 0;
      const valueLabel = labelAll
        ? valueText(x - gap / 2 - barW / 2, ih1, d.income, 'var(--income)') + valueText(x + gap / 2 + barW / 2, eh1, d.expense, 'var(--expense)')
        : i === maxExpenseIdx
          ? valueText(x + gap / 2 + barW / 2, eh1, d.expense, 'var(--expense)')
          : '';
      const net = (d.income || 0) - (d.expense || 0);
      const netFmt = (net >= 0 ? '+' : '') + fmtEur(net);
      const isClickable = !!d.month;
      const titleText = `${escapeHtml(d.label)}: entrate ${fmtEur(d.income)} · uscite ${fmtEur(d.expense)} · saldo ${netFmt}${isClickable ? ' (clicca per andare al mese)' : ''}`;
      return `
        <g class="bar-col" ${d.month ? `data-month="${d.month}" style="cursor:pointer;"` : ''}>
          <title>${titleText}</title>
          ${valueLabel}
          <rect x="${x - barW - gap / 2}" y="${pad.top + ih - ih1}" width="${barW}" height="${Math.max(0, ih1)}"
                rx="4" fill="var(--income)"></rect>
          <rect x="${x + gap / 2}" y="${pad.top + ih - eh1}" width="${barW}" height="${Math.max(0, eh1)}"
                rx="4" fill="var(--expense)"></rect>
          ${
            showLabel
              ? `<text x="${x}" y="${height - 8}" text-anchor="middle" fill="var(--ink-faint)" font-size="9.5">${escapeHtml(
                  d.label
                )}</text>`
              : ''
          }
        </g>`;
    })
    .join('');

  // Linea tratteggiata della media delle uscite: a colpo d'occhio quali barre stanno sopra o sotto.
  let avgLine = '';
  if (avgExpense != null && avgExpense > 0 && avgExpense <= max) {
    const y = pad.top + ih - (avgExpense / max) * ih;
    avgLine = `
      <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="var(--expense)"
            stroke-width="1" stroke-dasharray="4 4" opacity="0.55"><title>Media uscite ${fmtEur(avgExpense)}</title></line>`;
  }

  return `
    <svg class="bars" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet"
         role="img" aria-label="Andamento entrate e uscite">
      <line x1="${pad.left}" y1="${pad.top + ih}" x2="${width - pad.right}" y2="${pad.top + ih}"
            stroke="var(--line)" stroke-width="1" />
      ${avgLine}
      ${cols}
    </svg>`;
}

// Rettangolo con soli angoli superiori arrotondati.
const topRounded = (x, y, w, h, r0) => {
  if (h <= 0) return '';
  const r = Math.max(0, Math.min(r0, w / 2, h));
  return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
};

/**
 * Entrate e uscite per mese, una «colonna» per mese ben separata dalle altre.
 * series: [{ label, name?, income, expense, month? }] (dal più vecchio al più recente).
 * Le cifre stanno dentro le barre quando c'è spazio (di solito fino a 6 mesi), altrimenti sopra.
 */
export function monthBars(series, { width = 380, height = 260, avg = null } = {}) {
  const n = series.length || 1;
  const withNet = n <= 6;
  const pad = { top: n > 6 ? 42 : 30, right: 2, bottom: withNet ? 50 : 32, left: 2 };
  const iw = width - pad.left - pad.right;
  const ih = height - pad.top - pad.bottom;
  const slot = iw / n;
  const inset = n <= 6 ? 4 : 2;
  const band = slot - inset * 2;
  const barW = Math.min(56, band * 0.36);
  const gapB = n <= 6 ? 4 : 2;
  const max = Math.max(1, ...series.map((d) => Math.max(d.income, d.expense)));
  const inside = barW >= 30; // le cifre dentro le barre
  const full = barW >= 42; // …in euro interi; altrimenti in k€
  const vertical = !inside && n > 6; // sopra le barre ruotate se non c'è spazio in larghezza

  const label = (cx, y, h, v, color) => {
    if (!(v > 0)) return '';
    const txt = full ? fmtEur0(v) : fmtK(v);
    if (inside && h >= 24) {
      return `<text x="${cx}" y="${y + 16}" text-anchor="middle" fill="#fff" font-size="${full ? 11 : 10}" font-weight="600">${txt}</text>`;
    }
    if (vertical) {
      return `<text transform="translate(${cx + 3},${y - 5}) rotate(-90)" text-anchor="start" fill="${color}" font-size="9.5" font-weight="600">${fmtK(v)}</text>`;
    }
    return `<text x="${cx}" y="${Math.max(10, y - 5)}" text-anchor="middle" fill="${color}" font-size="${inside ? 10 : 9.5}" font-weight="600">${inside ? txt : fmtK(v)}</text>`;
  };

  const cols = series
    .map((d, i) => {
      const bx = pad.left + i * slot + inset;
      const cx = bx + band / 2;
      const base = pad.top + ih;
      const ih1 = (d.income / max) * ih;
      const eh1 = (d.expense / max) * ih;
      const x1 = cx - gapB / 2 - barW;
      const x2 = cx + gapB / 2;
      const net = (d.income || 0) - (d.expense || 0);
      const netFmt = (net >= 0 ? '+' : '') + fmtEur(net);
      const empty = !(d.income > 0 || d.expense > 0);
      const isLast = i === n - 1;
      const name = n <= 3 ? d.name || d.label : d.label;
      const title = `${escapeHtml(d.name || d.label)}: entrate ${fmtEur(d.income)} · uscite ${fmtEur(d.expense)} · saldo ${netFmt}${d.month ? ' (clicca per aprire il mese)' : ''}`;
      return `
        <g class="bar-col" ${d.month ? `data-month="${d.month}" style="cursor:pointer;"` : ''}>
          <title>${title}</title>
          <rect class="band${isLast ? ' now' : ''}" x="${bx}" y="${pad.top - 14}" width="${band}" height="${height - pad.top + 8}" rx="10"></rect>
          ${empty ? '' : `<path d="${topRounded(x1, base - ih1, barW, ih1, 6)}" fill="var(--income)"></path><path d="${topRounded(x2, base - eh1, barW, eh1, 6)}" fill="var(--expense)"></path>`}
          ${empty ? (n > 6 ? '' : `<text x="${cx}" y="${pad.top + ih / 2}" text-anchor="middle" fill="var(--ink-faint)" font-size="10">nessun movimento</text>`) : label(x1 + barW / 2, base - ih1, ih1, d.income, 'var(--income)') + label(x2 + barW / 2, base - eh1, eh1, d.expense, 'var(--expense)')}
          <text x="${cx}" y="${height - (withNet ? 24 : 10)}" text-anchor="middle" fill="var(--ink)" font-size="${n <= 3 ? 12.5 : 11.5}" font-weight="600">${escapeHtml(name)}</text>
          ${withNet && !empty ? `<text x="${cx}" y="${height - 9}" text-anchor="middle" fill="${net >= 0 ? 'var(--income)' : 'var(--expense)'}" font-size="10.5" font-weight="500">${net >= 0 ? '+' : '−'}${fmtEur0(Math.abs(net))}</text>` : ''}
        </g>`;
    })
    .join('');

  let avgLine = '';
  if (avg != null && avg > 0 && avg <= max) {
    const y = pad.top + ih - (avg / max) * ih;
    avgLine = `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="var(--ink-faint)" stroke-width="1" stroke-dasharray="4 4" opacity="0.8"><title>Media uscite ${fmtEur(avg)}</title></line>`;
  }

  return `
    <svg class="bars month-bars" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet"
         role="img" aria-label="Andamento mensile di entrate e uscite">
      ${cols}
      ${avgLine}
    </svg>`;
}

/**
 * Budget bars: planned (outline) vs actual (filled) per month.
 * series: [{ label, planned, actual }]
 */
export function budgetBars(series, { width = 660, height = 210 } = {}) {
  const pad = { top: 12, right: 8, bottom: 26, left: 8 };
  const iw = width - pad.left - pad.right;
  const ih = height - pad.top - pad.bottom;
  const max = Math.max(1, ...series.map((d) => Math.max(d.planned, d.actual)));
  const n = series.length || 1;
  const slot = iw / n;
  const barW = Math.min(16, slot * 0.34);
  const gap = 3;

  const cols = series
    .map((d, i) => {
      const x = pad.left + i * slot + slot / 2;
      const ph = (d.planned / max) * ih;
      const ah = (d.actual / max) * ih;
      const over = d.actual > d.planned + 0.005;
      return `
        <g>
          <rect x="${x - barW - gap / 2}" y="${pad.top + ih - ph}" width="${barW}" height="${Math.max(0, ph)}"
                rx="3" fill="none" stroke="var(--brand)" stroke-width="1.5" opacity="0.8">
            <title>${escapeHtml(d.label)}: previsto ${fmtEur(d.planned)}</title></rect>
          <rect x="${x + gap / 2}" y="${pad.top + ih - ah}" width="${barW}" height="${Math.max(0, ah)}"
                rx="3" fill="${over ? 'var(--expense)' : 'var(--accent)'}">
            <title>${escapeHtml(d.label)}: speso ${fmtEur(d.actual)}</title></rect>
          <text x="${x}" y="${height - 8}" text-anchor="middle" fill="var(--ink-faint)" font-size="9.5">${escapeHtml(
            d.label
          )}</text>
        </g>`;
    })
    .join('');

  return `
    <svg class="bars" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet"
         role="img" aria-label="Previsto contro speso, per mese">
      <line x1="${pad.left}" y1="${pad.top + ih}" x2="${width - pad.right}" y2="${pad.top + ih}"
            stroke="var(--line)" stroke-width="1" />
      ${cols}
    </svg>`;
}

/** Tiny sparkline for stat cards. values: number[] */
export function spark(values, { width = 120, height = 42, color = 'var(--brand)' } = {}) {
  if (!values.length) return '';
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const step = width / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => `${i * step},${height - ((v - min) / span) * (height - 4) - 2}`);
  return `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
      <polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2"
                stroke-linecap="round" stroke-linejoin="round" opacity="0.85" />
    </svg>`;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export { fmtEur, fmtEur0 };
