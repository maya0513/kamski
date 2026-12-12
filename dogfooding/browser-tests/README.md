# Browser tests — kamski dogfooding

Real-browser tests for the seven dogfooding apps, run with
[`@playwright/test`](https://playwright.dev) against the built apps served by
`kamski start`. The suite is deliberately narrow: it covers only what a real
browser can observe — island hydration, client navigation, cart synchronization
between islands, declared-form field errors, cookie attributes in the
browser store, cross-origin CSRF refusal, SSE updates, streaming SSR
fallback replacement, hydration triggers, CSP enforcement, and multipart
file submission. Logic that unit, integration, HTTP smoke, and workerd
smoke tests already reach is not repeated here.

This package is test code, not app code. It is outside the coverage gate and
outside lint, matching the other dogfooding packages; `typecheck` still
applies.

## Running it

Prerequisites: dependencies installed, both framework packages packed, and
the seven dogfooding apps built. From the repository root:

```sh
pnpm install
pnpm run build
for app in articles catalog shop live upload admin library; do
  pnpm --filter "@kamski-dogfooding/$app" run build
done
pnpm --filter @kamski-dogfooding/browser-tests run install-browser
pnpm run test:browser
pnpm --filter @kamski-dogfooding/browser-tests run typecheck
```

`install-browser` downloads Chromium through Playwright's own installer
(`playwright install chromium`); it is a one-time step per machine and per
Playwright version bump.

The Playwright config starts each app on its own port (articles 8911,
catalog 8912, shop 8913, live 8914, upload 8915, admin 8916, library 8917) plus a small
cross-origin form server on 8921 for the CSRF case, and stops them when the
run ends. Ports must be free; the config does not reuse servers that are
already running, so a stale server cannot silently stand in for the built
app.

Waits are condition-based throughout (locator auto-waiting, `waitForURL`,
polling assertions); fixed sleeps are not used. Each app is its own
Playwright project, so apps run in parallel across workers while the tests
within one app stay serial against that app's shared server state. Retries
are off: a failure is
meant to be investigated from the screenshot and trace that Playwright keeps
under `artifacts/test-results/`, which CI uploads on failure.
