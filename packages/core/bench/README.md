# Benchmarks

Run with `vp run bench` (or `node bench/<name>.bench.ts`). The runner is [mitata](https://github.com/evanwashere/mitata).

- **validator** — both the gate's input validation and response checking pass through the schema's `run`, so their unit cost is measured. Four shapes are looked at: a flat object, nesting plus an array, a union, and the failure case (issue assembly)
