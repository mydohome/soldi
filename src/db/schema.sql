-- Soldi — database schema. Idempotent: safe to run on every boot.

CREATE TABLE IF NOT EXISTS users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name  TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS categories (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL DEFAULT '#6c8cff',
  kind       TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'income')),
  scope      TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal', 'home')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, name, kind, scope)
);

-- Conti (contanti, conto corrente, carta…) a cui associare i movimenti.
CREATE TABLE IF NOT EXISTS accounts (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'bank' CHECK (kind IN ('bank', 'cash', 'card', 'savings', 'other')),
  color      TEXT NOT NULL DEFAULT '#6c8cff',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

-- Spese/entrate fisse ricorrenti (mutui, finanziamenti, addebiti…): generano
-- automaticamente un movimento finché active = true. 'monthly' = ogni mese;
-- 'yearly' = una volta l'anno, nel mese indicato da `month`.
CREATE TABLE IF NOT EXISTS recurring_rules (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  type           TEXT NOT NULL DEFAULT 'expense' CHECK (type IN ('expense', 'income')),
  amount_cents   BIGINT NOT NULL CHECK (amount_cents > 0),
  category_id    BIGINT REFERENCES categories(id) ON DELETE SET NULL,
  account_id     BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  scope          TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal', 'home')),
  cadence        TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('monthly', 'yearly')),
  month          INT CHECK (month BETWEEN 1 AND 12),
  day_of_month   INT NOT NULL DEFAULT 1 CHECK (day_of_month BETWEEN 1 AND 28),
  -- Numero di occorrenze (rate) da generare; NULL = a tempo indeterminato.
  -- Raggiunto il limite la regola si disattiva da sola.
  total_occurrences INT CHECK (total_occurrences IS NULL OR total_occurrences BETWEEN 1 AND 600),
  note           TEXT NOT NULL DEFAULT '',
  active         BOOLEAN NOT NULL DEFAULT true,
  start_month    DATE NOT NULL DEFAULT date_trunc('month', CURRENT_DATE),
  last_run_month DATE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Spese previste: voci di budget per la previsione annuale.
-- 'monthly' = ogni mese; 'yearly' = una volta l'anno nel mese indicato.
CREATE TABLE IF NOT EXISTS planned_expenses (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  category_id  BIGINT REFERENCES categories(id) ON DELETE SET NULL,
  scope        TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal', 'home')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  cadence      TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('monthly', 'yearly')),
  month        INT CHECK (month BETWEEN 1 AND 12),
  active       BOOLEAN NOT NULL DEFAULT true,
  note         TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Piano di risparmio (menu "Risparmio"): una riga per utente.
-- emergency_split = % del margine mensile destinata al fondo sicurezza finché
-- non ha raggiunto emergency_months mensilità di spese; il resto va al risparmio.
CREATE TABLE IF NOT EXISTS savings_settings (
  user_id          BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  emergency_months INT NOT NULL DEFAULT 3 CHECK (emergency_months BETWEEN 1 AND 24),
  emergency_split  INT NOT NULL DEFAULT 70 CHECK (emergency_split BETWEEN 0 AND 100),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Integrazione Telegram (bot token + chat id) per l'invio del backup.
-- Valori cifrati a livello applicativo (src/crypto/secrets.js, chiave
-- SECRETS_KEY nel .env) — gestita solo da `npm run user:telegram`, mai da
-- una rotta HTTP.
CREATE TABLE IF NOT EXISTS telegram_settings (
  user_id       BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bot_token_enc TEXT NOT NULL,
  chat_id_enc   TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id           BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type              TEXT NOT NULL CHECK (type IN ('expense', 'income')),
  amount_cents      BIGINT NOT NULL CHECK (amount_cents > 0),
  category_id       BIGINT REFERENCES categories(id) ON DELETE SET NULL,
  account_id        BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  recurring_rule_id BIGINT REFERENCES recurring_rules(id) ON DELETE SET NULL,
  scope             TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal', 'home')),
  note              TEXT NOT NULL DEFAULT '',
  occurred_on       DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Additive migrations for databases created before these columns existed.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS account_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS recurring_rule_id BIGINT REFERENCES recurring_rules(id) ON DELETE SET NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'personal';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_scope_check') THEN
    ALTER TABLE transactions ADD CONSTRAINT transactions_scope_check CHECK (scope IN ('personal', 'home'));
  END IF;
END $$;

-- Categorie: ambito Personale/Casa. Le categorie esistenti diventano 'personal'
-- di default; si riassegnano dalla schermata Categorie.
ALTER TABLE categories ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'personal';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'categories_scope_check') THEN
    ALTER TABLE categories ADD CONSTRAINT categories_scope_check CHECK (scope IN ('personal', 'home'));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'categories_user_id_name_kind_key') THEN
    ALTER TABLE categories DROP CONSTRAINT categories_user_id_name_kind_key;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'categories_user_id_name_kind_scope_key') THEN
    ALTER TABLE categories ADD CONSTRAINT categories_user_id_name_kind_scope_key UNIQUE (user_id, name, kind, scope);
  END IF;
END $$;

-- Spese fisse: cadenza mensile/annuale, come le voci previste.
ALTER TABLE recurring_rules ADD COLUMN IF NOT EXISTS cadence TEXT NOT NULL DEFAULT 'monthly';
ALTER TABLE recurring_rules ADD COLUMN IF NOT EXISTS month INT;
-- Spese fisse a durata limitata (es. finanziamento a 12 rate).
ALTER TABLE recurring_rules ADD COLUMN IF NOT EXISTS total_occurrences INT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_rules_cadence_check') THEN
    ALTER TABLE recurring_rules ADD CONSTRAINT recurring_rules_cadence_check CHECK (cadence IN ('monthly', 'yearly'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_rules_month_check') THEN
    ALTER TABLE recurring_rules ADD CONSTRAINT recurring_rules_month_check CHECK (month BETWEEN 1 AND 12);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_rules_total_occ_check') THEN
    ALTER TABLE recurring_rules ADD CONSTRAINT recurring_rules_total_occ_check
      CHECK (total_occurrences IS NULL OR total_occurrences BETWEEN 1 AND 600);
  END IF;
END $$;

-- Una voce annuale deve avere il mese. NOT VALID: i dati storici già incoerenti
-- non bloccano l'avvio, ma ogni nuovo INSERT/UPDATE deve rispettare il vincolo.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_yearly_month_check') THEN
    ALTER TABLE recurring_rules ADD CONSTRAINT recurring_yearly_month_check
      CHECK (cadence <> 'yearly' OR month IS NOT NULL) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planned_yearly_month_check') THEN
    ALTER TABLE planned_expenses ADD CONSTRAINT planned_yearly_month_check
      CHECK (cadence <> 'yearly' OR month IS NOT NULL) NOT VALID;
  END IF;
END $$;

-- Rate "saltate": mesi (YYYY-MM, separati da virgola) che il piano di una spesa fissa non conta più.
-- Si aggiunge un mese quando l'utente elimina il movimento di una rata e chiede di aggiornare lo
-- stato delle rate: la rata non risulta addebitata e la data finale slitta di conseguenza.
ALTER TABLE recurring_rules ADD COLUMN IF NOT EXISTS skipped_months TEXT NOT NULL DEFAULT '';

-- One generated movimento per rule per month. The ::timestamp cast forces the
-- IMMUTABLE date_trunc overload (the date/timestamptz one is only STABLE).
CREATE UNIQUE INDEX IF NOT EXISTS uq_tx_rule_month
  ON transactions (recurring_rule_id, (date_trunc('month', occurred_on::timestamp)))
  WHERE recurring_rule_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions (user_id, occurred_on);
CREATE INDEX IF NOT EXISTS idx_tx_user_category ON transactions (user_id, category_id);
CREATE INDEX IF NOT EXISTS idx_tx_user_account ON transactions (user_id, account_id);
CREATE INDEX IF NOT EXISTS idx_tx_user_scope ON transactions (user_id, scope);
CREATE INDEX IF NOT EXISTS idx_cat_user ON categories (user_id);
CREATE INDEX IF NOT EXISTS idx_acc_user ON accounts (user_id);
CREATE INDEX IF NOT EXISTS idx_rec_user ON recurring_rules (user_id);
CREATE INDEX IF NOT EXISTS idx_planned_user ON planned_expenses (user_id);

-- Pagamenti programmati ("Da pagare"): bollettini a scadenza definita (rate del condominio, tasse…)
-- che l'utente paga a mano. Una rata è PAGATA se ha un movimento collegato (transaction_id): se il
-- movimento viene eliminato la rata torna da pagare da sola (ON DELETE SET NULL). Il numero di rata
-- non è salvato: si ricava dall'ordine per scadenza, così modificare le date non obbliga a rinumerare.
CREATE TABLE IF NOT EXISTS payment_plans (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  category_id BIGINT REFERENCES categories(id) ON DELETE SET NULL,
  account_id  BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  scope       TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal', 'home')),
  note        TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- user_id è ridondante rispetto al piano, ma serve al backup/ripristino per singolo utente e ai controlli di proprietà.
CREATE TABLE IF NOT EXISTS payment_installments (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id        BIGINT NOT NULL REFERENCES payment_plans(id) ON DELETE CASCADE,
  user_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  due_on         DATE NOT NULL,
  amount_cents   BIGINT NOT NULL CHECK (amount_cents > 0),
  transaction_id BIGINT REFERENCES transactions(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Un movimento salda al massimo una rata.
CREATE UNIQUE INDEX IF NOT EXISTS uq_installment_tx ON payment_installments (transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payplan_user ON payment_plans (user_id);
CREATE INDEX IF NOT EXISTS idx_payinst_plan ON payment_installments (plan_id, due_on);
CREATE INDEX IF NOT EXISTS idx_payinst_user_due ON payment_installments (user_id, due_on) WHERE transaction_id IS NULL;

-- Finanziamenti: piani con kind = 'financing' (terza scheda di Spese fisse). In più hanno finanziaria,
-- prezzo, anticipo, data di acquisto e l'addebito automatico (auto_debit_from = giorno di attivazione,
-- NULL = manuale). prior_count/prior_cents: rate già pagate prima di usare Soldi, senza movimento.
ALTER TABLE payment_plans ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'plan' CHECK (kind IN ('plan', 'financing'));
ALTER TABLE payment_plans ADD COLUMN IF NOT EXISTS lender TEXT NOT NULL DEFAULT '';
ALTER TABLE payment_plans ADD COLUMN IF NOT EXISTS price_cents BIGINT CHECK (price_cents > 0);
ALTER TABLE payment_plans ADD COLUMN IF NOT EXISTS down_payment_cents BIGINT NOT NULL DEFAULT 0 CHECK (down_payment_cents >= 0);
ALTER TABLE payment_plans ADD COLUMN IF NOT EXISTS purchased_on DATE;
ALTER TABLE payment_plans ADD COLUMN IF NOT EXISTS auto_debit_from DATE;
ALTER TABLE payment_plans ADD COLUMN IF NOT EXISTS prior_count INTEGER NOT NULL DEFAULT 0 CHECK (prior_count >= 0);
ALTER TABLE payment_plans ADD COLUMN IF NOT EXISTS prior_cents BIGINT NOT NULL DEFAULT 0 CHECK (prior_cents >= 0);
ALTER TABLE payment_installments ADD COLUMN IF NOT EXISTS auto_skip BOOLEAN NOT NULL DEFAULT false;

-- Una rata che perde il movimento (eliminato o scollegato) non va riaddebitata in automatico.
CREATE OR REPLACE FUNCTION installment_unlinked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.transaction_id IS NOT NULL AND NEW.transaction_id IS NULL THEN NEW.auto_skip := true; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER trg_installment_unlinked BEFORE UPDATE OF transaction_id ON payment_installments
  FOR EACH ROW EXECUTE FUNCTION installment_unlinked();
