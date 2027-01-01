import { api } from './api.js';
import { donut, bars, monthBars, budgetBars, spark, fmtEur, fmtEur0, escapeHtml } from './charts.js';
import { icons, logoMark } from './icons.js';
import { initPayments } from './payments.js';

const root = document.getElementById('app');
const state = {
  user: null,
  view: 'dashboard',
  anchor: today(),
  period: 'month',
  scope: '',
  dashUI: localStorage.getItem('soldi_dash_ui') || 'g-flash',
  forecastYear: new Date().getUTCFullYear(),
  forecastIncludeRec: true,
};

const MONTHS_SHORT = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
const MONTHS_LONG = [
  'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno',
  'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre',
];

// scope: '' = tutti, 'personal' = personali, 'home' = casa
const SCOPES = {
  personal: { label: 'Personale', short: 'Pers.', icon: () => icons.person },
  home: { label: 'Casa', short: 'Casa', icon: () => icons.home },
};
const ACCOUNT_KINDS = {
  bank: 'Conto corrente',
  cash: 'Contanti',
  card: 'Carta',
  savings: 'Risparmio',
  other: 'Altro',
};

/* ------------------------------------------------------------------ utils */
function today() {
  return new Date().toISOString().slice(0, 10);
}
function parseISO(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function toISO(dt) {
  return dt.toISOString().slice(0, 10);
}
function addDays(s, n) {
  const dt = parseISO(s);
  dt.setUTCDate(dt.getUTCDate() + n);
  return toISO(dt);
}
function startOfWeek(s) {
  const dt = parseISO(s);
  const dow = (dt.getUTCDay() + 6) % 7; // Monday = 0
  dt.setUTCDate(dt.getUTCDate() - dow);
  return toISO(dt);
}
function startOfMonth(s) {
  const dt = parseISO(s);
  return toISO(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1)));
}
function endOfMonth(s) {
  const dt = parseISO(s);
  return toISO(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)));
}
const dtfDay = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const dtfMonth = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' });
const dtfShort = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: 'short' });

function periodRange(period, anchor) {
  if (period === 'day') return { from: anchor, to: anchor };
  if (period === 'week') {
    const from = startOfWeek(anchor);
    return { from, to: addDays(from, 6) };
  }
  return { from: startOfMonth(anchor), to: endOfMonth(anchor) };
}
function periodLabel(period, anchor) {
  const { from, to } = periodRange(period, anchor);
  if (period === 'day') return capitalize(dtfDay.format(parseISO(anchor)));
  if (period === 'week') return `${dtfShort.format(parseISO(from))} – ${dtfShort.format(parseISO(to))}`;
  return capitalize(dtfMonth.format(parseISO(anchor)));
}
function shiftPeriod(period, anchor, dir) {
  if (period === 'day') return addDays(anchor, dir);
  if (period === 'week') return addDays(anchor, dir * 7);
  const dt = parseISO(anchor);
  return toISO(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + dir, 1)));
}
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * @param {string} msg
 * @param {string|{kind?:string, action?:{label:string, onClick:Function}, duration?:number}} [opts]
 *   a bare string is treated as `kind` (back-compat: 'error').
 */
function toast(msg, opts = {}) {
  if (typeof opts === 'string') opts = { kind: opts };
  const el = document.getElementById('toast');
  const hide = () => {
    el.className = 'toast';
  };
  el.textContent = msg;
  if (opts.action) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = opts.action.label;
    btn.addEventListener('click', () => {
      clearTimeout(toast._t);
      hide();
      opts.action.onClick();
    });
    el.appendChild(btn);
  }
  el.className = `toast show ${opts.kind === 'error' ? 'error' : ''}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(hide, opts.duration || (opts.action ? 6000 : 3000));
}

function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

async function doLogout() {
  try {
    await api.logout();
  } catch {
    /* clear the client session anyway */
  }
  state.user = null;
  state.duePrompted = false;
  state.fisseTab = undefined;
  location.hash = '';
  renderAuth();
}

/* ------------------------------------------------------------------ boot */
async function boot() {
  try {
    const { user } = await api.me();
    state.user = user;
    renderShell();
  } catch {
    renderAuth();
  }
}

/* ------------------------------------------------------------------ auth */
async function renderAuth() {
  let registrationEnabled = true;
  try {
    ({ registrationEnabled } = await api.authConfig());
  } catch {
    /* keep default */
  }
  root.innerHTML = '';
  const view = h(`
    <div class="auth">
      <svg class="blob" width="520" height="520" viewBox="0 0 200 200" aria-hidden="true" style="top:-140px;left:-120px">
        <path fill="#6c8cff" d="M43 -61C55 -52 62 -37 66 -22C70 -6 70 11 63 24C56 37 42 46 27 54C11 62 -6 69 -21 65C-37 61 -50 46 -58 30C-66 13 -68 -6 -62 -22C-56 -38 -42 -50 -27 -59C-12 -68 4 -73 20 -71C35 -69 31 -70 43 -61Z" transform="translate(100 100)"/>
      </svg>
      <svg class="blob" width="420" height="420" viewBox="0 0 200 200" aria-hidden="true" style="bottom:-120px;right:-100px">
        <path fill="#12b886" d="M39 -56C50 -47 57 -33 62 -18C66 -3 68 14 61 27C55 40 41 47 26 55C11 62 -5 69 -20 65C-35 61 -48 45 -55 29C-63 12 -64 -7 -58 -23C-52 -39 -39 -51 -25 -59C-11 -67 5 -70 20 -68C34 -66 28 -65 39 -56Z" transform="translate(100 100)"/>
      </svg>
      <div class="auth-card">
        <div class="brand">${logoMark}<span>Soldi</span></div>
        <p class="tagline">Le tue spese ed entrate, in ordine.</p>
        <div class="auth-tabs" ${registrationEnabled ? '' : 'hidden'}>
          <button data-tab="login" class="active">Accedi</button>
          <button data-tab="register">Crea account</button>
        </div>
        <form id="auth-form"></form>
      </div>
    </div>
  `);
  root.appendChild(view);

  let tab = 'login';
  const form = view.querySelector('#auth-form');
  const renderForm = () => {
    form.innerHTML =
      (tab === 'register'
        ? `<div class="field"><label for="name">Nome</label><input id="name" name="displayName" autocomplete="name" placeholder="Come ti chiami" /></div>`
        : '') +
      `<div class="field">
         <label for="email">Email o nome utente</label>
         <input id="email" name="email" type="text" required autocomplete="username" placeholder="tu@esempio.it o mario" />
       </div>
       <div class="field">
         <label for="password">Password</label>
         <input id="password" name="password" type="password" required minlength="8"
                autocomplete="${tab === 'register' ? 'new-password' : 'current-password'}"
                placeholder="Almeno 8 caratteri" />
         <span class="error" id="auth-err"></span>
       </div>
       <button class="btn primary" type="submit" style="width:100%;justify-content:center">
         ${tab === 'register' ? 'Crea account' : 'Accedi'}
       </button>`;
  };
  renderForm();

  view.querySelectorAll('.auth-tabs button').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab;
      view.querySelectorAll('.auth-tabs button').forEach((x) => x.classList.toggle('active', x === b));
      renderForm();
    })
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const btn = form.querySelector('button[type=submit]');
    const err = form.querySelector('#auth-err');
    err.textContent = '';
    btn.disabled = true;
    try {
      const { user } =
        tab === 'register'
          ? await api.register({ email: fd.email, password: fd.password, displayName: fd.displayName })
          : await api.login(fd.email, fd.password);
      state.user = user;
      location.hash = '#/dashboard';
      renderShell();
      toast(`Ciao ${user.displayName || ''}!`.trim());
    } catch (ex) {
      err.textContent = ex.details?.[0]?.message || ex.message;
      btn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ pagamenti programmati */
const payments = initPayments({
  state, api, h, modal, toast, choiceModal, escapeHtml, fmtEur, icons, scopeBadge, catField, wireQuickCat, today, emptyState,
  txRow, bindTxRows, openTxModal,
  refreshView: () => renderView(),
  // Apre Spese fisse sulla scheda indicata ('ricorrenti' | 'pagare' | 'finanziamenti').
  goToFisse: (tab) => {
    state.fisseTab = tab;
    if (location.hash === '#/fisse') renderView();
    else location.hash = '#/fisse';
  },
});

// Movimenti e piani cambiano le rate da segnalare: badge e scadenze si riallineano da soli.
api.onMutate = () => payments.refreshDue();

/* ------------------------------------------------------------------ shell */
const NAV = [
  { id: 'dashboard', label: 'Dashboard', short: 'Home', icon: icons.dashboard },
  { id: 'movimenti', label: 'Movimenti', short: 'Movim.', icon: icons.list },
  { id: 'previsioni', label: 'Previsioni', short: 'Prev.', icon: icons.target },
  { id: 'risparmio', label: 'Risparmio', short: 'Rispar.', icon: icons.wallet },
  { id: 'fisse', label: 'Spese fisse', short: 'Fisse', icon: icons.repeat },
  { id: 'impostazioni', label: 'Impostazioni', short: 'Impost.', icon: icons.settings },
];

// Reachable from Impostazioni → Configurazione, not from the main nav — keeps
// the mobile tab bar to the screens used day-to-day.
const SETTINGS_LINKS = [
  { id: 'categorie', label: 'Categorie', desc: 'Colore, tipo e ambito delle voci', icon: icons.tag },
  { id: 'conti', label: 'Conti', desc: 'Contanti, conto corrente, carta…', icon: icons.bank },
  { id: 'guida', label: 'Guida', desc: 'Come usare l’app, passo per passo', icon: icons.book },
];
const SETTINGS_GROUP = ['impostazioni', ...SETTINGS_LINKS.map((s) => s.id)];

function currentView() {
  const hash = location.hash.replace('#/', '') || 'dashboard';
  const known = [...NAV, ...SETTINGS_LINKS].some((n) => n.id === hash);
  return known ? hash : 'dashboard';
}

// "Impostazioni" also lights up for the screens nested under it (Categorie, Conti).
function isNavActive(id) {
  return id === state.view || (id === 'impostazioni' && SETTINGS_GROUP.includes(state.view));
}

function renderShell() {
  state.view = currentView();
  root.innerHTML = '';
  const isActive = isNavActive;
  const shell = h(`
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">${logoMark}<span>Soldi</span></div>
        ${NAV.map(
          (n) => `<a class="nav-link ${isActive(n.id) ? 'active' : ''}" href="#/${n.id}">${n.icon}<span>${n.label}</span></a>`
        ).join('')}
        <div class="nav-spacer"></div>
        <button class="nav-link" id="logout">${icons.logout}<span>Esci</span></button>
      </aside>
      <main class="main" id="main"></main>
      <nav class="tabbar">
        ${NAV.map(
          (n) => `<button data-view="${n.id}" class="${isActive(n.id) ? 'active' : ''}">${n.icon}<span>${n.short || n.label}</span></button>`
        ).join('')}
      </nav>
      <button class="fab" id="fab" aria-label="Aggiungi movimento">${icons.plus}</button>
    </div>
  `);
  root.appendChild(shell);

  shell.querySelector('#logout').addEventListener('click', doLogout);
  shell.querySelectorAll('.tabbar button').forEach((b) =>
    b.addEventListener('click', () => (location.hash = `#/${b.dataset.view}`))
  );
  shell.querySelector('#fab').addEventListener('click', () => openTxModal());

  renderView();
  // Badge sul menu e, una volta per sessione, pop-up con le rate scadute.
  payments.checkOnOpen();
  // Scorciatoie da tastiera: N = Nuovo movimento, T = Oggi, ← / → = Mese prec/succ
  if (!window._soldiKeyboardBound) {
    window._soldiKeyboardBound = true;
    window.addEventListener('keydown', (e) => {
      if (!state.user) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openTxModal();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        state.anchor = today();
        renderView();
      } else if (e.key === 'ArrowLeft' && state.view === 'dashboard') {
        const prevBtn = document.getElementById('prev');
        if (prevBtn) { e.preventDefault(); prevBtn.click(); }
      } else if (e.key === 'ArrowRight' && state.view === 'dashboard') {
        const nextBtn = document.getElementById('next');
        if (nextBtn) { e.preventDefault(); nextBtn.click(); }
      }
    });
  }
}

function renderView() {
  state.view = currentView();
  document.querySelectorAll('.nav-link').forEach((a) => {
    const id = a.getAttribute('href')?.replace('#/', '');
    if (id) a.classList.toggle('active', isNavActive(id));
  });
  document.querySelectorAll('.tabbar button').forEach((b) =>
    b.classList.toggle('active', isNavActive(b.dataset.view))
  );
  const main = document.getElementById('main');
  main.innerHTML = '<div class="boot"><div class="boot-mark"></div></div>';
  ({
    dashboard: viewDashboard,
    movimenti: viewMovimenti,
    previsioni: viewPrevisioni,
    risparmio: viewRisparmio,
    fisse: viewSpeseFisse,
    categorie: viewCategorie,
    conti: viewConti,
    guida: viewGuida,
    impostazioni: viewImpostazioni,
  }[state.view])(main);
}

/* ------------------------------------------------------------------ dashboard */
async function viewDashboard(main) {
  let data;
  try {
    const params = new URLSearchParams({ anchor: state.anchor });
    if (state.scope) params.set('scope', state.scope);
    data = await api.overview(params.toString());
  } catch (e) {
    main.innerHTML = `<div class="empty">Errore nel caricamento: ${escapeHtml(e.message)}</div>`;
    return;
  }
  await payments.refreshDue();

  const p = state.period;
  const block = p === 'day' ? data.day : p === 'week' ? data.week : data.month;
  const trend =
    p === 'month'
      ? data.monthlyTrend.map((m) => ({
          label: capitalize(dtfMonth.format(parseISO(m.month + '-01')).split(' ')[0]).slice(0, 3),
          name: capitalize(dtfMonth.format(parseISO(m.month + '-01')).split(' ')[0]),
          income: m.income,
          expense: m.expense,
          month: m.month,
        }))
      : data.dailyTrend.map((d) => ({
          label: dtfShort.format(parseISO(d.date)).replace('.', ''),
          income: d.income,
          expense: d.expense,
        }));

  const catTotal = data.expenseByCategory.reduce((s, c) => s + c.total, 0);
  const CAT_TOP = 6;
  const catShown = data.expenseByCategory.length > CAT_TOP + 1 ? data.expenseByCategory.slice(0, CAT_TOP) : data.expenseByCategory;
  const catRest = data.expenseByCategory.slice(catShown.length);
  const catRestTotal = catRest.reduce((s, c) => s + c.total, 0);

  const accTotal = (data.expenseByAccount || []).reduce((s, x) => s + (x.total > 0 ? x.total : 0), 0);
  // Su telefono il grafico si disegna più stretto, così le etichette restano leggibili.
  const narrow = window.matchMedia('(max-width: 640px)').matches;
  // Card: ultimi 3 mesi (il pop-up «Andamento» mostra 3, 6 o 12); con giorno/settimana restano i 30 giorni.
  const monthMode = p === 'month';
  const trendShown = monthMode ? trend.slice(-3) : trend;
  const trendPts = monthMode ? trendShown.filter((t) => t.income > 0 || t.expense > 0) : trendShown;
  const trendAvg = trendPts.length ? trendPts.reduce((s, t) => s + t.expense, 0) / trendPts.length : null;
  const trendHead = `
    <div class="card-head-flex${monthMode ? ' trend-head' : ''}" ${monthMode ? 'id="trend-head" role="button" tabindex="0" aria-label="Apri l\'andamento: 3, 6 o 12 mesi"' : ''}>
      <div>
        <h3>Andamento</h3>
        <p class="hint">${monthMode ? 'Ultimi 3 mesi' : 'Ultimi 30 giorni'} · <span style="color:var(--income)">entrate</span> / <span style="color:var(--expense)">uscite</span>${trendAvg > 0 ? ` · linea tratteggiata: media uscite ${fmtEur0(trendAvg)}` : ''}</p>
      </div>
      ${monthMode ? `<span class="trend-more">6 e 12 mesi${icons.chevronR}</span>` : ''}
    </div>`;
  const trendChart = monthMode
    ? trendRowsHtml(trendShown)
    : bars(trend, { avgExpense: trendAvg, ...(narrow ? { width: 340, height: 240 } : { width: 380, height: 230 }) });

  main.innerHTML = '';

  const isClassic = state.dashUI === 'classic';

  // Helper row formatters
  const catRowClassic = (c) =>
    `<div class="row"><span class="dot" style="background:${c.color}"></span>${escapeHtml(c.name)}${categoryDelta(c)}<span class="amt">${shareChip(c.total, catTotal)}${fmtEur(c.total)}</span></div>`;

  const catRowFlash = (c) =>
    `<button type="button" class="row row-btn cat-filter-btn" data-category-id="${c.categoryId || ''}" data-category-name="${escapeHtml(c.name)}" style="cursor:pointer;" title="Clicca per vedere i movimenti"><span class="dot" style="background:${c.color}"></span>${escapeHtml(c.name)}${categoryDelta(c)}<span class="amt">${shareChip(c.total, catTotal)}${fmtEur(c.total)}</span></button>`;

  // HTML template branching
  let bodyHtml = '';

  if (isClassic) {
    // ------------------------------------------------------------- CLASSIC DASHBOARD
    bodyHtml = `
    <div>
      <div class="page-head">
        <div>
          <h1>Ciao ${escapeHtml(state.user.displayName || '')} 👋</h1>
          <p>Il tuo quadro finanziario</p>
        </div>
        <div class="segment" id="period-seg">
          <button data-p="day" class="${p === 'day' ? 'active' : ''}">Giorno</button>
          <button data-p="week" class="${p === 'week' ? 'active' : ''}">Settimana</button>
          <button data-p="month" class="${p === 'month' ? 'active' : ''}">Mese</button>
        </div>
      </div>

      <div class="dash-controls">
        <div class="segment scope-seg" id="scope-seg">
          <button data-s="" class="${state.scope === '' ? 'active' : ''}">Tutti</button>
          <button data-s="personal" class="${state.scope === 'personal' ? 'active' : ''}">${icons.person}Personale</button>
          <button data-s="home" class="${state.scope === 'home' ? 'active' : ''}">${icons.home}Casa</button>
        </div>
        <div class="period-nav">
          <button class="icon-btn" id="prev" aria-label="Periodo precedente">${icons.chevronL}</button>
          <span class="range">${escapeHtml(periodLabel(p, state.anchor))}</span>
          <button class="icon-btn" id="next" aria-label="Periodo successivo">${icons.chevronR}</button>
          <button class="btn ghost" id="today-btn">Oggi</button>
        </div>
      </div>

      <div class="hero ${block.net >= 0 ? 'pos' : 'neg'}">
        <div class="hero-bg" aria-hidden="true">${icons.wave}</div>
        <span class="hero-label">Saldo ${p === 'day' ? 'del giorno' : p === 'week' ? 'della settimana' : 'del mese'}</span>
        <span class="hero-value">${fmtEur0(block.net)}</span>
        <div class="hero-chips">
          <span class="hero-chip up drill-chip" data-drill="income" role="button" tabindex="0" title="Vedi movimenti entrate" style="cursor:pointer">${icons.arrowUp}Entrate ${fmtEur0(block.income)}</span>
          <span class="hero-chip down drill-chip" data-drill="expense" role="button" tabindex="0" title="Vedi movimenti uscite" style="cursor:pointer">${icons.arrowDown}Uscite ${fmtEur0(block.expense)}</span>
        </div>
      </div>

      ${payments.dueCardHtml()}

      <div class="grid cols-2" style="margin-top:16px" id="kpi-grid">
        <div class="card stat income drill" data-drill="income" role="button" tabindex="0">
          <div class="stat-head"><span class="stat-ico">${icons.arrowUp}</span><span class="label">Entrate</span></div>
          <span class="value">${fmtEur0(block.income)}</span>
          ${statSplit(block, 'income')}
          <div class="spark">${spark(trend.map((t) => t.income), { color: 'var(--income)' })}</div>
        </div>
        <div class="card stat expense drill" data-drill="expense" role="button" tabindex="0">
          <div class="stat-head"><span class="stat-ico">${icons.arrowDown}</span><span class="label">Uscite</span></div>
          <span class="value">${fmtEur0(block.expense)}</span>
          ${statSplit(block, 'expense')}
          <div class="spark">${spark(trend.map((t) => t.expense), { color: 'var(--expense)' })}</div>
        </div>
      </div>

      <div class="grid cols-2" style="margin-top:16px">
        <div class="card card-pad chart-card">
          <h3>Spese per categoria</h3>
          <p class="hint">Mese di ${escapeHtml(capitalize(dtfMonth.format(parseISO(state.anchor))))} · ▲▼ vs media 3 mesi</p>
          <div class="donut-wrap">
            ${donut(data.expenseByCategory, { size: 168 })}
            <div class="legend">
              ${
                data.expenseByCategory.length
                  ? catShown.map(catRowClassic).join('') +
                    (catRest.length
                      ? `<button type="button" class="row row-btn" id="cat-others" aria-label="Dettaglio delle altre ${catRest.length} categorie">
                           <span class="dot" style="background:var(--ink-faint)"></span>Altre (${catRest.length})${icons.chevronR}
                           <span class="amt">${shareChip(catRestTotal, catTotal)}${fmtEur(catRestTotal)}</span>
                         </button>`
                      : '')
                  : '<span class="muted">Aggiungi una spesa per vedere la ripartizione.</span>'
              }
            </div>
          </div>
        </div>
        <div class="card card-pad chart-card">
          ${trendHead}
          ${insightTilesClassic(data.insights, data.month)}
          ${trendChart}
          ${fixedShareBlock(data.insights)}
        </div>
      </div>

      <div class="grid cols-2" style="margin-top:16px">
        <div class="card card-pad chart-card">
          <h3>Personale vs Casa</h3>
          <p class="hint">Uscite del mese</p>
          ${scopeSplitBlock(data.scopeSplit)}
        </div>
        <div class="card card-pad chart-card">
          <h3>Spese per conto</h3>
          <p class="hint">Mese di ${escapeHtml(capitalize(dtfMonth.format(parseISO(state.anchor))))}</p>
          <div class="legend">
            ${
              (data.expenseByAccount || []).filter((x) => x.total > 0).length
                ? data.expenseByAccount
                    .filter((x) => x.total > 0)
                    .map(
                      (x) =>
                        `<div class="row"><span class="dot" style="background:${x.color}"></span>${escapeHtml(
                          x.name
                        )}<span class="amt">${shareChip(x.total, accTotal)}${fmtEur(x.total)}</span></div>`
                    )
                    .join('')
                : '<span class="muted">Assegna un conto ai movimenti per vedere questa ripartizione.</span>'
            }
          </div>
        </div>
      </div>

      <h2 class="section-title">Movimenti recenti</h2>
      <div class="card" id="recent"></div>
    </div>`;
  } else {
    // ------------------------------------------------------------- G-FLASH DASHBOARD
    bodyHtml = `
    <div>
      <div class="page-head">
        <div>
          <h1>Ciao ${escapeHtml(state.user.displayName || '')} 👋</h1>
          <p>Il tuo quadro finanziario · <span class="badge-pill" style="font-weight:700;color:var(--brand)">⚡ G-Flash</span></p>
        </div>
        <div class="segment" id="period-seg">
          <button data-p="day" class="${p === 'day' ? 'active' : ''}">Giorno</button>
          <button data-p="week" class="${p === 'week' ? 'active' : ''}">Settimana</button>
          <button data-p="month" class="${p === 'month' ? 'active' : ''}">Mese</button>
        </div>
      </div>

      <div class="dash-controls">
        <div class="segment scope-seg" id="scope-seg">
          <button data-s="" class="${state.scope === '' ? 'active' : ''}">Tutti</button>
          <button data-s="personal" class="${state.scope === 'personal' ? 'active' : ''}">${icons.person}Personale</button>
          <button data-s="home" class="${state.scope === 'home' ? 'active' : ''}">${icons.home}Casa</button>
        </div>
        <div class="period-nav">
          <button class="icon-btn" id="prev" aria-label="Periodo precedente">${icons.chevronL}</button>
          <span class="range">${escapeHtml(periodLabel(p, state.anchor))}</span>
          <button class="icon-btn" id="next" aria-label="Periodo successivo">${icons.chevronR}</button>
          <button class="btn ghost" id="today-btn">Oggi</button>
        </div>
      </div>

      <div class="hero ${block.net >= 0 ? 'pos' : 'neg'}">
        <div class="hero-bg" aria-hidden="true">${icons.wave}</div>
        <div class="hero-head-row">
          <span class="hero-tag">⚡ Saldo ${p === 'day' ? 'del giorno' : p === 'week' ? 'della settimana' : 'del mese'}</span>
          <button type="button" class="hero-action-btn" id="hero-quick-add">${icons.plus} <span>Nuovo</span></button>
        </div>
        <div class="hero-main-row">
          <span class="hero-value">${fmtEur0(block.net)}</span>
        </div>
        <div class="hero-chips">
          <span class="hero-chip up drill-chip" data-drill="income" role="button" tabindex="0" title="Vedi movimenti entrate">${icons.arrowUp}Entrate: <strong>${fmtEur0(block.income)}</strong></span>
          <span class="hero-chip down drill-chip" data-drill="expense" role="button" tabindex="0" title="Vedi movimenti uscite">${icons.arrowDown}Uscite: <strong>${fmtEur0(block.expense)}</strong></span>
          ${block.income > 0 ? `<span class="hero-chip neutral" title="Rapporto entrate/uscite">${icons.trend} Risparmio: <strong>${Math.round((block.net / block.income) * 100)}%</strong></span>` : ''}
        </div>
      </div>

      ${payments.dueCardHtml()}

      ${insightTilesFlash(data.insights, data.month)}

      <div class="grid cols-2" style="margin-top:16px">
        <div class="card card-pad chart-card">
          <div class="card-head-flex">
            <div>
              <h3>Spese per categoria</h3>
              <p class="hint">Mese di ${escapeHtml(capitalize(dtfMonth.format(parseISO(state.anchor))))} · ▲▼ vs media 3 mesi</p>
            </div>
            <span class="badge-pill">${data.expenseByCategory.length} categorie</span>
          </div>
          <div class="donut-wrap">
            ${donut(data.expenseByCategory, { size: 180 })}
            <div class="legend">
              ${
                data.expenseByCategory.length
                  ? catShown.map(catRowFlash).join('') +
                    (catRest.length
                      ? `<button type="button" class="row row-btn" id="cat-others" aria-label="Dettaglio delle altre ${catRest.length} categorie">
                           <span class="dot" style="background:var(--ink-faint)"></span>Altre (${catRest.length})${icons.chevronR}
                           <span class="amt">${shareChip(catRestTotal, catTotal)}${fmtEur(catRestTotal)}</span>
                         </button>`
                      : '')
                  : '<span class="muted">Aggiungi una spesa per vedere la ripartizione.</span>'
              }
            </div>
          </div>
        </div>

        <div class="card card-pad chart-card">
          ${trendHead}
          ${trendChart}
        </div>
      </div>

      <div class="grid cols-2" style="margin-top:16px">
        <div class="card card-pad chart-card">
          <h3>Personale vs Casa</h3>
          <p class="hint">Uscite del mese</p>
          ${scopeSplitBlock(data.scopeSplit)}
        </div>
        <div class="card card-pad chart-card">
          <h3>Spese per conto</h3>
          <p class="hint">Mese di ${escapeHtml(capitalize(dtfMonth.format(parseISO(state.anchor))))}</p>
          <div class="legend">
            ${
              (data.expenseByAccount || []).filter((x) => x.total > 0).length
                ? data.expenseByAccount
                    .filter((x) => x.total > 0)
                    .map(
                      (x) =>
                        `<button type="button" class="row row-btn acc-filter-btn" data-account-id="${x.accountId || ''}" data-account-name="${escapeHtml(x.name)}" style="cursor:pointer;" title="Clicca per vedere i movimenti"><span class="dot" style="background:${x.color}"></span>${escapeHtml(x.name)}<span class="amt">${shareChip(x.total, accTotal)}${fmtEur(x.total)}</span></button>`
                    )
                    .join('')
                : '<span class="muted">Assegna un conto ai movimenti per vedere questa ripartizione.</span>'
            }
          </div>
        </div>
      </div>

      <h2 class="section-title">Movimenti recenti</h2>
      <div class="card" id="recent"></div>
    </div>`;
  }

  main.appendChild(h(bodyHtml));

  // Common navigation listeners
  main.querySelector('#scope-seg')?.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.scope = b.dataset.s;
    viewDashboard(main);
  });
  main.querySelector('#period-seg')?.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.period = b.dataset.p;
    viewDashboard(main);
  });
  main.querySelector('#prev')?.addEventListener('click', () => {
    state.anchor = shiftPeriod(state.period, state.anchor, -1);
    viewDashboard(main);
  });
  main.querySelector('#next')?.addEventListener('click', () => {
    state.anchor = shiftPeriod(state.period, state.anchor, 1);
    viewDashboard(main);
  });
  main.querySelector('#today-btn')?.addEventListener('click', () => {
    state.anchor = today();
    viewDashboard(main);
  });

  // Classic KPI grid listeners (if present)
  const kpiGrid = main.querySelector('#kpi-grid');
  if (kpiGrid) {
    kpiGrid.addEventListener('click', (e) => {
      const card = e.target.closest('[data-drill]');
      if (card) openPeriodTxModal(card.dataset.drill, () => viewDashboard(main));
    });
    kpiGrid.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('[data-drill]');
      if (card) {
        e.preventDefault();
        openPeriodTxModal(card.dataset.drill, () => viewDashboard(main));
      }
    });
  }

  // Movimento Flash / Nuovo movimento button (Direct + Delegated)
  const quickAddBtn = main.querySelector('#hero-quick-add');
  if (quickAddBtn) {
    quickAddBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openTxModal(null, () => viewDashboard(main));
    });
  }

  // Pillole entrate / uscite
  main.querySelectorAll('.drill-chip').forEach((chip) => {
    chip.addEventListener('click', (e) => {
      e.preventDefault();
      openPeriodTxModal(chip.dataset.drill, () => viewDashboard(main));
    });
    chip.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPeriodTxModal(chip.dataset.drill, () => viewDashboard(main));
      }
    });
  });

  // Barre andamento cliccabili per mese
  main.querySelectorAll('.bars .bar-col[data-month]').forEach((col) => {
    col.addEventListener('click', (e) => {
      e.preventDefault();
      state.anchor = col.dataset.month + '-01';
      state.period = 'month';
      viewDashboard(main);
    });
  });

  // Ciambella cliccabile per categoria
  main.querySelectorAll('.donut-arc[data-category-id]').forEach((arc) => {
    arc.addEventListener('click', (e) => {
      e.preventDefault();
      const catId = arc.dataset.categoryId;
      const catName = arc.dataset.categoryName;
      if (catId) openCategoryTxModal(catId, catName, () => viewDashboard(main));
    });
  });

  // Categorie in legenda cliccabili
  main.querySelectorAll('.cat-filter-btn[data-category-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const catId = btn.dataset.categoryId;
      const catName = btn.dataset.categoryName;
      if (catId) openCategoryTxModal(catId, catName, () => viewDashboard(main));
    });
  });

  // Conti cliccabili
  main.querySelectorAll('.acc-filter-btn[data-account-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const accId = btn.dataset.accountId;
      const accName = btn.dataset.accountName;
      if (accId) openAccountTxModal(accId, accName, () => viewDashboard(main));
    });
  });

  payments.bindDueCard(main, () => viewDashboard(main));

  // Andamento: un clic sulla barra apre quel mese; un clic sull'intestazione apre il pop-up 3 / 6 / 12 mesi.
  const goMonth = (month) => {
    state.anchor = month + '-01';
    state.period = 'month';
    viewDashboard(main);
  };
  main.querySelectorAll('.bar-col[data-month]').forEach((col) => col.addEventListener('click', () => goMonth(col.dataset.month)));
  const openTrend = () => openTrendModal(trend, goMonth);
  main.querySelectorAll('.trend-row[data-month]').forEach((row) =>
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        goMonth(row.dataset.month);
      }
    })
  );
  const trendHeadEl = main.querySelector('#trend-head');
  trendHeadEl?.addEventListener('click', openTrend);
  trendHeadEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openTrend();
    }
  });

  main.querySelector('#cat-others')?.addEventListener('click', () => {
    const { close } = modal(`
      <h2>Altre categorie</h2>
      <p class="muted" style="margin:-8px 0 14px">${escapeHtml(capitalize(dtfMonth.format(parseISO(state.anchor))))} · ${catRest.length} categorie · <strong>${fmtEur(catRestTotal)}</strong> (${shareChip(catRestTotal, catTotal).replace(/<[^>]+>/g, '')} delle uscite)</p>
      <div class="legend others-list">${catRest.map(isClassic ? catRowClassic : catRowFlash).join('')}</div>
      <div class="modal-actions"><button type="button" class="btn ghost" id="others-close">Chiudi</button></div>`);
    document.getElementById('others-close').addEventListener('click', close);
  });

  const { from, to } = periodRange(p, state.anchor);
  const recentQs = new URLSearchParams({ from, to, limit: '8' });
  if (state.scope) recentQs.set('scope', state.scope);
  const { transactions } = await api.transactions(recentQs.toString());
  const recent = main.querySelector('#recent');
  recent.innerHTML =
    transactions.length === 0
      ? emptyState('Nessun movimento in questo periodo.')
      : transactions.map(txRow).join('');
  bindTxRows(recent, () => viewDashboard(main));
}

/**
 * Card «Andamento» (ultimi 3 mesi): una riga per mese con due barre sottili (entrate, uscite),
 * la cifra in coda alla barra e il saldo a destra. Le cifre non vengono mai tagliate.
 */
function trendRowsHtml(series) {
  const max = Math.max(1, ...series.map((d) => Math.max(d.income, d.expense)));
  const cur = today().slice(0, 7);
  const w = (v) => (v > 0 ? Math.max(1.5, (v / max) * 62) : 0);
  const rows = series
    .map((d) => {
      const net = d.income - d.expense;
      const empty = !(d.income > 0 || d.expense > 0);
      return `
        <div class="trend-row bar-col" data-month="${d.month}" role="button" tabindex="0" title="Apri ${escapeHtml(d.name)}">
          <div class="tr-name">${escapeHtml(d.name)}${d.month === cur ? '<small>in corso</small>' : ''}</div>
          <div class="tr-bars">${
            empty
              ? '<span class="tr-empty">nessun movimento</span>'
              : `<div class="tr-bar"><span class="b in" style="width:${w(d.income)}%"></span><em>${fmtEur0(d.income)}</em></div>
                 <div class="tr-bar"><span class="b out" style="width:${w(d.expense)}%"></span><em>${fmtEur0(d.expense)}</em></div>`
          }</div>
          <div class="tr-net ${empty ? '' : net >= 0 ? 'pos' : 'neg'}">${empty ? '—' : (net >= 0 ? '+' : '−') + fmtEur0(Math.abs(net))}</div>
        </div>`;
    })
    .join('');
  return `<div class="trend-rows" role="list" aria-label="Entrate e uscite degli ultimi mesi">${rows}</div>`;
}

/**
 * Pop-up «Andamento»: entrate e uscite degli ultimi 3, 6 o 12 mesi (default 6).
 * `full` = serie mensile dal più vecchio al più recente; `onMonth(YYYY-MM)` apre quel mese nella dashboard.
 */
function openTrendModal(full, onMonth) {
  let months = Math.min(6, full.length);
  const { bd, close } = modal(`
    <div class="trend-modal-head">
      <h2>Andamento</h2>
      <div class="segment" id="trend-seg">
        ${[3, 6, 12].map((n) => `<button type="button" data-n="${n}">${n} mesi</button>`).join('')}
      </div>
    </div>
    <div id="trend-body"></div>
    <div class="modal-actions"><button type="button" class="btn ghost" id="trend-close">Chiudi</button></div>`);
  bd.querySelector('.modal').style.width = 'min(720px, 100%)';
  const narrow = window.matchMedia('(max-width: 640px)').matches;

  const draw = () => {
    const series = full.slice(-months);
    const pts = series.filter((t) => t.income > 0 || t.expense > 0);
    const avg = pts.length ? pts.reduce((a, t) => a + t.expense, 0) / pts.length : null;
    const inc = series.reduce((a, t) => a + t.income, 0);
    const exp = series.reduce((a, t) => a + t.expense, 0);
    const from = capitalize(dtfMonth.format(parseISO(series[0].month + '-01')));
    const to = capitalize(dtfMonth.format(parseISO(series[series.length - 1].month + '-01')));
    bd.querySelectorAll('#trend-seg button').forEach((b) => b.classList.toggle('active', Number(b.dataset.n) === months));
    bd.querySelector('#trend-body').innerHTML = `
      <p class="muted" style="margin:-6px 0 12px;font-size:0.86rem">${escapeHtml(from)} – ${escapeHtml(to)}${avg > 0 ? ` · linea tratteggiata: media uscite ${fmtEur0(avg)}` : ''}</p>
      <div class="trend-totals">
        <div><span>Entrate</span><strong style="color:var(--income)">${fmtEur(inc)}</strong></div>
        <div><span>Uscite</span><strong style="color:var(--expense)">${fmtEur(exp)}</strong></div>
        <div><span>Saldo</span><strong>${fmtEur(inc - exp)}</strong></div>
      </div>
      ${monthBars(series, { avg, ...(narrow ? { width: 340, height: 270 } : { width: 680, height: 320 }) })}`;
    bd.querySelectorAll('.bar-col[data-month]').forEach((col) =>
      col.addEventListener('click', () => {
        close();
        onMonth(col.dataset.month);
      })
    );
  };
  bd.querySelector('#trend-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-n]');
    if (!b) return;
    months = Math.min(Number(b.dataset.n), full.length);
    draw();
  });
  bd.querySelector('#trend-close').addEventListener('click', close);
  draw();
}

async function openCategoryTxModal(categoryId, categoryName, onClose) {
  const { from, to } = periodRange(state.period, state.anchor);
  const qs = new URLSearchParams({ from, to, type: 'expense', categoryId: String(categoryId), limit: '300' });
  if (state.scope) qs.set('scope', state.scope);
  const heading = `${categoryName || 'Spese'} · ${periodLabel(state.period, state.anchor)}`;
  let changed = false;
  const { bd, close } = modal(
    `
    <h2>${escapeHtml(heading)}</h2>
    <div id="cat-body"><div class="boot"><div class="boot-mark"></div></div></div>
    <div class="modal-actions"><button type="button" class="btn ghost" id="cat-close">Chiudi</button></div>
  `,
    () => { if (changed) onClose?.(); }
  );
  bd.querySelector('#cat-close').addEventListener('click', close);
  const body = bd.querySelector('#cat-body');
  try {
    const { transactions } = await api.transactions(qs.toString());
    if (transactions.length === 0) {
      body.innerHTML = emptyState('Nessun movimento in questo periodo per questa categoria.');
      return;
    }
    const total = transactions.reduce((s, t) => s + t.amount, 0);
    body.innerHTML =
      `<div class="kv" style="margin-bottom:12px"><span>Totale ${escapeHtml(categoryName)}</span><span class="mono" style="font-weight:800;color:var(--expense)">${fmtEur(total)}</span></div>` +
      transactions.map(txRow).join('');
    bindTxRows(body, () => {
      changed = true;
      onClose?.();
    });
  } catch (err) {
    body.innerHTML = `<div class="empty">Errore: ${escapeHtml(err.message)}</div>`;
  }
}

async function openAccountTxModal(accountId, accountName, onClose) {
  const { from, to } = periodRange(state.period, state.anchor);
  const qs = new URLSearchParams({ from, to, accountId: String(accountId), limit: '300' });
  if (state.scope) qs.set('scope', state.scope);
  const heading = `${accountName || 'Conto'} · ${periodLabel(state.period, state.anchor)}`;
  let changed = false;
  const { bd, close } = modal(
    `
    <h2>${escapeHtml(heading)}</h2>
    <div id="acc-body"><div class="boot"><div class="boot-mark"></div></div></div>
    <div class="modal-actions"><button type="button" class="btn ghost" id="acc-close">Chiudi</button></div>
  `,
    () => { if (changed) onClose?.(); }
  );
  bd.querySelector('#acc-close').addEventListener('click', close);
  const body = bd.querySelector('#acc-body');
  try {
    const { transactions } = await api.transactions(qs.toString());
    if (transactions.length === 0) {
      body.innerHTML = emptyState('Nessun movimento in questo periodo per questo conto.');
      return;
    }
    const total = transactions.reduce((s, t) => s + (t.type === 'income' ? t.amount : -t.amount), 0);
    body.innerHTML =
      `<div class="kv" style="margin-bottom:12px"><span>Saldo periodo</span><span class="mono" style="font-weight:800;color:var(--${total >= 0 ? 'income' : 'expense'})">${fmtEur(total)}</span></div>` +
      transactions.map(txRow).join('');
    bindTxRows(body, () => {
      changed = true;
      onClose?.();
    });
  } catch (err) {
    body.innerHTML = `<div class="empty">Errore: ${escapeHtml(err.message)}</div>`;
  }
}

async function openPeriodTxModal(kind, onClose) {
  const { from, to } = periodRange(state.period, state.anchor);
  const qs = new URLSearchParams({ from, to, type: kind, limit: '300' });
  if (state.scope) qs.set('scope', state.scope);

  const heading = `${kind === 'income' ? 'Entrate' : 'Uscite'} · ${periodLabel(state.period, state.anchor)}`;
  let changed = false;
  const { bd, close } = modal(
    `
    <h2>${escapeHtml(heading)}</h2>
    <div id="drill-body"><div class="boot"><div class="boot-mark"></div></div></div>
    <div class="modal-actions"><button type="button" class="btn ghost" id="drill-close">Chiudi</button></div>
  `,
    () => {
      if (changed) onClose?.();
    }
  );
  bd.querySelector('#drill-close').addEventListener('click', close);

  const body = bd.querySelector('#drill-body');
  const load = async () => {
    const { transactions } = await api.transactions(qs.toString());
    if (transactions.length === 0) {
      body.innerHTML = emptyState('Nessun movimento in questo periodo.');
      return;
    }
    const total = transactions.reduce((s, t) => s + t.amount, 0);
    const byDay = groupBy(transactions, (t) => t.occurredOn);
    body.innerHTML =
      `<div class="kv" style="margin-bottom:12px"><span>Totale</span><span class="mono" style="font-weight:800;color:var(--${kind === 'income' ? 'income' : 'expense'})">${fmtEur(total)}</span></div>` +
      Object.entries(byDay)
        .sort((a, b) => (a[0] < b[0] ? 1 : -1))
        .map(
          ([day, items]) => `
          <div class="tx-day" style="margin-top:12px">
            <div class="tx-day-head"><span>${escapeHtml(capitalize(dtfDay.format(parseISO(day))))}</span></div>
            <div class="card">${items.map(txRow).join('')}</div>
          </div>`
        )
        .join('');
    bindTxRows(body, () => {
      changed = true;
      load();
    });
  };
  load();
}

/* ------------------------------------------------------------------ movimenti */
async function viewMovimenti(main) {
  const [{ categories }, { accounts }] = await Promise.all([api.categories(), api.accounts()]);
  state._categories = categories;
  state._accounts = accounts;
  const filters =
    state._txFilters ||
    { q: '', range: startOfMonth(today()), type: '', categoryId: '', accountId: '', scope: '' };
  state._txFilters = filters;
  const dirty =
    filters.q || filters.type || filters.categoryId || filters.accountId || filters.scope ||
    filters.range !== startOfMonth(today());

  main.innerHTML = '';
  main.appendChild(
    h(`
    <div>
      <div class="page-head">
        <div><h1>Movimenti</h1><p>Tutte le entrate e le uscite</p></div>
        <div style="display:flex;gap:8px;align-items:center">
          <details class="menu" id="export-menu">
            <summary class="btn ghost" id="export-btn" role="button" aria-haspopup="true">${icons.download}<span>Esporta</span></summary>
            <div class="menu-pop">
              <button type="button" data-fmt="xlsx">Excel (.xlsx)</button>
              <button type="button" data-fmt="csv">CSV</button>
            </div>
          </details>
          <button class="btn primary" id="add-tx">${icons.plus}<span>Aggiungi</span></button>
        </div>
      </div>
      <div class="list-head">
        <input id="f-q" type="search" placeholder="Cerca nella descrizione o categoria…"
               value="${escapeHtml(filters.q)}" autocomplete="off" />
        <div class="filters">
          <select id="f-range">
            <option value="all" ${filters.range === 'all' ? 'selected' : ''}>Tutto</option>
            <option value="3m" ${filters.range === '3m' ? 'selected' : ''}>Ultimi 3 mesi</option>
            <option value="year" ${filters.range === 'year' ? 'selected' : ''}>Quest'anno</option>
            <optgroup label="Mese">${monthOptions(filters.range)}</optgroup>
          </select>
          <select id="f-type">
            <option value="">Tutti i tipi</option>
            <option value="expense" ${filters.type === 'expense' ? 'selected' : ''}>Uscite</option>
            <option value="income" ${filters.type === 'income' ? 'selected' : ''}>Entrate</option>
          </select>
          <select id="f-cat">
            <option value="">Tutte le categorie</option>
            ${categories
              .map((c) => `<option value="${c.id}" ${String(filters.categoryId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
              .join('')}
          </select>
          <select id="f-acc">
            <option value="">Tutti i conti</option>
            ${accounts
              .map((a) => `<option value="${a.id}" ${String(filters.accountId) === String(a.id) ? 'selected' : ''}>${escapeHtml(a.name)}</option>`)
              .join('')}
          </select>
          <select id="f-scope">
            <option value="">Personale + Casa</option>
            <option value="personal" ${filters.scope === 'personal' ? 'selected' : ''}>Solo personale</option>
            <option value="home" ${filters.scope === 'home' ? 'selected' : ''}>Solo casa</option>
          </select>
          <button class="btn ghost" id="f-clear" ${dirty ? '' : 'hidden'}>Pulisci</button>
        </div>
      </div>
      <div id="tx-list"></div>
    </div>
  `)
  );

  main.querySelector('#add-tx').addEventListener('click', () => openTxModal(null, () => viewMovimenti(main)));
  bindExport(main);
  const reload = () => loadTxList(main);
  const qInput = main.querySelector('#f-q');
  let qTimer;
  qInput.addEventListener('input', () => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      filters.q = qInput.value.trim();
      main.querySelector('#f-clear').hidden = false;
      reload();
    }, 250);
  });
  main.querySelector('#f-range').addEventListener('change', (e) => { filters.range = e.target.value; reload(); });
  main.querySelector('#f-type').addEventListener('change', (e) => { filters.type = e.target.value; reload(); });
  main.querySelector('#f-cat').addEventListener('change', (e) => { filters.categoryId = e.target.value; reload(); });
  main.querySelector('#f-acc').addEventListener('change', (e) => { filters.accountId = e.target.value; reload(); });
  main.querySelector('#f-scope').addEventListener('change', (e) => { filters.scope = e.target.value; reload(); });
  main.querySelector('#f-clear').addEventListener('click', () => {
    state._txFilters = null;
    viewMovimenti(main);
  });

  loadTxList(main);
}

function txFilterBounds(range) {
  if (range === 'all') return {};
  if (range === 'year') {
    const y = today().slice(0, 4);
    return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
  if (range === '3m') {
    const d = parseISO(today());
    const start = toISO(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 2, 1)));
    return { from: start, to: endOfMonth(today()) };
  }
  // a YYYY-MM-01 month value
  return { from: startOfMonth(range), to: endOfMonth(range) };
}

// I filtri attivi della vista Movimenti come query string (lista ed esportazione).
function txFilterParams(f, extra = {}) {
  const { from, to } = txFilterBounds(f.range);
  const qs = new URLSearchParams(extra);
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  if (f.q) qs.set('q', f.q);
  if (f.type) qs.set('type', f.type);
  if (f.categoryId) qs.set('categoryId', f.categoryId);
  if (f.accountId) qs.set('accountId', f.accountId);
  if (f.scope) qs.set('scope', f.scope);
  return qs;
}

// Esporta i movimenti con i filtri correnti. fetch + Blob (e non un semplice link)
// per mostrare lo stato di caricamento e il messaggio dell'API se qualcosa non va
// (es. troppi movimenti). Il cookie di sessione viaggia come per ogni altra chiamata.
function bindExport(main) {
  const menu = main.querySelector('#export-menu');
  const btn = main.querySelector('#export-btn');
  const label = btn.querySelector('span');
  menu.querySelectorAll('[data-fmt]').forEach((opt) =>
    opt.addEventListener('click', async () => {
      const format = opt.dataset.fmt;
      menu.open = false;
      menu.classList.add('busy'); // disabilita l'apertura del menu durante il download
      label.textContent = 'Esporto…';
      try {
        const qs = txFilterParams(state._txFilters, { format });
        const res = await fetch(`/api/export/transactions?${qs}`, { credentials: 'same-origin' });
        if (!res.ok) {
          let msg = `Esportazione non riuscita (HTTP ${res.status})`;
          try {
            const data = await res.json();
            msg = data.message || msg;
          } catch {}
          throw new Error(msg);
        }
        const name =
          /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `soldi-movimenti.${format}`;
        const url = URL.createObjectURL(await res.blob());
        const a = Object.assign(document.createElement('a'), { href: url, download: name });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        label.textContent = 'Esporta';
        menu.classList.remove('busy');
      }
    })
  );
  // chiude il menu cliccando altrove
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.open = false; });
}

async function loadTxList(main) {
  const f = state._txFilters;
  const qs = txFilterParams(f, { limit: '500' });

  const list = main.querySelector('#tx-list');
  list.innerHTML = '<div class="boot"><div class="boot-mark"></div></div>';
  const { transactions } = await api.transactions(qs.toString());

  if (transactions.length === 0) {
    list.innerHTML = emptyState(
      f.q ? `Nessun movimento per «${escapeHtml(f.q)}».` : 'Nessun movimento con questi filtri.'
    );
    return;
  }
  const capped = transactions.length === 500;

  const totals = transactions.reduce(
    (a, t) => {
      a[t.type] += t.amount;
      return a;
    },
    { income: 0, expense: 0 }
  );

  const byDay = groupBy(transactions, (t) => t.occurredOn);
  list.innerHTML =
    `<div class="card card-pad" style="display:flex;gap:20px;margin-bottom:16px">
       <div><span class="label muted" style="font-size:.75rem">ENTRATE</span><div style="color:var(--income);font-weight:700">${fmtEur(totals.income)}</div></div>
       <div><span class="label muted" style="font-size:.75rem">USCITE</span><div style="color:var(--expense);font-weight:700">${fmtEur(totals.expense)}</div></div>
       <div><span class="label muted" style="font-size:.75rem">SALDO</span><div style="font-weight:700">${fmtEur(totals.income - totals.expense)}</div></div>
     </div>` +
    Object.entries(byDay)
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(
        ([day, items]) => `
        <div class="tx-day">
          <div class="tx-day-head">
            <span>${escapeHtml(capitalize(dtfDay.format(parseISO(day))))}</span>
            <span>${fmtEur(items.reduce((s, t) => s + (t.type === 'income' ? t.amount : -t.amount), 0))}</span>
          </div>
          <div class="card">${items.map(txRow).join('')}</div>
        </div>`
      )
      .join('') +
    (capped
      ? '<p class="muted" style="font-size:.85rem;text-align:center;margin-top:14px">Mostrati i primi 500 — restringi i filtri o l\'intervallo per vederne altri.</p>'
      : '');

  bindTxRows(list, () => loadTxList(main));
}

/* ------------------------------------------------------------------ categorie */
async function viewCategorie(main) {
  const { categories } = await api.categories();
  state._categories = null; // drop modal cache; it will refetch
  const groups = {
    expense: { personal: [], home: [] },
    income: { personal: [], home: [] },
  };
  categories.forEach((c) => groups[c.kind][c.scope].push(c));

  const catRow = (c) => `
    <div class="cat-row" data-id="${c.id}">
      <span class="dot" style="background:${c.color}"></span>
      <span class="name meta">${escapeHtml(c.name)}</span>
      <div class="row-tail">
        <span class="count">${c.tx_count} mov.</span>
        <button class="icon-btn edit-cat" aria-label="Modifica">${icons.edit}</button>
        <button class="icon-btn del-cat" aria-label="Elimina">${icons.trash}</button>
      </div>
    </div>`;

  const scopeGroup = (list, icon, label) => `
    <div class="scope-group">
      <h3 class="scope-group-title">${icon}${label}</h3>
      <div class="card">
        ${list.length ? list.map(catRow).join('') : '<div class="cat-row muted">Nessuna categoria</div>'}
      </div>
    </div>`;

  main.innerHTML = '';
  main.appendChild(
    h(`
    <div>
      <a class="back-link" href="#/impostazioni">${icons.chevronL}Impostazioni</a>
      <div class="page-head">
        <div><h1>Categorie</h1><p>Organizza spese ed entrate, separate per ambito</p></div>
        <button class="btn primary" id="add-cat">${icons.plus}<span>Nuova</span></button>
      </div>
      ${['expense', 'income']
        .map(
          (kind) => `
        <h2 class="section-title">${kind === 'expense' ? 'Spese' : 'Entrate'}</h2>
        <div class="grid cols-2" style="margin-bottom:8px">
          ${scopeGroup(groups[kind].personal, icons.person, 'Personali')}
          ${scopeGroup(groups[kind].home, icons.home, 'Casa')}
        </div>`
        )
        .join('')}
    </div>
  `)
  );

  main.querySelector('#add-cat').addEventListener('click', () => openCatModal(null, () => viewCategorie(main)));
  main.querySelectorAll('.edit-cat').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.closest('.cat-row').dataset.id;
      openCatModal(categories.find((c) => String(c.id) === id), () => viewCategorie(main));
    })
  );
  main.querySelectorAll('.del-cat').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.closest('.cat-row').dataset.id;
      if (!confirm('Eliminare questa categoria? I movimenti collegati restano, senza categoria.')) return;
      try {
        await api.del(`/api/categories/${id}`);
        toast('Categoria eliminata');
        viewCategorie(main);
      } catch (e) {
        toast(e.message, 'error');
      }
    })
  );
}

/* ------------------------------------------------------------------ spese fisse */
async function viewSpeseFisse(main) {
  if (state.fisseTab === 'pagare') return payments.viewDaPagare(main);
  if (state.fisseTab === 'finanziamenti') return payments.viewFinanziamenti(main);
  const [{ rules }, { categories }, { accounts }] = await Promise.all([
    api.recurring(),
    api.categories(),
    api.accounts(),
  ]);
  state._categories = categories;
  state._accounts = accounts;

  const active = rules.filter((r) => r.active);
  // Le regole annuali contano per 1/12 del loro importo, per una stima "al mese" coerente.
  const monthlyEquivalent = (r) => (r.cadence === 'monthly' ? r.amount : r.amount / 12);
  const monthlyExpense = active.filter((r) => r.type === 'expense').reduce((s, r) => s + monthlyEquivalent(r), 0);
  const monthlyIncome = active.filter((r) => r.type === 'income').reduce((s, r) => s + monthlyEquivalent(r), 0);

  // Barra di avanzamento a calendario (server: recurring/schedule.js). Le regole a
  // tempo indeterminato non hanno barra; quelle in pausa hanno una tinta neutra.
  const ruleProgress = (r) => {
    const p = r.progress;
    if (!p) return '<div class="rule-progress-open">A tempo indeterminato</div>';
    const unit = r.cadence === 'yearly' ? 'Occorrenza' : 'Rata';
    const paused = !r.active && !p.completed;
    const [ey, em] = p.endMonth ? p.endMonth.split('-').map(Number) : [];
    const state = p.completed ? 'Completata' : paused ? 'In pausa' : '';
    const title = p.done
      ? `${unit} ${p.done} di ${p.total}`
      : `Nessuna ${unit.toLowerCase()} ancora · ${p.total} in totale`;
    return `
      <div class="rule-progress ${p.completed ? 'is-done' : ''} ${paused ? 'is-paused' : ''}">
        <div class="rule-progress-head">
          <span>${title}${state ? ` · <strong>${state}</strong>` : ''}</span>
          <span class="pct">${p.percent}%</span>
        </div>
        <div class="progress-track" role="progressbar" aria-label="Avanzamento di ${escapeHtml(r.name)}"
             aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${p.done}"
             aria-valuetext="${title}, ${p.percent}%">
          <div class="progress-fill" style="width:${p.percent}%"></div>
        </div>
        <div class="rule-progress-foot">
          ${
            p.completed
              ? ''
              : `<span>Residuo ${fmtEur(p.remainingAmount)} (${p.remaining} ${
                  r.cadence === 'yearly' ? (p.remaining === 1 ? 'occorrenza' : 'occorrenze') : p.remaining === 1 ? 'rata' : 'rate'
                })</span>`
          }
          <span>Versato ${fmtEur(p.paid)}</span>
          ${em ? `<span>Ultima ${r.cadence === 'yearly' ? 'occorrenza' : 'rata'}: ${MONTHS_SHORT[em - 1].toLowerCase()} ${ey}</span>` : ''}
        </div>
      </div>`;
  };

  const ruleRow = (r) => `
    <div class="cat-row ${r.active || r.progress?.completed ? '' : 'is-off'}" data-id="${r.id}">
      <span class="dot" style="background:${r.categoryColor || 'var(--brand)'}"></span>
      <div class="meta">
        <div class="name">${escapeHtml(r.name)} ${scopeBadge(r.scope)}</div>
        <div class="cat">${
          r.cadence === 'monthly'
            ? 'ogni mese, il ' + r.dayOfMonth
            : 'ogni anno a ' + MONTHS_LONG[(r.month || 1) - 1] + ', il ' + r.dayOfMonth
        }${r.startMonth ? ' · dal ' + ymLabel(r.startMonth) : ''}${
          r.skippedMonths?.length
            ? ` · ${r.skippedMonths.length} ${r.skippedMonths.length === 1 ? 'rata saltata' : 'rate saltate'}`
            : ''
        }${r.categoryName ? ' · ' + escapeHtml(r.categoryName) : ''}${
          r.accountName ? ' · ' + escapeHtml(r.accountName) : ''
        }</div>
        ${ruleProgress(r)}
      </div>
      <div class="row-tail">
        <span class="amount ${r.type}">${r.type === 'income' ? '+' : '−'}${fmtEur(r.amount)}</span>
        <label class="switch" title="${r.active ? 'Attiva' : 'Disattivata'}">
          <input type="checkbox" class="rec-toggle" ${r.active ? 'checked' : ''} />
          <span class="switch-track"></span>
        </label>
        <button class="icon-btn edit-rec" aria-label="Modifica">${icons.edit}</button>
        <button class="icon-btn del-rec" aria-label="Elimina">${icons.trash}</button>
      </div>
    </div>`;

  main.innerHTML = '';
  main.appendChild(
    h(`
    <div>
      <div class="page-head">
        <div><h1>Spese fisse</h1><p>Movimenti ricorrenti aggiunti automaticamente ogni mese</p></div>
        <div style="display:flex;gap:8px">
          <button class="btn ghost" id="run-rec">${icons.play}<span>Esegui adesso</span></button>
          <button class="btn primary" id="add-rec">${icons.plus}<span>Nuova</span></button>
        </div>
      </div>

      ${payments.fisseTabsHtml('ricorrenti')}

      <div class="grid cols-2" style="margin:14px 0 6px">
        <div class="card stat expense">
          <span class="label">Uscite fisse / mese</span>
          <span class="value">${fmtEur(monthlyExpense)}</span>
          <span class="sub">${active.filter((r) => r.type === 'expense').length} attive</span>
        </div>
        <div class="card stat income">
          <span class="label">Entrate fisse / mese</span>
          <span class="value">${fmtEur(monthlyIncome)}</span>
          <span class="sub">${active.filter((r) => r.type === 'income').length} attive</span>
        </div>
      </div>

      <div class="card" style="margin-top:14px">
        ${
          rules.length
            ? rules.map(ruleRow).join('')
            : emptyState('Nessuna spesa fissa. Aggiungi mutuo, affitto, abbonamento…')
        }
      </div>
      <p class="muted" style="font-size:.82rem;margin-top:10px">
        Ogni regola crea un movimento — ogni mese, o una volta l'anno nel mese scelto — il giorno
        indicato, finché è attiva. Disattivandola smette senza cancellare lo storico. I movimenti
        generati hanno il badge «fissa».
      </p>
    </div>
  `)
  );

  payments.bindFisseTabs(main);
  main.querySelector('#add-rec').addEventListener('click', () => openRecurringModal(null, () => viewSpeseFisse(main)));
  main.querySelector('#run-rec').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const r = await api.runRecurring();
      toast(r.created > 0 ? `${r.created} movimenti generati` : 'Tutto già aggiornato');
      viewSpeseFisse(main);
    } catch (ex) {
      toast(ex.message, 'error');
      e.currentTarget.disabled = false;
    }
  });
  main.querySelectorAll('.rec-toggle').forEach((cb) =>
    cb.addEventListener('change', async () => {
      const id = cb.closest('.cat-row').dataset.id;
      try {
        const r = await api.patch(`/api/recurring/${id}`, { active: cb.checked });
        toast(
          cb.checked
            ? r.generated > 0
              ? `Riattivata · ${r.generated} movimenti generati`
              : 'Riattivata'
            : 'Disattivata'
        );
        viewSpeseFisse(main);
      } catch (ex) {
        toast(ex.message, 'error');
        cb.checked = !cb.checked;
      }
    })
  );
  main.querySelectorAll('.edit-rec').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.closest('.cat-row').dataset.id;
      openRecurringModal(rules.find((r) => String(r.id) === id), () => viewSpeseFisse(main));
    })
  );
  main.querySelectorAll('.del-rec').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.closest('.cat-row').dataset.id;
      const keep = confirm(
        'Eliminare questa spesa fissa?\n\nOK = elimina anche i movimenti già generati\nAnnulla = tieni la regola'
      );
      if (!keep) return;
      const alsoKeepMov = confirm('Vuoi CONSERVARE i movimenti già generati? (Annulla = eliminali)');
      try {
        await api.del(`/api/recurring/${id}?keepMovimenti=${alsoKeepMov ? 'true' : 'false'}`);
        toast('Spesa fissa eliminata');
        viewSpeseFisse(main);
      } catch (ex) {
        toast(ex.message, 'error');
      }
    })
  );
}

async function openRecurringModal(rule = null, onChange) {
  const cats = state._categories || (await api.categories()).categories;
  const accounts = state._accounts || (await api.accounts()).accounts;
  state._categories = cats;
  state._accounts = accounts;
  const editing = !!rule;
  const r = rule || {
    name: '',
    type: 'expense',
    amount: '',
    categoryId: cats.find((c) => c.kind === 'expense' && c.scope === 'personal')?.id,
    accountId: accounts[0]?.id ?? null,
    scope: 'personal',
    cadence: 'monthly',
    month: new Date().getUTCMonth() + 1,
    dayOfMonth: 1,
    totalOccurrences: null,
    note: '',
    active: true,
    startMonth: `${today().slice(0, 7)}-01`,
  };

  const { bd, close } = modal(`
    <h2>${editing ? 'Modifica spesa fissa' : 'Nuova spesa fissa'}</h2>
    <form id="rec-form">
      <div class="field">
        <label for="rname">Nome</label>
        <input id="rname" name="name" required maxlength="80" value="${escapeHtml(r.name)}"
               placeholder="Es. Mutuo casa, Rata auto, Netflix" />
      </div>
      <div class="segment" id="rtype-seg" style="margin-bottom:14px">
        <button type="button" data-t="expense" class="${r.type === 'expense' ? 'active' : ''}">Uscita</button>
        <button type="button" data-t="income" class="${r.type === 'income' ? 'active' : ''}">Entrata</button>
      </div>
      <div class="segment" id="rcad-seg" style="margin-bottom:14px">
        <button type="button" data-c="monthly" class="${r.cadence === 'monthly' ? 'active' : ''}">Ogni mese</button>
        <button type="button" data-c="yearly" class="${r.cadence === 'yearly' ? 'active' : ''}">Una volta l'anno</button>
      </div>
      <div class="row-2">
        <div class="field">
          <label for="ramount">Importo (€)</label>
          <input id="ramount" name="amount" type="number" step="0.01" min="0.01" required
                 inputmode="decimal" value="${r.amount || ''}" />
        </div>
        <div class="field">
          <label for="rday">Giorno del mese</label>
          <input id="rday" name="dayOfMonth" type="number" min="1" max="28" required value="${r.dayOfMonth}" />
        </div>
      </div>
      <div class="field" id="rmonth-field" ${r.cadence === 'yearly' ? '' : 'hidden'}>
        <label for="rmonth">Mese</label>
        <select id="rmonth" name="month">
          ${MONTHS_LONG.map(
            (m, i) => `<option value="${i + 1}" ${r.month === i + 1 ? 'selected' : ''}>${capitalize(m)}</option>`
          ).join('')}
        </select>
      </div>
      <div class="field">
        <label for="rstart">Data di inizio</label>
        <input id="rstart" name="startMonth" type="month" required placeholder="AAAA-MM" pattern="\\d{4}-\\d{2}"
               value="${escapeHtml((r.startMonth || '').slice(0, 7))}" />
        <span class="muted" id="rstart-hint" style="font-size:.82rem"></span>
      </div>
      ${catField('rcat', 'Categoria', 'categoryId')}
      <div class="field">
        <label for="racc">Conto</label>
        <select id="racc" name="accountId">
          <option value="">Nessun conto</option>
          ${accounts
            .map(
              (acc) =>
                `<option value="${acc.id}" ${String(acc.id) === String(r.accountId) ? 'selected' : ''}>${escapeHtml(acc.name)}</option>`
            )
            .join('')}
        </select>
      </div>
      <div class="field">
        <label>Ambito</label>
        <label class="switch-row">
          <span class="switch-label personal ${r.scope === 'personal' ? 'on' : ''}">${icons.person}Personale</span>
          <span class="switch">
            <input type="checkbox" id="rscope" ${r.scope === 'home' ? 'checked' : ''} />
            <span class="switch-track"></span>
          </span>
          <span class="switch-label home ${r.scope === 'home' ? 'on' : ''}">${icons.home}Casa</span>
        </label>
      </div>
      <div class="field">
        <label for="rnote">Nota</label>
        <input id="rnote" name="note" maxlength="280" value="${escapeHtml(r.note || '')}" placeholder="Facoltativa" />
      </div>
      <label class="switch-row" style="margin-bottom:4px">
        <span class="switch">
          <input type="checkbox" id="rdur" ${r.totalOccurrences != null ? 'checked' : ''} />
          <span class="switch-track"></span>
        </span>
        <span class="switch-label ${r.totalOccurrences != null ? 'on' : ''}">Durata limitata</span>
      </label>
      <div class="field" id="rdur-field" ${r.totalOccurrences != null ? '' : 'hidden'}>
        <label for="rmonths">Numero di rate</label>
        <input id="rmonths" name="totalOccurrences" type="number" min="1" max="600" inputmode="numeric"
               value="${r.totalOccurrences ?? ''}" placeholder="Es. 12" />
        <span class="muted" id="rdur-hint" style="font-size:.82rem"></span>
      </div>
      <label class="switch-row" style="margin-bottom:4px">
        <span class="switch">
          <input type="checkbox" id="ractive" ${r.active ? 'checked' : ''} />
          <span class="switch-track"></span>
        </span>
        <span class="switch-label on">Attiva</span>
      </label>
      <span class="error" id="rec-err"></span>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="rec-cancel">Annulla</button>
        <button type="submit" class="btn primary">${editing ? 'Salva' : 'Crea'}</button>
      </div>
    </form>
  `);

  const form = bd.querySelector('#rec-form');
  let type = r.type;
  let scope = r.scope;
  let cadence = r.cadence;
  const catSel = form.querySelector('#rcat');
  const fillCats = (sel = r.categoryId) => {
    const opts = cats.filter((c) => c.kind === type && c.scope === scope);
    catSel.innerHTML =
      '<option value="">Senza categoria</option>' +
      opts
        .map((c) => `<option value="${c.id}" ${String(c.id) === String(sel) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
        .join('');
  };
  fillCats();
  wireQuickCat(form, { selectId: 'rcat', cats, getKind: () => type, getScope: () => scope, refill: fillCats });

  form.querySelector('#rtype-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    type = b.dataset.t;
    form.querySelectorAll('#rtype-seg button').forEach((x) => x.classList.toggle('active', x === b));
    fillCats(catSel.value || r.categoryId);
  });

  const durInput = form.querySelector('#rdur');
  const durField = form.querySelector('#rdur-field');
  const durHint = form.querySelector('#rdur-hint');
  const monthsInput = form.querySelector('#rmonths');
  const updateDurHint = () => {
    const n = Number(monthsInput.value);
    if (!durInput.checked || !(n >= 1)) {
      durHint.textContent = '';
      return;
    }
    const word = cadence === 'yearly' ? (n === 1 ? 'anno' : 'anni') : n === 1 ? 'rata' : 'rate';
    durHint.textContent =
      `${n} ${word}, poi si disattiva da sola.` +
      (editing && r.occurrencesDone ? ` Finora generate: ${r.occurrencesDone}.` : '');
  };
  durInput.addEventListener('change', () => {
    durField.hidden = !durInput.checked;
    durInput.closest('.switch-row').querySelector('.switch-label').classList.toggle('on', durInput.checked);
    if (durInput.checked && !monthsInput.value) monthsInput.focus();
    updateDurHint();
  });
  monthsInput.addEventListener('input', updateDurHint);
  updateDurHint();

  form.querySelector('#rcad-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    cadence = b.dataset.c;
    form.querySelectorAll('#rcad-seg button').forEach((x) => x.classList.toggle('active', x === b));
    form.querySelector('#rmonth-field').hidden = cadence !== 'yearly';
    updateDurHint();
  });

  const scopeInput = form.querySelector('#rscope');
  scopeInput.addEventListener('change', () => {
    scope = scopeInput.checked ? 'home' : 'personal';
    form.querySelector('.switch-label.personal').classList.toggle('on', scope === 'personal');
    form.querySelector('.switch-label.home').classList.toggle('on', scope === 'home');
    fillCats(catSel.value || r.categoryId);
  });

  const startHint = form.querySelector('#rstart-hint');
  const updateStartHint = () => {
    startHint.textContent = editing
      ? 'Cambiandola, i movimenti già generati si spostano di conseguenza e la data dell’ultima rata slitta.'
      : 'Se è nel passato, i movimenti dei mesi trascorsi vengono creati subito.';
  };
  updateStartHint();

  form.querySelector('#rec-cancel').addEventListener('click', close);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const occ = durInput.checked ? Number(fd.totalOccurrences) : null;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(fd.startMonth || '')) {
      form.querySelector('#rec-err').textContent = 'Inserisci la data di inizio nel formato AAAA-MM';
      return;
    }
    if (durInput.checked && !(occ >= 1)) {
      form.querySelector('#rec-err').textContent = 'Inserisci il numero di rate (almeno 1)';
      return;
    }
    const body = {
      name: fd.name,
      type,
      amount: Number(fd.amount),
      cadence,
      month: cadence === 'yearly' ? Number(fd.month) : null,
      dayOfMonth: Number(fd.dayOfMonth),
      totalOccurrences: occ,
      categoryId: fd.categoryId ? Number(fd.categoryId) : null,
      accountId: fd.accountId ? Number(fd.accountId) : null,
      scope,
      note: fd.note || '',
      active: form.querySelector('#ractive').checked,
      startMonth: fd.startMonth,
    };
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      // Cambiando la data di inizio di una regola esistente si mostra che cosa succede ai movimenti.
      if (editing && fd.startMonth !== (r.startMonth || '').slice(0, 7)) {
        const qs = new URLSearchParams({ startMonth: fd.startMonth, cadence });
        if (cadence === 'yearly') qs.set('month', fd.month);
        const prev = await api.get(`/api/recurring/${rule.id}/start-preview?${qs}`);
        const unitYear = cadence === 'yearly';
        const lines = [];
        if (prev.shifted) {
          const n = Math.abs(prev.months);
          const span = unitYear ? `${n / 12} ${n / 12 === 1 ? 'anno' : 'anni'}` : `${n} ${n === 1 ? 'mese' : 'mesi'}`;
          lines.push(
            `I <strong>${prev.movements}</strong> movimenti già generati si spostano di <strong>${span}</strong> ${
              prev.months > 0 ? 'in avanti' : 'indietro'
            } (il primo passa da ${ymLabel(prev.firstBefore)} a ${ymLabel(prev.firstAfter)}).`
          );
          if (prev.futureMovements) lines.push(`⚠ ${prev.futureMovements} di questi finiranno in mesi futuri.`);
        } else if (prev.movements && (cadence !== r.cadence || (cadence === 'yearly' && Number(fd.month) !== r.month))) {
          lines.push('Hai cambiato anche la cadenza: i movimenti già generati <strong>non</strong> si spostano.');
        }
        if (prev.endBefore && prev.endAfter && prev.endBefore !== prev.endAfter) {
          lines.push(`La data dell'ultima rata passa da <strong>${ymLabel(prev.endBefore)}</strong> a <strong>${ymLabel(prev.endAfter)}</strong>.`);
        }
        if (prev.backfill) lines.push(`Vengono creati subito <strong>${prev.backfill}</strong> movimenti per i mesi arretrati.`);
        if (lines.length) {
          const ok = await choiceModal({
            title: 'Cambiare la data di inizio?',
            body: lines.map((l) => `<p>${l}</p>`).join(''),
            buttons: [
              { label: 'Conferma e salva', value: 'ok', kind: 'primary' },
              { label: 'Annulla', value: null, kind: 'ghost' },
            ],
          });
          if (ok !== 'ok') {
            btn.disabled = false;
            return;
          }
        }
      }
      const res = editing
        ? await api.patch(`/api/recurring/${rule.id}`, body)
        : await api.post('/api/recurring', body);
      close();
      const g = res.generated || 0;
      const moved = res.shifted?.applied ? ` · ${res.shifted.movements} movimenti spostati` : '';
      toast(
        (editing ? 'Spesa fissa aggiornata' : 'Spesa fissa creata') + moved + (g > 0 ? ` · ${g} movimenti generati` : '')
      );
      onChange?.();
    } catch (ex) {
      form.querySelector('#rec-err').textContent = ex.details?.[0]?.message || ex.message;
      btn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ previsioni */
async function viewPrevisioni(main) {
  const y = state.forecastYear;
  const qs = new URLSearchParams({ year: y, includeRecurring: state.forecastIncludeRec });
  if (state.scope) qs.set('scope', state.scope);

  let sum, planned;
  try {
    [sum, { planned }] = await Promise.all([api.plannedSummary(qs.toString()), api.planned()]);
  } catch (e) {
    main.innerHTML = `<div class="empty">${escapeHtml(e.message)}</div>`;
    return;
  }
  state._categories = null;

  const overBudget = sum.projectedYearEnd > sum.totalPlanned + 0.005;
  const monthsForChart = sum.months.map((m) => ({
    label: MONTHS_SHORT[m.month - 1],
    planned: m.planned,
    actual: m.actual,
  }));

  const catRows = sum.byCategory
    .filter((c) => c.planned > 0 || c.actual > 0)
    .map((c) => {
      const pct = c.planned > 0 ? Math.min(150, Math.round((c.actual / c.planned) * 100)) : 0;
      const over = c.planned > 0 && c.actual > c.planned + 0.005;
      return `
        <div class="cat-row">
          <span class="dot" style="background:${c.color}"></span>
          <div class="meta">
            <div class="name">${escapeHtml(c.name)}</div>
            <div class="budget-bar"><span style="width:${Math.min(100, pct)}%;background:${
              over ? 'var(--expense)' : 'var(--accent)'
            }"></span></div>
          </div>
          <div class="row-tail" style="text-align:right;white-space:nowrap;display:block">
            <div style="font-weight:700;font-variant-numeric:tabular-nums">${fmtEur(c.actual)}</div>
            <div class="count">/ ${c.planned > 0 ? fmtEur(c.planned) : '—'}</div>
          </div>
        </div>`;
    })
    .join('');

  const itemRow = (p) => `
    <div class="cat-row ${p.active ? '' : 'is-off'}" data-id="${p.id}">
      <span class="dot" style="background:${p.categoryColor || 'var(--brand)'}"></span>
      <div class="meta">
        <div class="name">${escapeHtml(p.name)} ${scopeBadge(p.scope)}</div>
        <div class="cat">${fmtEur(p.amount)}${p.cadence === 'monthly' ? '/mese' : '/anno'} · ${
          p.cadence === 'monthly' ? 'ogni mese' : 'a ' + MONTHS_LONG[(p.month || 1) - 1]
        }${p.categoryName ? ' · ' + escapeHtml(p.categoryName) : ''}</div>
      </div>
      <div class="row-tail">
        <label class="switch" title="${p.active ? 'Attiva' : 'Disattivata'}">
          <input type="checkbox" class="pl-toggle" ${p.active ? 'checked' : ''} />
          <span class="switch-track"></span>
        </label>
        <button class="icon-btn edit-pl" aria-label="Modifica">${icons.edit}</button>
        <button class="icon-btn del-pl" aria-label="Elimina">${icons.trash}</button>
      </div>
    </div>`;

  main.innerHTML = '';
  main.appendChild(
    h(`
    <div>
      <div class="page-head">
        <div><h1>Previsioni</h1><p>Budget e proiezione delle spese annuali</p></div>
        <button class="btn primary" id="add-pl">${icons.plus}<span>Nuova voce</span></button>
      </div>

      <div class="period-nav" style="margin-bottom:14px">
        <button class="icon-btn" id="y-prev" aria-label="Anno precedente">${icons.chevronL}</button>
        <span class="range" style="min-width:90px">${y}</span>
        <button class="icon-btn" id="y-next" aria-label="Anno successivo">${icons.chevronR}</button>
        <label class="switch-row" style="margin-left:14px">
          <span class="switch">
            <input type="checkbox" id="inc-rec" ${state.forecastIncludeRec ? 'checked' : ''} />
            <span class="switch-track"></span>
          </span>
          <span class="switch-label ${state.forecastIncludeRec ? 'on' : ''}">Includi spese fisse</span>
        </label>
      </div>

      <div class="grid cols-3">
        <div class="card stat">
          <span class="label">Totale previsto ${y}</span>
          <span class="value">${fmtEur(sum.totalPlanned)}</span>
          <span class="sub">${state.forecastIncludeRec ? 'incl. spese fisse' : 'solo spese previste'}</span>
        </div>
        <div class="card stat expense">
          <span class="label">Speso ${y}</span>
          <span class="value">${fmtEur(sum.totalActual)}</span>
          <span class="sub">movimenti reali</span>
        </div>
        <div class="card stat">
          <span class="label">Proiezione fine ${y}</span>
          <span class="value" style="color:${overBudget ? 'var(--expense)' : 'var(--income)'}">${fmtEur(sum.projectedYearEnd)}</span>
          <span class="sub">${
            overBudget
              ? '+' + fmtEur(sum.projectedYearEnd - sum.totalPlanned) + ' sopra il budget'
              : fmtEur(sum.totalPlanned - sum.projectedYearEnd) + ' sotto il budget'
          }</span>
        </div>
      </div>

      <div class="grid cols-2" style="margin-top:16px">
        <div class="card stat">
          <span class="label">Budget mensile necessario</span>
          <span class="value">${fmtEur(sum.monthlyBudgetNeed)}</span>
          <span class="sub">spese previste ${y} ÷ 12 (incl. voci annuali smussate)</span>
        </div>
        <div class="card stat">
          <span class="label">Risparmio potenziale / mese</span>
          <span class="value" style="color:${
            sum.potentialMonthlySavings == null
              ? 'inherit'
              : sum.potentialMonthlySavings >= 0
                ? 'var(--income)'
                : 'var(--expense)'
          }">${sum.potentialMonthlySavings == null ? '—' : fmtEur(sum.potentialMonthlySavings)}</span>
          <span class="sub">${
            sum.avgMonthlyIncome == null
              ? 'servono entrate registrate quest\'anno'
              : 'entrate medie ' + fmtEur(sum.avgMonthlyIncome) + '/mese − budget necessario'
          }</span>
        </div>
      </div>

      <div class="card card-pad chart-card" style="margin-top:16px">
        <h3>Previsto contro speso</h3>
        <p class="hint">Per mese · <span style="color:var(--brand)">previsto</span> / <span style="color:var(--accent)">speso</span></p>
        ${budgetBars(monthsForChart)}
      </div>

      <h2 class="section-title">Per categoria</h2>
      <div class="card">${catRows || emptyState('Aggiungi voci previste per vedere il confronto.')}</div>

      <h2 class="section-title">Voci previste</h2>
      <div class="card" id="pl-list">
        ${planned.length ? planned.map(itemRow).join('') : emptyState('Nessuna voce. Aggiungi affitto, assicurazioni, tasse, spesa media…')}
      </div>
      <p class="muted" style="font-size:.82rem;margin-top:10px">
        Le voci previste sono assunzioni di budget: <strong>non creano movimenti</strong> e non
        influenzano i grafici della Dashboard. Le <strong>spese fisse</strong> già create possono
        essere incluse nella previsione con l'interruttore qui sopra. Il «budget mensile
        necessario» divide per 12 il totale previsto dell'anno, così le spese annuali (es.
        bollo auto) vengono spalmate su ogni mese; il «risparmio potenziale» lo confronta con
        le entrate reali medie dei mesi già trascorsi.
      </p>
    </div>
  `)
  );

  main.querySelector('#y-prev').addEventListener('click', () => {
    state.forecastYear--;
    viewPrevisioni(main);
  });
  main.querySelector('#y-next').addEventListener('click', () => {
    state.forecastYear++;
    viewPrevisioni(main);
  });
  main.querySelector('#inc-rec').addEventListener('change', (e) => {
    state.forecastIncludeRec = e.target.checked;
    viewPrevisioni(main);
  });
  main.querySelector('#add-pl').addEventListener('click', () => openPlannedModal(null, () => viewPrevisioni(main)));
  main.querySelectorAll('.pl-toggle').forEach((cb) =>
    cb.addEventListener('change', async () => {
      const id = cb.closest('.cat-row').dataset.id;
      try {
        await api.patch(`/api/planned/${id}`, { active: cb.checked });
        viewPrevisioni(main);
      } catch (ex) {
        toast(ex.message, 'error');
        cb.checked = !cb.checked;
      }
    })
  );
  main.querySelectorAll('.edit-pl').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.closest('.cat-row').dataset.id;
      openPlannedModal(planned.find((p) => String(p.id) === id), () => viewPrevisioni(main));
    })
  );
  main.querySelectorAll('.del-pl').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.closest('.cat-row').dataset.id;
      if (!confirm('Eliminare questa voce prevista?')) return;
      try {
        await api.del(`/api/planned/${id}`);
        toast('Voce eliminata');
        viewPrevisioni(main);
      } catch (ex) {
        toast(ex.message, 'error');
      }
    })
  );
}

/* ------------------------------------------------------------------ risparmio */
async function viewRisparmio(main) {
  let d;
  try {
    d = await api.savings();
  } catch (e) {
    main.innerHTML = `<div class="empty">${escapeHtml(e.message)}</div>`;
    return;
  }

  const pct = (n) => `${(Math.round(n * 10) / 10).toString().replace('.', ',')}%`;
  const head = `
    <div class="page-head">
      <div><h1>Risparmio</h1><p>Quanto destinare a fondo sicurezza e fondo risparmio</p></div>
    </div>`;

  main.innerHTML = '';

  if (!d.ready) {
    main.appendChild(
      h(`
      <div>
        ${head}
        <div class="card card-pad">
          <p class="muted" style="font-size:.92rem">
            Servono almeno <strong>${d.monthsNeeded} mesi completi</strong> di movimenti per una
            stima affidabile. Finora ne ho <strong>${d.monthsAvailable}</strong>. Continua a
            registrare entrate e uscite: torna qui tra qualche settimana.
          </p>
        </div>
      </div>`)
    );
    return;
  }

  const s = d.settings;
  const relColor =
    { alta: 'var(--income)', media: 'var(--warn)', bassa: 'var(--expense)' }[d.reliability] ||
    'var(--ink-faint)';
  const trend =
    d.income.trendPct > 1
      ? `in crescita (+${pct(d.income.trendPct)}/anno)`
      : d.income.trendPct < -1
        ? `in calo (${pct(d.income.trendPct)}/anno)`
        : 'stabili';

  main.appendChild(
    h(`
    <div>
      ${head}

      <div class="grid cols-3">
        <div class="card stat income">
          <span class="label">Entrate previste / mese</span>
          <span class="value">${fmtEur(d.income.predicted)}</span>
          <span class="sub">${trend}</span>
        </div>
        <div class="card stat expense">
          <span class="label">Uscite previste / mese</span>
          <span class="value">${fmtEur(d.expense.predicted)}</span>
          <span class="sub">fisse ${fmtEur(d.expense.committed)} · variabili ${fmtEur(d.expense.variable)}</span>
        </div>
        <div class="card stat">
          <span class="label">Margine disponibile / mese</span>
          <span class="value" style="color:${d.allocatable > 0 ? 'var(--income)' : 'var(--expense)'}">${fmtEur(d.allocatable)}</span>
          <span class="sub">margine ${fmtEur(d.margin)} − cuscinetto ${fmtEur(d.buffer)}</span>
        </div>
      </div>

      <h2 class="section-title">Proposta</h2>
      <div class="card card-pad">
        ${
          d.allocatable <= 0
            ? `<p class="muted" style="font-size:.92rem">Le uscite previste assorbono tutte le entrate: al momento non c'è un margine da destinare ai fondi. Riduci le spese variabili o rivedi le spese fisse.</p>`
            : `
        <div class="fund-row">
          <span class="fund-name"><span class="fund-dot safety"></span>Fondo sicurezza</span>
          <span class="fund-figs"><strong>${pct(d.rates.emergency)}</strong><span>${fmtEur(d.monthly.emergency)}/mese</span></span>
        </div>
        <p class="fund-note">
          Obiettivo: ${s.emergencyMonths} mesi di spese = <strong>${fmtEur(d.emergencyFund.targetAmount)}</strong>.${
            d.emergencyFund.monthsToFillFromZero
              ? ` Partendo da zero, pieno in ~${d.emergencyFund.monthsToFillFromZero} mesi.`
              : ''
          }
        </p>
        <div class="fund-row">
          <span class="fund-name"><span class="fund-dot save"></span>Fondo risparmio</span>
          <span class="fund-figs"><strong>${pct(d.rates.savings)}</strong><span>${fmtEur(d.monthly.savings)}/mese</span></span>
        </div>
        <p class="fund-note">
          In totale metteresti da parte il <strong>${pct(d.rates.total)}</strong> delle entrate.
          Quando il fondo sicurezza è pieno puoi spostare la sua quota sul risparmio.
        </p>`
        }
      </div>

      <h2 class="section-title">Regola</h2>
      <div class="card card-pad">
        <div class="slider-row">
          <label for="s-months">Mesi di spese nel fondo sicurezza</label>
          <output id="s-months-out">${s.emergencyMonths}</output>
        </div>
        <input type="range" id="s-months" min="1" max="12" step="1" value="${s.emergencyMonths}" />
        <div class="slider-row" style="margin-top:16px">
          <label for="s-split">Priorità al fondo sicurezza, finché non è pieno</label>
          <output id="s-split-out">${s.emergencySplit}%</output>
        </div>
        <input type="range" id="s-split" min="0" max="100" step="5" value="${s.emergencySplit}" />
      </div>

      <div class="card card-pad" style="margin-top:16px">
        <p class="muted" style="font-size:.9rem">
          ${
            d.historicalSavingsRate != null
              ? `Nei mesi scorsi hai messo da parte in media il <strong>${pct(d.historicalSavingsRate)}</strong> delle entrate.`
              : 'Non ho abbastanza mesi con entrate per stimare quanto risparmi di solito.'
          }
          <br>Affidabilità della stima:
          <strong style="color:${relColor}">${d.reliability}</strong> (${d.monthsAvailable} mesi di dati).
        </p>
      </div>
    </div>
  `)
  );

  const monthsEl = main.querySelector('#s-months');
  const splitEl = main.querySelector('#s-split');
  const monthsOut = main.querySelector('#s-months-out');
  const splitOut = main.querySelector('#s-split-out');
  monthsEl.addEventListener('input', () => (monthsOut.textContent = monthsEl.value));
  splitEl.addEventListener('input', () => (splitOut.textContent = splitEl.value + '%'));
  const persist = async () => {
    try {
      await api.savingsUpdate({
        emergencyMonths: Number(monthsEl.value),
        emergencySplit: Number(splitEl.value),
      });
      viewRisparmio(main);
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  monthsEl.addEventListener('change', persist);
  splitEl.addEventListener('change', persist);
}

async function openPlannedModal(item = null, onChange) {
  const cats = state._categories || (await api.categories()).categories;
  state._categories = cats;
  const editing = !!item;
  const p = item || {
    name: '',
    amount: '',
    categoryId: cats.find((c) => c.kind === 'expense' && c.scope === 'personal')?.id,
    scope: 'personal',
    cadence: 'monthly',
    month: new Date().getUTCMonth() + 1,
    note: '',
    active: true,
  };

  const { bd, close } = modal(`
    <h2>${editing ? 'Modifica voce prevista' : 'Nuova voce prevista'}</h2>
    <form id="pl-form">
      <div class="field">
        <label for="pname">Nome</label>
        <input id="pname" name="name" required maxlength="80" value="${escapeHtml(p.name)}"
               placeholder="Es. Affitto, Assicurazione auto, Tasse" />
      </div>
      <div class="segment" id="pcad-seg" style="margin-bottom:14px">
        <button type="button" data-c="monthly" class="${p.cadence === 'monthly' ? 'active' : ''}">Ogni mese</button>
        <button type="button" data-c="yearly" class="${p.cadence === 'yearly' ? 'active' : ''}">Una volta l'anno</button>
      </div>
      <div class="row-2">
        <div class="field">
          <label for="pamount">Importo (€)</label>
          <input id="pamount" name="amount" type="number" step="0.01" min="0.01" required
                 inputmode="decimal" value="${p.amount || ''}" />
        </div>
        <div class="field" id="pmonth-field" ${p.cadence === 'yearly' ? '' : 'hidden'}>
          <label for="pmonth">Mese</label>
          <select id="pmonth" name="month">
            ${MONTHS_LONG.map(
              (m, i) => `<option value="${i + 1}" ${p.month === i + 1 ? 'selected' : ''}>${capitalize(m)}</option>`
            ).join('')}
          </select>
        </div>
      </div>
      ${catField('pcat', 'Categoria', 'categoryId')}
      <div class="field">
        <label>Ambito</label>
        <label class="switch-row">
          <span class="switch-label personal ${p.scope === 'personal' ? 'on' : ''}">${icons.person}Personale</span>
          <span class="switch">
            <input type="checkbox" id="pscope" ${p.scope === 'home' ? 'checked' : ''} />
            <span class="switch-track"></span>
          </span>
          <span class="switch-label home ${p.scope === 'home' ? 'on' : ''}">${icons.home}Casa</span>
        </label>
      </div>
      <div class="field">
        <label for="pnote">Nota</label>
        <input id="pnote" name="note" maxlength="280" value="${escapeHtml(p.note || '')}" placeholder="Facoltativa" />
      </div>
      <label class="switch-row" style="margin-bottom:4px">
        <span class="switch">
          <input type="checkbox" id="pactive" ${p.active ? 'checked' : ''} />
          <span class="switch-track"></span>
        </span>
        <span class="switch-label on">Attiva</span>
      </label>
      <span class="error" id="pl-err"></span>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="pl-cancel">Annulla</button>
        <button type="submit" class="btn primary">${editing ? 'Salva' : 'Crea'}</button>
      </div>
    </form>
  `);

  const form = bd.querySelector('#pl-form');
  let cadence = p.cadence;
  let scope = p.scope;
  const pcat = form.querySelector('#pcat');
  const fillCats = (sel = p.categoryId) => {
    pcat.innerHTML =
      '<option value="">Senza categoria</option>' +
      cats
        .filter((c) => c.kind === 'expense' && c.scope === scope)
        .map((c) => `<option value="${c.id}" ${String(c.id) === String(sel) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`)
        .join('');
  };
  fillCats();
  wireQuickCat(form, { selectId: 'pcat', cats, getKind: () => 'expense', getScope: () => scope, refill: fillCats });

  form.querySelector('#pcad-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    cadence = b.dataset.c;
    form.querySelectorAll('#pcad-seg button').forEach((x) => x.classList.toggle('active', x === b));
    form.querySelector('#pmonth-field').hidden = cadence !== 'yearly';
  });

  const scopeInput = form.querySelector('#pscope');
  scopeInput.addEventListener('change', () => {
    scope = scopeInput.checked ? 'home' : 'personal';
    form.querySelector('.switch-label.personal').classList.toggle('on', scope === 'personal');
    form.querySelector('.switch-label.home').classList.toggle('on', scope === 'home');
    fillCats(pcat.value || p.categoryId);
  });

  form.querySelector('#pl-cancel').addEventListener('click', close);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const body = {
      name: fd.name,
      amount: Number(fd.amount),
      cadence,
      month: cadence === 'yearly' ? Number(fd.month) : null,
      categoryId: fd.categoryId ? Number(fd.categoryId) : null,
      scope,
      note: fd.note || '',
      active: form.querySelector('#pactive').checked,
    };
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (editing) await api.patch(`/api/planned/${item.id}`, body);
      else await api.post('/api/planned', body);
      close();
      toast(editing ? 'Voce aggiornata' : 'Voce creata');
      onChange?.();
    } catch (ex) {
      form.querySelector('#pl-err').textContent = ex.details?.[0]?.message || ex.message;
      btn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ conti */
async function viewConti(main) {
  const { accounts } = await api.accounts();
  state._accounts = null; // drop modal cache; it will refetch

  main.innerHTML = '';
  main.appendChild(
    h(`
    <div>
      <a class="back-link" href="#/impostazioni">${icons.chevronL}Impostazioni</a>
      <div class="page-head">
        <div><h1>Conti</h1><p>Da associare ai movimenti, come le categorie</p></div>
        <button class="btn primary" id="add-acc">${icons.plus}<span>Nuovo</span></button>
      </div>
      <div class="card">
        ${
          accounts.length
            ? accounts
                .map(
                  (acc) => `
          <div class="cat-row" data-id="${acc.id}">
            <span class="dot" style="background:${acc.color}"></span>
            <div class="meta">
              <span class="name">${escapeHtml(acc.name)}</span>
              <span class="pill">${escapeHtml(ACCOUNT_KINDS[acc.kind] || acc.kind)}</span>
            </div>
            <div class="row-tail">
              <span class="count">${acc.tx_count} mov.</span>
              <button class="icon-btn edit-acc" aria-label="Modifica">${icons.edit}</button>
              <button class="icon-btn del-acc" aria-label="Elimina">${icons.trash}</button>
            </div>
          </div>`
                )
                .join('')
            : emptyState('Nessun conto. Creane uno (es. «Contanti», «Conto corrente»).')
        }
      </div>
    </div>
  `)
  );

  main.querySelector('#add-acc').addEventListener('click', () => openAccountModal(null, () => viewConti(main)));
  main.querySelectorAll('.edit-acc').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.closest('.cat-row').dataset.id;
      openAccountModal(accounts.find((a) => String(a.id) === id), () => viewConti(main));
    })
  );
  main.querySelectorAll('.del-acc').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.closest('.cat-row').dataset.id;
      if (!confirm('Eliminare questo conto? I movimenti collegati restano, senza conto.')) return;
      try {
        await api.del(`/api/accounts/${id}`);
        toast('Conto eliminato');
        viewConti(main);
      } catch (e) {
        toast(e.message, 'error');
      }
    })
  );
}

function openAccountModal(acc = null, onChange) {
  const editing = !!acc;
  const a = acc || { name: '', kind: 'bank', color: '#6c8cff' };
  const { bd, close } = modal(`
    <h2>${editing ? 'Modifica conto' : 'Nuovo conto'}</h2>
    <form id="acc-form">
      <div class="field">
        <label for="aname">Nome</label>
        <input id="aname" name="name" required maxlength="60" value="${escapeHtml(a.name)}" placeholder="Es. Conto corrente" />
      </div>
      <div class="row-2">
        <div class="field">
          <label for="akind">Tipo</label>
          <select id="akind" name="kind">
            ${Object.entries(ACCOUNT_KINDS)
              .map(([v, l]) => `<option value="${v}" ${a.kind === v ? 'selected' : ''}>${l}</option>`)
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="acolor">Colore</label>
          <input id="acolor" name="color" type="color" value="${a.color}" style="height:44px;padding:4px" />
        </div>
      </div>
      <span class="error" id="acc-err"></span>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="acc-cancel">Annulla</button>
        <button type="submit" class="btn primary">${editing ? 'Salva' : 'Crea'}</button>
      </div>
    </form>
  `);
  const form = bd.querySelector('#acc-form');
  form.querySelector('#acc-cancel').addEventListener('click', close);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (editing) await api.patch(`/api/accounts/${acc.id}`, { name: fd.name, kind: fd.kind, color: fd.color });
      else await api.post('/api/accounts', { name: fd.name, kind: fd.kind, color: fd.color });
      close();
      toast(editing ? 'Conto aggiornato' : 'Conto creato');
      onChange?.();
    } catch (ex) {
      form.querySelector('#acc-err').textContent = ex.details?.[0]?.message || ex.message;
      btn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ guida */
const GUIDE_STEPS = [
  {
    title: 'Aggiungere un movimento',
    body: `Premi <strong>Aggiungi</strong> in cima a «Movimenti» (o il pulsante <span class="guide-inline-icon">${icons.plus}</span> in basso a destra, da qualsiasi schermata) per registrare un'entrata o un'uscita. Scegli tipo e ambito con gli interruttori in alto, poi compila descrizione, importo, data, categoria e conto.`,
    shots: [
      { src: '/img/guide/movimenti.png', alt: 'Elenco dei movimenti con entrate e uscite' },
      { src: '/img/guide/nuovo-movimento.png', alt: 'Form per aggiungere un nuovo movimento' },
    ],
  },
  {
    title: 'Gestire le categorie',
    body: `In «Impostazioni → Categorie» trovi le voci con cui classifichi spese ed entrate, separate per ambito (Personale / Casa). Premi <strong>Nuova</strong> per crearne una, scegliendo nome, tipo, colore e ambito; usa le icone a fianco di ogni voce per modificarla o eliminarla.`,
    shots: [
      { src: '/img/guide/categorie.png', alt: 'Elenco delle categorie di spesa e di entrata' },
      { src: '/img/guide/nuova-categoria.png', alt: 'Form per creare una nuova categoria' },
    ],
  },
  {
    title: 'Gestire i conti',
    body: `In «Impostazioni → Conti» gestisci i conti a cui puoi associare i movimenti (contanti, conto corrente, carta…). Premi <strong>Nuovo</strong> per aggiungerne uno, oppure modifica o elimina quelli esistenti dalla lista.`,
    shots: [{ src: '/img/guide/conti.png', alt: 'Elenco dei conti configurati' }],
  },
  {
    title: 'Gestire le spese fisse',
    body: `In «Spese fisse» crei regole ricorrenti (affitto, abbonamenti, stipendio…) che generano automaticamente un movimento ogni mese, o una volta l'anno, il giorno indicato. Ogni regola ha una data di inizio (se è nel passato, i movimenti arretrati si creano subito: cambiandola, i movimenti già generati si spostano con la data finale) e puoi limitarla a un numero di rate. Disattivando una regola smette di generare movimenti senza cancellare lo storico; i movimenti che genera hanno il badge «fissa». Se ne elimini uno, l'app ti chiede se aggiornare lo stato delle rate.<br><br>Nella scheda <strong>«Da pagare»</strong> di Spese fisse registri invece i bollettini che paghi tu a mano, come le rate del condominio: crei un piano con le rate e le scadenze (puoi correggerle una per una), e quando paghi premi «Paga» per creare il movimento e vedere l'avanzamento. Puoi anche registrare un movimento normale e scegliere il «Piano di pagamento» (e la rata) nel modulo: la descrizione si compila da sola, ad esempio «Lavori extra 2026 3 di 14». Toccando un piano vedi tutti i movimenti collegati, che puoi modificare o eliminare: il piano si aggiorna di conseguenza. Se all'apertura dell'app ci sono rate scadute o in scadenza oggi compare un avviso, che sparisce quando registri il pagamento; sul menu c'è anche un badge col numero di rate da pagare.<br><br>Nella scheda <strong>«Finanziamenti»</strong> registri gli acquisti a rate, con finanziaria, prezzo, anticipo e le rate già pagate prima di usare l'app. Ogni finanziamento ha l'<strong>addebito manuale</strong> (premi «Paga») oppure <strong>automatico</strong>: il movimento si crea da solo il giorno della scadenza, per le rate da quando lo attivi. Se la banca respinge un addebito, elimina il movimento: la rata torna da pagare e non viene ricreata.`,
    shots: [
      { src: '/img/guide/spese-fisse.png', alt: 'Elenco delle spese fisse configurate' },
      { src: '/img/guide/nuova-spesa-fissa.png', alt: 'Form per creare una nuova spesa fissa' },
    ],
  },
];

async function viewGuida(main) {
  main.innerHTML = '';
  main.appendChild(
    h(`
    <div>
      <a class="back-link" href="#/impostazioni">${icons.chevronL}Impostazioni</a>
      <div class="page-head">
        <div><h1>Guida</h1><p>Come usare l'app, passo per passo</p></div>
      </div>
      ${GUIDE_STEPS.map(
        (step, i) => `
        <h2 class="section-title">${i + 1}. ${escapeHtml(step.title)}</h2>
        <div class="card card-pad guide-step">
          <p class="muted" style="font-size:.92rem;line-height:1.5;margin-bottom:14px">${step.body}</p>
          <div class="guide-shots">
            ${step.shots
              .map((s) => `<img class="guide-shot" src="${s.src}" alt="${escapeHtml(s.alt)}" loading="lazy" />`)
              .join('')}
          </div>
        </div>`
      ).join('')}
    </div>
  `)
  );
}

/* ------------------------------------------------------------------ impostazioni */
async function viewImpostazioni(main) {
  let payload, version;
  try {
    [payload, version] = await Promise.all([api.backups(), api.version()]);
  } catch (e) {
    main.innerHTML = `<div class="empty">${escapeHtml(e.message)}</div>`;
    return;
  }
  const verLabel = version.shaShort
    ? version.shaShort + (version.committedAt ? ' · ' + new Date(version.committedAt).toLocaleDateString('it-IT') : '')
    : 'sconosciuta';

  main.innerHTML = '';
  main.appendChild(
    h(`
    <div>
      <div class="page-head">
        <div><h1>Impostazioni</h1><p>Configurazione, aggiornamenti e backup</p></div>
      </div>

            <h2 class="section-title">Interfaccia (UI)</h2>
      <div class="card card-pad" id="ui-settings-card" style="margin-bottom:16px">
        <div style="margin-bottom:12px">
          <div style="font-weight:700;font-size:0.95rem">Stile Dashboard</div>
          <p class="muted" style="font-size:0.86rem;margin-top:2px">Scegli quale versione della Dashboard utilizzare.</p>
        </div>
        <div class="segment" id="dash-ui-seg" style="max-width:360px">
          <button type="button" data-ui="g-flash" class="${state.dashUI === 'g-flash' ? 'active' : ''}">⚡ G-Flash (Nuova)</button>
          <button type="button" data-ui="classic" class="${state.dashUI === 'classic' ? 'active' : ''}">🏛️ Classic (Originale)</button>
        </div>
        <div class="muted" style="font-size:0.84rem;margin-top:10px" id="dash-ui-desc">
          ${state.dashUI === 'classic'
            ? 'Modalità Classic: il layout originale di Soldi con le 2 card entrate/uscite e i grafici standard.'
            : 'Modalità G-Flash: cockpit moderno con 4 KPI in evidenza, grafici interattivi e pulsante movimento rapido.'}
        </div>
      </div>
<h2 class="section-title">Configurazione</h2>
      <div class="card" style="margin-bottom:6px">
        ${SETTINGS_LINKS.map(
          (s) => `
        <a class="settings-link" href="#/${s.id}">
          <span class="settings-ico">${s.icon}</span>
          <div class="meta"><div class="name">${escapeHtml(s.label)}</div><div class="desc">${escapeHtml(s.desc)}</div></div>
          <span class="chev">${icons.chevronR}</span>
        </a>`
        ).join('')}
      </div>

      ${
        version.isAdmin
          ? `
      <h2 class="section-title">Aggiornamento</h2>
      <div class="card card-pad" id="update-card">
        <div class="kv"><span>Versione installata</span><span class="mono">${escapeHtml(verLabel)}</span></div>
        <div id="update-status" class="muted" style="font-size:.9rem;margin:10px 0">
          ${
            version.repoAvailable
              ? 'Premi «Controlla» per vedere se c’è una versione più recente.'
              : 'Aggiornamento dall’app non disponibile su questa installazione — usa <span class="mono">./scripts/update.sh</span> sul server.'
          }
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" id="check-update" ${version.repoAvailable ? '' : 'disabled'}>${icons.refresh}<span>Controlla aggiornamenti</span></button>
          <button class="btn primary" id="do-update" hidden>${icons.download}<span>Aggiorna ora</span></button>
        </div>
      </div>
`
          : ''
      }

      <h2 class="section-title">Backup</h2>
      <div class="page-head" style="margin:0 0 12px">
        <p class="muted" style="font-size:.9rem">Copie CSV dei tuoi dati</p>
        <button class="btn primary" id="mk-backup">${icons.download}<span>Crea backup adesso</span></button>
      </div>

      <div class="card card-pad">
        <p class="muted" style="font-size:.9rem">
          Un backup dei <strong>tuoi dati</strong> viene creato automaticamente ogni
          <strong>domenica alle 03:00</strong> nella cartella
          <span class="mono">${escapeHtml(payload.dir)}</span> del container, montata sul tuo computer in <span class="mono">./backups</span>.
          Vengono conservati gli ultimi 8. Il backup completo dell'installazione (tutti gli utenti,
          per un disastro totale) non è gestibile da qui: resta solo da terminale sul server.
        </p>
      </div>

      <h2 class="section-title">I tuoi backup</h2>
      <p class="muted" style="font-size:.85rem;margin:-8px 0 10px">
        Il ripristino <strong>sostituisce tutti i tuoi dati</strong> con quelli del backup scelto —
        gli altri utenti non vengono toccati. Un disastro totale (server perso) resta gestito
        dall'amministratore da terminale.
      </p>
      <div class="card" id="bk-list">
        ${
          payload.backups.length
            ? payload.backups
                .map(
                  (b) => `
          <div class="cat-row" data-name="${escapeHtml(b.name)}">
            <span class="dot" style="background:var(--brand)"></span>
            <div class="meta">
              <div class="name mono">${escapeHtml(b.name)}</div>
              <div class="count">${b.createdAt ? new Date(b.createdAt).toLocaleString('it-IT') : '—'} · ${
                    b.label || 'auto'
                  }${b.tables ? ` · ${b.tables.transactions?.rows ?? 0} movimenti` : ''}</div>
            </div>
            <div class="row-tail">
              <button class="btn ghost restore-bk" type="button">${icons.restore}<span>Ripristina</span></button>
            </div>
          </div>`
                )
                .join('')
            : '<div class="cat-row muted">Ancora nessun backup. Creane uno con il pulsante qui sopra.</div>'
        }
      </div>

      <h2 class="section-title">Account</h2>
      <div class="card card-pad">
        <div class="kv"><span>${escapeHtml(state.user?.email || '')}</span></div>
        <button class="btn danger" id="imp-logout" style="margin-top:12px">${icons.logout}<span>Esci</span></button>
      </div>
    </div>
  `)
  );

  main.querySelector('#imp-logout').addEventListener('click', doLogout);

  main.querySelector('#mk-backup').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const r = await api.post('/api/backups');
      toast(`Backup creato: ${r.created}`);
      viewImpostazioni(main);
    } catch (ex) {
      toast(ex.message, 'error');
      e.target.disabled = false;
    }
  });

  main.querySelectorAll('.restore-bk').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const name = btn.closest('.cat-row').dataset.name;
      if (
        !confirm(
          `Ripristinare il backup «${name}»?\n\nTutti i tuoi dati attuali (movimenti, categorie, conti, spese fisse) verranno sostituiti con quelli del backup. L'operazione non è reversibile.`
        )
      )
        return;
      btn.disabled = true;
      try {
        await api.post(`/api/backups/${encodeURIComponent(name)}/restore`);
        state._categories = null;
        state._accounts = null;
        toast('Ripristino completato');
        viewImpostazioni(main);
      } catch (ex) {
        toast(ex.message, 'error');
        btn.disabled = false;
      }
    })
  );

  // Stile Dashboard (G-Flash / Classic): la scelta resta in questo dispositivo (localStorage).
  main.querySelector('#dash-ui-seg')?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ui]');
    if (!b) return;
    const ui = b.dataset.ui === 'classic' ? 'classic' : 'g-flash';
    state.dashUI = ui;
    try {
      localStorage.setItem('soldi_dash_ui', ui);
    } catch {
      /* archivio non disponibile: la scelta vale solo fino alla chiusura */
    }
    main.querySelectorAll('#dash-ui-seg button').forEach((x) => x.classList.toggle('active', x === b));
    main.querySelector('#dash-ui-desc').textContent =
      ui === 'classic'
        ? 'Modalità Classic: il layout originale di Soldi con le 2 card entrate/uscite e i grafici standard.'
        : 'Modalità G-Flash: cockpit moderno con 4 KPI in evidenza, grafici interattivi e pulsante movimento rapido.';
  });

  const statusEl = main.querySelector('#update-status');
  const doBtn = main.querySelector('#do-update');
  main.querySelector('#check-update')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    statusEl.textContent = 'Controllo in corso…';
    try {
      const r = await api.checkUpdate();
      if (!r.supported) {
        statusEl.textContent = 'Controllo non disponibile su questa installazione.';
      } else if (r.upToDate) {
        statusEl.textContent = 'Sei all’ultima versione ✓';
        doBtn.hidden = true;
      } else {
        statusEl.innerHTML =
          `<strong>${r.behind} aggiornament${r.behind === 1 ? 'o' : 'i'} disponibil${r.behind === 1 ? 'e' : 'i'}</strong> ` +
          `(${escapeHtml(r.localShort)} → ${escapeHtml(r.remoteShort)})` +
          (r.log.length ? `<br><span class="mono" style="font-size:.8rem">${r.log.map(escapeHtml).join('<br>')}</span>` : '');
        doBtn.hidden = !version.selfUpdateEnabled;
        if (!version.selfUpdateEnabled) {
          statusEl.innerHTML +=
            `<br><br>Per aggiornare: <span class="mono">./scripts/update.sh</span> sul server, ` +
            `oppure abilita <span class="mono">SELF_UPDATE_ENABLED=true</span>.`;
        }
      }
    } catch (ex) {
      statusEl.textContent = 'Errore: ' + ex.message;
    } finally {
      e.currentTarget.disabled = false;
    }
  });

  doBtn?.addEventListener('click', async () => {
    if (!confirm('Aggiornare adesso? L’app si riavvia: sarà irraggiungibile per ~1 minuto.')) return;
    doBtn.disabled = true;
    statusEl.textContent = 'Aggiornamento in corso… (git pull + riavvio)';
    try {
      const r = await api.runUpdate();
      if (!r.updated) {
        statusEl.textContent = r.message || 'Già aggiornato.';
        doBtn.disabled = false;
        return;
      }
      if (r.deps === 'rebuild_needed') {
        alert('Questa versione cambia le dipendenze: per completare l’aggiornamento esegui ./soldi update sul server.');
      }
      statusEl.textContent = `Aggiornato a ${r.to}. Riavvio in corso, attendo che l’app torni online…`;
      // poll health then version
      for (let i = 0; i < 60; i++) {
        await new Promise((res) => setTimeout(res, 2000));
        try {
          const v = await api.version();
          if (v.shaShort && v.shaShort !== version.shaShort) {
            toast('App aggiornata ✓');
            location.reload();
            return;
          }
        } catch {
          /* container still restarting */
        }
      }
      statusEl.textContent = 'Riavvio più lungo del previsto. Ricarica la pagina tra poco.';
    } catch (ex) {
      statusEl.textContent = 'Errore: ' + (ex.message || 'aggiornamento non riuscito');
      doBtn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ tx rows */
function scopeBadge(scope) {
  const s = SCOPES[scope];
  if (!s) return '';
  return `<span class="scope-badge ${scope}">${s.icon()}${s.short}</span>`;
}

// "vs media 3 mesi" chip for a category in the dashboard donut legend.
// Spending more than usual = red (up), less = green (down).
function categoryDelta(c) {
  if (c.prevAvg == null || c.prevAvg < 0.5) return '';
  const raw = Math.round(((c.total - c.prevAvg) / c.prevAvg) * 100);
  const title = ` title="vs media 3 mesi (${escapeHtml(fmtEur(c.prevAvg))}/mese)"`;
  if (Math.abs(raw) < 3) return `<span class="cdelta flat"${title}>≈</span>`;
  const pct = Math.min(Math.abs(raw), 999);
  return `<span class="cdelta ${raw > 0 ? 'up' : 'down'}"${title}>${raw > 0 ? '▲' : '▼'} ${pct}%</span>`;
}

// Sub-line on a dashboard KPI card: "Pers. X · Casa Y" (only when not filtered).
function statSplit(block, key) {
  if (state.scope !== '' || !block.personal) {
    return `<span class="sub">${escapeHtml(periodLabel(state.period, state.anchor))}</span>`;
  }
  const p = key === 'net' ? block.personal.net : block.personal[key];
  const hh = key === 'net' ? block.home.net : block.home[key];
  return `<span class="sub stat-split">
    <span>${icons.person}${fmtEur(p)}</span>
    <span>${icons.home}${fmtEur(hh)}</span>
  </span>`;
}

// Quota percentuale di una voce sul totale («<1%» sotto l'uno per cento).
function shareChip(value, total) {
  if (!(total > 0) || !(value > 0)) return '';
  const pct = (value / total) * 100;
  return `<span class="share">${pct < 1 ? '<1' : Math.round(pct)}%</span>`;
}

// Freccia di variazione rispetto al mese scorso: spendere di più = rosso, di meno = verde.
function deltaChip(current, previous, title) {
  if (current == null || previous == null || previous < 0.5) return '';
  const raw = Math.round(((current - previous) / previous) * 100);
  const t = ` title="${escapeHtml(title)}"`;
  if (Math.abs(raw) < 3) return `<span class="ins-delta flat"${t}>≈</span>`;
  return `<span class="ins-delta ${raw > 0 ? 'up' : 'down'}"${t}>${raw > 0 ? '▲' : '▼'} ${Math.min(Math.abs(raw), 999)}%</span>`;
}

const dmShort = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

// Tre indicatori delle uscite del mese dell'ancora: media al giorno (con e senza spese fisse), picco e
// stima di fine mese (o, per un mese chiuso, quanto è rimasto delle entrate).
function insightTilesClassic(ins, month) {
  if (!ins) return '';
  const monthName = capitalize(dtfMonth.format(parseISO(state.anchor)));
  const comparable = !ins.isCurrent || ins.daysElapsed >= 5;
  const prevMonthName = ins.prev ? dtfMonth.format(parseISO(`${ins.prev.month}-01`)).split(' ')[0] : '';
  const tooEarly = ins.isCurrent && ins.daysElapsed < 3 && ins.prev && ins.prev.avgPerDay != null;
  const avg = tooEarly
    ? `
    <div class="ins-tile">
      <span class="ins-label">Media al giorno</span>
      <span class="ins-value">—</span>
      <span class="ins-sub">troppo presto: ${ins.daysElapsed === 1 ? '1 solo giorno' : `${ins.daysElapsed} giorni`} di dati</span>
      <span class="ins-sub">${escapeHtml(prevMonthName)}: <strong>${fmtEur(ins.prev.avgPerDay)}</strong> · senza fisse <strong>${fmtEur(ins.prev.avgPerDayVariable)}</strong></span>
    </div>`
    : `
    <div class="ins-tile">
      <span class="ins-label">Media al giorno</span>
      <span class="ins-value">${ins.avgPerDay == null ? '—' : fmtEur(ins.avgPerDay)}${
        comparable ? deltaChip(ins.avgPerDay, ins.prev.avgPerDay, `vs ${prevMonthName} (${fmtEur(ins.prev.avgPerDay)}/giorno)`) : ''
      }</span>
      <span class="ins-sub">${
        ins.avgPerDayVariable == null
          ? 'nessun dato'
          : `senza fisse <strong>${fmtEur(ins.avgPerDayVariable)}</strong>${
              comparable ? deltaChip(ins.avgPerDayVariable, ins.prev.avgPerDayVariable, `senza fisse, vs ${prevMonthName} (${fmtEur(ins.prev.avgPerDayVariable)}/giorno)`) : ''
            }`
      }</span>
    </div>`;

  const peak = ins.peak
    ? `
    <div class="ins-tile">
      <span class="ins-label">Picco di spesa</span>
      <span class="ins-value">${fmtEur(ins.peak.amount)}</span>
      <span class="ins-sub">${escapeHtml(ins.peak.category || ins.peak.note || 'Spesa')} · ${dmShort(ins.peak.date)}</span>
      ${
        ins.peakDay
          ? `<span class="ins-sub">giorno più caro <strong>${dmShort(ins.peakDay.date)}</strong> · ${fmtEur(ins.peakDay.amount)}</span>`
          : ''
      }
    </div>`
    : `
    <div class="ins-tile">
      <span class="ins-label">Picco di spesa</span>
      <span class="ins-value">—</span>
      <span class="ins-sub">nessuna spesa variabile</span>
    </div>`;

  const third =
    ins.projection != null
      ? `
    <div class="ins-tile">
      <span class="ins-label">Stima a fine mese</span>
      <span class="ins-value">${fmtEur(ins.projection)}${deltaChip(ins.projection, ins.prev.expense, `vs ${prevMonthName} (${fmtEur(ins.prev.expense)})`)}</span>
      <span class="ins-sub">fisse registrate + variabili alla media</span>
    </div>`
      : (() => {
          const inc = month?.income || 0;
          const net = month?.net || 0;
          return `
    <div class="ins-tile">
      <span class="ins-label">Risparmio del mese</span>
      <span class="ins-value ${net >= 0 ? 'pos' : 'neg'}">${fmtEur(net)}</span>
      <span class="ins-sub">${inc > 0 ? `<strong>${Math.round((net / inc) * 100)}%</strong> delle entrate` : 'nessuna entrata'}</span>
    </div>`;
        })();

  return `
    <div class="ins-caption">${escapeHtml(monthName)}</div>
    <div class="ins-grid">${avg}${peak}${third}</div>`;
}

function insightTilesFlash(ins, month) {
  if (!ins) return '';
  const monthName = capitalize(dtfMonth.format(parseISO(state.anchor)));
  const comparable = !ins.isCurrent || ins.daysElapsed >= 5;
  const prevMonthName = ins.prev ? dtfMonth.format(parseISO(`${ins.prev.month}-01`)).split(' ')[0] : '';
  const tooEarly = ins.isCurrent && ins.daysElapsed < 3 && ins.prev && ins.prev.avgPerDay != null;
  const avg = tooEarly
    ? `
    <div class="ins-tile">
      <span class="ins-label">Media al giorno</span>
      <span class="ins-value">—</span>
      <span class="ins-sub">troppo presto: ${ins.daysElapsed === 1 ? '1 solo giorno' : `${ins.daysElapsed} giorni`} di dati</span>
      <span class="ins-sub">${escapeHtml(prevMonthName)}: <strong>${fmtEur(ins.prev.avgPerDay)}</strong> · senza fisse <strong>${fmtEur(ins.prev.avgPerDayVariable)}</strong></span>
    </div>`
    : `
    <div class="ins-tile">
      <span class="ins-label">Media al giorno</span>
      <span class="ins-value">${ins.avgPerDay == null ? '—' : fmtEur(ins.avgPerDay)}${
        comparable ? deltaChip(ins.avgPerDay, ins.prev.avgPerDay, `vs ${prevMonthName} (${fmtEur(ins.prev.avgPerDay)}/giorno)`) : ''
      }</span>
      <span class="ins-sub">${
        ins.avgPerDayVariable == null
          ? 'nessun dato'
          : `senza fisse <strong>${fmtEur(ins.avgPerDayVariable)}</strong>${
              comparable ? deltaChip(ins.avgPerDayVariable, ins.prev.avgPerDayVariable, `senza fisse, vs ${prevMonthName} (${fmtEur(ins.prev.avgPerDayVariable)}/giorno)`) : ''
            }`
      }</span>
    </div>`;

  const peak = ins.peak
    ? `
    <div class="ins-tile">
      <span class="ins-label">Picco di spesa</span>
      <span class="ins-value">${fmtEur(ins.peak.amount)}</span>
      <span class="ins-sub">${escapeHtml(ins.peak.category || ins.peak.note || 'Spesa')} · ${dmShort(ins.peak.date)}</span>
      ${
        ins.peakDay
          ? `<span class="ins-sub">giorno più caro <strong>${dmShort(ins.peakDay.date)}</strong> · ${fmtEur(ins.peakDay.amount)}</span>`
          : ''
      }
    </div>`
    : `
    <div class="ins-tile">
      <span class="ins-label">Picco di spesa</span>
      <span class="ins-value">—</span>
      <span class="ins-sub">nessuna spesa variabile</span>
    </div>`;

  const third =
    ins.projection != null
      ? `
    <div class="ins-tile">
      <span class="ins-label">Stima a fine mese</span>
      <span class="ins-value">${fmtEur(ins.projection)}${deltaChip(ins.projection, ins.prev.expense, `vs ${prevMonthName} (${fmtEur(ins.prev.expense)})`)}</span>
      <span class="ins-sub">fisse registrate + variabili alla media</span>
    </div>`
      : (() => {
          const inc = month?.income || 0;
          const net = month?.net || 0;
          return `
    <div class="ins-tile">
      <span class="ins-label">Risparmio del mese</span>
      <span class="ins-value ${net >= 0 ? 'pos' : 'neg'}">${fmtEur(net)}</span>
      <span class="ins-sub">${inc > 0 ? `<strong>${Math.round((net / inc) * 100)}%</strong> delle entrate` : 'nessuna entrata'}</span>
    </div>`;
        })();

  const fourth = ins?.expense > 0
    ? `
    <div class="ins-tile">
      <span class="ins-label">Spese Fisse</span>
      <span class="ins-value">${ins.fixedShare ?? 0}%</span>
      <span class="ins-sub">fisse <strong>${fmtEur(ins.fixed)}</strong> · var. <strong>${fmtEur(ins.variable)}</strong></span>
      ${ins.prev?.fixedShare != null ? `<span class="ins-sub">${escapeHtml(prevMonthName)}: ${ins.prev.fixedShare}%</span>` : ''}
    </div>`
    : `
    <div class="ins-tile">
      <span class="ins-label">Spese Fisse</span>
      <span class="ins-value">—</span>
      <span class="ins-sub">nessuna spesa fissa</span>
    </div>`;

  return `
    <div class="ins-grid">${avg}${peak}${third}${fourth}</div>`;
}

// Quanto pesano le spese fisse sulle uscite del mese (barra fisse / variabili).
function fixedShareBlock(ins) {
  if (!ins || !(ins.expense > 0)) return '';
  const pct = ins.fixedShare ?? 0;
  const prev = ins.prev?.fixedShare;
  const prevName = ins.prev ? dtfMonth.format(parseISO(`${ins.prev.month}-01`)).split(' ')[0] : '';
  return `
    <div class="fixed-share">
      <div class="fs-head"><span>Peso delle spese fisse sulle uscite</span><strong>${pct}%</strong></div>
      <div class="split-bar" role="img" aria-label="Spese fisse ${fmtEur(ins.fixed)}, variabili ${fmtEur(ins.variable)}">
        <span style="width:${pct}%;background:var(--warn)"></span>
        <span style="width:${100 - pct}%;background:var(--brand)"></span>
      </div>
      <div class="fs-legend">
        <span><i style="background:var(--warn)"></i>Fisse ${fmtEur(ins.fixed)}</span>
        <span><i style="background:var(--brand)"></i>Variabili ${fmtEur(ins.variable)}</span>
        ${prev != null ? `<span class="fs-prev">${escapeHtml(prevName)}: ${prev}%</span>` : ''}
      </div>
    </div>`;
}

function scopeSplitBlock(split) {
  const s = split || { personal: { expense: 0 }, home: { expense: 0 } };
  const pe = s.personal.expense || 0;
  const he = s.home.expense || 0;
  const tot = pe + he;
  const pct = tot > 0 ? Math.round((pe / tot) * 100) : 50;
  return `
    <div class="split-bar" role="img" aria-label="Personale ${fmtEur(pe)}, Casa ${fmtEur(he)}">
      <span style="width:${pct}%;background:var(--brand)"></span>
      <span style="width:${100 - pct}%;background:var(--accent)"></span>
    </div>
    <div class="legend" style="margin-top:12px">
      <div class="row"><span class="dot" style="background:var(--brand)"></span>Personale<span class="amt">${fmtEur(pe)}</span></div>
      <div class="row"><span class="dot" style="background:var(--accent)"></span>Casa<span class="amt">${fmtEur(he)}</span></div>
    </div>`;
}

function txRow(t) {
  const initial = (t.categoryName || '?').charAt(0).toUpperCase();
  const sub = [t.categoryName || 'Senza categoria', t.accountName, dtfShort.format(parseISO(t.occurredOn))]
    .filter(Boolean)
    .map(escapeHtml)
    .join(' · ');
  return `
    <div class="tx" data-id="${t.id}" data-rule="${t.recurringRuleId || ''}">
      <span class="swatch" style="background:${t.categoryColor || 'var(--ink-faint)'}">${escapeHtml(initial)}</span>
      <div class="meta">
        <div class="name">${escapeHtml(t.note || t.categoryName || (t.type === 'income' ? 'Entrata' : 'Spesa'))} ${scopeBadge(t.scope)}${
          t.recurringRuleId ? `<span class="scope-badge fissa">${icons.repeat}fissa</span>` : ''
        }${
          t.paymentPlanId
            ? `<span class="scope-badge rata" title="${escapeHtml(t.paymentPlanName)}">${icons.check}rata ${t.paymentNumber}/${t.paymentTotal}</span>`
            : ''
        }</div>
        <div class="cat">${sub}</div>
      </div>
      <span class="amount ${t.type}">${t.type === 'income' ? '+' : '−'}${fmtEur(t.amount)}</span>
      <span class="row-actions">
        <button class="icon-btn tx-edit" aria-label="Modifica">${icons.edit}</button>
        <button class="icon-btn tx-del" aria-label="Elimina">${icons.trash}</button>
      </span>
    </div>`;
}

// «2026-03» → «mar 2026»
const ymLabel = (ym) => `${MONTHS_SHORT[Number(ym.slice(5, 7)) - 1].toLowerCase()} ${ym.slice(0, 4)}`;

// Finestra di scelta con più pulsanti → il `value` del pulsante premuto, oppure null se si chiude
// (Esc, clic fuori) o si annulla.
function choiceModal({ title, body, buttons }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const { bd, close } = modal(
      `<h2>${escapeHtml(title)}</h2>
       <div class="choice-body">${body}</div>
       <div class="modal-actions choice-actions">${buttons
         .map((b, i) => `<button type="button" class="btn ${b.kind || ''}" data-i="${i}">${escapeHtml(b.label)}</button>`)
         .join('')}</div>`,
      () => finish(null)
    );
    bd.querySelectorAll('[data-i]').forEach((el) =>
      el.addEventListener('click', () => {
        finish(buttons[Number(el.dataset.i)].value);
        close();
      })
    );
    bd.querySelector('[data-i]')?.focus();
  });
}

// Eliminando il movimento di una rata di una spesa fissa a durata limitata si chiede se aggiornare
// lo stato delle rate. → { updateRates } oppure null se l'utente annulla.
async function askRateUpdate(txId, hasRule) {
  if (!hasRule) return { updateRates: false };
  let imp;
  try {
    imp = await api.get(`/api/transactions/${txId}/rate-impact`);
  } catch {
    return { updateRates: false }; // l'anteprima è un extra: senza, si elimina come sempre
  }
  if (!imp.applicable) return { updateRates: false };
  const unit = imp.cadence === 'yearly' ? 'occorrenza' : 'rata';
  const body = `
    <p>Questo movimento è la <strong>${unit} ${imp.number} di ${imp.total}</strong> della spesa fissa
       «${escapeHtml(imp.ruleName)}».</p>
    <p><strong>Elimina e aggiorna le rate</strong>: la ${unit} risulta non addebitata (da ${imp.doneBefore} a
       ${imp.doneAfter} di ${imp.total}) e l'ultima slitta da ${ymLabel(imp.endBefore)} a ${ymLabel(imp.endAfter)}${
         imp.willGenerateNow ? ' (il movimento corrispondente viene creato subito)' : ''
       }.</p>
    <p><strong>Elimina soltanto il movimento</strong>: la ${unit} resta contata come addebitata e le date non cambiano.</p>`;
  const choice = await choiceModal({
    title: 'Aggiornare lo stato delle rate?',
    body,
    buttons: [
      { label: 'Elimina e aggiorna le rate', value: 'update', kind: 'primary' },
      { label: 'Elimina soltanto il movimento', value: 'keep' },
      { label: 'Annulla', value: null, kind: 'ghost' },
    ],
  });
  return choice === null ? null : { updateRates: choice === 'update' };
}
const delTxUrl = (id, choice) => `/api/transactions/${id}${choice.updateRates ? '?updateRates=true' : ''}`;
const delTxToast = (choice) => (choice.updateRates ? 'Movimento eliminato · rate aggiornate' : 'Movimento eliminato');

function bindTxRows(container, onChange) {
  container.querySelectorAll('.tx-edit').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.closest('.tx').dataset.id;
      const { transactions } = await api.transactions(`limit=500`);
      const tx = transactions.find((t) => String(t.id) === id);
      openTxModal(tx, onChange);
    })
  );
  container.querySelectorAll('.tx-del').forEach((b) =>
    b.addEventListener('click', async () => {
      const row = b.closest('.tx');
      const id = row.dataset.id;
      const choice = await askRateUpdate(id, !!row.dataset.rule);
      if (!choice) return;
      row.hidden = true; // hide now; actually delete after the undo window
      const timer = setTimeout(async () => {
        try {
          await api.del(delTxUrl(id, choice));
          try {
            onChange();
          } catch {
            /* the view changed in the meantime — the delete still went through */
          }
        } catch (e) {
          row.hidden = false;
          toast(e.message, 'error');
        }
      }, 5000);
      toast(delTxToast(choice), {
        action: {
          label: 'Annulla',
          onClick: () => {
            clearTimeout(timer);
            row.hidden = false;
          },
        },
      });
    })
  );
}

/* ------------------------------------------------------------------ modals */
function modal(inner, onClose) {
  const bd = h(`<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true">${inner}</div></div>`);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    bd.remove();
    document.removeEventListener('keydown', esc);
    onClose?.();
  };
  function esc(ev) {
    if (ev.key === 'Escape') close();
  }
  bd.addEventListener('click', (e) => {
    if (e.target === bd) close();
  });
  document.addEventListener('keydown', esc);
  document.body.appendChild(bd);
  return { bd, close };
}

async function openTxModal(tx = null, onChange) {
  const cats = state._categories || (await api.categories()).categories;
  state._categories = cats;
  const accounts = state._accounts || (await api.accounts()).accounts;
  state._accounts = accounts;
  const editing = !!tx;
  // Piani di pagamento con rate ancora da saldare (più quella già saldata da questo movimento).
  let plans = [];
  try {
    plans = (await api.payments()).plans.filter((p) =>
      p.installments.some((i) => !i.paid || (tx && i.id === tx.paymentInstallmentId))
    );
  } catch {
    /* il collegamento al piano è un extra: senza, il movimento si registra come sempre */
  }
  const t = tx || {
    type: 'expense',
    amount: '',
    categoryId: cats.find((c) => c.kind === 'expense' && c.scope === 'personal')?.id,
    accountId: accounts[0]?.id ?? null,
    scope: 'personal',
    note: '',
    occurredOn: today(),
  };

  const { bd, close } = modal(`
    <h2>${editing ? 'Modifica movimento' : 'Nuovo movimento'}</h2>
    <form id="tx-form">
      <div class="row-2">
        <div class="field">
          <label>Tipo</label>
          <label class="switch-row">
            <span class="switch-label expense ${t.type === 'expense' ? 'on' : ''}">Uscita</span>
            <span class="switch type-switch">
              <input type="checkbox" id="typeSwitch" ${t.type === 'income' ? 'checked' : ''} />
              <span class="switch-track"></span>
            </span>
            <span class="switch-label income ${t.type === 'income' ? 'on' : ''}">Entrata</span>
          </label>
        </div>
        <div class="field">
          <label>Ambito</label>
          <label class="switch-row">
            <span class="switch-label personal ${t.scope === 'personal' ? 'on' : ''}">${icons.person}Personale</span>
            <span class="switch">
              <input type="checkbox" id="scope" name="scope" ${t.scope === 'home' ? 'checked' : ''} />
              <span class="switch-track"></span>
            </span>
            <span class="switch-label home ${t.scope === 'home' ? 'on' : ''}">${icons.home}Casa</span>
          </label>
        </div>
      </div>
      <div class="field">
        <label for="note">Descrizione</label>
        <input id="note" name="note" maxlength="280" autocomplete="off" list="tx-note-list"
               value="${escapeHtml(t.note || '')}" placeholder="Es. Spesa Esselunga, Stipendio" />
        <datalist id="tx-note-list"></datalist>
        <div class="suggest-line" id="tx-suggest" hidden></div>
      </div>
      <div class="row-2">
        <div class="field">
          <label for="amount">Importo (€)</label>
          <input id="amount" name="amount" type="number" step="0.01" min="0.01" required
                 inputmode="decimal" value="${t.amount || ''}" />
        </div>
        <div class="field">
          <label for="occurredOn">Data</label>
          <input id="occurredOn" name="occurredOn" type="date" required value="${t.occurredOn}" />
        </div>
      </div>
      ${catField('categoryId')}
      <div class="field">
        <label for="accountId">Conto</label>
        <select id="accountId" name="accountId">
          <option value="">Nessun conto</option>
          ${accounts
            .map(
              (acc) =>
                `<option value="${acc.id}" ${String(acc.id) === String(t.accountId) ? 'selected' : ''}>${escapeHtml(acc.name)}</option>`
            )
            .join('')}
        </select>
      </div>
      <div class="field" id="plan-field" ${plans.length && t.type === 'expense' ? '' : 'hidden'}>
        <label for="planId">Piano di pagamento</label>
        <select id="planId">
          <option value="">Nessuno</option>
          ${plans
            .map((p) => `<option value="${p.id}" ${String(p.id) === String(t.paymentPlanId) ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
            .join('')}
        </select>
        <select id="instId" style="margin-top:8px" aria-label="Rata del piano" hidden></select>
        <span class="muted" id="plan-hint" style="font-size:.82rem"></span>
      </div>
      <span class="error" id="tx-err"></span>
      <div class="modal-actions">
        ${editing ? '<button type="button" class="btn danger" id="tx-delete">Elimina</button>' : ''}
        <button type="button" class="btn ghost" id="tx-cancel">Annulla</button>
        <button type="submit" class="btn primary">${editing ? 'Salva' : 'Aggiungi'}</button>
      </div>
    </form>
  `);

  const form = bd.querySelector('#tx-form');
  let type = t.type;
  let scope = t.scope;
  const catSelect = form.querySelector('#categoryId');
  const fillCats = (sel = t.categoryId) => {
    const opts = cats.filter((c) => c.kind === type && c.scope === scope);
    catSelect.innerHTML =
      '<option value="">Senza categoria</option>' +
      opts.map((c) => `<option value="${c.id}" ${String(c.id) === String(sel) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
  };
  fillCats();
  wireQuickCat(form, { selectId: 'categoryId', cats, getKind: () => type, getScope: () => scope, refill: fillCats });

  const typeSwitch = form.querySelector('#typeSwitch');
  const syncType = () => {
    type = typeSwitch.checked ? 'income' : 'expense';
    form.querySelector('.switch-label.expense').classList.toggle('on', type === 'expense');
    form.querySelector('.switch-label.income').classList.toggle('on', type === 'income');
    fillCats(catSelect.value || t.categoryId);
    planField.hidden = !plans.length || type !== 'expense';
    askSug();
  };
  typeSwitch.addEventListener('change', syncType);

  const scopeInput = form.querySelector('#scope');
  const syncScope = () => {
    scope = scopeInput.checked ? 'home' : 'personal';
    form.querySelector('.switch-label.personal').classList.toggle('on', scope === 'personal');
    form.querySelector('.switch-label.home').classList.toggle('on', scope === 'home');
    fillCats(catSelect.value || t.categoryId);
    askSug();
  };
  scopeInput.addEventListener('change', syncScope);

  // --- collegamento a un piano di pagamento: descrizione «<piano> <n> di <totale>» in automatico ---
  const planField = form.querySelector('#plan-field');
  const planSel = form.querySelector('#planId');
  const instSel = form.querySelector('#instId');
  const planHint = form.querySelector('#plan-hint');
  const amountInput = form.querySelector('#amount');
  const dmyDate = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
  const planById = (id) => plans.find((p) => String(p.id) === String(id));
  const instById = (plan, id) => plan?.installments.find((i) => String(i.id) === String(id));
  const autoNote = (plan, inst) => `${plan.name} ${inst.number} di ${inst.total}`;
  let lastAutoNote = '';
  let lastAutoAmount = '';
  if (editing && tx.paymentPlanId) lastAutoNote = `${tx.paymentPlanName} ${tx.paymentNumber} di ${tx.paymentTotal}`;

  function fillInst(plan, selectedId) {
    const avail = plan.installments.filter((i) => !i.paid || i.id === t.paymentInstallmentId);
    const pick = avail.find((i) => String(i.id) === String(selectedId)) || avail.find((i) => !i.paid) || avail[0];
    instSel.innerHTML = avail
      .map(
        (i) =>
          `<option value="${i.id}" ${i === pick ? 'selected' : ''}>Rata ${i.number} di ${i.total} · scad. ${dmyDate(i.dueOn)} · ${fmtEur(i.paid ? i.paidAmount : i.amount)}${i.paid ? ' (questo movimento)' : ''}</option>`
      )
      .join('');
    instSel.hidden = false;
  }
  // `fromUser`: la scelta arriva dall'utente → si precompilano anche importo, categoria, conto e ambito
  // (solo su un movimento nuovo: uno esistente conserva i propri valori).
  function applyInst(fromUser) {
    const plan = planById(planSel.value);
    const inst = instById(plan, instSel.value);
    if (!plan || !inst) return;
    const text = autoNote(plan, inst);
    if (noteInput.value.trim() === '' || noteInput.value === lastAutoNote) noteInput.value = text;
    lastAutoNote = text;
    planHint.textContent = `Salda la rata ${inst.number} di ${inst.total} del piano: l'avanzamento si aggiorna da solo.`;
    if (!fromUser || editing) return;
    const amt = inst.paid ? inst.paidAmount : inst.amount;
    if (amountInput.value === '' || String(amountInput.value) === String(lastAutoAmount)) amountInput.value = amt;
    lastAutoAmount = amt;
    if ((plan.scope === 'home') !== scopeInput.checked) {
      scopeInput.checked = plan.scope === 'home';
      syncScope();
    }
    if (plan.categoryId && [...catSelect.options].some((o) => o.value === String(plan.categoryId))) {
      catSelect.value = String(plan.categoryId);
      catTouched = true;
    }
    if (plan.accountId && [...accSelect.options].some((o) => o.value === String(plan.accountId))) {
      accSelect.value = String(plan.accountId);
      accTouched = true;
    }
    paintSug();
  }
  function onPlanChange() {
    const plan = planById(planSel.value);
    if (!plan) {
      instSel.hidden = true;
      planHint.textContent = '';
      if (lastAutoNote && noteInput.value === lastAutoNote) noteInput.value = '';
      lastAutoNote = '';
      return;
    }
    fillInst(plan, null);
    applyInst(true);
  }

  // --- suggerimenti da storico personale: descrizione, categoria, conto ---
  const accSelect = form.querySelector('#accountId');
  const noteInput = form.querySelector('#note');
  const noteList = form.querySelector('#tx-note-list');
  const suggestLine = form.querySelector('#tx-suggest');
  let catTouched = editing;
  let accTouched = editing;
  let lastSug = null;

  catSelect.addEventListener('change', () => {
    catTouched = true;
    paintSug();
  });
  accSelect.addEventListener('change', () => {
    accTouched = true;
    paintSug();
  });

  function paintSug() {
    const s = lastSug;
    const cat = s && s.category && String(s.category.id) !== catSelect.value ? s.category : null;
    const acc = s && s.account && String(s.account.id) !== accSelect.value ? s.account : null;
    if (!cat && !acc) {
      suggestLine.hidden = true;
      suggestLine.innerHTML = '';
      return;
    }
    const chip = (x) => `<span class="sug-dot" style="background:${x.color}"></span>${escapeHtml(x.name)}`;
    const vals = [cat && chip(cat), acc && chip(acc)].filter(Boolean).join('<span class="sug-sep">·</span>');
    suggestLine.innerHTML =
      `<span class="sug-label">${icons.target}Suggerito</span>` +
      `<span class="sug-vals">${vals}</span>` +
      `<button type="button" class="sug-apply">Applica</button>`;
    suggestLine.hidden = false;
    suggestLine.querySelector('.sug-apply').addEventListener('click', () => {
      if (cat) {
        catSelect.value = String(cat.id);
        catTouched = true;
      }
      if (acc) {
        accSelect.value = String(acc.id);
        accTouched = true;
      }
      paintSug();
    });
  }

  function applySug(s) {
    lastSug = s;
    noteList.innerHTML = (s.descriptions || [])
      .map((d) => `<option value="${escapeHtml(d)}"></option>`)
      .join('');
    if (!catTouched && s.category && [...catSelect.options].some((o) => o.value === String(s.category.id))) {
      catSelect.value = String(s.category.id);
    }
    if (!accTouched && s.account && [...accSelect.options].some((o) => o.value === String(s.account.id))) {
      accSelect.value = String(s.account.id);
    }
    paintSug();
  }

  let sugTimer;
  function askSug() {
    clearTimeout(sugTimer);
    sugTimer = setTimeout(async () => {
      try {
        applySug(await api.txSuggest({ note: noteInput.value, type, scope }));
      } catch {
        /* i suggerimenti sono un extra: in caso di errore si ignora */
      }
    }, 280);
  }
  noteInput.addEventListener('input', askSug);
  askSug();

  planSel.addEventListener('change', onPlanChange);
  instSel.addEventListener('change', () => applyInst(true));
  if (planSel.value) {
    fillInst(planById(planSel.value), t.paymentInstallmentId);
    applyInst(false);
  }

  form.querySelector('#tx-cancel').addEventListener('click', close);
  form.querySelector('#tx-delete')?.addEventListener('click', async () => {
    const choice = await askRateUpdate(tx.id, !!tx.recurringRuleId);
    if (!choice) return;
    close();
    const timer = setTimeout(async () => {
      try {
        await api.del(delTxUrl(tx.id, choice));
        onChange?.();
      } catch (e) {
        toast(e.message, 'error');
      }
    }, 5000);
    toast(delTxToast(choice), {
      action: { label: 'Annulla', onClick: () => clearTimeout(timer) },
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const body = {
      type,
      amount: Number(fd.amount),
      categoryId: fd.categoryId ? Number(fd.categoryId) : null,
      accountId: fd.accountId ? Number(fd.accountId) : null,
      scope: scopeInput.checked ? 'home' : 'personal',
      note: fd.note || '',
      occurredOn: fd.occurredOn,
    };
    if (type === 'expense' && planSel.value && instSel.value) body.installmentId = Number(instSel.value);
    else if (editing) body.installmentId = null; // scollega dal piano
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (editing) await api.patch(`/api/transactions/${tx.id}`, body);
      else await api.post('/api/transactions', body);
      close();
      toast(editing ? 'Movimento aggiornato' : 'Movimento aggiunto');
      onChange?.();
      if (!onChange && state.view === 'dashboard') renderView();
    } catch (ex) {
      form.querySelector('#tx-err').textContent = ex.details?.[0]?.message || ex.message;
      btn.disabled = false;
    }
  });
}

/**
 * Category <select> with an inline "+ new category" panel, for use inside other
 * modals. `catField(id)` renders the markup; `wireQuickCat` binds it.
 */
function catField(id, label = 'Categoria', name = id) {
  return `
    <div class="field">
      <label for="${id}">${label}</label>
      <div class="with-add">
        <select id="${id}" name="${name}"></select>
        <button type="button" class="icon-btn qc-add" data-for="${id}" aria-label="Nuova categoria">${icons.plus}</button>
      </div>
      <div class="quick-cat" data-for="${id}" hidden>
        <input class="qc-name" maxlength="60" placeholder="Nome nuova categoria" />
        <input class="qc-color" type="color" value="#6c8cff" aria-label="Colore" />
        <button type="button" class="btn primary qc-save">OK</button>
      </div>
    </div>`;
}

function wireQuickCat(form, { selectId, cats, getKind, getScope, refill }) {
  const addBtn = form.querySelector(`.qc-add[data-for="${selectId}"]`);
  const panel = form.querySelector(`.quick-cat[data-for="${selectId}"]`);
  if (!addBtn || !panel) return;
  const nameInput = panel.querySelector('.qc-name');
  addBtn.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) nameInput.focus();
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      panel.querySelector('.qc-save').click();
    }
  });
  panel.querySelector('.qc-save').addEventListener('click', async () => {
    const name = nameInput.value.trim();
    if (!name) return nameInput.focus();
    try {
      const { category } = await api.post('/api/categories', {
        name,
        color: panel.querySelector('.qc-color').value,
        kind: getKind(),
        scope: getScope ? getScope() : 'personal',
      });
      cats.push({ ...category, tx_count: 0 });
      state._categories = null; // invalidate shared cache
      panel.hidden = true;
      nameInput.value = '';
      refill(category.id);
      toast('Categoria creata');
    } catch (ex) {
      toast(ex.details?.[0]?.message || ex.message, 'error');
    }
  });
}

function openCatModal(cat = null, onChange) {
  const editing = !!cat;
  const c = cat || { name: '', color: '#6c8cff', kind: 'expense', scope: 'personal' };
  const { bd, close } = modal(`
    <h2>${editing ? 'Modifica categoria' : 'Nuova categoria'}</h2>
    <form id="cat-form">
      <div class="field">
        <label for="cname">Nome</label>
        <input id="cname" name="name" required maxlength="60" value="${escapeHtml(c.name)}" />
      </div>
      <div class="row-2">
        <div class="field">
          <label for="ckind">Tipo</label>
          <select id="ckind" name="kind" ${editing ? 'disabled' : ''}>
            <option value="expense" ${c.kind === 'expense' ? 'selected' : ''}>Spesa</option>
            <option value="income" ${c.kind === 'income' ? 'selected' : ''}>Entrata</option>
          </select>
        </div>
        <div class="field">
          <label for="ccolor">Colore</label>
          <input id="ccolor" name="color" type="color" value="${c.color}" style="height:44px;padding:4px" />
        </div>
      </div>
      <div class="field">
        <label>Ambito</label>
        <label class="switch-row">
          <span class="switch-label personal ${c.scope === 'personal' ? 'on' : ''}">${icons.person}Personale</span>
          <span class="switch">
            <input type="checkbox" id="cscope" ${c.scope === 'home' ? 'checked' : ''} />
            <span class="switch-track"></span>
          </span>
          <span class="switch-label home ${c.scope === 'home' ? 'on' : ''}">${icons.home}Casa</span>
        </label>
      </div>
      <span class="error" id="cat-err"></span>
      <div class="modal-actions">
        <button type="button" class="btn ghost" id="cat-cancel">Annulla</button>
        <button type="submit" class="btn primary">${editing ? 'Salva' : 'Crea'}</button>
      </div>
    </form>
  `);
  const form = bd.querySelector('#cat-form');
  const cscope = form.querySelector('#cscope');
  cscope.addEventListener('change', () => {
    form.querySelector('.switch-label.personal').classList.toggle('on', !cscope.checked);
    form.querySelector('.switch-label.home').classList.toggle('on', cscope.checked);
  });
  form.querySelector('#cat-cancel').addEventListener('click', close);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const scope = cscope.checked ? 'home' : 'personal';
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (editing) await api.patch(`/api/categories/${cat.id}`, { name: fd.name, color: fd.color, scope });
      else await api.post('/api/categories', { name: fd.name, color: fd.color, kind: fd.kind, scope });
      close();
      toast(editing ? 'Categoria aggiornata' : 'Categoria creata');
      onChange?.();
    } catch (ex) {
      form.querySelector('#cat-err').textContent = ex.details?.[0]?.message || ex.message;
      btn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ helpers */
function emptyState(msg) {
  return `
    <div class="empty">
      <svg viewBox="0 0 200 140" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="30" y="40" width="140" height="80" rx="12" fill="var(--bg-sunken)"/>
        <rect x="30" y="40" width="140" height="24" rx="12" fill="var(--line)"/>
        <circle cx="100" cy="86" r="20" fill="none" stroke="var(--ink-faint)" stroke-width="3"/>
        <line x1="100" y1="78" x2="100" y2="94" stroke="var(--ink-faint)" stroke-width="3" stroke-linecap="round"/>
        <line x1="92" y1="86" x2="108" y2="86" stroke="var(--ink-faint)" stroke-width="3" stroke-linecap="round"/>
      </svg>
      <p>${escapeHtml(msg)}</p>
    </div>`;
}

function groupBy(arr, keyFn) {
  return arr.reduce((acc, item) => {
    const k = keyFn(item);
    (acc[k] = acc[k] || []).push(item);
    return acc;
  }, {});
}

function monthOptions(selected) {
  const out = [];
  const now = parseISO(today());
  for (let i = 0; i < 18; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const val = toISO(d);
    out.push(
      `<option value="${val}" ${val === selected ? 'selected' : ''}>${capitalize(dtfMonth.format(d))}</option>`
    );
  }
  return out.join('');
}

/* ------------------------------------------------------------------ routing */
window.addEventListener('hashchange', () => {
  if (!state.user) return;
  renderView();
});

boot();
