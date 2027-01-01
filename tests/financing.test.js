'use strict';

// Finanziamenti (terza scheda di Spese fisse): dati dell'acquisto, rate pagate prima di Soldi,
// addebito manuale o automatico, backup.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const h = require('./helpers');

const { todayKey } = require('../src/payments/schedule');
const { settleAutoDebits } = require('../src/payments/autodebit');
const core = require('../src/backup/backup-core');
const { restoreUserBackup } = require('../src/backup/restore-user');

let server;
let client;
before(async () => {
  await h.prepareDatabase();
  server = await h.startServer();
  client = await h.registerUser(server.base, 'fin');
});
after(async () => {
  await server.stop();
  await h.closePool();
});

const day = (offset) => {
  const d = new Date(`${todayKey()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

async function clean() {
  await h.query('DELETE FROM payment_plans WHERE user_id = $1', [client.user.id]);
  await h.query('DELETE FROM transactions WHERE user_id = $1', [client.user.id]);
  return client;
}
const body = (offsets, over = {}) => ({
  kind: 'financing',
  name: 'Lavatrice',
  installments: offsets.map((o) => ({ dueOn: day(o), amount: 50 })),
  ...over,
});
async function makeFinancing(c, offsets, over) {
  const res = await c.post('/api/payments', body(offsets, over));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.plan;
}
const planOf = async (c) => (await c.get('/api/payments')).body.plans[0];
const movements = async (c) => (await c.get('/api/transactions?limit=100')).body.transactions;

describe('dati del finanziamento', () => {
  it('le rate già pagate contano nell’avanzamento e nella numerazione, senza movimenti', async () => {
    const c = await clean();
    const p = await makeFinancing(c, [-60, -30, 5, 35], {
      lender: 'Findomestic', price: 180, downPayment: 10, purchasedOn: day(-70), paidCount: 2,
    });
    assert.equal(p.lender, 'Findomestic');
    assert.equal(p.autoDebit, false);
    assert.equal(p.priorCount, 2);
    assert.equal(p.installments.length, 2);
    assert.deepEqual(p.installments.map((i) => [i.number, i.total]), [[3, 4], [4, 4]]);
    assert.equal(p.progress.paidCount, 2);
    assert.equal(p.progress.linkedCount, 0);
    assert.equal(p.progress.percent, 50);
    assert.equal(p.progress.paidAmount, 100);
    assert.equal(p.progress.remainingAmount, 100);
    assert.equal(p.totalCost, 210);
    assert.equal(p.extraCost, 30);
    assert.equal((await movements(c)).length, 0);

    const pay = await c.post(`/api/payments/installments/${p.installments[0].id}/pay`, {});
    assert.equal(pay.status, 201);
    const [tx] = await movements(c);
    assert.equal(tx.note, 'Lavatrice 3 di 4');
    assert.deepEqual([tx.paymentNumber, tx.paymentTotal], [3, 4]);
  });

  it('i campi del finanziamento valgono solo lì e deve restare una rata da pagare', async () => {
    const c = await clean();
    const onPlan = await c.post('/api/payments', body([5], { kind: 'plan', lender: 'X' }));
    assert.equal(onPlan.status, 400);
    assert.equal(onPlan.body.error, 'not_financing');
    const allPaid = await c.post('/api/payments', body([-5, 5], { paidCount: 2 }));
    assert.equal(allPaid.status, 400);
    const plan = await c.post('/api/payments', body([5], { kind: undefined }));
    assert.equal(plan.body.plan.kind, 'plan');
    assert.equal((await c.patch(`/api/payments/${plan.body.plan.id}`, { autoDebit: true })).status, 400);
  });
});

describe('addebito automatico', () => {
  it('registra la rata alla scadenza una sola volta, senza arretrati', async () => {
    const c = await clean();
    const p = await makeFinancing(c, [-40, 0, 30], { autoDebit: true });
    assert.deepEqual(p.installments.map((i) => [i.paid, i.autoDebit]), [[false, false], [true, false], [false, true]]);
    await Promise.all([settleAutoDebits(c.user.id), settleAutoDebits(c.user.id), c.get('/api/payments/due')]);
    const txs = await movements(c);
    assert.equal(txs.length, 1);
    assert.equal(txs[0].occurredOn, day(0));
    assert.equal(txs[0].note, 'Lavatrice 2 di 3');

    // arriva la scadenza successiva
    assert.equal(await settleAutoDebits(c.user.id, day(30)), 1);
    assert.equal(await settleAutoDebits(c.user.id, day(31)), 0);
  });

  it('un addebito eliminato (respinto) non viene ricreato', async () => {
    const c = await clean();
    await makeFinancing(c, [0, 30], { autoDebit: true });
    const [tx] = await movements(c);
    assert.equal((await c.del(`/api/transactions/${tx.id}`)).status, 200);
    const p = await planOf(c);
    assert.equal(p.installments[0].paid, false);
    assert.equal(p.installments[0].autoDebit, false);
    assert.equal((await movements(c)).length, 0);
    // riprogrammata più avanti, torna automatica
    await c.patch(`/api/payments/installments/${p.installments[0].id}`, { dueOn: day(3) });
    assert.equal((await planOf(c)).installments[0].autoDebit, true);
    assert.equal(await settleAutoDebits(c.user.id, day(3)), 1);
  });

  it('un pagamento anticipato annullato lascia attivo l’addebito', async () => {
    const c = await clean();
    const p = await makeFinancing(c, [10, 40], { autoDebit: true });
    const pay = await c.post(`/api/payments/installments/${p.installments[0].id}/pay`, {});
    await c.del(`/api/transactions/${pay.body.transactionId}`);
    assert.equal((await planOf(c)).installments[0].autoDebit, true);
    assert.equal(await settleAutoDebits(c.user.id, day(10)), 1);
  });

  it('si attiva e disattiva: attivandolo le rate scadute restano da pagare a mano', async () => {
    const c = await clean();
    const p = await makeFinancing(c, [-3, 0, 30]);
    assert.equal((await movements(c)).length, 0);
    const on = await c.patch(`/api/payments/${p.id}`, { autoDebit: true });
    assert.deepEqual(on.body.plan.installments.map((i) => i.paid), [false, true, false]);
    const off = await c.patch(`/api/payments/${p.id}`, { autoDebit: false });
    assert.equal(off.body.plan.autoDebit, false);
    assert.equal(await settleAutoDebits(c.user.id, day(30)), 0);
  });

  it('un piano «Da pagare» non viene mai addebitato da solo', async () => {
    const c = await clean();
    await makeFinancing(c, [0], { kind: 'plan' });
    assert.equal(await settleAutoDebits(c.user.id), 0);
    assert.equal((await movements(c)).length, 0);
  });
});

describe('backup', () => {
  it('ripristina i dati del finanziamento e il blocco di un addebito eliminato', async () => {
    const c = await clean();
    await makeFinancing(c, [-30, 0, 30], { autoDebit: true, price: 150, paidCount: 1 });
    const [tx] = await movements(c);
    await c.del(`/api/transactions/${tx.id}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'soldi-fin-'));
    try {
      const dir = await core.createUserBackup({ userId: c.user.id, email: c.user.email, root });
      await clean();
      await restoreUserBackup({ userId: c.user.id, dir });
      const p = await planOf(c);
      assert.deepEqual([p.kind, p.lender, p.price, p.autoDebit, p.priorCount, p.priorAmount], ['financing', '', 150, true, 1, 50]);
      assert.equal(p.installments[0].paid, false);
      assert.equal((await movements(c)).length, 0, 'l’addebito eliminato non torna');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
