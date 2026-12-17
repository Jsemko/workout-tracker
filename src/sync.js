/**
 * Race-free offline mutation queue with monotonic sequence acknowledgment
 * and debounced field-edit coalescing.
 *
 * Fixes the positional-slice data-loss race where editing an already-logged
 * entry while an earlier POST was in flight caused the newer mutation to be
 * sliced off the queue and silently dropped.
 */

import { buildLegacyCardioNote } from './domain.js';

export function getMutationEntityKey(mut) {
  if (!mut || !mut.type) return '';
  if (mut.type === 'upsert_log' || mut.type === 'delete_log') {
    const id = mut.entryId || (mut.entry && mut.entry.entryId) || '';
    return id ? 'log::' + id : '';
  }
  if (mut.type === 'upsert_cardio' || mut.type === 'delete_cardio') {
    const id = mut.entryId || (mut.entry && mut.entry.entryId) || '';
    return id ? 'cardio::' + id : '';
  }
  if (mut.type === 'upsert_checkin') {
    const id = (mut.checkin && mut.checkin.entryId) || '';
    return id ? 'checkin::' + id : '';
  }
  return '';
}

export function stripInternalFields(mut) {
  const copy = Object.assign({}, mut);
  delete copy._seq;
  return copy;
}

export function translateMutationForBackend(mut, isLegacyBackend) {
  const clean = stripInternalFields(mut);
  if (!isLegacyBackend) return clean;

  if (clean.type === 'upsert_cardio' && clean.entry) {
    const c = clean.entry;
    return {
      type: 'upsert_log',
      entry: {
        entryId: c.entryId,
        timestamp: c.timestamp,
        date: c.date,
        day: c.day,
        category: 'Cardio',
        exercise: c.sessionType || 'Zone 2',
        set: 1,
        weight: '',
        reps: '',
        duration: (Number(c.durationMin) || 0) * 60,
        notes: buildLegacyCardioNote(c),
      },
    };
  }
  if (clean.type === 'delete_cardio') {
    return { type: 'delete_log', entryId: clean.entryId };
  }
  return clean;
}

export function createSyncEngine({
  initialQueue = [],
  saveQueue = () => {},
  sendBatch,
  isLegacyBackend = () => false,
  canSync = () => true,
  onBatchCommitted = () => {},
  onStateChange = () => {},
  debounceMs = 500,
}) {
  let seqCounter = 0;
  let queue = (initialQueue || []).map((m) => Object.assign({}, m, { _seq: ++seqCounter }));
  let flushing = false;
  let syncError = null;
  let activeFlushPromise = null;
  const debouncedTimers = new Map();
  const debouncedBuilders = new Map();

  function persist() {
    saveQueue(queue.map(stripInternalFields));
  }

  function notify() {
    onStateChange({
      queue: queue.slice(),
      pendingCount: queue.length + debouncedBuilders.size,
      flushing,
      syncError,
    });
  }

  /**
   * Enqueues a mutation with a unique monotonic `_seq`.
   * Deduplicates against pending items for the same entity, while leaving
   * any already-in-flight `_seq` untouched in the active batch snapshot.
   */
  function enqueue(mut, { autoFlush = true } = {}) {
    const seq = ++seqCounter;
    const entityKey = getMutationEntityKey(mut);
    if (entityKey) {
      queue = queue.filter((existing) => getMutationEntityKey(existing) !== entityKey);
    }
    queue.push(Object.assign({}, mut, { _seq: seq }));
    persist();
    notify();
    if (autoFlush) {
      void flush(false);
    }
    return seq;
  }

  /**
   * Coalesces rapid keystrokes on already-logged fields into a single mutation
   * after `debounceMs` of inactivity. Call `flushDebounced()` before page hide
   * or manual sync so no debounced edits are ever stranded.
   */
  function scheduleDebounced(debounceKey, buildMutation) {
    if (debouncedTimers.has(debounceKey)) {
      clearTimeout(debouncedTimers.get(debounceKey));
    }
    debouncedBuilders.set(debounceKey, buildMutation);
    const tid = setTimeout(() => {
      debouncedTimers.delete(debounceKey);
      const fn = debouncedBuilders.get(debounceKey);
      debouncedBuilders.delete(debounceKey);
      if (fn) {
        const mut = fn();
        if (mut) enqueue(mut, { autoFlush: true });
      }
    }, debounceMs);
    debouncedTimers.set(debounceKey, tid);
    notify();
  }

  function flushDebounced({ autoFlush = false } = {}) {
    if (debouncedBuilders.size === 0) return;
    const entries = Array.from(debouncedBuilders.entries());
    debouncedTimers.forEach((tid) => clearTimeout(tid));
    debouncedTimers.clear();
    debouncedBuilders.clear();
    for (const [, fn] of entries) {
      const mut = fn();
      if (mut) enqueue(mut, { autoFlush: false });
    }
    if (autoFlush && queue.length > 0) {
      void flush(false);
    }
  }

  async function flush() {
    flushDebounced({ autoFlush: false });
    if (!canSync()) {
      notify();
      return { ok: false, skipped: true };
    }
    if (activeFlushPromise) {
      return activeFlushPromise;
    }
    if (queue.length === 0) {
      notify();
      return { ok: true };
    }

    activeFlushPromise = (async () => {
      let lastResult = { ok: true };
      try {
        while (queue.length > 0 || debouncedBuilders.size > 0) {
          flushDebounced({ autoFlush: false });
          if (queue.length === 0) break;

          flushing = true;
          syncError = null;
          notify();

          const batch = queue.slice();
          const sentSeqs = new Set(batch.map((m) => m._seq));
          const wireMutations = batch.map((m) => translateMutationForBackend(m, Boolean(isLegacyBackend())));

          try {
            await sendBatch(wireMutations);
            // Commit flushed mutations into baseStore before removing them from the pending queue
            // so the projected store never loses newly synced rows once queue drains to [].
            onBatchCommitted(batch.map(stripInternalFields));
            // Remove ONLY the exact sequence IDs transmitted in this batch.
            // Any newer edit to the same entryId arrived with a higher `_seq` and survives!
            queue = queue.filter((m) => !sentSeqs.has(m._seq));
            persist();
            syncError = null;
          } catch (err) {
            syncError = err && err.message ? err.message : 'Offline';
            lastResult = { ok: false, error: syncError };
            break;
          }
        }
        return lastResult;
      } finally {
        flushing = false;
        activeFlushPromise = null;
        notify();
      }
    })();

    return activeFlushPromise;
  }

  function clear() {
    debouncedTimers.forEach((tid) => clearTimeout(tid));
    debouncedTimers.clear();
    debouncedBuilders.clear();
    queue = [];
    flushing = false;
    syncError = null;
    persist();
    notify();
  }

  return {
    enqueue,
    scheduleDebounced,
    flushDebounced,
    flush,
    clear,
    getQueue: () => queue.slice(),
    getPendingCount: () => queue.length + debouncedBuilders.size,
    isFlushing: () => flushing,
    getError: () => syncError,
  };
}
