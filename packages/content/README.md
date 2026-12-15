# kamski content (packages/content)

kamski's content collections package, `@kamski-js/content`. A collection declaration names a directory of content or data entries and the schema each entry satisfies, and references between collections are declared with `reference`. The build collects and validates the entries, and the generated `#kamski/content` module hands pages a typed access object over the collected entries.

The package depends on `@kamski-js/validation` for entry schemas. The parts that only the build imports are separated into the `./internal` subpath and are not a user-facing API.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/content
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
