# kamski stores (packages/stores)

kamski's store contracts and implementations, `@kamski-js/stores`. The main entry carries the session, rate-limit, page-cache, auth-state, and object store contracts with their in-memory implementations and the deferred rate-limit store. The technology subpaths carry the persistent implementations: `./sqlite` for SQLite files on Node's built-in SQLite, `./d1` for Cloudflare D1, `./kv` for Workers KV, `./r2` for the R2 object store, and `./node` for the file object store.

Session, rate-limit, and page-cache stores on SQLite and D1 version their own schema per table in `kamski_schema_versions` and migrate existing databases on open or first use, refusing schemas newer than they support. One database file or D1 database can carry several stores. The parts that only sibling packages import are separated into the `./internal` subpath and are not a user-facing API.

Session and page-cache stores encrypt their stored values when the factory declaration carries `encryption: { key, previousKeys } or encryption: storeEncryption(secretSpec, env), which resolves the declared secret and its previous secret lazily on first use so builds need no production secret`: writes use the current key, reads try the current key and then each previous key, and a store with an encryption declaration treats plaintext values as corrupt. The memory, SQLite, D1, and KV implementations share the declaration form. Keys, tags, expiry times, and generation counters stay readable so the store can index and expire entries; the session data and cached page content are the encrypted parts.

## Working on it

```sh
pnpm install   # at the repository root
cd packages/stores
pnpm exec vp check            # format + lint + types
pnpm exec vp test --coverage  # all tests (100% coverage gate)
```
