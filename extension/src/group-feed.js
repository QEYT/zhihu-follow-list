(() => {
  'use strict';

  const MAX_EMPTY_PAGES = 5;
  const MIXED_PAGES_PER_LOAD = 2;
  const READ_BATCH = 4;

  function createStream(actor, kind) {
    return {
      actor,
      kind,
      cursor: null,
      ended: false,
      failed: false,
      scanFloor: Infinity,
      pages: 0,
      emptyPages: 0,
      buffer: [],
      index: 0,
      visited: new Set()
    };
  }

  function create(sources, readPage, filterEntries = entries => entries, options = {}) {
    const { allowPartial = false, fallbackKinds = [] } = options;
    const streams = sources.map(source => createStream(source.actor || source, source.kind || ''));
    const entries = new Map();

    function empty(stream) {
      return stream.index >= stream.buffer.length;
    }

    function reachedLimit(stream) {
      return (allowPartial && !stream.kind && stream.pages >= MIXED_PAGES_PER_LOAD)
        || stream.emptyPages >= MAX_EMPTY_PAGES;
    }

    async function probe(stream, signal) {
      signal.throwIfAborted();
      if (stream.visited.has(stream.cursor)) throw new Error('动态分页地址重复');
      const page = await readPage(stream.actor, stream.kind, stream.cursor, signal);
      signal.throwIfAborted();

      const timed = page.entries.filter(entry => entry.time > 0);
      const fresh = filterEntries(timed).filter(entry => !entries.has(entry.key))
        .sort((a, b) => b.time - a.time);
      if (fresh[0]?.time > stream.scanFloor) {
        throw new Error('动态分页时间出现逆序');
      }
      const floor = page.floor ?? (timed.length ? Math.min(...timed.map(entry => entry.time)) : undefined);
      if (floor > 0) stream.scanFloor = Math.min(stream.scanFloor, floor);
      stream.visited.add(stream.cursor);
      stream.cursor = page.next;
      stream.ended = !page.next;
      stream.failed = false;
      stream.pages += 1;
      stream.buffer = fresh;
      stream.index = 0;
      stream.emptyPages = fresh.length ? 0 : stream.emptyPages + 1;
    }

    async function readBatch(batch, signal) {
      const results = await Promise.allSettled(batch.map(async stream => {
        try {
          await probe(stream, signal);
        } catch (error) {
          if (signal.aborted) return;
          if (!allowPartial) throw new Error(stream.actor.name + '：' + error.message);
          stream.failed = true;
        }
      }));
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    }

    function outcome(paused = false) {
      const failed = new Set(streams.filter(stream => stream.failed).map(stream => stream.actor.key)).size;
      return { ended: streams.every(stream => stream.ended && empty(stream)), paused, failed };
    }

    function newest() {
      let result;
      for (const stream of streams) {
        while (!empty(stream) && entries.has(stream.buffer[stream.index].key)) stream.index += 1;
        const candidate = stream.buffer[stream.index];
        if (candidate && (!result || candidate.time > result.buffer[result.index].time)) result = stream;
      }
      return result;
    }

    return {
      entries,
      async append(target, active, signal) {
        for (const stream of streams) {
          stream.pages = 0;
          stream.emptyPages = 0;
        }

        // During a retry, fill gaps in the current window using the failed sources.
        const retry = new Set(streams.filter(stream => stream.failed));
        const cutoff = retry.size && entries.size >= target
          ? [...entries.values()].sort((a, b) => b.time - a.time)[target - 1].time : 0;
        const pending = [...retry];
        for (let index = 0; index < pending.length && active() && !signal.aborted; index += READ_BATCH) {
          await readBatch(pending.slice(index, index + READ_BATCH), signal);
        }

        while ((entries.size < target || cutoff) && active() && !signal.aborted) {
          const candidateStream = newest();
          const candidate = candidateStream?.buffer[candidateStream.index];
          const threshold = Math.max(candidate?.time || 0, cutoff);
          const unresolved = streams.filter(stream => !stream.ended && !stream.failed && empty(stream)
            && stream.scanFloor > threshold);
          const eligible = unresolved.filter(stream => !retry.size || retry.has(stream));
          const probes = eligible.filter(stream => !reachedLimit(stream));
          if (probes.length) {
            probes.sort((a, b) => Number(a.visited.size > 0) - Number(b.visited.size > 0));
            await readBatch(probes.slice(0, READ_BATCH), signal);
            continue;
          }

          const fallback = fallbackKinds.length && eligible.find(stream => !stream.kind && reachedLimit(stream));
          if (fallback) {
            const replacements = fallbackKinds.map(kind => createStream(fallback.actor, kind));
            streams.splice(streams.indexOf(fallback), 1, ...replacements);
            if (retry.delete(fallback)) for (const stream of replacements) retry.add(stream);
            continue;
          }

          if (eligible.length) return outcome(true);
          if (unresolved.length > eligible.length || !candidate || candidate.time <= cutoff) break;
          candidateStream.index += 1;
          entries.set(candidate.key, candidate);
        }

        return outcome();
      }
    };
  }

  globalThis.ZFGroupFeed = { create };
})();
