# MapLibre Benchmarks

Compare MapLibre renderer and SDK workloads using local resource replay.

## Project map

- `contract/` and `schema/` hold TypeSpec and emitted JSON Schema.
- `scenarios/` holds authorable sequences. `src/` compiles and runs them.
- `harnesses/` holds versioned implementations and manifests.
- `desktop/` holds the Tauri shell. `src/desktop/` builds its Node sidecar and
  connects the shared React UI in `src/site/` to the CLI runner in
  `src/controller.ts`.
- `test/` contains offline regression tests. `docs/protocol.md` defines the
  metrics.

## Dev tool commands

Use `mise install`, `mise run test`, `mise run check` and `mise run fix`. After
editing TypeSpec run `mise run schema`. See `mise tasks` for builds.

## Project invariants

Keep downloaded resources and benchmark outputs out of Git. Keep measured replay
offline and fail a trial on a resource miss. Report the SDK and the embedded
renderer version separately.
