'use strict';

const express = require('express');
const { z } = require('zod');

const { query } = require('../db/pool');
const { requireAuth } = require('../auth/middleware');
const { handler, httpError } = require('../http/validate');

const router = express.Router();
router.use(requireAuth);

const { isoDate } = require('../http/validate');
const { todayKey } = require('../payments/schedule');
const scopeParam = z.enum(['personal', 'home']).optional();
const euros = (cents) => Number(cents || 0) / 100;

// Returns [" AND t.scope = $N", value] or ["", undefined] — callers append the
// clause to their WHERE and push the value onto their params array.
function scopeFilter(scope, nextParamIndex) {
  if (!scope) return { clause: '', value: undefined };
  return { clause: ` AND t.scope = $${nextParamIndex}`, value: scope };
}

const net = (income, expense) => Number((income - expense).toFixed(2));

/**
 * Totals for a [from, to] inclusive window, always broken down by scope
 * (personal / home) so the dashboard can show both plus the total.
 */
async function totals(userId, from, to, scope) {
  const sf = scopeFilter(scope, 4);
  const params = [userId, from, to];
  if (sf.value) params.push(sf.value);
  const r = await query(
    `SELECT
       COALESCE(SUM(amount_cents) FILTER (WHERE type = 'income'), 0)  AS income,
       COALESCE(SUM(amount_cents) FILTER (WHERE type = 'expense'), 0) AS expense,
       COALESCE(SUM(amount_cents) FILTER (WHERE type = 'income'  AND scope = 'personal'), 0) AS inc_p,
       COALESCE(SUM(amount_cents) FILTER (WHERE type = 'expense' AND scope = 'personal'), 0) AS exp_p,
       COALESCE(SUM(amount_cents) FILTER (WHERE type = 'income'  AND scope = 'home'), 0) AS inc_h,
       COALESCE(SUM(amount_cents) FILTER (WHERE type = 'expense' AND scope = 'home'), 0) AS exp_h
     FROM transactions t
     WHERE user_id = $1 AND occurred_on BETWEEN $2 AND $3${sf.clause}`,
    params
  );
  const row = r.rows[0];
  const income = euros(row.income);
  const expense = euros(row.expense);
  const mk = (i, e) => ({ income: euros(i), expense: euros(e), net: net(euros(i), euros(e)) });
  return {
    from,
    to,
    income,
    expense,
    net: net(income, expense),
    personal: mk(row.inc_p, row.exp_p),
    home: mk(row.inc_h, row.exp_h),
  };
}

async function byCategory(userId, from, to, type, scope) {
  const sf = scopeFilter(scope, 5);
  const params = [userId, from, to, type];
  if (sf.value) params.push(sf.value);
  const r = await query(
    `SELECT c.id AS category_id,
            COALESCE(c.name, 'Senza categoria') AS name,
            COALESCE(c.color, '#9aa4b2') AS color,
            SUM(t.amount_cents) AS total
     FROM transactions t
     LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.user_id = $1 AND t.type = $4 AND t.occurred_on BETWEEN $2 AND $3${sf.clause}
     GROUP BY c.id, c.name, c.color
     ORDER BY total DESC`,
    params
  );
  return r.rows.map((row) => ({
    categoryId: row.category_id,
    name: row.name,
    color: row.color,
    total: euros(row.total),
  }));
}

/**
 * Average monthly expense per category over the N full months before `monthFrom`
 * (the first day of the anchor month). Used to show a "vs media" delta.
 * La media divide per i mesi della finestra che hanno almeno un movimento (min 1),
 * non sempre per N: con uno solo mese di storico il confronto non va gonfiato.
 * Returns Map(categoryId|null -> euros/month).
 */
async function prevMonthsAvgByCategory(userId, monthFrom, months, scope) {
  const sf = scopeFilter(scope, 4);
  const params = [userId, monthFrom, months];
  if (sf.value) params.push(sf.value);
  const r = await query(
    `WITH win AS (
       SELECT t.* FROM transactions t
       WHERE t.user_id = $1
         AND t.occurred_on >= ($2::date - make_interval(months => $3::int))
         AND t.occurred_on <  $2::date${sf.clause}
     )
     SELECT category_id,
            SUM(amount_cents) FILTER (WHERE type = 'expense') AS total,
            (SELECT COUNT(DISTINCT date_trunc('month', occurred_on::timestamp)) FROM win) AS months_seen
     FROM win
     GROUP BY category_id`,
    params
  );
  const map = new Map();
  for (const row of r.rows) {
    if (row.total == null) continue;
    map.set(row.category_id, euros(row.total) / Math.max(1, Number(row.months_seen)));
  }
  return map;
}

async function byAccount(userId, from, to, type, scope) {
  const sf = scopeFilter(scope, 5);
  const params = [userId, from, to, type];
  if (sf.value) params.push(sf.value);
  const r = await query(
    `SELECT a.id AS account_id,
            COALESCE(a.name, 'Nessun conto') AS name,
            COALESCE(a.color, '#9aa4b2') AS color,
            SUM(t.amount_cents) AS total
     FROM transactions t
     LEFT JOIN accounts a ON a.id = t.account_id
     WHERE t.user_id = $1 AND t.type = $4 AND t.occurred_on BETWEEN $2 AND $3${sf.clause}
     GROUP BY a.id, a.name, a.color
     ORDER BY total DESC`,
    params
  );
  return r.rows.map((row) => ({
    accountId: row.account_id,
    name: row.name,
    color: row.color,
    total: euros(row.total),
  }));
}

/** Income/expense totals split by scope (personal vs home) for a window. */
async function scopeSplit(userId, from, to) {
  const r = await query(
    `SELECT t.scope,
            COALESCE(SUM(amount_cents) FILTER (WHERE type = 'income'), 0)  AS income,
            COALESCE(SUM(amount_cents) FILTER (WHERE type = 'expense'), 0) AS expense
     FROM transactions t
     WHERE user_id = $1 AND occurred_on BETWEEN $2 AND $3
     GROUP BY t.scope`,
    [userId, from, to]
  );
  const out = {
    personal: { income: 0, expense: 0, net: 0 },
    home: { income: 0, expense: 0, net: 0 },
  };
  for (const row of r.rows) {
    const bucket = out[row.scope] || (out[row.scope] = { income: 0, expense: 0, net: 0 });
    bucket.income = euros(row.income);
    bucket.expense = euros(row.expense);
    bucket.net = Number((bucket.income - bucket.expense).toFixed(2));
  }
  return out;
}

const daysInMonthOf = (ymd) => {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Uscite di una finestra, con la quota generata dalle spese fisse (movimenti con recurring_rule_id). */
async function expenseSplit(userId, from, to, scope) {
  const sf = scopeFilter(scope, 4);
  const params = [userId, from, to];
  if (sf.value) params.push(sf.value);
  const r = await query(
    `SELECT COALESCE(SUM(t.amount_cents), 0) AS expense,
            COALESCE(SUM(t.amount_cents) FILTER (WHERE t.recurring_rule_id IS NOT NULL), 0) AS fixed
     FROM transactions t
     WHERE t.user_id = $1 AND t.type = 'expense' AND t.occurred_on BETWEEN $2 AND $3${sf.clause}`,
    params
  );
  return { expense: Number(r.rows[0].expense), fixed: Number(r.rows[0].fixed) };
}

/**
 * Picchi del mese tra le spese NON fisse (un affitto o una rata sono sempre «la più alta» e non dicono
 * nulla): la singola spesa più alta e il giorno in cui si è speso di più.
 */
async function monthPeaks(userId, from, to, scope) {
  const sf = scopeFilter(scope, 4);
  const params = [userId, from, to];
  if (sf.value) params.push(sf.value);
  const base = `t.user_id = $1 AND t.type = 'expense' AND t.recurring_rule_id IS NULL
                AND t.occurred_on BETWEEN $2 AND $3${sf.clause}`;
  const [one, day] = await Promise.all([
    query(
      `SELECT t.amount_cents, t.occurred_on, t.note, c.name AS category
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${base}
       ORDER BY t.amount_cents DESC, t.occurred_on DESC, t.id DESC LIMIT 1`,
      params
    ),
    query(
      `SELECT t.occurred_on, SUM(t.amount_cents) AS total
       FROM transactions t
       WHERE ${base}
       GROUP BY t.occurred_on
       ORDER BY total DESC, t.occurred_on DESC LIMIT 1`,
      params
    ),
  ]);
  const o = one.rows[0];
  const dd = day.rows[0];
  return {
    peak: o
      ? { amount: euros(o.amount_cents), date: o.occurred_on, note: o.note || '', category: o.category || null }
      : null,
    peakDay: dd ? { date: dd.occurred_on, amount: euros(dd.total) } : null,
  };
}

/**
 * Indicatori delle uscite del mese dell'ancora: media al giorno con e senza spese fisse, peso delle
 * spese fisse, picchi, proiezione a fine mese e confronto col mese precedente. Gli importi sono in
 * centesimi fino all'ultimo passaggio, per non accumulare errori di arrotondamento.
 */
async function monthInsights(userId, win, scope, now = todayKey()) {
  const from = win.month_from;
  const to = win.month_to;
  const days = daysInMonthOf(from);
  // giorni «trascorsi»: tutto il mese se è passato, 0 se è futuro, il giorno di oggi se è in corso
  const isCurrent = now >= from && now <= to;
  const elapsed = now > to ? days : isCurrent ? Number(now.slice(8, 10)) : 0;
  const prevDays = daysInMonthOf(win.prev_from);

  const [cur, prev, peaks] = await Promise.all([
    expenseSplit(userId, from, to, scope),
    expenseSplit(userId, win.prev_from, win.prev_to, scope),
    monthPeaks(userId, from, to, scope),
  ]);

  const perDay = (cents, n) => (n > 0 ? euros(Math.round(cents / n)) : null);
  const variable = cur.expense - cur.fixed;
  const prevVariable = prev.expense - prev.fixed;
  // Stima di fine mese solo per il mese in corso e con almeno 5 giorni di dati: le spese fisse sono
  // già registrate per intero (o quasi), quelle variabili si proiettano alla media giornaliera.
  const projection =
    isCurrent && elapsed >= 5 ? euros(cur.fixed + Math.round((variable / elapsed) * days)) : null;

  return {
    month: from.slice(0, 7),
    daysInMonth: days,
    daysElapsed: elapsed,
    isCurrent,
    expense: euros(cur.expense),
    fixed: euros(cur.fixed),
    variable: euros(variable),
    // percentuale intera delle uscite del mese che arriva dalle spese fisse (null senza uscite)
    fixedShare: cur.expense > 0 ? Math.round((cur.fixed / cur.expense) * 100) : null,
    avgPerDay: perDay(cur.expense, elapsed),
    avgPerDayVariable: perDay(variable, elapsed),
    projection,
    ...peaks,
    prev: {
      month: win.prev_from.slice(0, 7),
      expense: euros(prev.expense),
      fixed: euros(prev.fixed),
      variable: euros(prevVariable),
      fixedShare: prev.expense > 0 ? Math.round((prev.fixed / prev.expense) * 100) : null,
      avgPerDay: perDay(prev.expense, prevDays),
      avgPerDayVariable: perDay(prevVariable, prevDays),
    },
  };
}

router.get(
  '/overview',
  handler(async (req, res) => {
    const anchor = (req.query.anchor && isoDate.parse(req.query.anchor)) || null;
    const scope = scopeParam.parse(req.query.scope);
    const a = anchor || new Date().toISOString().slice(0, 10);

    // Resolve day / week (Mon-Sun) / month windows for the anchor date in SQL.
    const w = await query(
      `SELECT
         $1::date                                             AS day_from,
         $1::date                                             AS day_to,
         date_trunc('week', $1::date)::date                   AS week_from,
         (date_trunc('week', $1::date) + interval '6 day')::date AS week_to,
         date_trunc('month', $1::date)::date                  AS month_from,
         (date_trunc('month', $1::date) + interval '1 month - 1 day')::date AS month_to,
         (date_trunc('month', $1::date) - interval '1 month')::date AS prev_from,
         (date_trunc('month', $1::date) - interval '1 day')::date AS prev_to`,
      [a]
    );
    const win = w.rows[0];
    const d = (x) => (x instanceof Date ? x.toISOString().slice(0, 10) : x);

    const [day, week, month] = await Promise.all([
      totals(req.user.id, d(win.day_from), d(win.day_to), scope),
      totals(req.user.id, d(win.week_from), d(win.week_to), scope),
      totals(req.user.id, d(win.month_from), d(win.month_to), scope),
    ]);

    const [expenseByCategory, incomeByCategory, expenseByAccount, split, prevAvgMap, insights] =
      await Promise.all([
        byCategory(req.user.id, month.from, month.to, 'expense', scope),
        byCategory(req.user.id, month.from, month.to, 'income', scope),
        byAccount(req.user.id, month.from, month.to, 'expense', scope),
        scopeSplit(req.user.id, month.from, month.to),
        prevMonthsAvgByCategory(req.user.id, month.from, 3, scope),
        monthInsights(req.user.id, { month_from: d(win.month_from), month_to: d(win.month_to), prev_from: d(win.prev_from), prev_to: d(win.prev_to) }, scope),
      ]);

    // Attach the 3-month average so the dashboard can show a "vs media" delta.
    for (const c of expenseByCategory) {
      const avg = prevAvgMap.get(c.categoryId);
      c.prevAvg = avg != null ? Number(avg.toFixed(2)) : null;
    }

    const trendParams = [req.user.id, a];
    let scopeClause = '';
    if (scope) {
      trendParams.push(scope);
      scopeClause = 'AND t.scope = $3';
    }

    // Daily trend: 30 days ending on the anchor, zero-filled.
    const daily = await query(
      `WITH days AS (
         SELECT generate_series($2::date - interval '29 day', $2::date, interval '1 day')::date AS d
       )
       SELECT days.d AS date,
              COALESCE(SUM(t.amount_cents) FILTER (WHERE t.type = 'income'), 0)  AS income,
              COALESCE(SUM(t.amount_cents) FILTER (WHERE t.type = 'expense'), 0) AS expense
       FROM days
       LEFT JOIN transactions t
         ON t.user_id = $1 AND t.occurred_on = days.d ${scopeClause}
       GROUP BY days.d
       ORDER BY days.d`,
      trendParams
    );

    // Monthly trend: 12 months ending on the anchor month, zero-filled (la dashboard ne mostra 3, il pop-up 3/6/12).
    const monthly = await query(
      `WITH months AS (
         SELECT generate_series(
           date_trunc('month', $2::date) - interval '11 month',
           date_trunc('month', $2::date),
           interval '1 month'
         )::date AS m
       )
       SELECT to_char(months.m, 'YYYY-MM') AS month,
              COALESCE(SUM(t.amount_cents) FILTER (WHERE t.type = 'income'), 0)  AS income,
              COALESCE(SUM(t.amount_cents) FILTER (WHERE t.type = 'expense'), 0) AS expense
       FROM months
       LEFT JOIN transactions t
         ON t.user_id = $1 AND date_trunc('month', t.occurred_on) = months.m ${scopeClause}
       GROUP BY months.m
       ORDER BY months.m`,
      trendParams
    );

    res.json({
      anchor: a,
      scope: scope || null,
      day,
      week,
      month,
      scopeSplit: split,
      insights,
      expenseByCategory,
      incomeByCategory,
      expenseByAccount,
      dailyTrend: daily.rows.map((r) => ({
        date: d(r.date),
        income: euros(r.income),
        expense: euros(r.expense),
      })),
      monthlyTrend: monthly.rows.map((r) => ({
        month: r.month,
        income: euros(r.income),
        expense: euros(r.expense),
      })),
    });
  })
);

const rangeQuery = z.object({
  from: isoDate,
  to: isoDate,
  group: z.enum(['day', 'week', 'month']).default('day'),
  scope: scopeParam,
});

// Oltre questo numero di bucket la risposta diventa inutilmente enorme
// (es. group=day su cent'anni = decine di migliaia di righe).
const MAX_RANGE_BUCKETS = 800;
const DAY_MS = 86_400_000;
const utcMs = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

function bucketCount(from, to, group) {
  const f = utcMs(from);
  const t = utcMs(to);
  if (group === 'day') return Math.floor((t - f) / DAY_MS) + 1;
  if (group === 'week') {
    const monday = (ms) => ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS;
    return Math.floor((monday(t) - monday(f)) / (7 * DAY_MS)) + 1;
  }
  return (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7)) + 1;
}

router.get(
  '/range',
  handler(async (req, res) => {
    const q = rangeQuery.parse(req.query);
    if (q.to < q.from) throw httpError(400, 'bad_range', 'La data finale è precedente a quella iniziale');
    if (bucketCount(q.from, q.to, q.group) > MAX_RANGE_BUCKETS) {
      throw httpError(400, 'range_too_large', 'Intervallo troppo ampio: restringilo o usa un raggruppamento più largo');
    }
    const step = { day: '1 day', week: '1 week', month: '1 month' }[q.group];
    const params = [q.from, q.to, q.group, step, req.user.id];
    let scopeClause = '';
    if (q.scope) {
      params.push(q.scope);
      scopeClause = `AND t.scope = $${params.length}`;
    }
    const rows = await query(
      `WITH buckets AS (
         SELECT generate_series(
           date_trunc($3, $1::date),
           date_trunc($3, $2::date),
           $4::interval
         ) AS bucket
       )
       SELECT to_char(buckets.bucket, 'YYYY-MM-DD') AS bucket,
              COALESCE(SUM(t.amount_cents) FILTER (WHERE t.type = 'income'), 0)  AS income,
              COALESCE(SUM(t.amount_cents) FILTER (WHERE t.type = 'expense'), 0) AS expense
       FROM buckets
       LEFT JOIN transactions t
         ON t.user_id = $5
        AND date_trunc($3, t.occurred_on) = buckets.bucket ${scopeClause}
       GROUP BY buckets.bucket
       ORDER BY buckets.bucket`,
      params
    );
    res.json({
      group: q.group,
      scope: q.scope || null,
      series: rows.rows.map((r) => ({
        bucket: r.bucket,
        income: euros(r.income),
        expense: euros(r.expense),
        net: Number((euros(r.income) - euros(r.expense)).toFixed(2)),
      })),
    });
  })
);

module.exports = router;
