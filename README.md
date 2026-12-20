# kamski

English | [日本語](README.ja.md)

kamski is a full-stack web framework built around declarations. Pages declare how they render and how navigation reaches them, and APIs declare their input, output, and authentication. The frontend and backend work together in one app, and each side also works on its own.

kamski is pre-1.0 software under active development.

## Features

- **Pages** — JSX pages with Preact, rendered at build time, per request on the server, or in the browser. JavaScript is sent only for islands and browser-rendered pages.
- **Navigation** — Document loads, HTML swap navigation, and SPA transitions, declared per page.
- **Endpoints** — Backend APIs declared with validated input and output, explicit authentication, a generated typed client, generated forms, and OpenAPI generation.
- **Content** — Markdown and data collections with typed references, image optimization, sitemap and RSS generation, and internationalization.
- **Server features** — Sessions, CSRF protection, rate limiting, page caching, streaming rendering, typed SSE, WebSockets, background jobs, file storage, and observability hooks.
- **Deployment** — A Node.js runtime and generated Cloudflare Workers output, with memory, SQLite, D1, and Workers KV stores.

## A page

Each page is a JSX component. A page declaration declares its rendering mode and how it loads data.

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

Interactive parts of a page are islands in an islands architecture. Each island declares when it hydrates.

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

Each API endpoint declares its method, path, input, output, and authentication. The typed client is generated from the same declaration.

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

## The site base URL

The `site` declaration in `kamski.config.ts` is the base URL the app is served from. It may carry a path prefix, as in `https://example.com/blog`. The sitemap, canonical links, Open Graph URLs, and hreflang alternates are built from it, and the same value reaches server code: `createCtx` receives it as `server.site` in its second argument, so the app can carry it in its ctx.

```ts
// kamski.config.ts
export default defineConfig({
  site: "https://example.com/blog",
  siteOverrideEnv: "SITE_URL",
  title: "My app",
});

// kamski.server.ts
export function createCtx(_env: unknown, server?: ServerContext): AppCtx {
  return { site: server?.site };
}
```

`absoluteSiteUrl(site, path)` joins a site-relative path onto the base URL, keeping any path prefix: `absoluteSiteUrl("https://example.com/blog", "/reset-password")` is `https://example.com/blog/reset-password`. When no site is declared, it throws instead of returning a relative URL, so a password reset link or an OAuth redirect URI cannot silently lose its origin. The framework never derives the base URL from the request `Host` header.

`siteOverrideEnv` names one environment variable that overrides `site` for server code when it is set, which is how a preview or staging deployment points its reset links and OAuth redirects at itself. The priority is exactly that: the named variable when set, otherwise the declared `site`. Nothing else is consulted. The sitemap and canonical links keep using the declared `site`, so a preview deployment does not claim to be the canonical origin.

When the backend is used on its own, the same declaration is resolved where the ctx is built: `resolveSite({ site, siteOverrideEnv }, env)` from `@kamski-js/backend` returns the base URL, and `absoluteSiteUrl` joins paths onto it the same way.

## Styles

CSS imported from pages, layouts, and islands, including CSS Modules, is collected into one stylesheet and linked from every document. Tools that transform styles through Vite, such as vanilla-extract and StyleX, are declared as Vite plugins in `kamski.config.ts`. Tools that generate a stylesheet externally, such as Tailwind CSS and Panda CSS, write it into `public/` before the build, and `requiredAssets` declares that the file must be there.

## Examples

The [`dogfooding/`](dogfooding/) directory contains working sample applications: a bilingual article site, a product catalog, a shop, a live board, a photo submission app, an admin console, a library, and a community hall booking app. Five more applications combine kamski with Hono, Astro, Tailwind CSS, CSS Modules with vanilla-extract, Panda CSS, and StyleX, and external OpenAPI type generation.

## Packages

| Package | Purpose |
| --- | --- |
| `@kamski-js/cli` | The `kamski` command, new-app creation, build, and development server |
| `@kamski-js/frontend` | Pages, islands, navigation, rendering, and the generated client |
| `@kamski-js/backend` | Endpoint declarations, request handling, SSE, WebSockets, and OpenAPI |
| `@kamski-js/auth` | Sessions, CSRF protection, and authentication |
| `@kamski-js/content` | Content collections and search |
| `@kamski-js/i18n` | Locales, messages, and formatting |
| `@kamski-js/images` | Image conversion and responsive image generation |
| `@kamski-js/stores` | Session, page-cache, rate-limit, and object stores |
| `@kamski-js/validation` | Schema declaration and validation |
| `@kamski-js/core` | Shared runtime code |

## License

MIT. See [LICENSE](LICENSE).
