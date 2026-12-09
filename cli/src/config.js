import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';

export const DEFAULT_CONFIG_FILENAME = '.apk-dist.json';

export function getConfigPath(homeDir = os.homedir()) {
  return path.join(homeDir, DEFAULT_CONFIG_FILENAME);
}

export function normalizeServerUrl(url) {
  const trimmed = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/.test(trimmed)) {
    throw new Error('Server URL must start with http:// or https://');
  }
  return trimmed;
}

export function readConfig(configPath = getConfigPath()) {
  if (!fs.existsSync(configPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (
      raw &&
      typeof raw.serverUrl === 'string' &&
      raw.serverUrl.trim() &&
      typeof raw.token === 'string' &&
      raw.token.trim()
    ) {
      return {
        serverUrl: normalizeServerUrl(raw.serverUrl),
        token: raw.token.trim(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveConfig(config, configPath = getConfigPath()) {
  const normalized = {
    serverUrl: normalizeServerUrl(config.serverUrl),
    token: String(config.token || '').trim(),
  };
  if (!normalized.token) {
    throw new Error('Access token cannot be empty.');
  }
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(normalized, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  return normalized;
}

export async function promptForConfig({
  existing = null,
  input = process.stdin,
  output = process.stdout,
  configPath = getConfigPath(),
} = {}) {
  const rl = readline.createInterface({ input, output });
  try {
    const defaultUrlHint = existing?.serverUrl ? ` [${existing.serverUrl}]` : '';
    let serverUrl = '';
    while (!serverUrl) {
      const answer = await rl.question(`  Server Base URL (e.g. http://192.168.1.50:4000)${defaultUrlHint}: `);
      const candidate = answer.trim() || existing?.serverUrl || '';
      try {
        serverUrl = normalizeServerUrl(candidate);
      } catch (err) {
        output.write(`  Invalid URL: ${err.message}\n`);
      }
    }

    const defaultTokenHint = existing?.token ? ' [press Enter to keep existing]' : '';
    let token = '';
    while (!token) {
      const answer = await rl.question(`  Access Token (from Server UI)${defaultTokenHint}: `);
      const candidate = answer.trim() || existing?.token || '';
      if (!candidate) {
        output.write('  Access token is required.\n');
      } else {
        token = candidate;
      }
    }

    const saved = saveConfig({ serverUrl, token }, configPath);
    output.write(`\n  Saved config to ${configPath}\n\n`);
    return saved;
  } finally {
    rl.close();
  }
}
