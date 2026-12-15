# kamski images (packages/images)

kamski's image transformation package, `@kamski-js/images`. It decodes, resizes, and encodes PNG, JPEG, and WebP images through the default transformer, and `transformImage` composes those steps for one-off conversions. The build uses the same transformer to generate the responsive variants behind the frontend `Image` component.

The codecs are optional dependencies, so an application installs them only when it transforms images. A custom transformer satisfies the `ImageTransformer` interface and replaces the default one.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/images
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
