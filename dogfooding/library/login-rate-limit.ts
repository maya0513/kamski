export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_ENTRIES = 1000;

export interface LoginRateLimiter {
  check(email: string, now: number): number;
  recordFailure(email: string, now: number): void;
  recordSuccess(email: string): void;
}

interface FailureWindow {
  count: number;
  startedAt: number;
}

export function createLoginRateLimiter(): LoginRateLimiter {
  const windows = new Map<string, FailureWindow>();
  const keyOf = (email: string): string => email.trim().toLowerCase();
  const expired = (window: FailureWindow, now: number): boolean =>
    now - window.startedAt >= LOGIN_WINDOW_MS;
  return {
    check: (email, now) => {
      const window = windows.get(keyOf(email));
      if (window === undefined || expired(window, now) || window.count < LOGIN_MAX_FAILURES) {
        return 0;
      }
      return Math.ceil((window.startedAt + LOGIN_WINDOW_MS - now) / 1000);
    },
    recordFailure: (email, now) => {
      const key = keyOf(email);
      const window = windows.get(key);
      if (window !== undefined && !expired(window, now)) {
        window.count += 1;
        return;
      }
      if (window === undefined && windows.size >= LOGIN_MAX_ENTRIES) {
        windows.delete(windows.keys().next().value as string);
      }
      windows.set(key, { count: 1, startedAt: now });
    },
    recordSuccess: (email) => {
      windows.delete(keyOf(email));
    },
  };
}
