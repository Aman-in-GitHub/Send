const downloads = new Map();

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("message", (event) => {
  const { data } = event;
  if (data?.type !== "download") return;
  downloads.set(data.id, data);
  event.ports[0].postMessage("ready");
});

self.addEventListener("fetch", (event) => {
  const id = /^\/_download\/([\w-]+)$/.exec(new URL(event.request.url).pathname)?.[1];
  const download = id && downloads.get(id);
  if (!download) return;
  downloads.delete(id);
  event.respondWith(new Response(download.readable, { headers: headersFor(download) }));
});

function headersFor({ name, size }) {
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeFilename(name)}`,
    "Content-Security-Policy": "default-src 'none'",
    "X-Content-Type-Options": "nosniff",
  });
  if (size !== undefined) headers.set("Content-Length", String(size));
  return headers;
}

function encodeFilename(name) {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
