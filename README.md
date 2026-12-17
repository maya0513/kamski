# kamski

[English](README.md) | [日本語](README.ja.md)

kamski is a full-stack web framework built around declarations. Pages declare how they render and how navigation reaches them, and APIs declare their input, output, and authentication. The frontend and backend work together in one app, and each side also works on its own.

kamski is pre-1.0 software under active development.

## Features

- **Pages** — JSX pages with Preact, rendered at build time, per request on the server, or in the browser. JavaScript ships for islands and browser-rendered pages.
- **Navigation** — Document loads, HTML swap navigation, and SPA transitions, declared per page.
- **Endpoints** — Backend APIs declared with validated input and output, explicit authentication, a generated typed client, generated forms, and OpenAPI generation.
- **Content** — Markdown and data collections with typed references, image optimization, sitemap and RSS generation, and internationalization.
- **Server building blocks** — Sessions, CSRF protection, rate limiting, page caching, streaming rendering, typed SSE, WebSockets, background jobs, file storage, and observability hooks.
- **Deployment** — A Node.js runtime and generated Cloudflare Workers output, with memory, SQLite, D1, and Workers KV stores where each store applies.

## Quick start

Clone the repository and install its dependencies:

```sh
git clone https://github.com/maya0513/kamski.git
cd kamski
pnpm install
pnpm build
```

Run one of the sample applications:

```sh
pnpm --filter @kamski-dogfooding/articles run dev
```

Create a new application with the CLI:

```sh
kamski new my-app
cd my-app
pnpm install
pnpm dev
```

The usual application commands are:

```sh
pnpm dev     # development server
pnpm build   # production build
pnpm start   # serve the production build
pnpm check   # check the generated client
```

## A page

Each page is a JSX component. A page declaration states its rendering mode and its data loading.

```tsx
// routes/index.tsx
import { definePage, type PageProps } from "@kamski-js/frontend";

export const page = definePage({
  render: "server",
  load: async () => ({ message: "Hello from kamski" }),
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{props.message}</h1>
    </main>
  );
}
```

Interactive parts of a page become islands. Each island declares when it hydrates.

```tsx
// islands/Counter.tsx
import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

function Counter(props: { initial: number }) {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

export default defineIsland(Counter, { trigger: "load" });
```

## An endpoint

Each API endpoint declares its method, path, input, output, and authentication. The generated client follows the same declaration.

```ts
// endpoints/echo.ts
import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ message: v.string() }) },
    method: "POST",
    output: v.object({ message: v.string() }),
    path: "/api/echo",
  },
  async (input) => ({ message: input.body.message }),
);
```

## Examples

The [`dogfooding/`](dogfooding/) directory contains complete sample applications: a bilingual article site, a product catalog, a shop, a live board, a photo desk, an admin console, a library, and a community hall booking app. Four more applications combine kamski with Hono, Astro, Tailwind CSS, and external OpenAPI type generation.

## Packages

| Package | Purpose |
| --- | --- |
| `@kamski-js/cli` | The `kamski` command, application scaffolding, build, and development server |
| `@kamski-js/frontend` | Pages, islands, navigation, rendering, and the generated client |
| `@kamski-js/backend` | Endpoint declarations, dispatch, SSE, WebSockets, and OpenAPI |
| `@kamski-js/auth` | Sessions, CSRF protection, and authentication building blocks |
| `@kamski-js/content` | Content collections and search |
| `@kamski-js/i18n` | Locales, messages, and formatting |
| `@kamski-js/images` | Image conversion and responsive image generation |
| `@kamski-js/stores` | Session, page-cache, rate-limit, and object stores |
| `@kamski-js/validation` | Schema declaration and validation |
| `@kamski-js/core` | Shared runtime foundations |

## Development

```sh
pnpm install
pnpm build
pnpm check
pnpm typecheck
pnpm test
pnpm test:browser
pnpm check:models
```

The test suite is the specification. It covers the packages, the sample applications, real-browser behavior, and bounded model checking of selected state transitions.

## License

MIT. See [LICENSE](LICENSE).
