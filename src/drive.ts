import type { Job, Sample, Trace } from "./protocol.ts";

// Self-contained so the same loop can run inside a browser context.
export async function drive(
  job: Job,
  trace: Trace,
  now: () => number,
  apply: (s: Sample, index: number) => void,
) {
  const wait = async (target: number) => {
    while (now() < target)
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(1, target - now())),
      );
  };
  await wait(trace.ready + 500);
  if (job.checkpoint) await fetch(job.checkpoint + "/loaded");
  trace.start = now();
  for (const [index, s] of job.samples.entries()) {
    await wait(trace.start + s.at);
    const next = job.samples[index + 1];
    const time = now();
    if (next?.action === s.action && time >= trace.start + next.at) continue;
    trace.sent.push({ index, time });
    apply(s, index);
  }
  await wait(trace.start + job.duration + 1000);
  trace.end = now();
}
