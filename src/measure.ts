import type { Pass, Trace, Job, Scenario } from "./protocol.ts";

export type RequestTiming = {
  path: string;
  at?: number;
  warm?: boolean;
  cached?: boolean;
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
    cached: requests.filter((r) => r.cached && r.outcome === "served").length,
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

function startup(pass: Pass) {
  const first = pass.frames[0];
  if (pass.errors.length) throw Error(pass.errors.join("\n"));
  if (
    first === undefined ||
    pass.ready > pass.start ||
    pass.end < pass.start ||
    pass.frames.some((f, i) => f > pass.end || f < (pass.frames[i - 1] ?? 0)) ||
    (pass.styled !== undefined && pass.styled > first) ||
    (pass.full !== undefined && !pass.frames.includes(pass.full))
  )
    throw Error("Invalid startup trace");
  return {
    initMs: pass.init ?? null,
    styleMs: pass.styled ?? null,
    firstFrameMs: first,
    fullFrameMs:
      pass.full !== undefined && pass.full <= pass.start ? pass.full : null,
    readyMs: pass.ready,
    createToFullMs:
      pass.init !== undefined &&
      pass.full !== undefined &&
      pass.full <= pass.start
        ? pass.init + pass.full
        : null,
    createToReadyMs: pass.init === undefined ? null : pass.init + pass.ready,
  };
}

export function metrics(input: Scenario, job: Job, t: Trace) {
  if (job.warmStyle && !t.warm) throw Error("Missing second map");
  if (
    t.warm &&
    (!job.warmStyle ||
      (!job.repeatActions && t.warm.sent.length) ||
      t.environment !== t.warm.environment)
  )
    throw Error("Unexpected second map workload or environment");
  const cold = startup(t);
  const warm = t.warm && startup(t.warm);
  if (
    job.warmStyle &&
    (cold.initMs === null ||
      cold.styleMs === null ||
      warm?.initMs == null ||
      warm.styleMs === null)
  )
    throw Error("Missing startup milestones");
  const measured = workload(input, job, t);
  const second =
    t.warm && job.repeatActions ? workload(input, job, t.warm) : undefined;
  return { ...cold, ...measured, warm: warm && { ...warm, ...second } };
}

function workload(input: Scenario, job: Job, t: Pass) {
  const expected = job.views;
  if (t.views?.length !== expected?.length) throw Error("Incorrect map count");
  const views = t.views?.map((v, i) => {
    if (
      v.index !== i ||
      v.removed > t.end ||
      v.mounted > v.removed ||
      !v.frames.length ||
      v.first === undefined ||
      v.first !== v.frames[0] ||
      v.frames.some(
        (at, k) => at < (v.frames[k - 1] ?? v.mounted) || at > v.removed,
      ) ||
      (v.full !== undefined && !v.frames.includes(v.full))
    )
      throw Error("Invalid map lifetime " + i);
    if (
      (job.layout === "dashboard" || i < 2) &&
      (v.mounted !== 0 || v.full === undefined)
    )
      throw Error("Initial map incomplete");
    if (job.layout === "dashboard" && v.removed !== t.end)
      throw Error("Dashboard closed early");
    if (
      job.layout === "feed" &&
      ((i >= 2 && v.mounted < t.start) ||
        (i < expected!.length - 2 && v.removed >= t.end))
    )
      throw Error("Invalid feed lifetime");
    return {
      label: expected![i]!.label,
      mountedMs: v.mounted,
      lifetimeMs: v.removed - v.mounted,
      firstMs: v.first - v.mounted,
      fullMs: v.full === undefined ? null : v.full - v.mounted,
      frames: v.frames.length,
    };
  });
  if (
    t.end < t.start + job.duration - 2 ||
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
  if (
    (t.switches?.length ?? 0) !==
    input.actions.filter((a) => a.op === "switch").length
  )
    throw Error("Incorrect style switch count");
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
    const sustained = ["pan", "fly", "opacity", "follow", "survey"].includes(
      op,
    );
    const changed = t.switches?.find((s) => s.index === first.index);
    if (
      op === "switch" &&
      (!changed ||
        changed.time < first.time ||
        changed.time > (i === input.actions.length - 1 ? t.end : to) ||
        !t.frames.includes(changed.time))
    )
      throw Error("Missing complete frame for style switch " + i);
    const perView =
      op === "survey"
        ? t.views?.map((v) => {
            const f = v.frames.filter((ms) => ms >= from && ms < to);
            if (!f.length)
              throw Error("Dashboard view did not render during survey");
            const intervals = [from, ...f, to];
            const gaps = intervals.slice(1).map((v, j) => v - intervals[j]!);
            return {
              frames: f.length,
              p95GapMs: p95(gaps),
              longestGapMs: Math.max(...gaps),
            };
          })
        : undefined;
    const gaps = frames.map((v, j) => v - (frames[j - 1] ?? from));
    gaps.push(to - (frames.at(-1) ?? from));
    return {
      op,
      ...(changed ? { switchMs: changed.time - first.time } : {}),
      perView,
      duration,
      updates: sent.length,
      planned: expected.length,
      frames: frames.length,
      nextFrameMs:
        op === "scroll" || op === "hold" || response === undefined
          ? null
          : response - first.time,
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
  return { actions, views };
}
