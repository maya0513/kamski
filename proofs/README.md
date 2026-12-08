# Proofs (Lean 4)

There are two small formalized models of kamski's core, with theorems:

- The serializer model (`SerializerProofs.lean`): decoding an encoded value returns the original value (`decodeF_encode`).
- The model of the backend's validation and dispatch gate (`BackendProofs.lean`): a value that passed validation conforms to the schema (`validateF_sound`). A value is advanced by dispatch to a handler only when access is public or permitted, and the value that advances conforms (`dispatch_gate`).

Build:

```sh
export PATH="$HOME/.elan/bin:$PATH"   # the elan shims are here
lake build
```

The toolchain is Lean 4.36.0, pinned by `lean-toolchain`. Installation is via elan (mise installs elan, elan manages the actual toolchain, and `lean-toolchain` is the source of truth for the version).

To be honest about the scope: these are proofs of properties of the *models* (tree-structured values, token sequences, fuel-bounded decoding), not proofs of the correctness of the TypeScript implementation itself. But the consequences for the design are real: it is the models' fuel bound that is the reason `deserialize` in `packages/frontend/src/serializer.ts` takes a `maxDepth`. The result of `#print axioms decodeF_encode` is only the standard axioms (propext, Quot.sound), and there is no `sorry` anywhere.

The scope is the same for the backend model: it is a model of the thinking behind validation and dispatch, not a proof of the TypeScript implementation in packages/backend. Numbers are represented as Int; string lengths and patterns and query reinterpretation (coerce) are not treated. It assumes that field names do not overlap (UniqueKeys), which corresponds to the fact that the TypeScript shape is a Record and cannot express key duplication. The dependent axioms `#print axioms` shows are propext only, for both `validateF_sound` and `dispatch_gate`, and there is no `sorry`.
