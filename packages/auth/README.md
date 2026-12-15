# kamski auth (packages/auth)

kamski's session and authentication package, `@kamski-js/auth`. It provides the session manager with signed cookies, CSRF tokens, sliding expiration, and session versioning, together with the login, logout, and role endpoint and requirement skeletons. OAuth and passkey endpoint skeletons build on the same session manager, with their one-time state kept in an auth state store from `@kamski-js/stores`.

The package builds on `@kamski-js/backend` endpoint and requirement declarations, so endpoint dispatch stays in the backend and authentication composes with it in one direction.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/auth
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
