const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(1, Math.round(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function pluralize(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export class SpeedMeter {
  #lastBytes = 0;
  #lastTime = 0;
  #rate = 0;

  update(bytes: number, now = performance.now()): number {
    if (this.#lastTime === 0) {
      this.#lastTime = now;
      this.#lastBytes = bytes;
      return 0;
    }
    const elapsed = (now - this.#lastTime) / 1000;
    if (elapsed < 0.5) return this.#rate;

    const instant = (bytes - this.#lastBytes) / elapsed;
    this.#rate = this.#rate === 0 ? instant : this.#rate * 0.7 + instant * 0.3;
    this.#lastTime = now;
    this.#lastBytes = bytes;
    return this.#rate;
  }
}
