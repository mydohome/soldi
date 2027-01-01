'use strict';

// docker/npm sostituisce npm nell'immagine: deve accettare le forme di «npm run» usate da ./soldi,
// dagli script di ops/ e dalla documentazione.

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SHIM = path.join(__dirname, '..', 'docker', 'npm');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soldi-npm-'));
fs.writeFileSync(path.join(dir, 'args.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
fs.writeFileSync(path.join(dir, 'fail.js'), 'process.exit(2)');
fs.writeFileSync(
  path.join(dir, 'package.json'),
  JSON.stringify({ scripts: { 'user:args': 'node args.js', fail: 'node fail.js' } })
);
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const npm = (...args) => spawnSync('sh', [SHIM, ...args], { cwd: dir, encoding: 'utf8' });

describe('docker/npm', () => {
  test('passa gli argomenti allo script e non aggiunge nulla in uscita', () => {
    for (const [args, expected] of [
      [['run', 'user:args'], []],
      [['run', 'user:args', '--', 'mario', 'una password', '--latest'], ['mario', 'una password', '--latest']],
      [['run', 'user:args', '--silent', '--', '--json'], ['--json']],
      [['run', '--silent', 'user:args'], []],
      [['run', 'user:args', 'mario'], ['mario']],
    ]) {
      const r = npm(...args);
      assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
      assert.deepEqual(JSON.parse(r.stdout), expected, args.join(' '));
    }
  });

  test('riporta il codice di uscita dello script', () => {
    assert.equal(npm('run', 'fail').status, 2); // diag: 2 = solo avvisi
  });

  test('funziona anche da una sottocartella', () => {
    const sub = path.join(dir, 'sub');
    fs.mkdirSync(sub);
    const r = spawnSync('sh', [SHIM, 'run', 'user:args', '--', 'x'], { cwd: sub, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), ['x']);
  });

  test('rifiuta tutto ciò che non è «npm run»', () => {
    for (const args of [[], ['ci'], ['install', 'x'], ['run'], ['run', 'inesistente'], ['run', 'constructor']]) {
      assert.notEqual(npm(...args).status, 0, args.join(' '));
    }
    assert.match(npm('ci').stderr, /soldi update/);
  });
});
