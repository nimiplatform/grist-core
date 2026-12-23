# Release Notes — Grist 1.7.23

- Delivered Grist Native Desktop (`native`, Apache-2.0) powered by genuine upstream `gristlabs/grist-core` v1.7.23 (SQLite `.grist` documents, Deno/Pyodide WebAssembly Python formula recalculation sandbox, `Ref`/`RefList` relational links, linked views, summary tables, and local REST API) with upstream telemetry and update checks disabled.
- Adopted Nimi App Shell 0.28.0, SDK 0.27.1, and App Tools 0.18.1 with canonical session snapshot lifecycle (`snapshot.revoked` / `snapshot.view`), app-owned OS storage (`grist-data/`), and an optional on-demand AI Formula Copilot (`formula_copilot`) grounded in active `.grist` table schemas.
- Hardened `grist-runtime` production packaging to dereference valid symlinks and skip dangling symlinks cleanly across Windows and macOS targets.
