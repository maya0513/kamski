# interop-tailwind

A small kamski application styled with Tailwind CSS. The stylesheet source is
`styles/input.css`; the Tailwind CLI generates `public/style.css` (gitignored)
and the kamski build copies it to `dist/style.css` like any other public
file. The layout links `/style.css` and routes and the island use utility
classes, including a `bg-paper` theme color declared with `@theme`.

```sh
pnpm --filter @kamski-dogfooding/interop-tailwind run build  # tailwindcss, then kamski build
pnpm --filter @kamski-dogfooding/interop-tailwind run dev    # tailwindcss --watch beside kamski dev, port 8913
pnpm --filter @kamski-dogfooding/interop-tailwind run test   # build, then 100% coverage gate
pnpm --filter @kamski-dogfooding/interop-tailwind run smoke
```

Stylesheet generation is an external step in this shape: the Tailwind CLI
generates `public/style.css`, and the kamski build copies it to the output
like any other public file. The app declares `requiredAssets: ["style.css"]`
in `kamski.config.ts`, so a `kamski build` on its own fails with an error
naming the asset while `public/style.css` is missing or empty, and the
chained build generates the stylesheet first. The dev script runs the
Tailwind watcher beside `kamski dev`, keeping the generated stylesheet
current while pages change.
