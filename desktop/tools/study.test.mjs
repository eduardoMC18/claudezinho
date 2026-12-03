// node --test tools/study.test.mjs  (Node 22.18+ lê o .ts direto)
import assert from 'node:assert/strict';
import test from 'node:test';
import { accumulate, clock, IDLE_LIMIT_MS, isAttending, isOnScreen, remainingSeconds } from '../src/renderer/study/visibility.ts';

test('página em segundo plano, sem foco ou com o usuário ausente não conta', () => {
  const here = { visible: true, focused: true, idleMs: 0 };
  assert.equal(isAttending(here), true);
  assert.equal(isAttending({ ...here, visible: false }), false);
  assert.equal(isAttending({ ...here, focused: false }), false);
  assert.equal(isAttending({ ...here, idleMs: IDLE_LIMIT_MS }), false);
});

test('só conta página realmente em exibição, não a pré-renderizada fora da área', () => {
  const view = { top: 100, bottom: 700 };
  assert.equal(isOnScreen({ top: 120, bottom: 600 }, view), true);
  assert.equal(isOnScreen({ top: 712, bottom: 1300 }, view), false);
  assert.equal(isOnScreen({ top: 650, bottom: 1250 }, view), false); // só uma beirada
  assert.equal(isOnScreen({ top: -500, bottom: 1500 }, view), true); // zoom: ocupa a área toda
});

test('dois PDFs somam em separado e a mesma página não dobra', () => {
  const acc = new Map();
  const pages = [{ document_id: 'a', page: 1 }, { document_id: 'b', page: 1 }, { document_id: 'a', page: 1 }];
  accumulate(acc, pages, 1);
  accumulate(acc, pages, 1);
  assert.deepEqual([...acc.values()].map((v) => [v.document_id, v.seconds]), [['a', 2], ['b', 2]]);
});

test('o relógio da tela projeta a partir do servidor e congela na pausa', () => {
  assert.equal(remainingSeconds(600, 100, true, 1000, 11000), 490);
  assert.equal(remainingSeconds(600, 100, false, 1000, 999000), 500);
  assert.equal(remainingSeconds(60, 59, true, 0, 10000), 0);
  assert.equal(clock(3725), '1:02:05');
});
