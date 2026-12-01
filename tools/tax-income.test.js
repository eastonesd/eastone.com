const test = require('node:test');
const assert = require('node:assert');
const T = require('../clients/tax-calc.js');
T.setYear(2026, false);
const W = 10000;

test('單身月薪族：50 萬薪資，淨額 3.6 萬、稅 1,800', () => {
  const r = T.incomeFull({ self: { age: 30, salary: 50 * W } });
  assert.equal(r.best.net, 3.6 * W);
  assert.equal(r.best.tax, 1800);
});

test('雙薪＋股利 200 萬：合併計稅淨額 346.6 萬，股利抵減 8 萬封頂', () => {
  const r = T.incomeFull({ self: { age: 40, salary: 150 * W, interest: 10 * W, dividend: 200 * W }, spouse: { age: 38, salary: 120 * W },
    deps: [{ age: 3, relation: 'child' }, { age: 5, relation: 'child' }], rent: 20 * W });
  const plain = r.plain;
  assert.equal(plain.net, 346.6 * W);
  assert.equal(plain.divCredit, 8 * W);
  assert.equal(plain.tax, 529700);
  assert.ok(plain.richReason.includes('20%'));
  assert.equal(plain.pre, 0);
  assert.ok(r.best.tax <= plain.tax);
  assert.equal(r.best.split, 'salary');
});

test('基本生活費差額：4 口之家低所得，可再減除差額', () => {
  const r = T.incomeFull({ self: { age: 40, salary: 80 * W }, spouse: { age: 40 }, deps: [{ age: 10, relation: 'child' }, { age: 12, relation: 'child' }] });
  assert.equal(r.plain.living, 20.4 * W);
});

test('幼兒學前：第 1 名 15 萬、第 2 名 22.5 萬（低所得適用）', () => {
  const r = T.incomeFull({ self: { age: 35, salary: 100 * W }, spouse: { age: 33 }, deps: [{ age: 2, relation: 'child' }, { age: 4, relation: 'child' }] });
  assert.equal(r.plain.pre, 37.5 * W);
  assert.equal(r.plain.richReason, '');
});

test('70 歲以上免稅額 15.15 萬；列舉大於標準時自動採列舉', () => {
  const r = T.incomeFull({ self: { age: 72, interest: 30 * W, other: 100 * W }, itemized: { medical: 30 * W, nhi: 2 * W } });
  assert.equal(r.plain.exemption, 15.15 * W);
  assert.equal(r.plain.generalType, 'itemized');
  assert.equal(r.plain.general, 32 * W);
  assert.equal(r.plain.savings, 27 * W);
});
