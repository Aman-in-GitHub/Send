let wanted = false;
let lock: Promise<WakeLockSentinel | undefined> | undefined;

export function keepAwake(on: boolean): void {
  wanted = on;
  if (on) acquire();
  else release();
}

function acquire(): void {
  if (!wanted || lock || !("wakeLock" in navigator) || document.visibilityState !== "visible") {
    return;
  }
  const pending = navigator.wakeLock.request("screen").catch(() => undefined);
  lock = pending;
  void pending.then((sentinel) => {
    const forget = () => {
      if (lock === pending) lock = undefined;
    };
    if (sentinel) sentinel.addEventListener("release", forget);
    else forget();
  });
}

function release(): void {
  const pending = lock;
  lock = undefined;
  void pending?.then((sentinel) => sentinel?.release());
}

document.addEventListener("visibilitychange", acquire);
