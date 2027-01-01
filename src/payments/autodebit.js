'use strict';

const { withTransaction } = require('../db/pool');
const { todayKey } = require('./schedule');

/**
 * Addebito automatico dei finanziamenti: per ogni rata arrivata a scadenza crea il movimento di
 * spesa (datato al giorno della scadenza) e lo collega. Vale solo per i piani con
 * `auto_debit_from`, e solo per le rate da quel giorno in poi (nessun arretrato).
 *
 * `auto_skip` (impostato dal trigger quando una rata perde il suo movimento) impedisce di ricreare
 * un addebito che l'utente ha eliminato, per esempio perché respinto dalla banca. Su una rata non
 * ancora scaduta non c'è nulla di respinto (era un pagamento anticipato poi annullato): si azzera.
 *
 * → numero di movimenti creati. Le righe sono bloccate: due richieste insieme non duplicano nulla.
 */
async function settleAutoDebits(userId = null, today = todayKey()) {
  const params = userId == null ? [today] : [today, userId];
  const mine = userId == null ? '' : 'AND i.user_id = $2';
  return withTransaction(async (client) => {
    await client.query(`UPDATE payment_installments i SET auto_skip = false WHERE i.auto_skip AND i.due_on > $1 ${mine}`, params);
    const due = await client.query(
      `SELECT i.id, i.user_id, i.due_on, i.amount_cents, p.name, p.category_id, p.account_id, p.scope,
              p.prior_count + (SELECT COUNT(*)::int FROM payment_installments q
                                WHERE q.plan_id = i.plan_id AND (q.due_on, q.id) <= (i.due_on, i.id)) AS number,
              p.prior_count + (SELECT COUNT(*)::int FROM payment_installments q WHERE q.plan_id = i.plan_id) AS total
       FROM payment_installments i
       JOIN payment_plans p ON p.id = i.plan_id
       WHERE p.auto_debit_from IS NOT NULL AND i.transaction_id IS NULL AND NOT i.auto_skip
         AND i.due_on >= p.auto_debit_from AND i.due_on <= $1 ${mine}
       ORDER BY i.due_on, i.id
       FOR UPDATE OF i`,
      params
    );
    for (const r of due.rows) {
      const tx = await client.query(
        `INSERT INTO transactions (user_id, type, amount_cents, category_id, account_id, scope, note, occurred_on)
         VALUES ($1, 'expense', $2, $3, $4, $5, $6, $7) RETURNING id`,
        [r.user_id, r.amount_cents, r.category_id, r.account_id, r.scope, `${r.name} ${r.number} di ${r.total}`, r.due_on]
      );
      await client.query('UPDATE payment_installments SET transaction_id = $1 WHERE id = $2', [tx.rows[0].id, r.id]);
    }
    return due.rowCount;
  });
}

module.exports = { settleAutoDebits };
