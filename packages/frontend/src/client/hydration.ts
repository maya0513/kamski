import type { HydrateTrigger } from "../render/island-trigger.ts";

interface IdleDeadlineHost {
  requestIdleCallback?(callback: () => void, options: { timeout: number }): number;
}

export function scheduleHydration(trigger: HydrateTrigger, el: Element, task: () => void): void {
  if (trigger === "none") {
    return;
  }
  if (trigger === "load" || trigger === "only") {
    task();
    return;
  }
  if (trigger === "idle") {
    const host = globalThis as IdleDeadlineHost;
    if (host.requestIdleCallback === undefined) {
      setTimeout(task, 200);
    } else {
      host.requestIdleCallback(task, { timeout: 2000 });
    }
    return;
  }
  if (trigger === "visible") {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          observer.disconnect();
          task();
        }
      }
    });
    observer.observe(el);
    return;
  }
  const mql = globalThis.matchMedia(trigger.media);
  if (mql.matches) {
    task();
    return;
  }
  const onChange = (event: MediaQueryListEvent): void => {
    if (event.matches) {
      mql.removeEventListener("change", onChange);
      task();
    }
  };
  mql.addEventListener("change", onChange);
}
