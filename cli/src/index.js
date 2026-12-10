import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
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

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function renderProgressBar(percent, width = 20) {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
}

function createSpinner(initialText, stream = process.stdout) {
  let text = initialText;
  let frameIndex = 0;
  let timer = null;
  const isTTY = Boolean(stream.isTTY);

  function render() {
    const frame = c.cyan(SPINNER_FRAMES[frameIndex % SPINNER_FRAMES.length]);
    frameIndex += 1;
    stream.write(`\r\x1b[K  ${frame} ${text}`);
  }

  if (isTTY) {
    render();
    timer = setInterval(render, 80);
  } else {
    stream.write(`  › ${text}\n`);
  }

  return {
    update(nextText) {
      text = nextText;
      if (isTTY) render();
    },
    succeed(finalText) {
      if (timer) clearInterval(timer);
      if (isTTY) {
        stream.write(`\r\x1b[K  ${c.green('✔')} ${finalText}\n`);
      } else {
        stream.write(`  ✔ ${finalText}\n`);
      }
    },
    fail(finalText) {
      if (timer) clearInterval(timer);
      if (isTTY) {
        stream.write(`\r\x1b[K  ${c.red('✖')} ${finalText}\n`);
      } else {
        stream.write(`  ✖ ${finalText}\n`);
      }
    },
    stop() {
      if (timer) clearInterval(timer);
      if (isTTY) {
        stream.write('\r\x1b[K');
      }
    },
  };
}

function sanitizeHeaderValue(value) {
  return String(value).replace(/[\r\n"]/g, '_');
}

export async function uploadApk({
  serverUrl,
  token,
  apkPath,
  projectName,
  version,
  notes,
  onProgress,
}) {
  const filename = path.basename(apkPath);
  const fileSize = fs.statSync(apkPath).size;
  const boundary = `----ApkDistBoundary${crypto.randomBytes(12).toString('hex')}`;

  const fields = [['projectName', projectName]];
  if (version) fields.push(['version', version]);
  if (notes) fields.push(['notes', notes]);
  fields.push(['filename', filename]);

  const textParts = fields
    .map(
      ([key, value]) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="${sanitizeHeaderValue(
          key
        )}"\r\n\r\n${value}\r\n`
    )
    .join('');

  const fileHeader =
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="apk"; filename="${sanitizeHeaderValue(filename)}"\r\n` +
    `Content-Type: application/vnd.android.package-archive\r\n\r\n`;

  const preamble = Buffer.from(textParts + fileHeader, 'utf8');
  const epilogue = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const totalContentLength = preamble.length + fileSize + epilogue.length;

  let sentBytes = 0;
  let lastPercent = -1;

  const stream = new ReadableStream({
    async start(controller) {
      try {
        controller.enqueue(preamble);
        onProgress?.({ sentBytes: 0, totalBytes: fileSize, percent: 0 });

        const fileStream = fs.createReadStream(apkPath, { highWaterMark: 64 * 1024 });
        for await (const chunk of fileStream) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          controller.enqueue(buf);
          sentBytes += buf.length;
          const percent =
            fileSize > 0 ? Math.min(100, Math.round((sentBytes / fileSize) * 100)) : 100;
          if (percent !== lastPercent || sentBytes === fileSize) {
            lastPercent = percent;
            onProgress?.({ sentBytes, totalBytes: fileSize, percent });
          }
        }

        if (fileSize === 0 && lastPercent !== 100) {
          onProgress?.({ sentBytes: 0, totalBytes: 0, percent: 100 });
        }

        controller.enqueue(epilogue);
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  const res = await fetch(`${serverUrl}/api/apks/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(totalContentLength),
    },
    body: stream,
    duplex: 'half',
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

  const verifySpinner = createSpinner(`Connecting to ${c.cyan(config.serverUrl)}...`);
  try {
    await verifyServerConfig(config.serverUrl, config.token);
    verifySpinner.succeed(`Connected to ${c.cyan(config.serverUrl)}`);
    console.log();
  } catch (err) {
    verifySpinner.fail(`Server/token check failed: ${err.message}`);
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
  const apkFilename = path.basename(apkPath);
  const uploadStart = Date.now();
  console.log();

  const isTTY = Boolean(process.stdout.isTTY);
  let lastLoggedMilestone = -1;
  const uploadSpinner = createSpinner(
    `Uploading ${c.bold(apkFilename)}  ${c.gray(`[${renderProgressBar(0)}]   0%  0 B / ${formatBytes(stats.size)}`)}`
  );

  let uploaded;
  try {
    uploaded = await uploadApk({
      serverUrl: config.serverUrl,
      token: config.token,
      apkPath,
      projectName: pkg.name,
      version: pkg.version,
      notes: args.notes,
      onProgress: ({ sentBytes, totalBytes, percent }) => {
        const bar = renderProgressBar(percent);
        const pctLabel = `${String(percent).padStart(3)}%`;
        const sizeLabel = `${formatBytes(sentBytes)} / ${formatBytes(totalBytes)}`;

        if (percent >= 100) {
          uploadSpinner.update(
            `Finalizing ${c.bold(apkFilename)}  ${c.green(`[${bar}]`)} ${c.bold(pctLabel)}  ${c.gray(sizeLabel)}`
          );
        } else {
          uploadSpinner.update(
            `Uploading ${c.bold(apkFilename)}  ${c.cyan(`[${bar}]`)} ${c.bold(pctLabel)}  ${c.gray(sizeLabel)}`
          );
        }

        if (!isTTY) {
          const milestone = Math.floor(percent / 25) * 25;
          if (milestone > lastLoggedMilestone) {
            lastLoggedMilestone = milestone;
            console.log(`  › Upload progress: ${milestone}% (${sizeLabel})`);
          }
        }
      },
    });
    const elapsedSec = ((Date.now() - uploadStart) / 1000).toFixed(1);
    uploadSpinner.succeed(
      `Uploaded ${c.bold(apkFilename)} (${formatBytes(stats.size)}) in ${elapsedSec}s`
    );
  } catch (err) {
    uploadSpinner.fail(`Upload failed: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }

  console.log(`    Project    : ${c.cyan(uploaded.projectName)}`);
  console.log(`    APK        : ${c.green(uploaded.filename)}`);
  console.log(`    Share URL  : ${c.bold(uploaded.shareUrl)}`);
  console.log();
}
