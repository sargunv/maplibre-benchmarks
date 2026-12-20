// The owner tab holds the frozen map resources. Routing by Client.id
// survives worker restarts and keeps simultaneous tabs independent.
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("message", (event) => {
  if (event.data === "identify") event.ports[0].postMessage(event.source.id);
});
const prefix = new URL("_replay/", self.registration.scope).href;
self.addEventListener("fetch", (event) => {
  const r = event.request;
  if (!r.url.startsWith(prefix)) return;
  event.respondWith(
    serve(r).catch(() => new Response("Local replay failed", { status: 502 })),
  );
});
async function serve(r) {
  const url = r.url.slice(prefix.length);
  const id = url.split("/")[0];
  const client = await self.clients.get(id);
  if (!client) return new Response("Benchmark closed", { status: 410 });
  const channel = new MessageChannel();
  const response = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(Error("Timed out"));
    }, 90000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(
        new Response(data.body, {
          status: data.status,
          headers: { "Content-Type": data.type, "Cache-Control": "no-store" },
        }),
      );
    };
  });
  r.signal.addEventListener(
    "abort",
    () => channel.port1.postMessage("cancel"),
    { once: true },
  );
  client.postMessage(
    { url: r.url, body: r.method === "POST" ? await r.text() : null },
    [channel.port2],
  );
  return response;
}
