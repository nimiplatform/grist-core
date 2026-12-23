import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gristRoot = path.join(repoRoot, 'grist-server');
const force = process.argv.includes('--force');
const ifMissing = process.argv.includes('--if-missing');

const serverEntry = path.join(gristRoot, '_build', 'stubs', 'app', 'server', 'server.js');
const mainBundle = path.join(gristRoot, 'static', 'main.bundle.js');
const cssBundle = path.join(gristRoot, 'static', 'bundle.css');
const pyodidePkgDir = path.join(gristRoot, 'sandbox', 'pyodide', '_build', 'packages');
const pyodideCacheDir = path.join(gristRoot, 'sandbox', 'pyodide', '_build', 'cache');
const pyodideWorkerModules = path.join(gristRoot, 'sandbox', 'pyodide', 'worker', 'node_modules', 'pyodide');

function runCommand(cmd, args, cwd, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  if (process.platform === 'win32') {
    execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmd, ...args], {
      cwd,
      env,
      stdio: 'inherit',
    });
    return;
  }
  execFileSync(cmd, args, {
    cwd,
    env,
    stdio: 'inherit',
  });
}

function runNodeBin(binJsRelative, args, cwd) {
  execFileSync(process.execPath, [path.join(gristRoot, binJsRelative), ...args], {
    cwd,
    env: process.env,
    stdio: 'inherit',
  });
}

function ensureGristDeps() {
  const sqlitePkg = path.join(gristRoot, 'node_modules', '@gristlabs', 'sqlite3', 'package.json');
  if (!existsSync(sqlitePkg)) {
    console.log('[build-grist-server] Installing upstream grist-core Node dependencies via corepack yarn...');
    runCommand('corepack', ['yarn', 'install', '--frozen-lockfile'], gristRoot, {
      GRIST_SKIP_EXT_AUTOSETUP: '1',
    });
  }
  if (!existsSync(pyodideWorkerModules)) {
    console.log('[build-grist-server] Installing Pyodide + Deno worker dependencies...');
    runCommand(
      'corepack',
      ['yarn', 'install', '--frozen-lockfile'],
      path.join(gristRoot, 'sandbox', 'pyodide', 'worker'),
    );
  }
  mkdirSync(pyodideCacheDir, { recursive: true });
  mkdirSync(pyodidePkgDir, { recursive: true });
  const wheelCount = readdirSync(pyodidePkgDir).filter((f) => f.endsWith('.whl')).length;
  if (wheelCount < 19) {
    console.log('[build-grist-server] Fetching Grist Pyodide Python wheels...');
    execFileSync(
      process.execPath,
      [
        path.join(gristRoot, 'sandbox', 'pyodide', 'preparePackages.js'),
        'https://s3.amazonaws.com/grist-pynbox/pyodide/packages/v4/',
        '_build/packages/',
      ],
      {
        cwd: path.join(gristRoot, 'sandbox', 'pyodide'),
        env: process.env,
        stdio: 'inherit',
      },
    );
  }
}

function writeVersionFile() {
  const pkg = JSON.parse(readFileSync(path.join(gristRoot, 'package.json'), 'utf8'));
  const out = path.join(gristRoot, 'app', 'common', 'version.ts');
  const content = `export const version = ${JSON.stringify(pkg.version)};\nexport const channel = "core";\nexport const gitcommit = "nimi-core";\n`;
  if (!existsSync(out) || readFileSync(out, 'utf8') !== content) {
    writeFileSync(out, content, 'utf8');
  }
}

function updateTypeInfo(appDir) {
  const tiBuilder = path.join(gristRoot, 'node_modules', 'ts-interface-builder', 'dist', 'cli.js');
  const stack = [appDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name.endsWith('-ti.ts')) {
        const srcPath = path.join(dir, `${entry.name.slice(0, -6)}.ts`);
        if (existsSync(srcPath) && statSync(srcPath).mtimeMs > statSync(full).mtimeMs) {
          execFileSync(process.execPath, [tiBuilder, srcPath], { cwd: gristRoot, stdio: 'inherit' });
        }
      }
    }
  }
}

function bundleClientCss() {
  const clientDir = path.join(gristRoot, 'app', 'client');
  const cssFiles = [];
  for (const entry of readdirSync(clientDir, { withFileTypes: true })) {
    const full = path.join(clientDir, entry.name);
    if (entry.isFile() && entry.name.endsWith('.css')) {
      cssFiles.push(full);
    } else if (entry.isDirectory()) {
      for (const sub of readdirSync(full, { withFileTypes: true })) {
        if (sub.isFile() && sub.name.endsWith('.css')) {
          cssFiles.push(path.join(full, sub.name));
        }
      }
    }
  }
  cssFiles.sort();
  const combined = cssFiles.map((f) => readFileSync(f, 'utf8')).join('\n');
  writeFileSync(cssBundle, combined, 'utf8');
}

function needsCompile() {
  if (force) return true;
  if (ifMissing) return !existsSync(serverEntry);
  return !existsSync(serverEntry) || !existsSync(mainBundle) || !existsSync(cssBundle);
}

ensureGristDeps();

if (needsCompile()) {
  console.log('[build-grist-server] Building genuine upstream Grist Core (TypeScript + Webpack + CSS)...');
  writeVersionFile();
  runNodeBin('buildtools/sanitize_translations.js', [], gristRoot);
  runNodeBin('node_modules/typescript/bin/tsc', ['--build', 'tsconfig-prod.json'], gristRoot);
  runNodeBin('buildtools/write_static_locales.js', ['assets/locales'], gristRoot);
  updateTypeInfo(path.join(gristRoot, 'app'));
  runNodeBin('node_modules/webpack/bin/webpack.js', ['--config', 'buildtools/webpack.config.js', '--mode', 'production'], gristRoot);
  runNodeBin('node_modules/webpack/bin/webpack.js', ['--config', 'buildtools/webpack.check.js', '--mode', 'production'], gristRoot);
  runNodeBin('node_modules/webpack/bin/webpack.js', ['--config', 'buildtools/webpack.api.config.js', '--mode', 'production'], gristRoot);
  bundleClientCss();
  console.log('[build-grist-server] Upstream Grist Core production build completed.');
} else if (ifMissing) {
  console.log(`[build-grist-server] Server build already present: ${serverEntry}`);
} else {
  console.log('[build-grist-server] Using up-to-date grist-server/_build and static/ bundles.');
}
