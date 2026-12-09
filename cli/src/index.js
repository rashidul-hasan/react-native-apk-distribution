import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { getConfigPath, promptForConfig, readConfig } from './config.js';

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const wrap = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));

const c = {
  bold: wrap(1),
  green: wrap(32),
  cyan: wrap(36),
  yellow: wrap(33),
  red: wrap(31),
  gray: wrap(90),
};

export function sanitizeProjectName(name) {
  return String(name).replace(/[^a-zA-Z0-9._-]/g, '-');
}

export function getDateStamp(date = new Date()) {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

export function readProjectPackageJson(cwd = process.cwd()) {
  const pkgPath = path.join(cwd, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    throw new Error('package.json not found — run this command from your React Native project root.');
  }
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (!pkg.name || typeof pkg.name !== 'string') {
    throw new Error('"name" field is missing in package.json.');
  }
  return {
    name: pkg.name.trim(),
    sanitizedName: sanitizeProjectName(pkg.name.trim()),
    version: typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : null,
    isExpo: Boolean(pkg.dependencies?.expo || pkg.devDependencies?.expo),
  };
}

export function parseArgs(argv) {
  const args = {
    configure: false,
    skipBuild: false,
    prebuild: false,
    apkPath: null,
    notes: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--configure' || arg === '--config' || arg === 'config') {
      args.configure = true;
    } else if (arg === '--skip-build') {
      args.skipBuild = true;
    } else if (arg === '--prebuild') {
      args.prebuild = true;
    } else if (arg === '--apk' && argv[i + 1]) {
      args.apkPath = argv[i + 1];
      i += 1;
    } else if ((arg === '--notes' || arg === '-m') && argv[i + 1]) {
      args.notes = argv[i + 1];
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    }
  }

  return args;
}

export function findReleaseApk(cwd, sanitizedName, dateStamp = getDateStamp()) {
  const outDir = path.join(cwd, 'android', 'app', 'build', 'outputs', 'apk', 'release');
  if (!fs.existsSync(outDir)) {
    throw new Error(`Release APK output directory not found: ${outDir}`);
  }

  const expectedPath = path.join(outDir, `${sanitizedName}-${dateStamp}.apk`);
  if (fs.existsSync(expectedPath)) {
    return expectedPath;
  }

  const apks = fs
    .readdirSync(outDir)
    .filter((f) => f.endsWith('.apk'))
    .map((f) => {
      const fullPath = path.join(outDir, f);
      return { fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs, name: f };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  if (apks.length === 0) {
    throw new Error(`No .apk files found in ${outDir}`);
  }

  const preferred = apks.find((a) => a.name.startsWith(sanitizedName)) || apks[0];
  return preferred.fullPath;
}

export function ensureApkNamedForProject(apkPath, sanitizedName, dateStamp = getDateStamp()) {
  const basename = path.basename(apkPath);
  if (basename.startsWith(`${sanitizedName}-`) && basename.endsWith('.apk')) {
    return apkPath;
  }
  const renamedPath = path.join(path.dirname(apkPath), `${sanitizedName}-${dateStamp}.apk`);
  if (path.resolve(apkPath) !== path.resolve(renamedPath)) {
    fs.copyFileSync(apkPath, renamedPath);
  }
  return renamedPath;
}

export async function verifyServerConfig(serverUrl, token) {
  const res = await fetch(`${serverUrl}/api/verify`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Server rejected token (${res.status})`);
  }
  return res.json();
}

export async function uploadApk({
  serverUrl,
  token,
  apkPath,
  projectName,
  version,
  notes,
}) {
  const filename = path.basename(apkPath);
  const bytes = fs.readFileSync(apkPath);
  const form = new FormData();
  form.append('projectName', projectName);
  if (version) form.append('version', version);
  if (notes) form.append('notes', notes);
  form.append('filename', filename);
  form.append('apk', new Blob([bytes], { type: 'application/vnd.android.package-archive' }), filename);

  const res = await fetch(`${serverUrl}/api/apks/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: form,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Upload failed with status ${res.status}`);
  }
  return data.apk;
}

export async function promptYesNo(
  question,
  { defaultYes = true, input = process.stdin, output = process.stdout } = {}
) {
  const rl = readline.createInterface({ input, output });
  try {
    const hint = defaultYes ? '[Y/n]' : '[y/N]';
    const answer = (await rl.question(`  ${question} ${hint}: `)).trim().toLowerCase();
    if (!answer) return defaultYes;
    return answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

export function runNpxCommand(args, cwd = process.cwd()) {
  const result = spawnSync('npx', args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return result;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function printHelp() {
  console.log(`
  ${c.bold('rn-apk-publish')} — Build & upload React Native release APKs

  Usage:
    npx rn-apk-publish [options]

  Options:
    --configure, --config   Set or update ~/.apk-dist.json (server URL & access token)
    --prebuild              Auto-run "npx expo prebuild --platform android --clean" if needed
    --skip-build            Skip running "npx rn-release-apk" and upload existing APK
    --apk <path>            Upload a specific APK file (renames copy using package.json name)
    -m, --notes <text>      Attach release notes to this build
    -h, --help              Show this help message
`);
}

export async function runCli(argv = process.argv.slice(2), cwd = process.cwd()) {
  const args = parseArgs(argv);
  if (args.help) {
    printHelp();
    return;
  }

  console.log(`\n  ${c.bold(c.cyan('rn-apk-publish'))} ${c.gray('— APK Build & Distribution CLI')}\n`);

  const configPath = getConfigPath();
  let config = readConfig(configPath);

  if (args.configure) {
    config = await promptForConfig({ existing: config, configPath });
    try {
      const info = await verifyServerConfig(config.serverUrl, config.token);
      console.log(`  ${c.green('✔')} Connected to ${c.bold(config.serverUrl)} (token: ${info.tokenName})\n`);
    } catch (err) {
      console.log(`  ${c.yellow('⚠')} Config saved, but verification failed: ${err.message}\n`);
    }
    return;
  }

  if (!config) {
    console.log(`  ${c.yellow('!')} No server config found at ${configPath}. Let's set it up:\n`);
    config = await promptForConfig({ configPath });
  }

  const pkg = readProjectPackageJson(cwd);
  console.log(
    `  Project : ${c.bold(pkg.name)}${pkg.version ? ` (v${pkg.version})` : ''}${
      pkg.isExpo ? ` ${c.cyan('[Expo]')}` : ''
    }`
  );
  console.log(`  Server  : ${c.cyan(config.serverUrl)}\n`);

  try {
    await verifyServerConfig(config.serverUrl, config.token);
  } catch (err) {
    console.error(`  ${c.red('✖')} Server/token check failed: ${err.message}`);
    console.error(`    Run ${c.bold('npx rn-apk-publish --configure')} to update your server URL or token.\n`);
    process.exitCode = 1;
    return;
  }

  const dateStamp = getDateStamp();

  if (!args.skipBuild && !args.apkPath) {
    const androidDir = path.join(cwd, 'android');
    if (!fs.existsSync(androidDir)) {
      if (!pkg.isExpo) {
        console.error(`  ${c.red('✖')} android/ folder not found. Run this command from your React Native project root.\n`);
        process.exitCode = 1;
        return;
      }

      console.log(`  ${c.yellow('!')} Expo project detected and android/ folder does not exist.`);
      const shouldPrebuild =
        args.prebuild ||
        (await promptYesNo(
          'Run "npx expo prebuild --platform android --clean" to generate android/?'
        ));

      if (!shouldPrebuild) {
        console.log(`\n  ${c.yellow('!')} Cancelled. Run ${c.bold('npx expo prebuild --platform android --clean')} and try again.\n`);
        process.exitCode = 1;
        return;
      }

      console.log(`\n  ${c.cyan('›')} Running ${c.bold('npx expo prebuild --platform android --clean')}...\n`);
      const prebuildResult = runNpxCommand(
        ['expo', 'prebuild', '--platform', 'android', '--clean'],
        cwd
      );
      if (prebuildResult.error) {
        console.error(`\n  ${c.red('✖')} Failed to launch npx expo prebuild: ${prebuildResult.error.message}\n`);
        process.exitCode = 1;
        return;
      }
      if (prebuildResult.status !== 0) {
        console.error(`\n  ${c.red('✖')} Expo prebuild failed (exit code ${prebuildResult.status ?? 1}).\n`);
        process.exitCode = prebuildResult.status || 1;
        return;
      }
      if (!fs.existsSync(androidDir)) {
        console.error(`\n  ${c.red('✖')} android/ folder was still not generated after prebuild.\n`);
        process.exitCode = 1;
        return;
      }
      console.log();
    }

    console.log(`  ${c.cyan('›')} Building release APK with ${c.bold('npx rn-release-apk')}...\n`);
    const buildResult = runNpxCommand(['--yes', 'rn-release-apk'], cwd);
    if (buildResult.error) {
      console.error(`\n  ${c.red('✖')} Failed to launch npx rn-release-apk: ${buildResult.error.message}\n`);
      process.exitCode = 1;
      return;
    }
    if (buildResult.status !== 0) {
      console.error(`\n  ${c.red('✖')} Build failed (exit code ${buildResult.status ?? 1}).\n`);
      process.exitCode = buildResult.status || 1;
      return;
    }
  }

  let apkPath;
  if (args.apkPath) {
    const resolved = path.resolve(cwd, args.apkPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`APK file not found: ${resolved}`);
    }
    apkPath = ensureApkNamedForProject(resolved, pkg.sanitizedName, dateStamp);
  } else {
    const builtPath = findReleaseApk(cwd, pkg.sanitizedName, dateStamp);
    apkPath = ensureApkNamedForProject(builtPath, pkg.sanitizedName, dateStamp);
  }

  const stats = fs.statSync(apkPath);
  console.log(
    `\n  ${c.cyan('›')} Uploading ${c.bold(path.basename(apkPath))} (${formatBytes(stats.size)})...`
  );

  const uploaded = await uploadApk({
    serverUrl: config.serverUrl,
    token: config.token,
    apkPath,
    projectName: pkg.name,
    version: pkg.version,
    notes: args.notes,
  });

  console.log(`\n  ${c.green('✔')} ${c.bold('Upload complete!')}`);
  console.log(`    Project    : ${c.cyan(uploaded.projectName)}`);
  console.log(`    APK        : ${c.green(uploaded.filename)}`);
  console.log(`    Share URL  : ${c.bold(uploaded.shareUrl)}`);
  console.log();
}
