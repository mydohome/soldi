'use strict';

/**
 * Tables to back up, in a foreign-key-safe order (parents first).
 * Restore truncates and re-inserts in this same order; the reverse order is
 * used when clearing existing rows.
 */
module.exports = [
  { name: 'users', columns: ['id', 'email', 'password_hash', 'display_name', 'created_at'] },
  {
    name: 'categories',
    columns: ['id', 'user_id', 'name', 'color', 'kind', 'scope', 'created_at'],
  },
  {
    name: 'accounts',
    columns: ['id', 'user_id', 'name', 'kind', 'color', 'created_at'],
  },
  {
    name: 'recurring_rules',
    columns: [
      'id',
      'user_id',
      'name',
      'type',
      'amount_cents',
      'category_id',
      'account_id',
      'scope',
      'cadence',
      'month',
      'day_of_month',
      'total_occurrences',
      'note',
      'active',
      'start_month',
      'last_run_month',
      'skipped_months',
      'created_at',
    ],
  },
  {
    name: 'planned_expenses',
    columns: [
      'id',
      'user_id',
      'name',
      'category_id',
      'scope',
      'amount_cents',
      'cadence',
      'month',
      'active',
      'note',
      'created_at',
    ],
  },
  {
    name: 'payment_plans',
    columns: [
      'id', 'user_id', 'name', 'category_id', 'account_id', 'scope', 'note', 'created_at',
      'kind', 'lender', 'price_cents', 'down_payment_cents', 'purchased_on', 'auto_debit_from', 'prior_count', 'prior_cents',
    ],
  },
  {
    name: 'transactions',
    columns: [
      'id',
      'user_id',
      'type',
      'amount_cents',
      'category_id',
      'account_id',
      'recurring_rule_id',
      'scope',
      'note',
      'occurred_on',
      'created_at',
    ],
  },
  {
    // Dopo transactions e payment_plans: le rate puntano a entrambi.
    name: 'payment_installments',
    columns: ['id', 'plan_id', 'user_id', 'due_on', 'amount_cents', 'transaction_id', 'created_at', 'auto_skip'],
  },
  {
    name: 'savings_settings',
    columns: ['user_id', 'emergency_months', 'emergency_split', 'updated_at'],
  },
  {
    // bot_token_enc/chat_id_enc sono già cifrati (vedi src/crypto/secrets.js):
    // il CSV contiene solo ciphertext, illeggibile senza SECRETS_KEY.
    name: 'telegram_settings',
    columns: ['user_id', 'bot_token_enc', 'chat_id_enc', 'updated_at'],
  },
];
