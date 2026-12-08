# kamski

A small full-stack web framework. Pages are written as JSX (Preact) components, each page picks one of two rendering modes — SSG (rendered at build time) or SSR (rendered per request) — and JavaScript is shipped only for islands. It runs on Node/pnpm. Each design decision was examined on its own terms; where a preceding framework (Astro, Fresh, mizchi/sol) already had a good answer, kamski borrows it and says so.

A page declares its mode with `mode`; pages that have a `load` function must declare it. SSR pages and endpoints are served by the runtime (adapters for Node, Cloudflare Workers, and Bun). The API surface is unified on the backend's endpoint declarations — pages do not have API routes. The design is documented in [docs/design.md](docs/design.md), and a task-oriented walkthrough is in [docs/guide.md](docs/guide.md).

## Quick start

```tsx
// routes/index.tsx
import Counter from "../islands/Counter.tsx";

export default function Home() {
  return (
    <main>
      <h1>hello</h1>
      <Counter initial={5} since={new Date()} tags={new Map([["a", "b"]])} />
    </main>
  );
}
```

```tsx
// islands/Counter.tsx
import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

function Counter(props: { initial: number; since: Date; tags: Map<string, string> }) {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

export default defineIsland(Counter, { trigger: "load" });
```

```sh
kamski build   # -> dist/ (pages without islands ship no JavaScript at all)
kamski dev     # dev server (renders per request; island edits are HMR, everything else reloads)
kamski start   # runtime (serves the static output in dist plus SSR pages and endpoints; 127.0.0.1:8080)
```

Configuration, when needed, lives in `kamski.config.ts` (`defineConfig`). Dynamic routes enumerate their paths with `getStaticPaths`, and data is prepared by `load`. Layouts are `routes/_layout.tsx`. The API is declared as endpoint declarations under `endpoints/` at the app root, and a typed client is generated from the declarations into `.kamski/client.ts`. Markdown pages are `.md` files placed in `routes/`. Route types are generated into `.kamski/types.d.ts`. A complete app is in `examples/basic`; other shapes are in `packages/frontend/test/fixtures`.

## Repository layout

- `packages/frontend` — the frontend side (`@kamski-js/frontend`: serializer, islands, build, CLI), tests (with a 100% coverage gate), benchmarks
- `packages/backend` — the backend side (`@kamski-js/backend`: declaration-style endpoints, a purpose-built validator, a static dispatch table). The design is in the "Backend" section of `docs/design.md`
- `examples/basic` — a small app that builds end to end through the CLI
- `site` — the documentation site, built with kamski itself from `docs/design.md` as the source of truth (dogfooding)
- `proofs` — Lean 4 models and proofs for the serializer and the backend gate (the scope of the proofs is stated in `proofs/README.md`)
- `docs/design.md` — the design essentials and the reasoning behind the decisions

## Development

Toolchain: mise (Node LTS, pnpm latest, elan for Lean). The task runner is Vite+ via pnpm.

```sh
mise install
pnpm install
pnpm --filter @kamski-js/frontend exec vp check          # format + lint + types
pnpm --filter @kamski-js/frontend exec vp test --coverage
pnpm --filter @kamski-js/frontend exec vp run bench
cd proofs && lake build                      # make sure ~/.elan/bin is on PATH
```

## License

MIT. See [LICENSE](LICENSE).
