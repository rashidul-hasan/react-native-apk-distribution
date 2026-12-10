import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Package,
  Plus,
  QrCode,
  RefreshCw,
  Share2,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  type AccessToken,
  api,
  type ApkItem,
  type ProjectGroup,
  type QrResponse,
  type ServerInfo,
  setStoredAdminToken,
} from './api';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

function maskToken(token: string): string {
  if (token.length <= 14) return token;
  return `${token.slice(0, 10)}••••••••${token.slice(-6)}`;
}

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [requiresLogin, setRequiresLogin] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'projects' | 'tokens'>('projects');
  const [projects, setProjects] = useState<ProjectGroup[]>([]);
  const [tokens, setTokens] = useState<AccessToken[]>([]);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [revealedTokens, setRevealedTokens] = useState<Record<string, boolean>>({});
  const [newTokenName, setNewTokenName] = useState('');

  // QR Modal state
  const [qrOpen, setQrOpen] = useState(false);
  const [qrUrlInput, setQrUrlInput] = useState('');
  const [qrTokenId, setQrTokenId] = useState('');
  const [qrData, setQrData] = useState<QrResponse | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);

  // Share Link Modal state
  const [shareApk, setShareApk] = useState<ApkItem | null>(null);
  const [shareCopied, setShareCopied] = useState(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2400);
  }, []);

  const copyText = useCallback(
    async (text: string, label: string): Promise<boolean> => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          showToast(`${label} copied`);
          return true;
        }
      } catch {
        // Fallback below for non-HTTPS origins (e.g. http://<vps-ip>:4000)
      }

      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        const copied = document.execCommand('copy');
        document.body.removeChild(textarea);
        if (copied) {
          showToast(`${label} copied`);
          return true;
        }
      } catch {
        // Ignore and fall back to manual copy prompt
      }

      showToast(`Select and copy the ${label.toLowerCase()} manually`);
      return false;
    },
    [showToast]
  );

  const loadData = useCallback(async (query?: string) => {
    setLoading(true);
    setError(null);
    try {
      const [projRes, tokenRes, infoRes] = await Promise.all([
        api.getProjects(query),
        api.getTokens(),
        api.getServerInfo(),
      ]);
      setProjects(projRes.projects);
      setTokens(tokenRes.tokens);
      setServerInfo(infoRes);
      setQrUrlInput((prev) => prev || infoRes.recommendedUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api
      .getAuthStatus()
      .then((status) => {
        if (status.requiresAdminPassword && !status.authenticated) {
          setRequiresLogin(true);
        } else {
          setRequiresLogin(false);
          loadData();
        }
        setAuthChecked(true);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Server unreachable');
        setAuthChecked(true);
      });
  }, [loadData]);

  useEffect(() => {
    if (!qrOpen) return;
    const activeTokens = tokens.filter((t) => t.isActive);
    const chosenId = qrTokenId || activeTokens[0]?.id || '';
    if (!chosenId) {
      setQrData(null);
      setQrError('Create or activate an access token first.');
      return;
    }

    setQrError(null);
    api
      .getQr(qrUrlInput || serverInfo?.recommendedUrl, chosenId)
      .then(setQrData)
      .catch((err) => setQrError(err instanceof Error ? err.message : 'Failed to render QR'));
  }, [qrOpen, qrUrlInput, qrTokenId, tokens, serverInfo]);

  const stats = useMemo(() => {
    const totalProjects = projects.length;
    const totalBuilds = projects.reduce((acc, p) => acc + p.totalBuilds, 0);
    const totalDownloads = projects.reduce(
      (acc, p) => acc + p.apks.reduce((s, a) => s + a.downloadCount, 0),
      0
    );
    return { totalProjects, totalBuilds, totalDownloads };
  }, [projects]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.login(passwordInput);
      if (res.token) setStoredAdminToken(res.token);
      setRequiresLogin(false);
      await loadData();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    }
  }

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    await loadData(search.trim());
  }

  async function handleDeleteApk(id: string, filename: string) {
    if (!window.confirm(`Delete "${filename}" permanently?`)) return;
    try {
      await api.deleteApk(id);
      showToast('APK deleted');
      await loadData(search.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  async function handleCreateToken(e: React.FormEvent) {
    e.preventDefault();
    if (!newTokenName.trim()) return;
    try {
      await api.createToken(newTokenName.trim());
      setNewTokenName('');
      showToast('Access token created');
      await loadData(search.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token');
    }
  }

  async function handleToggleToken(token: AccessToken) {
    try {
      await api.updateToken(token.id, { isActive: !token.isActive });
      showToast(token.isActive ? 'Token revoked' : 'Token reactivated');
      await loadData(search.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update token');
    }
  }

  async function handleDeleteToken(token: AccessToken) {
    if (!window.confirm(`Delete token "${token.name}"? Any CLI or app using it will lose access.`)) {
      return;
    }
    try {
      await api.deleteToken(token.id);
      showToast('Token deleted');
      await loadData(search.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete token');
    }
  }

  function openQrForToken(tokenId?: string) {
    if (tokenId) setQrTokenId(tokenId);
    else if (!qrTokenId) {
      const active = tokens.find((t) => t.isActive);
      if (active) setQrTokenId(active.id);
    }
    if (!qrUrlInput && serverInfo?.recommendedUrl) {
      setQrUrlInput(serverInfo.recommendedUrl);
    }
    setQrOpen(true);
  }

  if (!authChecked) {
    return <div className="app-shell">Loading…</div>;
  }

  if (requiresLogin) {
    return (
      <div className="app-shell" style={{ maxWidth: 420, marginTop: 80 }}>
        <div className="panel">
          <div className="brand" style={{ marginBottom: 18 }}>
            <div className="brand-icon">
              <Package size={22} />
            </div>
            <div>
              <h1>APK Distribution</h1>
              <p>Admin sign in required</p>
            </div>
          </div>
          {authError && <div className="error-banner">{authError}</div>}
          <form onSubmit={handleLogin} style={{ display: 'grid', gap: 12 }}>
            <input
              type="password"
              className="input"
              placeholder="Admin password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center' }}>
              Sign In
            </button>
          </form>
        </div>
      </div>
    );
  }

  const activeTokens = tokens.filter((t) => t.isActive);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Package size={22} />
          </div>
          <div>
            <h1>APK Distribution</h1>
            <p>React Native release builds grouped by project</p>
          </div>
        </div>

        <div className="topbar-actions">
          <button type="button" className="btn btn-primary" onClick={() => openQrForToken()}>
            <QrCode size={16} />
            Connect Mobile App
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => loadData(search.trim())}
            disabled={loading}
          >
            <RefreshCw size={16} />
            Refresh
          </button>
        </div>
      </header>

      <div className="tabs">
        <button
          type="button"
          className={`tab ${activeTab === 'projects' ? 'active' : ''}`}
          onClick={() => setActiveTab('projects')}
        >
          <Smartphone size={16} />
          Projects & APKs ({stats.totalBuilds})
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'tokens' ? 'active' : ''}`}
          onClick={() => setActiveTab('tokens')}
        >
          <KeyRound size={16} />
          Access Tokens ({activeTokens.length} active)
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {activeTab === 'projects' && (
        <>
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-label">Projects</div>
              <div className="stat-value">{stats.totalProjects}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Uploaded APKs</div>
              <div className="stat-value">{stats.totalBuilds}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Total Downloads</div>
              <div className="stat-value">{stats.totalDownloads}</div>
            </div>
          </div>

          <form className="search-row" onSubmit={handleSearchSubmit}>
            <input
              className="input"
              placeholder="Filter by package.json project name, filename, or version…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="submit" className="btn">
              Search
            </button>
          </form>

          {projects.length === 0 ? (
            <div className="empty-state">
              <Package size={36} style={{ marginBottom: 10, opacity: 0.7 }} />
              <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)' }}>
                No APKs uploaded yet
              </div>
              <p style={{ maxWidth: 480, margin: '8px auto 16px' }}>
                Run the build & upload CLI inside any React Native project to build a release APK
                and push it here automatically.
              </p>
              <pre className="code-block" style={{ maxWidth: 460, margin: '0 auto', textAlign: 'left' }}>
                npx rn-apk-publish
              </pre>
            </div>
          ) : (
            <div className="project-list">
              {projects.map((project) => {
                const isCollapsed = Boolean(collapsedProjects[project.projectName]);
                return (
                  <section key={project.projectName} className="project-card">
                    <div
                      className="project-header"
                      onClick={() =>
                        setCollapsedProjects((prev) => ({
                          ...prev,
                          [project.projectName]: !prev[project.projectName],
                        }))
                      }
                    >
                      <div className="project-title-row">
                        {isCollapsed ? <ChevronRight size={18} /> : <ChevronDown size={18} />}
                        <span className="project-name">{project.projectName}</span>
                        <span className="badge badge-green">
                          {project.totalBuilds} {project.totalBuilds === 1 ? 'build' : 'builds'}
                        </span>
                        {project.latestVersion && (
                          <span className="badge badge-slate">v{project.latestVersion}</span>
                        )}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                        Latest: {formatDate(project.latestUploadedAt)}
                      </div>
                    </div>

                    {!isCollapsed && (
                      <div className="apk-table">
                        {project.apks.map((apk) => (
                          <div key={apk.id} className="apk-row">
                            <div className="apk-info">
                              <div className="apk-filename">{apk.filename}</div>
                              <div className="apk-meta">
                                {apk.version && <span>v{apk.version}</span>}
                                <span>{formatBytes(apk.fileSize)}</span>
                                <span>{formatDate(apk.createdAt)}</span>
                                <span>{apk.downloadCount} downloads</span>
                              </div>
                              {apk.notes && <div className="apk-notes">{apk.notes}</div>}
                            </div>

                            <div className="apk-actions">
                              <a className="btn btn-primary btn-sm" href={apk.sharePath + '/download'}>
                                <Download size={14} />
                                Download
                              </a>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setShareCopied(false);
                                  setShareApk(apk);
                                }}
                              >
                                <Share2 size={14} />
                                Share Link
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={() => handleDeleteApk(apk.id, apk.filename)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {activeTab === 'tokens' && (
        <div className="panel">
          <h2 style={{ marginTop: 0, marginBottom: 6, fontSize: 18 }}>Access Tokens</h2>
          <p style={{ marginTop: 0, color: 'var(--muted)', fontSize: 14, marginBottom: 18 }}>
            Use an access token in your CLI config (<code>~/.apk-dist.json</code>) and scan the QR
            code with the Expo mobile app to connect once without typing anything.
          </p>

          <form className="token-form" onSubmit={handleCreateToken}>
            <input
              className="input"
              placeholder="Token label (e.g. MacBook Pro, Android Phone)"
              value={newTokenName}
              onChange={(e) => setNewTokenName(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              <Plus size={16} />
              Generate Token
            </button>
          </form>

          <div className="token-list">
            {tokens.map((item) => {
              const revealed = Boolean(revealedTokens[item.id]);
              return (
                <div key={item.id} className="token-row">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong>{item.name}</strong>
                      <span className={`badge ${item.isActive ? 'badge-green' : 'badge-red'}`}>
                        {item.isActive ? 'Active' : 'Revoked'}
                      </span>
                    </div>
                    <div
                      className="mono"
                      style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}
                    >
                      {revealed ? item.token : maskToken(item.token)}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                      Created {formatDate(item.createdAt)}
                      {item.lastUsedAt ? ` · Last used ${formatDate(item.lastUsedAt)}` : ' · Never used'}
                    </div>
                  </div>

                  <div className="apk-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        setRevealedTokens((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                    >
                      {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
                      {revealed ? 'Hide' : 'Reveal'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => copyText(item.token, 'Access token')}
                    >
                      <Copy size={14} />
                      Copy
                    </button>
                    {item.isActive && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => openQrForToken(item.id)}
                      >
                        <QrCode size={14} />
                        QR
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleToggleToken(item)}
                    >
                      {item.isActive ? 'Revoke' : 'Activate'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => handleDeleteToken(item)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {qrOpen && (
        <div className="modal-backdrop" onClick={() => setQrOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Connect Mobile App</h2>
              <button type="button" className="btn btn-sm" onClick={() => setQrOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <p style={{ marginTop: 0, fontSize: 14, color: 'var(--muted)' }}>
              Open the <strong>APK Dist</strong> Android app and scan this QR code to connect with
              your server URL and access token automatically.
            </p>

            <div style={{ display: 'grid', gap: 10 }}>
              <label style={{ fontSize: 13, color: 'var(--muted)' }}>
                Server Base URL (must be reachable from your phone)
                <input
                  className="input"
                  style={{ marginTop: 4 }}
                  value={qrUrlInput}
                  onChange={(e) => setQrUrlInput(e.target.value)}
                  placeholder="http://192.168.1.50:4000"
                />
              </label>

              {serverInfo && serverInfo.lanUrls.length > 0 && (
                <div className="chip-row">
                  {serverInfo.lanUrls.map((url) => (
                    <button
                      key={url}
                      type="button"
                      className={`chip ${qrUrlInput === url ? 'active' : ''}`}
                      onClick={() => setQrUrlInput(url)}
                    >
                      {url}
                    </button>
                  ))}
                </div>
              )}

              {activeTokens.length > 1 && (
                <label style={{ fontSize: 13, color: 'var(--muted)' }}>
                  Access Token
                  <select
                    className="input"
                    style={{ marginTop: 4 }}
                    value={qrTokenId}
                    onChange={(e) => setQrTokenId(e.target.value)}
                  >
                    {activeTokens.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {qrError ? (
              <div className="error-banner" style={{ marginTop: 16 }}>
                {qrError}
              </div>
            ) : (
              qrData && (
                <div className="qr-box">
                  <img src={qrData.dataUrl} alt="Server Connection QR Code" />
                </div>
              )
            )}

            <div style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>
              Once connected, your phone stays paired — no manual token entry needed.
            </div>
          </div>
        </div>
      )}

      {shareApk && (
        <div className="modal-backdrop" onClick={() => setShareApk(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Client Share Link</h2>
              <button type="button" className="btn btn-sm" onClick={() => setShareApk(null)}>
                <X size={16} />
              </button>
            </div>

            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>
              {shareApk.projectName}
            </div>
            <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 14, wordBreak: 'break-all' }}>
              {shareApk.filename}
              {shareApk.version ? ` · v${shareApk.version}` : ''}
            </div>

            <label style={{ display: 'block', fontSize: 13, color: 'var(--muted)', marginBottom: 14 }}>
              Direct Download Page URL
              <input
                readOnly
                className="input mono"
                style={{ marginTop: 6, fontSize: 13 }}
                value={`${window.location.origin}${shareApk.sharePath}`}
                onFocus={(e) => e.currentTarget.select()}
                onClick={(e) => e.currentTarget.select()}
              />
            </label>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={async () => {
                  const url = `${window.location.origin}${shareApk.sharePath}`;
                  const ok = await copyText(url, 'Client share link');
                  if (ok) setShareCopied(true);
                }}
              >
                {shareCopied ? <Check size={16} /> : <Copy size={16} />}
                {shareCopied ? 'Copied!' : 'Copy Link'}
              </button>
              <a
                className="btn"
                href={shareApk.sharePath}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={16} />
                Open Page
              </a>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast">
          <Check size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {toast}
        </div>
      )}
    </div>
  );
}
