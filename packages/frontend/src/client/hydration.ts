import type { HydrateTrigger } from "../render/island-trigger.ts";

export function scheduleHydration(
  trigger: HydrateTrigger,
  element: Element,
  task: () => void,
): void {
  if (trigger === "load" || trigger === "only") {
    task();
    return;
  }
  if (trigger === "none") {
    return;
  }
  if (trigger === "idle" || (typeof trigger === "object" && "idle" in trigger)) {
    const timeout = trigger === "idle" ? 2000 : trigger.idle.timeoutMs;
    if (typeof globalThis.requestIdleCallback === "function") {
      globalThis.requestIdleCallback(task, { timeout });
    } else {
      setTimeout(task, 200);
    }
    return;
  }
  if (trigger === "visible") {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        task();
      }
    });
    observer.observe(element);
    return;
  }
  const query = globalThis.matchMedia(trigger.media);
  if (query.matches) {
    task();
    return;
  }
  const onChange = (event: MediaQueryListEvent): void => {
    if (event.matches) {
      query.removeEventListener("change", onChange);
      task();
    }
  };
  query.addEventListener("change", onChange);
}
