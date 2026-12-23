import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export interface GristBackendOptions {
  readonly appRoot: string;
  readonly userDataDir: string;
  readonly packaged: boolean;
}

export interface GristBackendInfo {
  readonly origin: string;
  readonly host: string;
  readonly port: number;
  readonly entryUrl: string;
  readonly dataDir: string;
  readonly runtimeRoot: string;
  readonly sandboxFlavor: 'pyodide';
}

export function isNimiGristApiPath(pathname: string): boolean {
  return pathname === '/api/nimi-grist' || pathname.startsWith('/api/nimi-grist/');
}

function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      if (!address || typeof address === 'string') {
        srv.close(() => reject(new Error('Failed to allocate loopback port for Grist Core.')));
        return;
      }
      const { port } = address;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export class GristCoreBackend {
  private readonly options: GristBackendOptions;
  private readonly dataDir: string;
  private child: ChildProcess | null = null;
  private readyPromise: Promise<GristBackendInfo> | null = null;
  private info: GristBackendInfo | null = null;
  private sessionCookie = '';
  private stopped = false;

  constructor(options: GristBackendOptions) {
    this.options = options;
    this.dataDir = path.join(options.userDataDir, 'grist-data');
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getOrigin(): string | undefined {
    return this.info?.origin;
  }

  getHost(): string | undefined {
    return this.info?.host;
  }

  private resolveRuntimeRoot(): string {
    const candidates: string[] = [];
    if (this.options.packaged) {
      candidates.push(path.join(process.resourcesPath, 'grist-runtime'));
    }
    candidates.push(path.join(this.options.appRoot, 'grist-server'));
    for (const candidate of candidates) {
      if (existsSync(path.join(candidate, '_build', 'stubs', 'app', 'server', 'server.js'))) {
        return candidate;
      }
    }
    throw new Error('Upstream Grist Core build not found. Run "pnpm run build:grist" first.');
  }

  waitForReady(): Promise<GristBackendInfo> {
    if (!this.readyPromise) {
      this.readyPromise = this.start();
    }
    return this.readyPromise;
  }

  private async start(): Promise<GristBackendInfo> {
    mkdirSync(this.dataDir, { recursive: true });
    const runtimeRoot = this.resolveRuntimeRoot();
    mkdirSync(path.join(runtimeRoot, 'sandbox', 'pyodide', '_build', 'cache'), { recursive: true });

    const port = await allocateLoopbackPort();
    const origin = `http://127.0.0.1:${port}`;
    const serverScript = path.join(runtimeRoot, '_build', 'stubs', 'app', 'server', 'server.js');

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_PATH: [
        path.join(runtimeRoot, '_build'),
        path.join(runtimeRoot, '_build', 'stubs'),
        path.join(runtimeRoot, 'node_modules'),
      ].join(path.delimiter),
      PORT: String(port),
      GRIST_HOST: '127.0.0.1',
      APP_HOME_URL: origin,
      GRIST_DATA_DIR: this.dataDir,
      GRIST_INST_DIR: this.dataDir,
      GRIST_SANDBOX_FLAVOR: 'pyodide',
      GRIST_SINGLE_ORG: 'docs',
      GRIST_IN_SERVICE: 'true',
      GRIST_FORCE_LOGIN: 'false',
      GRIST_DEFAULT_EMAIL: 'local@nimi.invalid',
      GRIST_ADMIN_EMAIL: 'local@nimi.invalid',
      GRIST_TELEMETRY_LEVEL: 'off',
      GRIST_CHECK_FOR_LATEST_VERSION: 'false',
      TYPEORM_DATABASE: path.join(this.dataDir, 'home.sqlite3'),
    };

    const child = spawn(process.execPath, [serverScript], {
      cwd: runtimeRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;

    let recentLogs = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      recentLogs = (recentLogs + chunk.toString('utf8')).slice(-4000);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      recentLogs = (recentLogs + chunk.toString('utf8')).slice(-4000);
    });

    const deadline = Date.now() + 30_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Embedded Grist Core exited early (${String(child.exitCode)}): ${recentLogs}`);
      }
      try {
        const res = await fetch(`${origin}/status`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // Still booting.
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!ready) {
      throw new Error(`Timed out waiting for embedded Grist Core on ${origin}. Logs: ${recentLogs}`);
    }

    // Establish local single-user session cookie for host-side Grist REST inspection
    const loginRes = await fetch(`${origin}/login?next=/`, { redirect: 'manual' });
    const cookies = typeof loginRes.headers.getSetCookie === 'function'
      ? loginRes.headers.getSetCookie()
      : [];
    this.sessionCookie = cookies.map((c) => c.split(';')[0]).join('; ');

    this.info = {
      origin,
      host: `127.0.0.1:${port}`,
      port,
      entryUrl: `${origin}/login?next=/`,
      dataDir: this.dataDir,
      runtimeRoot,
      sandboxFlavor: 'pyodide',
    };
    return this.info;
  }

  async fetchGristJson<T>(apiPath: string, init: RequestInit = {}): Promise<T> {
    const info = await this.waitForReady();
    const headers = new Headers(init.headers);
    if (this.sessionCookie) headers.set('cookie', this.sessionCookie);
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    const res = await fetch(`${info.origin}${apiPath}`, { ...init, headers });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Grist API ${apiPath} failed (${res.status}): ${text.slice(0, 300)}`);
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
        resolve();
      }, 4000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(killTimer);
        resolve();
      }
    });
  }
}
