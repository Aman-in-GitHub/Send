let wanted = false;
let sentinel: WakeLockSentinel | undefined;

export async function keepAwake(on: boolean): Promise<void> {
  wanted = on;
  if (on) return acquire();
  await sentinel?.release();
  sentinel = undefined;
}

async function acquire(): Promise<void> {
  if (!wanted || sentinel || !("wakeLock" in navigator) || document.visibilityState !== "visible") {
    return;
  }
  try {
    sentinel = await navigator.wakeLock.request("screen");
    sentinel.addEventListener("release", () => {
      sentinel = undefined;
    });
  } catch {}
}

document.addEventListener("visibilitychange", () => void acquire());
