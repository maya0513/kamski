# kamski i18n (packages/i18n)

kamski's internationalization package, `@kamski-js/i18n`. It validates the locale configuration, splits and localizes paths, and provides message dictionaries with simple and ICU message formatting together with locale formatters for numbers, dates, lists, and relative time. The generated `#kamski/i18n` module binds the resolved configuration and dictionaries into a translator for pages and islands.

The parts that only the build imports are separated into the `./internal` subpath and are not a user-facing API.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/i18n
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
