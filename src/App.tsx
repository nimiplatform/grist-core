import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, RefreshCw, Sparkles, X } from 'lucide-react';
import {
  FORMULA_COPILOT_SLOT_ID,
  runFormulaCopilot,
  type GristTableSchema,
} from './nimi/formula-copilot';
import { startPassiveNimiLifecycleObserver } from './nimi/runtime';

export interface GristRuntimeInfo {
  readonly ok: boolean;
  readonly serverUrl: string;
  readonly origin: string;
  readonly port: number;
  readonly dataDir: string;
  readonly sandboxFlavor: string;
}

interface WorkspaceDoc {
  readonly id: string;
  readonly name: string;
}

interface WorkspaceItem {
  readonly id: number;
  readonly name: string;
  readonly docs?: readonly WorkspaceDoc[];
}

interface CopilotEntry {
  readonly id: string;
  readonly prompt: string;
  readonly answer: string;
}

function readHostKey(): string {
  return document.querySelector('meta[name="nimi-grist-host-key"]')?.getAttribute('content')?.trim() ?? '';
}

async function hostApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const key = readHostKey();
  if (key) headers.set('x-nimi-grist-host-key', key);
  const res = await fetch(`/api/nimi-grist${path}`, { ...init, headers });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json?.error || `Grist host error (${res.status})`);
  return json;
}

interface AppProps {
  readonly loadRuntimeInfo?: () => Promise<GristRuntimeInfo>;
}

export default function App({
  loadRuntimeInfo = () => hostApi<GristRuntimeInfo>('/runtime-info'),
}: AppProps) {
  const [runtime, setRuntime] = useState<GristRuntimeInfo | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Live Grist schema inspection for AI Formula Copilot
  const [docs, setDocs] = useState<readonly WorkspaceDoc[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [tables, setTables] = useState<readonly GristTableSchema[]>([]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [history, setHistory] = useState<readonly CopilotEntry[]>([]);

  useEffect(() => {
    const stop = startPassiveNimiLifecycleObserver({
      onSessionReset: () => {
        // Clear account-bound AI copilot history ONLY; never disturb the active Grist workspace or .grist files.
        setHistory([]);
      },
    });
    return () => stop();
  }, []);

  useEffect(() => {
    let active = true;
    void loadRuntimeInfo()
      .then((info) => {
        if (active) {
          setRuntime(info);
          setBootError(null);
        }
      })
      .catch((error) => {
        if (active) {
          setBootError(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      active = false;
    };
  }, [loadRuntimeInfo]);

  const refreshWorkspaces = useCallback(async () => {
    try {
      const resp = await hostApi<{ workspaces: WorkspaceItem[] }>('/workspaces');
      const allDocs = (resp.workspaces || []).flatMap((w) => w.docs || []);
      setDocs(allDocs);
      if (allDocs.length > 0 && !allDocs.some((d) => d.id === selectedDocId)) {
        const firstId = allDocs[0]!.id;
        setSelectedDocId(firstId);
        const schemaResp = await hostApi<{ tables: GristTableSchema[] }>(
          `/docs/${encodeURIComponent(firstId)}/schema`,
        );
        setTables(schemaResp.tables || []);
      }
      setNotice(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }, [selectedDocId]);

  const handleSelectDoc = async (docId: string) => {
    setSelectedDocId(docId);
    if (!docId) {
      setTables([]);
      return;
    }
    try {
      const schemaResp = await hostApi<{ tables: GristTableSchema[] }>(
        `/docs/${encodeURIComponent(docId)}/schema`,
      );
      setTables(schemaResp.tables || []);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleGenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !prompt.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await runFormulaCopilot(prompt, tables);
      if (res.status === 'ok') {
        setHistory((prev) =>
          [{ id: `${Date.now()}`, prompt: prompt.trim(), answer: res.answer }, ...prev].slice(0, 12),
        );
        setPrompt('');
      } else if (res.status === 'connection-required') {
        if (!res.prompted) {
          setNotice('Connect Nimi in Nimi Center to run AI Formula Copilot.');
        }
      } else if (res.status === 'error') {
        setNotice(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {runtime ? (
        <iframe
          title="Grist Core Relational Spreadsheet Workspace"
          src={runtime.serverUrl}
          className="block h-full w-full border-0 bg-white"
        />
      ) : null}

      {!runtime && !bootError ? (
        <div
          role="status"
          className="flex h-full w-full flex-col items-center justify-center gap-2 text-sm text-slate-300"
        >
          <span>Starting upstream Grist Core (SQLite + Pyodide WASM)…</span>
        </div>
      ) : null}

      {bootError ? (
        <div
          role="alert"
          className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <h1 className="text-base font-semibold">Embedded Grist Core failed to start</h1>
          <code className="max-w-xl rounded bg-slate-900 px-3 py-2 text-xs text-rose-300">
            {bootError}
          </code>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => {
          const nextOpen = !drawerOpen;
          setDrawerOpen(nextOpen);
          if (nextOpen && runtime) void refreshWorkspaces();
        }}
        className="fixed right-3 bottom-3 z-30 inline-flex items-center gap-1.5 rounded-full border border-slate-700/90 bg-slate-950/90 px-3.5 py-2 text-xs font-medium text-slate-100 shadow-lg backdrop-blur hover:border-emerald-400/70 hover:bg-slate-900"
      >
        <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
        AI Formula Copilot
      </button>

      {drawerOpen ? (
        <aside
          aria-label="Grist AI Formula Copilot Drawer"
          className="fixed top-3 right-3 bottom-16 z-30 flex w-[360px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-950/95 text-xs shadow-2xl"
        >
          <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <span className="font-semibold">AI Formula Copilot</span>
            </div>
            <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close drawer">
              <X className="h-4 w-4 text-slate-400" />
            </button>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/70 p-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-200">
                  Live .grist Schema ({runtime?.sandboxFlavor ?? 'pyodide'})
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void refreshWorkspaces()}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => void hostApi('/open-data-dir', { method: 'POST' })}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <FolderOpen className="h-3 w-3" />
                    Folder
                  </button>
                </div>
              </div>
              {docs.length > 0 ? (
                <select
                  value={selectedDocId}
                  onChange={(e) => void handleSelectDoc(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                >
                  {docs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.id.slice(0, 8)})
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Create or open a .grist document in Grist, then click Refresh to ground formulas in its live tables.
                </p>
              )}
              {tables.length > 0 ? (
                <div className="space-y-1 text-[11px] text-slate-300">
                  {tables.map((t) => (
                    <div key={t.tableId} className="rounded bg-slate-950/80 px-2 py-1">
                      <span className="font-mono font-semibold text-emerald-300">{t.tableId}</span>:{' '}
                      {t.columns.map((c) => c.id).join(', ')}
                    </div>
                  ))}
                </div>
              ) : null}
            </section>

            <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/70 p-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-200">Python Formula Prompt</span>
                <nimi-model-pill slot-id={FORMULA_COPILOT_SLOT_ID}></nimi-model-pill>
              </div>
              <form onSubmit={handleGenerate} className="space-y-2">
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={3}
                  placeholder="e.g. Sum WeightedCost across all Projects linked to this Department"
                  className="w-full rounded border border-slate-700 bg-slate-950 p-2 text-slate-100"
                />
                <button
                  type="submit"
                  disabled={busy || !prompt.trim()}
                  className="w-full rounded bg-emerald-600 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  {busy ? 'Drafting Python formula…' : 'Draft Grist Formula'}
                </button>
              </form>
            </section>

            {notice ? (
              <div role="status" className="rounded border border-emerald-500/40 bg-emerald-950/40 p-2 text-emerald-200">
                {notice}
              </div>
            ) : null}

            {history.map((item) => (
              <div key={item.id} className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[11px] text-slate-400">&ldquo;{item.prompt}&rdquo;</div>
                <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-100">{item.answer}</pre>
              </div>
            ))}
          </div>
        </aside>
      ) : null}
    </main>
  );
}
