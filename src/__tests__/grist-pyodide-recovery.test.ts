// @vitest-environment node
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(process.cwd());
const gristRoot = path.join(repoRoot, 'grist-server');
const serverEntryPath = path.join(gristRoot, '_build', 'stubs', 'app', 'server', 'server.js');

function ensureGristServerBuild(): string {
  if (existsSync(serverEntryPath)) return serverEntryPath;
  execFileSync(
    process.execPath,
    [path.join(repoRoot, 'scripts', 'build-grist-server.mjs'), '--if-missing'],
    {
      cwd: repoRoot,
      stdio: 'inherit',
    },
  );
  if (!existsSync(serverEntryPath)) {
    throw new Error(
      `Expected built ${serverEntryPath} after running scripts/build-grist-server.mjs --if-missing`,
    );
  }
  return serverEntryPath;
}

function allocatePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      if (!addr || typeof addr === 'string') {
        s.close(() => reject(new Error('No port')));
        return;
      }
      const p = addr.port;
      s.close((err) => (err ? reject(err) : resolve(p)));
    });
  });
}

async function startGristServer(dataDir: string): Promise<{
  child: ChildProcess;
  origin: string;
  cookie: string;
}> {
  const port = await allocatePort();
  const origin = `http://127.0.0.1:${port}`;
  const serverJs = path.join(gristRoot, '_build', 'stubs', 'app', 'server', 'server.js');
  expect(existsSync(serverJs), 'Expected built grist-server/_build/stubs/app/server/server.js').toBe(true);

  mkdirSync(path.join(gristRoot, 'sandbox', 'pyodide', '_build', 'cache'), { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_PATH: [
      path.join(gristRoot, '_build'),
      path.join(gristRoot, '_build', 'stubs'),
      path.join(gristRoot, 'node_modules'),
    ].join(path.delimiter),
    PORT: String(port),
    GRIST_HOST: '127.0.0.1',
    APP_HOME_URL: origin,
    GRIST_DATA_DIR: dataDir,
    GRIST_INST_DIR: dataDir,
    GRIST_SANDBOX_FLAVOR: 'pyodide',
    GRIST_SINGLE_ORG: 'docs',
    GRIST_IN_SERVICE: 'true',
    GRIST_FORCE_LOGIN: 'false',
    GRIST_DEFAULT_EMAIL: 'local@nimi.invalid',
    GRIST_ADMIN_EMAIL: 'local@nimi.invalid',
    GRIST_TELEMETRY_LEVEL: 'off',
    GRIST_CHECK_FOR_LATEST_VERSION: 'false',
    TYPEORM_DATABASE: path.join(dataDir, 'home.sqlite3'),
  };

  const child = spawn(process.execPath, [serverJs], {
    cwd: gristRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let logs = '';
  child.stdout?.on('data', (d: Buffer) => { logs = (logs + d.toString()).slice(-3000); });
  child.stderr?.on('data', (d: Buffer) => { logs = (logs + d.toString()).slice(-3000); });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/status`);
      if (res.ok) break;
    } catch {
      // Booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  const loginRes = await fetch(`${origin}/login?next=/`, { redirect: 'manual' });
  const cookies = typeof loginRes.headers.getSetCookie === 'function'
    ? loginRes.headers.getSetCookie()
    : [];
  const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) {
    throw new Error(`Failed to establish Grist session cookie. Logs:\n${logs}`);
  }
  return { child, origin, cookie };
}

async function stopGristServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill();
    setTimeout(() => resolve(), 3000);
  });
}

describe('Real upstream Grist Core + Pyodide L4 formula recalculation & .grist recovery', () => {
  beforeAll(() => {
    ensureGristServerBuild();
  }, 15 * 60_000);

  it('executes real Python formulas across Ref/RefList relational tables in Pyodide and recovers the SQLite .grist document across server restart', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'nimi-grist-l4-'));
    let srv = await startGristServer(dataDir);

    const api = async <T,>(method: string, urlPath: string, body?: unknown): Promise<T> => {
      const res = await fetch(`${srv.origin}${urlPath}`, {
        method,
        headers: {
          'content-type': 'application/json',
          cookie: srv.cookie,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      expect(res.ok, `${method} ${urlPath} -> ${res.status}: ${text}`).toBe(true);
      return (text ? JSON.parse(text) : null) as T;
    };

    try {
      const workspaces = await api<{ id: number; name: string }[]>('GET', '/api/orgs/docs/workspaces');
      expect(workspaces.length).toBeGreaterThan(0);

      const docId = await api<string>('POST', `/api/workspaces/${workspaces[0]!.id}/docs`, {
        name: 'L4RelationalBudget',
      });
      expect(typeof docId).toBe('string');

      // Create relational tables (Departments, Projects with Ref:Departments & RefList, and Summary with Python sum())
      await api('POST', `/api/docs/${docId}/apply`, [
        ['AddTable', 'Departments', [
          { id: 'Name', type: 'Text' },
          { id: 'Multiplier', type: 'Numeric' },
        ]],
        ['AddTable', 'Projects', [
          { id: 'Title', type: 'Text' },
          { id: 'Dept', type: 'Ref:Departments' },
          { id: 'Hours', type: 'Numeric' },
          { id: 'WeightedCost', type: 'Numeric', isFormula: true, formula: '$Hours * $Dept.Multiplier * 100' },
        ]],
        ['AddTable', 'Summary', [
          { id: 'Label', type: 'Text' },
          { id: 'TotalCost', type: 'Numeric', isFormula: true, formula: 'sum(Projects.all.WeightedCost)' },
        ]],
        ['BulkAddRecord', 'Departments', [null, null], { Name: ['Research', 'Design'], Multiplier: [1.5, 2.0] }],
        ['BulkAddRecord', 'Projects', [null, null], { Title: ['Engine', 'UI'], Dept: [1, 2], Hours: [10, 5] }],
        ['AddRecord', 'Summary', null, { Label: 'Grand Total' }],
      ]);

      const sum1 = await api<{ records: { fields: { TotalCost: number } }[] }>(
        'GET',
        `/api/docs/${docId}/tables/Summary/records`,
      );
      expect(sum1.records[0]!.fields.TotalCost).toBe(2500);

      // Mutate referenced Department multiplier -> verify real Pyodide Python formula recalculates across Ref!
      await api('POST', `/api/docs/${docId}/apply`, [
        ['UpdateRecord', 'Departments', 1, { Multiplier: 3.0 }],
      ]);

      const sum2 = await api<{ records: { fields: { TotalCost: number } }[] }>(
        'GET',
        `/api/docs/${docId}/tables/Summary/records`,
      );
      expect(sum2.records[0]!.fields.TotalCost).toBe(4000);

      // Confirm physical SQLite .grist document exists on disk
      const gristFile = path.join(dataDir, `${docId}.grist`);
      expect(existsSync(gristFile)).toBe(true);
      expect(statSync(gristFile).size).toBeGreaterThan(50_000);

      // Full process stop -> restart -> exact .grist SQLite document recovery!
      await stopGristServer(srv.child);
      srv = await startGristServer(dataDir);

      const projAfter = await api<{ records: { fields: { Title: string; WeightedCost: number } }[] }>(
        'GET',
        `/api/docs/${docId}/tables/Projects/records`,
      );
      const sumAfter = await api<{ records: { fields: { TotalCost: number } }[] }>(
        'GET',
        `/api/docs/${docId}/tables/Summary/records`,
      );
      expect(projAfter.records.map((r) => r.fields.WeightedCost)).toEqual([3000, 1000]);
      expect(sumAfter.records[0]!.fields.TotalCost).toBe(4000);
    } finally {
      await stopGristServer(srv.child);
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 60_000);
});
