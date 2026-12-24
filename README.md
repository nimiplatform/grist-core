> **Independent Nimi adaptation** of [gristlabs/grist-core](https://github.com/gristlabs/grist-core)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/nimi/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# Grist (Nimi Local-First Adaptation)

A lightweight, local-first relational spreadsheet and reactive formula studio adapted from [gristlabs/grist-core](https://github.com/gristlabs/grist-core) (baseline commit `4701f76`, Apache-2.0 License) for Nimi (`managed-web` + `web`).

## Overview

- **Carriers**: `managed-web`, `web` (`access_mode: guest-preview`, `surface_tone: auto`)
- **Dev port**: `4486` (`http://127.0.0.1:4486`)
- **AI Slot**: `formula_copilot` (`text.generate`, optional / on-demand inside the AI Formula & Data Analyst drawer)
- **Integration Provider**: `grist.tables.v1` (`tables.list`, `tables.query`, `tables.append_row`)
- **Storage**: Browser `localStorage` (`grist.nimi.workbook.v1`) with CSV and full workbook JSON import/export

## Development Commands

```bash
pnpm install
pnpm exec nimi-app sync
pnpm run dev:web          # Vite dev server on http://127.0.0.1:4486
pnpm run typecheck        # tsc --noEmit
pnpm test                 # Vitest unit & component tests
pnpm run build            # managed-web build -> dist/renderer
pnpm run build:web        # web build -> dist-web
pnpm exec nimi-app check  # Nimi manifest & AST verification
pnpm exec nimi-app pack   # Package .nimiapp bundle
```

## License

Apache License 2.0. See [LICENSE](./LICENSE) and [NOTICE.txt](./NOTICE.txt).
