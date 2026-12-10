export type View =
  | "pick"
  | "opening"
  | "share"
  | "sent"
  | "unsent"
  | "connecting"
  | "ready"
  | "receiving"
  | "done"
  | "failed";

export const DEFAULT_TITLE = document.title;

export function $<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
}

const app = $("#app");
const ring = $<SVGElement>("#portal .progress");

let target = app.dataset.view as View;

export function currentView(): View {
  return target;
}

export function showView(view: View): void {
  if (target === view) return;
  target = view;
  const apply = () => {
    app.dataset.view = view;
    const focused = document.activeElement;
    if (!focused || focused === document.body || !focused.checkVisibility()) {
      app.querySelector<HTMLElement>(`.panel [data-for~="${view}"] h1`)?.focus();
    }
  };
  if (document.startViewTransition && !document.hidden) {
    document.startViewTransition(apply);
  } else {
    apply();
  }
}

export function setDragging(dragging: boolean): void {
  app.toggleAttribute("data-drag", dragging);
}

export function setProgress(fraction: number): void {
  ring.style.setProperty("--progress", String(Math.min(1, Math.max(0, fraction))));
}

export function setSlot(name: string, text: string): void {
  for (const element of document.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`)) {
    element.textContent = text;
  }
}

export function fromTemplate(id: string): HTMLElement {
  const template = $<HTMLTemplateElement>(`#${id}`);
  return template.content.firstElementChild?.cloneNode(true) as HTMLElement;
}

type ActionHandler = (element: HTMLElement) => void;
const actions = new Map<string, ActionHandler>();

export function onAction(name: string, handler: ActionHandler): void {
  actions.set(name, handler);
}

document.addEventListener("click", (event) => {
  const element = (event.target as Element | null)?.closest<HTMLElement>("[data-action]");
  const handler = element && actions.get(element.dataset.action ?? "");
  if (!element || !handler) return;
  event.preventDefault();
  handler(element);
});

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string): void {
  const element = $("#toast");
  element.textContent = message;
  element.removeAttribute("data-hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.setAttribute("data-hidden", ""), 4500);
}

export function throttle<T>(fn: (value: T) => void, ms = 100): (value: T) => void {
  let latest: T;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  return (value) => {
    latest = value;
    if (timer) return;
    const wait = Math.max(0, last + ms - performance.now());
    timer = setTimeout(() => {
      timer = undefined;
      last = performance.now();
      fn(latest);
    }, wait);
  };
}
