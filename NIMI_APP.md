# Grist

Build relational spreadsheets and structured databases powered by genuine upstream **Grist Core** (`grist-core` Node/SQLite server + cross-platform Deno/Pyodide WebAssembly Python formula sandbox)—ready to edit `.grist` documents locally with zero sign-in wall.

## What you can do today

- **Create and edit authentic `.grist` SQLite documents**: Work inside the real upstream Grist web workspace with grids, cards, linked widgets, summary tables, charts, custom views, undo/redo, and portable `.grist` import/export.
- **Run real Python formulas locally via Pyodide**: Write full Python expressions (`$Hours * $Dept.Multiplier`, `sum(Projects.all.WeightedCost)`, `Table.lookupRecords(...)`) evaluated inside Grist's built-in cross-platform Pyodide WASM sandbox with automatic live dependency recalculation.
- **Link relational tables with `Ref` & `RefList` columns**: Connect tables cleanly across views and verify full SQLite `.grist` recovery across restarts.
- **Use Nimi AI on demand**: Open the **AI Formula Copilot** drawer to inspect active document tables and draft real Grist Python formulas through the optional `formula_copilot` slot.

## Setup and sign-in

- No Grist cloud account, remote backend, or Nimi PC connection is required to create `.grist` documents, execute Python formulas, or export spreadsheets.
- Connecting to Nimi PC is requested only on demand when you run the optional **AI Formula Copilot** (`formula_copilot` text generation slot).

## Data and storage

- All `.grist` SQLite document files and local workspace metadata (`home.sqlite3`) are persisted inside your Nimi Host profile directory (`grist-data/`) on this device and are never deleted when signing out or disconnecting Nimi.
- Upstream Grist telemetry and update checks are disabled (`GRIST_TELEMETRY_LEVEL=off`, `GRIST_CHECK_FOR_LATEST_VERSION=false`).
- When you invoke the optional AI Formula Copilot, only the prompt and schema context you submit are sent to your selected Nimi Runtime model.

## Limits and help

- Licensed under **Apache-2.0**, adapted from [gristlabs/grist-core](https://github.com/gristlabs/grist-core).
- Report Nimi adaptation issues at [nimiplatform/grist-core](https://github.com/nimiplatform/grist-core/issues).
