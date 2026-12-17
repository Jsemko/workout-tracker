import assert from 'node:assert/strict';
import test from 'node:test';
import { createSyncEngine, translateMutationForBackend } from '../src/sync.js';

test('in-flight edit to the same entryId is NEVER silently dropped (fixes positional slice race)', async () => {
  const sentBatches = [];
  let releaseFirstRequest;
  let callCount = 0;

  const engine = createSyncEngine({
    debounceMs: 10,
    sendBatch: async (mutations) => {
      callCount++;
      sentBatches.push(mutations.map((m) => ({ ...m })));
      if (callCount === 1) {
        await new Promise((resolve) => { releaseFirstRequest = resolve; });
      }
      return { ok: true };
    },
  });

  // 1. User edits logged set weight from 175 -> 17; batch 1 starts immediately
  engine.enqueue({
    type: 'upsert_log',
    entry: { entryId: 'log_1', weight: 17, reps: 5 },
  });
  assert.equal(sentBatches.length, 1);
  assert.equal(sentBatches[0][0].entry.weight, 17);

  // 2. While batch 1 is STILL in flight, user finishes typing 178 on the exact same entryId
  engine.enqueue({
    type: 'upsert_log',
    entry: { entryId: 'log_1', weight: 178, reps: 5 },
  });

  // 3. Batch 1 completes; in the old v2 code, slice(batch.length) wiped weight=178!
  releaseFirstRequest();
  await engine.flush(false);

  // 4. Batch 2 MUST have fired with weight=178 and queue must now be empty
  assert.equal(sentBatches.length, 2, 'Second batch must drain the newer in-flight edit');
  assert.equal(sentBatches[1].length, 1);
  assert.equal(sentBatches[1][0].entry.weight, 178);
  assert.equal(engine.getPendingCount(), 0);
});

test('in-flight delete followed by re-upsert on same entryId preserves the re-upsert', async () => {
  const sent = [];
  let releaseFirst;

  const engine = createSyncEngine({
    sendBatch: async (mutations) => {
      sent.push(mutations);
      if (sent.length === 1) {
        await new Promise((r) => { releaseFirst = r; });
      }
    },
  });

  engine.enqueue({ type: 'delete_log', entryId: 'log_9' });
  engine.enqueue({ type: 'upsert_log', entry: { entryId: 'log_9', weight: 100, reps: 8 } });

  releaseFirst();
  await engine.flush(false);

  assert.equal(sent.length, 2);
  assert.equal(sent[0][0].type, 'delete_log');
  assert.equal(sent[1][0].type, 'upsert_log');
  assert.equal(sent[1][0].entry.weight, 100);
});

test('scheduleDebounced coalesces rapid keystrokes into a single network sync', async () => {
  const sent = [];
  let currentWeight = '1';

  const engine = createSyncEngine({
    debounceMs: 25,
    sendBatch: async (mutations) => {
      sent.push(mutations);
    },
  });

  for (const w of ['1', '18', '185']) {
    currentWeight = w;
    engine.scheduleDebounced('log::log_42', () => ({
      type: 'upsert_log',
      entry: { entryId: 'log_42', weight: Number(currentWeight), reps: 5 },
    }));
  }

  assert.equal(sent.length, 0, 'Must not send before debounce window expires');
  await new Promise((r) => setTimeout(r, 60));
  await engine.flush(false);

  assert.equal(sent.length, 1, '3 keystrokes should coalesce into exactly 1 POST');
  assert.equal(sent[0][0].entry.weight, 185);
});

test('flushDebounced immediately materializes pending edits before pagehide/manual flush', async () => {
  const sent = [];
  const engine = createSyncEngine({
    debounceMs: 5000,
    sendBatch: async (mutations) => { sent.push(mutations); },
  });

  engine.scheduleDebounced('cardio::c1', () => ({
    type: 'upsert_cardio',
    entry: { entryId: 'c1', durationMin: 65, avgHr: 136 },
  }));

  await engine.flush(true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0].entry.durationMin, 65);
  assert.equal(engine.getPendingCount(), 0);
});

test('offline failure retains mutations in persisted queue and succeeds on retry', async () => {
  let online = false;
  let persisted = [];
  const delivered = [];

  const engine = createSyncEngine({
    saveQueue: (q) => { persisted = q; },
    sendBatch: async (mutations) => {
      if (!online) throw new Error('Network offline');
      delivered.push(...mutations);
    },
  });

  engine.enqueue({ type: 'upsert_log', entry: { entryId: 'e1', weight: 95, reps: 6 } }, { autoFlush: false });
  const r1 = await engine.flush(false);
  assert.equal(r1.ok, false);
  assert.equal(persisted.length, 1);
  assert.equal(engine.getError(), 'Network offline');

  online = true;
  const r2 = await engine.flush(false);
  assert.equal(r2.ok, true);
  assert.equal(persisted.length, 0);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].entry.entryId, 'e1');
});

test('legacy v2 backend translation maps upsert_cardio and delete_cardio cleanly', () => {
  const up = translateMutationForBackend({
    _seq: 3,
    type: 'upsert_cardio',
    entry: {
      entryId: 'c_1',
      timestamp: '2026-12-16T12:00:00Z',
      date: '2026-12-16',
      day: 'Wednesday',
      sessionType: 'Zone 2',
      modality: 'Elliptical',
      durationMin: 60,
      avgHr: 137,
      outputLoad: 'Resistance 15',
      distanceMi: '',
      hrDriftPct: 3.5,
      notes: 'Steady',
    },
  }, true);

  assert.equal(up.type, 'upsert_log');
  assert.equal(up._seq, undefined);
  assert.equal(up.entry.duration, 3600);
  assert.match(up.entry.notes, /Modality: Elliptical/);
  assert.match(up.entry.notes, /HR: 137 bpm/);
  assert.match(up.entry.notes, /Resistance 15/);

  const del = translateMutationForBackend({ _seq: 4, type: 'delete_cardio', entryId: 'c_1' }, true);
  assert.deepEqual(del, { type: 'delete_log', entryId: 'c_1' });
});

test('onBatchCommitted receives committed mutations before queue drains so baseStore retains flushed logs', async () => {
  const committed = [];
  const engine = createSyncEngine({
    sendBatch: async () => ({ ok: true }),
    onBatchCommitted: (batch) => committed.push(...batch),
  });

  engine.enqueue({
    type: 'upsert_log',
    entry: { entryId: 'log_ytw', date: '2026-12-16', day: 'Wednesday', category: 'Shoulder & Posture', exercise: 'Y-T-W Raises', set: 1 },
  });
  await engine.flush();

  assert.equal(engine.getQueue().length, 0, 'Queue must drain to empty after sync');
  assert.equal(committed.length, 1, 'onBatchCommitted must fire with flushed mutation');
  assert.equal(committed[0].entry.exercise, 'Y-T-W Raises');
  assert.equal(committed[0]._seq, undefined, 'Committed mutations must strip internal _seq');
});
