import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

describe('APK Distribution Server API', () => {
  let tmpDir: string;
  let baseUrl: string;
  let closeServer: () => Promise<void>;
  let initialToken: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apk-dist-test-'));
    const config = loadConfig({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpDir,
      adminPassword: null,
    });
    const { app, db } = createApp(config);
    const tokens = db.listTokens();
    initialToken = tokens[0].token;

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    closeServer = () =>
      new Promise((resolve, reject) => {
        server.close((err) => {
          db.close();
          if (err) reject(err);
          else resolve();
        });
      });
  });

  after(async () => {
    await closeServer();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects upload without valid access token', async () => {
    const form = new FormData();
    form.append('projectName', 'demo-app');
    form.append('apk', new Blob(['fake-apk']), 'demo-app.apk');

    const res = await fetch(`${baseUrl}/api/apks/upload`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 401);
  });

  it('uploads an APK, groups it by package.json projectName, and serves download + share link', async () => {
    const form = new FormData();
    form.append('projectName', '@acme/driver-app');
    form.append('version', '2.1.0');
    form.append('notes', 'Test release build');
    form.append('filename', 'acme-driver-app-20261209.apk');
    form.append('apk', new Blob(['PK\x03\x04dummy-apk-bytes']), 'acme-driver-app-20261209.apk');

    const uploadRes = await fetch(`${baseUrl}/api/apks/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${initialToken}` },
      body: form,
    });

    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as {
      apk: { id: string; projectName: string; filename: string; sharePath: string };
    };
    assert.equal(uploaded.apk.projectName, '@acme/driver-app');
    assert.equal(uploaded.apk.filename, 'acme-driver-app-20261209.apk');

    // Grouped projects endpoint
    const projectsRes = await fetch(`${baseUrl}/api/projects`, {
      headers: { Authorization: `Bearer ${initialToken}` },
    });
    assert.equal(projectsRes.status, 200);
    const projectsData = (await projectsRes.json()) as {
      projects: Array<{ projectName: string; totalBuilds: number; apks: Array<{ id: string }> }>;
    };
    assert.equal(projectsData.projects.length, 1);
    assert.equal(projectsData.projects[0].projectName, '@acme/driver-app');
    assert.equal(projectsData.projects[0].totalBuilds, 1);

    // Download via API token
    const dlRes = await fetch(`${baseUrl}/api/apks/${uploaded.apk.id}/download`, {
      headers: { Authorization: `Bearer ${initialToken}` },
    });
    assert.equal(dlRes.status, 200);
    const bytes = await dlRes.text();
    assert.equal(bytes, 'PK\x03\x04dummy-apk-bytes');

    // Public client share link
    const shareRes = await fetch(`${baseUrl}${uploaded.apk.sharePath}/download`);
    assert.equal(shareRes.status, 200);
    assert.equal(await shareRes.text(), 'PK\x03\x04dummy-apk-bytes');
  });

  it('creates, revokes, and deletes tokens and generates mobile QR payload', async () => {
    const createRes = await fetch(`${baseUrl}/api/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Pixel 8' }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      token: { id: string; name: string; token: string; isActive: boolean };
    };
    assert.equal(created.token.name, 'Pixel 8');
    assert.equal(created.token.isActive, true);

    // QR code generation
    const qrRes = await fetch(
      `${baseUrl}/api/qr?serverUrl=${encodeURIComponent('http://192.168.1.10:4000')}&tokenId=${created.token.id}`
    );
    assert.equal(qrRes.status, 200);
    const qrJson = (await qrRes.json()) as { payload: string; dataUrl: string };
    assert.ok(qrJson.dataUrl.startsWith('data:image/png;base64,'));
    const parsed = JSON.parse(qrJson.payload) as {
      type: string;
      serverUrl: string;
      token: string;
    };
    assert.equal(parsed.type, 'apk-dist-connect');
    assert.equal(parsed.serverUrl, 'http://192.168.1.10:4000');
    assert.equal(parsed.token, created.token.token);

    // Revoke token and verify it is rejected
    const revokeRes = await fetch(`${baseUrl}/api/tokens/${created.token.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(revokeRes.status, 200);

    const verifyRevoked = await fetch(`${baseUrl}/api/verify`, {
      headers: { Authorization: `Bearer ${created.token.token}` },
    });
    assert.equal(verifyRevoked.status, 401);

    // Delete token
    const delRes = await fetch(`${baseUrl}/api/tokens/${created.token.id}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
  });
});
