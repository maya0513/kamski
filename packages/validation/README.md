# kamski validation (packages/validation)

kamski's validator, `@kamski-js/validation`. The validator `v` is Standard Schema compliant, and `makeSchema` builds hand-written schemas. Endpoint declarations, content collection schemas, and the generated client all read the same schema descriptions, so a schema written once validates on every side. A validation issue carries its `path`, a stable `code`, an English `message` rendered from the message catalog (`validationMessageTemplates`), and the `params` the message renders from; the frontend renders dictionary overrides (`validation.<code>`) from those params in the page locale.

The package depends on nothing else in kamski. The parts that only sibling packages import are separated into the `./internal` subpath and are not a user-facing API.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/validation
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
