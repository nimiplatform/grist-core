# Grist

Organize linked datasets, write reactive spreadsheet formulas, and explore multi-view relational workbooks locally in your browser—with zero server setup or login wall.

## What you can do today

- **Explore a Linked Relational Workbook Immediately**: Open directly into a preloaded four-table workspace (`Projects`, `Tasks`, `Budget_Items`, and `Team`) connected by relational Reference columns and live formulas. Edit any expense in `Budget_Items` or hours in `Tasks` and watch `Projects` totals, utilization percentages, and risk flags recalculate immediately.
- **Write Live Reactive Formulas**: Add or edit `Formula` columns using `=SUM(Col)`, `=AVG(Col)`, `=MIN(Col)`, `=MAX(Col)`, `=COUNT(Col)`, `=SUMIF(Table, keyCol, keyVal, sumCol)`, `=COUNTIF(Table, keyCol, keyVal)`, `=IF(cond, thenVal, elseVal)`, `=ROUND(expr, digits)`, `=LOOKUP(Table, keyCol, keyVal, returnCol)`, arithmetic (`+ - * /`), and row field references (`$Hours * $Rate`, `$Spent / $Budget`). Circular references and invalid expressions report clear `#CYCLE!` and `#ERR` diagnostics.
- **Work with Typed Columns & Grid Tools**: Create, edit, sort, filter, and summarize columns across eight native Grist types (`Text`, `Numeric`, `Currency`, `Date`, `Choice`, `Toggle`, `Reference`, and `Formula`) with inline cell editing, row CRUD, and a live summary footer bar.
- **Switch Between Multi-View Pages**:
  - **Grid View**: Full spreadsheet grid with formula bar, column designer, sorting, search, and summary aggregations.
  - **Linked Master-Detail View**: Select a Project on the left to inspect its KPIs alongside synchronized child `Tasks` and `Budget_Items` filtered to that Project.
  - **Kanban Board**: Group any table by a `Choice` column and transition cards across columns in one click.
  - **Summary Charts**: Inspect live SVG Budget-vs.-Spent bars, category spend donut breakdowns, and task workload metrics.
- **Import, Export & Undo Locally**: Import and export CSV tables or full multi-table JSON workbooks, undo recent edits, or reset to the seeded demo workbook at any time.
- **Use Nimi AI on Demand (`AI Formula & Data Analyst`)**: Open the optional AI Formula Analyst drawer from the top toolbar to turn natural-language spreadsheet requests into structured insights and ready-to-apply live formula columns.
- **Share Tables Across Nimi Apps (`grist.tables.v1`)**: When granted permission in Nimi Home Integrations, other local Nimi apps can list workbook schemas (`tables.list`), query live-evaluated tables (`tables.query`), and append validated rows (`tables.append_row`).

## Setup and sign-in

- No sign-in or Nimi PC connection is required to edit tables, evaluate formulas, switch views, import/export CSV or JSON, or persist your workbook locally.
- Connecting to Nimi PC is requested only on demand when you run a prompt inside the **AI Formula & Data Analyst** drawer (`formula_copilot` text slot). Model selection lives in Nimi Center, and cross-app `grist.tables.v1` permissions are controlled in Nimi Home Integrations.

## Data and storage

- All tables, columns, rows, and formulas are stored locally in your browser's `localStorage` and remain private on your device.
- No external spreadsheet backend, database server, or telemetry endpoint is contacted.
- When you invoke the **AI Formula & Data Analyst**, only your prompt and a compact schema/sample snapshot of the workbook are sent through your chosen Nimi Runtime model.

## Limits and help

- This local-first Nimi adaptation evaluates formulas in a deterministic TypeScript engine in your browser rather than an upstream Python/gVisor sandbox server; arbitrary Python imports, multi-user WebSocket editing, SQLite `.grist` binary files, and external webhooks are not included.
- Review AI-generated formulas and analytical summaries before applying or exporting them.
- Adapted from the Apache-2.0 licensed open-source [Grist Core](https://github.com/gristlabs/grist-core) by Grist Labs Inc. and contributors. Report Nimi adaptation issues at [nimiplatform/grist-core](https://github.com/nimiplatform/grist-core/issues).
