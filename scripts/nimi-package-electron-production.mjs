import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, mkdtemp, open, readdir, readFile, readlink, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { build } from 'esbuild';
import { prepareElectronIcons } from './nimi-app-icons.mjs';

const APP_EXECUTABLE_NAME = 'grist-nimi-shell';
const APP_PRODUCT_NAME = 'Grist';

function resolveWindowsResourceVersion(appVersion) {
  const core = appVersion.split(/[+-]/u, 1)[0].split('.');
  return `${core.join('.')}.0`;
}

const MACOS_BUILD = process.platform === 'darwin' && process.arch === 'arm64';
const NATIVE_PLATFORM = MACOS_BUILD ? 'darwin' : 'win32';
const NATIVE_ARCH = MACOS_BUILD ? 'arm64' : 'x64';
const NATIVE_BINDING_PACKAGE = MACOS_BUILD
  ? '@nimiplatform/kit-protected-local-darwin-arm64'
  : '@nimiplatform/kit-protected-local-win32-x64';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gristRoot = path.join(appRoot, 'grist-server');
const outputRoot = path.join(appRoot, 'dist-electron-package');
const requireFromApp = createRequire(path.join(appRoot, 'package.json'));

if (!MACOS_BUILD && (process.platform !== 'win32' || process.arch !== 'x64')) {
  throw new Error('Electron production packaging requires windows-x86_64 or macos-aarch64.');
}

const appPackage = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'));
const APP_VERSION = appPackage.version;
const RESOURCE_VERSION = MACOS_BUILD ? APP_VERSION : resolveWindowsResourceVersion(APP_VERSION);

const electronPackage = JSON.parse(await readFile(requireFromApp.resolve('electron/package.json'), 'utf8'));
const kitEntry = requireFromApp.resolve('@nimiplatform/kit/shell/electron/main');
const kitRoot = await findPackageRoot(kitEntry, '@nimiplatform/kit');
const requireFromKit = createRequire(path.join(kitRoot, 'package.json'));
const nativeEntry = requireFromKit.resolve(NATIVE_BINDING_PACKAGE);
const nativePackageRoot = await findPackageRoot(nativeEntry, NATIVE_BINDING_PACKAGE);

await rm(outputRoot, { recursive: true, force: true });
const stagingParent = path.join(appRoot, '.nimi', 'local', 'build');
await mkdir(stagingParent, { recursive: true });
const stagingRoot = await realpath(await mkdtemp(path.join(stagingParent, 'electron-')));
const productionSourceRoot = path.join(stagingRoot, 'app');
const gristRuntimeStageRoot = path.join(stagingRoot, 'grist-runtime');
const packagerTempRoot = path.join(stagingRoot, 'packager');
let packageCompleted = false;

try {
  const icons = prepareElectronIcons(appRoot, { required: true });
  const mainBundlePath = path.join(appRoot, 'dist-electron/main.js');
  await build({
    entryPoints: [path.join(appRoot, 'src-electron/main.ts')],
    outfile: mainBundlePath,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: [
      'electron',
      'original-fs',
      'sharp',
      'wlipsync',
      'aliyun-rtc-sdk',
      'simplex-noise',
      'three',
      'hls.js',
      'react',
      'react-dom',
      'react-i18next',
      '@nimiplatform/kit-protected-local-win32-x64',
      '@nimiplatform/kit-protected-local-darwin-arm64',
    ],
    banner: {
      js: "import { createRequire as __nimiCreateRequire } from 'node:module'; const require = __nimiCreateRequire(import.meta.url);",
    },
    define: { __NIMI_ELECTRON_PRODUCTION__: 'true' },
    logLevel: 'silent',
  });
  await verifyNodeSyntax(mainBundlePath);

  const rendererDist = path.join(appRoot, 'dist', 'renderer');
  await realpath(path.join(rendererDist, 'index.html'));
  await realpath(path.join(appRoot, 'dist-electron', 'preload.cjs'));
  await realpath(path.join(gristRoot, '_build', 'stubs', 'app', 'server', 'server.js'));

  await mkdir(path.join(productionSourceRoot, 'dist-electron'), { recursive: true });
  const productionManifest = {
    name: appPackage.name,
    version: APP_VERSION,
    main: 'dist-electron/main.js',
    license: appPackage.license,
    author: appPackage.author,
  };
  await writeFile(path.join(productionSourceRoot, 'package.json'), `${JSON.stringify(productionManifest, null, 2)}\n`);
  await writeFile(path.join(productionSourceRoot, 'dist-electron', 'package.json'), '{\n  "type": "module"\n}\n');
  await cp(rendererDist, path.join(productionSourceRoot, 'dist', 'renderer'), { recursive: true, force: false });
  await copyFile(path.join(appRoot, 'LICENSE'), path.join(productionSourceRoot, 'LICENSE'));
  await copyFile(mainBundlePath, path.join(productionSourceRoot, 'dist-electron', 'main.js'));
  await copyFile(path.join(appRoot, 'dist-electron', 'preload.cjs'), path.join(productionSourceRoot, 'dist-electron', 'preload.cjs'));
  await copyFile(icons.png, path.join(productionSourceRoot, 'dist-electron', 'app-icon.png'));
  await copyFile(icons.macPng, path.join(productionSourceRoot, 'dist-electron', 'app-icon-macos.png'));
  await copyFile(icons.ico, path.join(productionSourceRoot, 'dist-electron', 'app-icon.ico'));

  // Stage genuine upstream Grist Core runtime + Deno/Pyodide WASM sandbox into extraResource/grist-runtime
  await stageGristRuntime(gristRoot, gristRuntimeStageRoot);

  // Stage Nimi Kit protected native binding
  const installedNativePackage = path.join(productionSourceRoot, 'node_modules', ...NATIVE_BINDING_PACKAGE.split('/'));
  const nativeDestination = MACOS_BUILD
    ? path.join(stagingRoot, 'nimi-native', 'protected-local')
    : installedNativePackage;
  await mkdir(path.dirname(nativeDestination), { recursive: true });
  await cp(nativePackageRoot, nativeDestination, { recursive: true, dereference: true, force: false });

  await mkdir(packagerTempRoot, { recursive: true });

  const extraResources = [
    gristRuntimeStageRoot,
    ...(MACOS_BUILD ? [path.join(stagingRoot, 'nimi-native')] : []),
  ];

  const packagePaths = await packager({
    dir: productionSourceRoot,
    icon: MACOS_BUILD ? icons.icns : icons.ico,
    platform: NATIVE_PLATFORM,
    arch: NATIVE_ARCH,
    appBundleId: 'ai.nimi.apps.io.github.nimiplatform.grist',
    name: APP_EXECUTABLE_NAME,
    executableName: APP_EXECUTABLE_NAME,
    appVersion: RESOURCE_VERSION,
    buildVersion: RESOURCE_VERSION,
    electronVersion: electronPackage.version,
    out: outputRoot,
    tmpdir: packagerTempRoot,
    overwrite: false,
    asar: { unpack: '*.{node,dylib,dll}' },
    extraResource: extraResources,
    prune: false,
    quiet: true,
    derefSymlinks: true,
    win32metadata: {
      ProductName: APP_PRODUCT_NAME,
      FileDescription: APP_PRODUCT_NAME,
      InternalName: APP_EXECUTABLE_NAME,
      OriginalFilename: `${APP_EXECUTABLE_NAME}.exe`,
      'requested-execution-level': 'asInvoker',
    },
  });

  if (!Array.isArray(packagePaths) || packagePaths.length !== 1) {
    throw new Error('Electron packager returned an ambiguous production package.');
  }
  const expectedPackageRoot = path.join(outputRoot, `${APP_EXECUTABLE_NAME}-${NATIVE_PLATFORM}-${NATIVE_ARCH}`);
  await realpath(
    MACOS_BUILD
      ? path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.app`, 'Contents', 'MacOS', APP_EXECUTABLE_NAME)
      : path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.exe`),
  );
  const resourcesRoot = MACOS_BUILD
    ? path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.app`, 'Contents', 'Resources')
    : path.join(expectedPackageRoot, 'resources');
  await assertCleanAppBundle(resourcesRoot);
  packageCompleted = true;
  process.stdout.write(`[nimi-app] Electron production package: ${expectedPackageRoot}\n`);
} finally {
  const cleanupTasks = [rm(stagingRoot, { recursive: true, force: true })];
  if (!packageCompleted) cleanupTasks.push(rm(outputRoot, { recursive: true, force: true }));
  await Promise.all(cleanupTasks);
}

async function stageGristRuntime(srcGristRoot, destRoot) {
  await mkdir(destRoot, { recursive: true });
  const gristPkg = JSON.parse(await readFile(path.join(srcGristRoot, 'package.json'), 'utf8'));
  await writeFile(
    path.join(destRoot, 'package.json'),
    `${JSON.stringify({ name: gristPkg.name, version: gristPkg.version, license: gristPkg.license }, null, 2)}\n`,
  );

  for (const dir of ['_build', 'static', 'assets', 'bower_components', 'plugins']) {
    const src = path.join(srcGristRoot, dir);
    if (existsSync(src)) {
      await copyTreeDereferenced(src, path.join(destRoot, dir), (p) => {
        return !p.endsWith('.tsbuildinfo') && !p.endsWith('.map');
      });
    }
  }

  // Copy sandbox (Python grist engine + Pyodide worker + pre-cached 19 wheels, skipping stale cache files)
  await cp(path.join(srcGristRoot, 'sandbox'), path.join(destRoot, 'sandbox'), {
    recursive: true,
    dereference: true,
    force: false,
    filter: (p) => {
      const norm = p.replace(/\\/gu, '/');
      if (norm.includes('/sandbox/pyodide/_build/cache/')) return false;
      if (norm.includes('/__pycache__/')) return false;
      return true;
    },
  });
  await mkdir(path.join(destRoot, 'sandbox', 'pyodide', '_build', 'cache'), { recursive: true });

  // Stage ONLY runtime dependencies of grist-server (excludes storybook/webpack/eslint/mocha/typescript)
  const runtimeSeeds = Object.keys(gristPkg.dependencies || {});
  await stageDependencySubtree(srcGristRoot, destRoot, runtimeSeeds);
}

async function resolveSymlinkTarget(entryPath, maxHops = 8) {
  let current = entryPath;
  for (let hop = 0; hop < maxHops; hop += 1) {
    let lst;
    try {
      lst = await lstat(current);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
    if (!lst.isSymbolicLink()) {
      return { resolvedPath: current, stats: lst };
    }
    const target = await readlink(current);
    current = path.resolve(path.dirname(current), target);
  }
  try {
    return { resolvedPath: current, stats: await stat(current) };
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function copyTreeDereferenced(srcPath, destPath, filter) {
  if (filter && !filter(srcPath)) return;
  const resolved = await resolveSymlinkTarget(srcPath);
  if (!resolved) return;
  const { resolvedPath, stats } = resolved;
  if (stats.isDirectory()) {
    await mkdir(destPath, { recursive: true });
    const entries = await readdir(resolvedPath);
    for (const name of entries) {
      await copyTreeDereferenced(path.join(resolvedPath, name), path.join(destPath, name), filter);
    }
    return;
  }
  if (stats.isFile()) {
    await mkdir(path.dirname(destPath), { recursive: true });
    await copyFile(resolvedPath, destPath);
  }
}

async function stageDependencySubtree(sourcePkgRoot, destRoot, seedPackages) {
  const skipPackages = new Set(['typescript', 'electron', 'sharp', 'webpack', 'eslint']);
  const topNodeModules = path.join(destRoot, 'node_modules');
  await mkdir(topNodeModules, { recursive: true });

  const hoistedRealPath = new Map();
  const visitedAtLocation = new Set();

  async function resolvePackageDir(pkgName, fromManifestPath) {
    const req = createRequire(fromManifestPath);
    try {
      const resolvedPkgJson = req.resolve(`${pkgName}/package.json`);
      return await realpath(path.dirname(resolvedPkgJson));
    } catch {
      try {
        const entry = req.resolve(pkgName);
        return await findPackageRoot(entry, pkgName);
      } catch {
        return null;
      }
    }
  }

  async function copyPackageClean(srcDir, destDir) {
    await mkdir(path.dirname(destDir), { recursive: true });
    await cp(srcDir, destDir, {
      recursive: true,
      dereference: true,
      force: true,
      filter: (srcPath) => {
        if (srcPath === srcDir) return true;
        const rel = path.relative(srcDir, srcPath).replace(/\\/gu, '/');
        if (rel.split('/').includes('node_modules')) return false;
        if (/\.(?:dylib|so)$/iu.test(rel) && !MACOS_BUILD) return false;
        if (/\.dll$/iu.test(rel) && MACOS_BUILD) return false;
        return true;
      },
    });
  }

  async function visitDependency(pkgName, fromManifestPath, parentDestDir) {
    if (skipPackages.has(pkgName)) return;
    const srcRealDir = await resolvePackageDir(pkgName, fromManifestPath);
    if (!srcRealDir || !existsSync(path.join(srcRealDir, 'package.json'))) return;

    let destDir;
    const existingHoisted = hoistedRealPath.get(pkgName);
    if (!existingHoisted) {
      hoistedRealPath.set(pkgName, srcRealDir);
      destDir = path.join(topNodeModules, ...pkgName.split('/'));
    } else if (existingHoisted === srcRealDir) {
      return;
    } else {
      destDir = path.join(parentDestDir, 'node_modules', ...pkgName.split('/'));
    }

    const visitKey = `${destDir}::${srcRealDir}`;
    if (visitedAtLocation.has(visitKey)) return;
    visitedAtLocation.add(visitKey);

    await copyPackageClean(srcRealDir, destDir);

    const pkgManifestPath = path.join(srcRealDir, 'package.json');
    const pkgManifest = JSON.parse(await readFile(pkgManifestPath, 'utf8'));
    const childDeps = new Set([
      ...Object.keys(pkgManifest.dependencies || {}),
      ...Object.keys(pkgManifest.optionalDependencies || {}),
    ]);
    for (const childName of childDeps) {
      await visitDependency(childName, pkgManifestPath, destDir);
    }
  }

  const rootManifestPath = path.join(sourcePkgRoot, 'package.json');
  for (const seed of seedPackages) {
    await visitDependency(seed, rootManifestPath, destRoot);
  }
}

async function verifyNodeSyntax(scriptPath) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--check', scriptPath], { stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) { resolve(); return; }
      reject(new Error(`Node syntax check failed for ${scriptPath} (${signal || `exit ${String(code)}`}).`));
    });
  });
}

async function listAsarPaths(asarPath) {
  const handle = await open(asarPath, 'r');
  try {
    const headerPrefix = Buffer.alloc(16);
    await handle.read(headerPrefix, 0, 16, 0);
    const jsonLength = headerPrefix.readUInt32LE(12);
    const jsonBuffer = Buffer.alloc(jsonLength);
    await handle.read(jsonBuffer, 0, jsonLength, 16);
    const root = JSON.parse(jsonBuffer.toString('utf8'));
    const entries = [];
    const walk = (node, prefix) => {
      for (const [name, child] of Object.entries(node?.files || {})) {
        const next = prefix ? `${prefix}/${name}` : name;
        if (child && typeof child === 'object' && child.files) walk(child, next);
        else entries.push(next);
      }
    };
    walk(root, '');
    return entries;
  } finally {
    await handle.close();
  }
}

async function listTreePaths(rootDir, prefix = '') {
  let items;
  try {
    items = await readdir(rootDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const paths = [];
  for (const item of items) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) paths.push(...(await listTreePaths(path.join(rootDir, item.name), rel)));
    else paths.push(rel);
  }
  return paths;
}

async function assertCleanAppBundle(resourcesRoot) {
  const asarPaths = await listAsarPaths(path.join(resourcesRoot, 'app.asar'));
  const unpackedPaths = await listTreePaths(path.join(resourcesRoot, 'app.asar.unpacked'));
  const allPaths = [...asarPaths, ...unpackedPaths];
  const forbiddenPatterns = [
    /(?:^|\/)@electron-internal(?:\/|$)/,
    /(?:^|\/)node_modules\/typescript(?:\/|$)/,
  ];
  for (const entryPath of allPaths) {
    for (const pattern of forbiddenPatterns) {
      if (pattern.test(entryPath)) {
        throw new Error(`Unexpected contaminated payload entry: ${entryPath}`);
      }
    }
  }
}

async function findPackageRoot(entry, expectedName) {
  let current = path.dirname(await realpath(entry));
  for (;;) {
    const manifestPath = path.join(current, 'package.json');
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (manifest.name === expectedName) return current;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`Unable to locate installed package ${expectedName}.`);
    current = parent;
  }
}
