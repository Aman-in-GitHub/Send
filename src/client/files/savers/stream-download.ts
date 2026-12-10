const WORKER_URL = "/sw.js";
const SCOPE = "/_download/";
const KEEPALIVE_MS = 10_000;
const READY_TIMEOUT_MS = 5_000;

type Bytes = Uint8Array<ArrayBuffer>;

const isWebKit =
  /AppleWebKit/.test(navigator.userAgent) && !/(Chrome|Chromium)\//.test(navigator.userAgent);

let support: Promise<ServiceWorker | undefined> | undefined;

export function prepareStreamDownload(): Promise<ServiceWorker | undefined> {
  support ??= register();
  return support;
}

async function register(): Promise<ServiceWorker | undefined> {
  if (!("serviceWorker" in navigator) || !isSecureContext || isWebKit) return undefined;
  try {
    const registration = await navigator.serviceWorker.register(WORKER_URL, { scope: SCOPE });
    return await Promise.race([activeWorker(registration), delay(READY_TIMEOUT_MS)]);
  } catch {
    return undefined;
  }
}

function activeWorker(registration: ServiceWorkerRegistration): Promise<ServiceWorker | undefined> {
  if (registration.active) return Promise.resolve(registration.active);
  const worker = registration.installing ?? registration.waiting;
  if (!worker) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated") resolve(worker);
      else if (worker.state === "redundant") resolve(undefined);
    });
  });
}

function delay(ms: number): Promise<undefined> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function streamDownload(name: string, size?: number): Promise<WritableStream<Bytes>> {
  const active = await prepareStreamDownload();
  if (!active) throw new Error("Streamed downloads are unavailable");

  const id = crypto.randomUUID();
  const { readable, writable } = new TransformStream<Bytes, Bytes>();
  const { port1, port2 } = new MessageChannel();
  const registered = new Promise((resolve) => {
    port1.addEventListener("message", resolve, { once: true });
  });
  port1.start();
  active.postMessage({ type: "download", id, name, size, readable }, [readable, port2]);
  await registered;
  port1.close();

  const keepalive = setInterval(() => active.postMessage({ type: "keepalive" }), KEEPALIVE_MS);
  const frame = Object.assign(document.createElement("iframe"), {
    hidden: true,
    src: `${SCOPE}${id}`,
  });
  document.body.append(frame);

  const cleanup = () => {
    clearInterval(keepalive);
    setTimeout(() => frame.remove(), 60_000);
  };
  const writer = writable.getWriter();
  writer.closed.then(cleanup, cleanup);

  return new WritableStream<Bytes>({
    async write(chunk) {
      await writer.ready;
      await writer.write(chunk);
    },
    close: () => writer.close(),
    abort: (reason) => writer.abort(reason),
  });
}
