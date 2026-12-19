import type { Trace, Job, Scenario } from "./protocol.ts";

export type RequestTiming = {
  path: string;
  outcome: "pending" | "cancelled" | "served";
  bytes: number;
  ms: number | null;
};

// A client may close with transfers still queued on a shaped connection.
// Never let late callbacks change the report while other trials run.
export function snapshot(log: RequestTiming[]) {
  const requests = structuredClone(log);
  const tiles = requests.filter((r) => r.path.startsWith("/tile/"));
  const served = tiles.filter((r) => r.outcome === "served");
  return {
    requests,
    tiles: {
      count: served.length,
      cancelled: tiles.filter((r) => r.outcome === "cancelled").length,
      pending: tiles.filter((r) => r.outcome === "pending").length,
      bytes: served.reduce((n, t) => n + t.bytes, 0),
      serveP95Ms: p95(served.map((t) => t.ms!)),
    },
  };
}

export function p95(values: number[]) {
  return (
    values.toSorted((a, b) => a - b)[Math.ceil(0.95 * values.length) - 1] ??
    null
  );
}

export function metrics(input: Scenario, job: Job, t: Trace) {
  if (t.errors.length) throw Error(t.errors.join("\n"));
  if (
    t.start < t.ready ||
    t.end < t.start + job.duration - 2 ||
    !t.frames.length ||
    t.frames.some((v, i) => v < 0 || v > t.end || v < (t.frames[i - 1] ?? 0)) ||
    t.sent.some(
      ({ index, time }, i) =>
        !job.samples[index] ||
        index <= (t.sent[i - 1]?.index ?? -1) ||
        time < (t.sent[i - 1]?.time ?? t.start) ||
        time > t.end,
    )
  )
    throw Error("Invalid timing trace");
  let offset = 0;
  const actions = input.actions.map(({ op, duration }, i) => {
    const from = t.start + offset;
    offset += duration;
    const to = t.start + offset;
    const sent = t.sent.filter((s) => job.samples[s.index]?.action === i);
    const expected = job.samples.filter((s) => s.action === i);
    const first = sent[0];
    if (!first || job.samples[sent.at(-1)!.index] !== expected.at(-1))
      throw Error("Missing action endpoint " + i);
    const frames = t.frames.filter((v) => v >= from && v < to);
    const response = t.frames.find(
      (v) =>
        v >= first.time && v < (i === input.actions.length - 1 ? t.end : to),
    );
    const sustained = op === "pan" || op === "fly" || op === "opacity";
    const gaps = frames.map((v, j) => v - (frames[j - 1] ?? from));
    gaps.push(to - (frames.at(-1) ?? from));
    return {
      op,
      duration,
      updates: sent.length,
      planned: expected.length,
      frames: frames.length,
      nextFrameMs: response === undefined ? null : response - first.time,
      dispatchLagP95Ms: p95(
        sent.map((s) => s.time - t.start - job.samples[s.index]!.at),
      ),
      cadence: sustained
        ? {
            slots: Math.ceil((duration * 60) / 1000),
            occupiedSlots: new Set(
              frames.map((v) => Math.floor(((v - from) * 60) / 1000)),
            ).size,
            p95GapMs: p95(gaps),
            longestGapMs: Math.max(...gaps),
            over50ms: gaps.filter((g) => g > 50).length,
          }
        : null,
    };
  });
  return { firstFrameMs: t.frames[0], readyMs: t.ready, actions };
}
