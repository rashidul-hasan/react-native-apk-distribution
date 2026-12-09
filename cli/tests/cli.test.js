import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { getConfigPath, promptForConfig, readConfig, saveConfig } from '../src/config.js';
import {
  ensureApkNamedForProject,
  findReleaseApk,
  parseArgs,
  promptYesNo,
  readProjectPackageJson,
} from '../src/index.js';

describe('rn-apk-publish CLI helpers', () => {
  let tmpDir;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-apk-publish-test-'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reads, saves, and prompts for home config file', async () => {
    const configPath = getConfigPath(tmpDir);
    assert.equal(readConfig(configPath), null);

    const saved = saveConfig(
      { serverUrl: 'http://192.168.1.5:4000/', token: 'apkd_test123' },
      configPath
    );
    assert.equal(saved.serverUrl, 'http://192.168.1.5:4000');
    assert.equal(saved.token, 'apkd_test123');
    assert.deepEqual(readConfig(configPath), saved);

    // Interactive prompt test
    const promptConfigPath = path.join(tmpDir, '.prompt-dist.json');
    const input = new PassThrough();
    const output = new PassThrough();
    const promptPromise = promptForConfig({ input, output, configPath: promptConfigPath });
    input.write('https://apks.myteam.dev/\n');
    setImmediate(() => {
      input.write('apkd_interactive\n');
    });

    const prompted = await promptPromise;
    input.end();
    assert.equal(prompted.serverUrl, 'https://apks.myteam.dev');
    assert.equal(prompted.token, 'apkd_interactive');
    assert.deepEqual(readConfig(promptConfigPath), prompted);
  });

  it('reads package.json name and renames apk accordingly', () => {
    const projectDir = path.join(tmpDir, 'rn-app');
    const releaseDir = path.join(projectDir, 'android', 'app', 'build', 'outputs', 'apk', 'release');
    fs.mkdirSync(releaseDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify({ name: '@acme/field-app', version: '1.4.2' })
    );
    const rawApk = path.join(releaseDir, 'app-release.apk');
    fs.writeFileSync(rawApk, 'dummy-apk');

    const pkg = readProjectPackageJson(projectDir);
    assert.equal(pkg.name, '@acme/field-app');
    assert.equal(pkg.sanitizedName, '-acme-field-app');
    assert.equal(pkg.version, '1.4.2');

    const found = findReleaseApk(projectDir, pkg.sanitizedName, '20261209');
    assert.equal(found, rawApk);

    const renamed = ensureApkNamedForProject(found, pkg.sanitizedName, '20261209');
    assert.equal(path.basename(renamed), '-acme-field-app-20261209.apk');
    assert.ok(fs.existsSync(renamed));
  });

  it('parses CLI flags', () => {
    const parsed = parseArgs([
      '--skip-build',
      '--prebuild',
      '--apk',
      './dist/app.apk',
      '-m',
      'Fix login',
    ]);
    assert.equal(parsed.skipBuild, true);
    assert.equal(parsed.prebuild, true);
    assert.equal(parsed.apkPath, './dist/app.apk');
    assert.equal(parsed.notes, 'Fix login');
  });

  it('detects Expo dependency in package.json and handles yes/no prompt', async () => {
    const bareDir = path.join(tmpDir, 'bare-rn');
    fs.mkdirSync(bareDir, { recursive: true });
    fs.writeFileSync(
      path.join(bareDir, 'package.json'),
      JSON.stringify({ name: 'bare-app', dependencies: { 'react-native': '0.80.0' } })
    );
    assert.equal(readProjectPackageJson(bareDir).isExpo, false);

    const expoDir = path.join(tmpDir, 'expo-rn');
    fs.mkdirSync(expoDir, { recursive: true });
    fs.writeFileSync(
      path.join(expoDir, 'package.json'),
      JSON.stringify({ name: 'expo-app', dependencies: { expo: '~58.0.0' } })
    );
    assert.equal(readProjectPackageJson(expoDir).isExpo, true);

    const inYes = new PassThrough();
    const outYes = new PassThrough();
    const pYes = promptYesNo('Run prebuild?', { input: inYes, output: outYes });
    inYes.write('\n');
    assert.equal(await pYes, true);
    inYes.end();

    const inNo = new PassThrough();
    const outNo = new PassThrough();
    const pNo = promptYesNo('Run prebuild?', { input: inNo, output: outNo });
    inNo.write('n\n');
    assert.equal(await pNo, false);
    inNo.end();
  });
});
