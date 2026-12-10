import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  type ApkItem,
  cancelBackgroundDownload,
  clearAllLocalApks,
  deleteApkFromServerAndPhone,
  deleteLocalApkOnly,
  enqueueBackgroundApkDownload,
  fetchProjects,
  getDownloadStatus,
  getLocalCacheSummary,
  installDownloadedById,
  installLocalApk,
  openUnknownSourcesSettings,
  type ProjectGroup,
} from '../api';
import {
  loadActiveDownloads,
  saveActiveDownloads,
  type ServerConnection,
} from '../storage';

interface Props {
  connection: ServerConnection;
  onRescan: () => void;
  onDisconnect: () => void;
}

interface DownloadProgressState {
  downloadId: string;
  fraction: number;
  status: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

export function ProjectsScreen({ connection, onRescan, onDisconnect }: Props) {
  const [projects, setProjects] = useState<ProjectGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  // Map of apk.id -> DownloadProgressState
  const [activeDownloads, setActiveDownloads] = useState<Record<string, DownloadProgressState>>({});
  const activeMapRef = useRef<Record<string, string>>({});

  const [downloadedFiles, setDownloadedFiles] = useState<Set<string>>(new Set());
  const [cachedBytes, setCachedBytes] = useState(0);

  const [deleteTarget, setDeleteTarget] = useState<ApkItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const refreshCacheSummary = useCallback(async () => {
    try {
      const summary = await getLocalCacheSummary();
      setCachedBytes(summary.totalBytes);
      setDownloadedFiles(new Set(summary.files));
    } catch {
      // Ignore if unavailable
    }
  }, []);

  const loadProjects = useCallback(
    async (query?: string, isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const list = await fetchProjects(connection, query);
        setProjects(list);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load builds');
      } finally {
        setLoading(false);
        setRefreshing(false);
        void refreshCacheSummary();
      }
    },
    [connection, refreshCacheSummary]
  );

  const launchInstallerWithFallback = useCallback(async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not open APK installer.';
      Alert.alert('Install APK', message, [
        { text: 'OK', style: 'cancel' },
        {
          text: 'Allow Unknown Apps',
          onPress: () => {
            void openUnknownSourcesSettings();
          },
        },
      ]);
    }
  }, []);

  const pollDownloads = useCallback(
    async (autoInstallCompleted = true) => {
      const entries = Object.entries(activeMapRef.current);
      if (entries.length === 0) return;

      let mapChanged = false;
      const nextMap = { ...activeMapRef.current };
      const nextStates: Record<string, DownloadProgressState> = {};

      for (const [apkId, downloadId] of entries) {
        try {
          const info = await getDownloadStatus(downloadId);
          if (info.status === 'pending' || info.status === 'running' || info.status === 'paused') {
            const downloaded = info.bytesDownloaded ?? 0;
            const total = info.totalBytes ?? 0;
            const fraction = total > 0 ? Math.min(1, downloaded / total) : 0;
            nextStates[apkId] = {
              downloadId,
              fraction,
              status: info.status,
            };
          } else if (info.status === 'successful') {
            delete nextMap[apkId];
            mapChanged = true;
            await refreshCacheSummary();
            if (autoInstallCompleted) {
              void launchInstallerWithFallback(() => installDownloadedById(downloadId));
            }
          } else if (info.status === 'failed') {
            delete nextMap[apkId];
            mapChanged = true;
            setError('Download failed. Please check your connection and try again.');
          } else {
            delete nextMap[apkId];
            mapChanged = true;
          }
        } catch {
          // Keep entry for next poll
        }
      }

      if (mapChanged) {
        activeMapRef.current = nextMap;
        void saveActiveDownloads(nextMap);
      }
      setActiveDownloads(nextStates);
    },
    [launchInstallerWithFallback, refreshCacheSummary]
  );

  useEffect(() => {
    void loadProjects();
    void loadActiveDownloads().then((saved) => {
      activeMapRef.current = saved;
      void pollDownloads(false);
    });
  }, [loadProjects, pollDownloads]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (Object.keys(activeMapRef.current).length > 0) {
        void pollDownloads(true);
      }
    }, 500);

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshCacheSummary();
        void pollDownloads(false);
      }
    });

    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [pollDownloads, refreshCacheSummary]);

  async function handleDownloadOrInstall(apk: ApkItem) {
    if (activeDownloads[apk.id]) return;

    if (downloadedFiles.has(apk.filename)) {
      await launchInstallerWithFallback(() => installLocalApk(apk.filename));
      return;
    }

    try {
      const downloadId = await enqueueBackgroundApkDownload(connection, apk);
      const nextMap = { ...activeMapRef.current, [apk.id]: downloadId };
      activeMapRef.current = nextMap;
      await saveActiveDownloads(nextMap);
      setActiveDownloads((prev) => ({
        ...prev,
        [apk.id]: { downloadId, fraction: 0, status: 'pending' },
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not start download.';
      Alert.alert('Download Error', message);
    }
  }

  async function handleCancelDownload(apkId: string) {
    const entry = activeDownloads[apkId];
    const downloadId = entry?.downloadId ?? activeMapRef.current[apkId];
    if (!downloadId) return;

    const nextMap = { ...activeMapRef.current };
    delete nextMap[apkId];
    activeMapRef.current = nextMap;
    await saveActiveDownloads(nextMap);

    setActiveDownloads((prev) => {
      const copy = { ...prev };
      delete copy[apkId];
      return copy;
    });

    try {
      await cancelBackgroundDownload(downloadId);
    } finally {
      await refreshCacheSummary();
    }
  }

  async function handleDeletePhoneOnly(apk: ApkItem) {
    setDeleting(true);
    setError(null);
    try {
      await deleteLocalApkOnly(apk.filename);
      await refreshCacheSummary();
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete local APK.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleDeleteBoth(apk: ApkItem) {
    setDeleting(true);
    setError(null);
    try {
      await deleteApkFromServerAndPhone(connection, apk.id, apk.filename);
      setDeleteTarget(null);
      await loadProjects(search, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete APK.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleClearAllCache() {
    if (Object.keys(activeDownloads).length > 0) return;
    await clearAllLocalApks();
    await refreshCacheSummary();
  }

  function confirmDisconnect() {
    Alert.alert('Disconnect Server', 'Remove saved server connection?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect', style: 'destructive', onPress: onDisconnect },
    ]);
  }

  const hasActiveDownloads = Object.keys(activeDownloads).length > 0;
  const targetIsDownloaded = deleteTarget ? downloadedFiles.has(deleteTarget.filename) : false;

  return (
    <View style={styles.container}>
      <View style={styles.topbar}>
        <View style={{ flex: 1 }}>
          <Text style={styles.brand}>APK Dist</Text>
          <Text style={styles.serverUrl} numberOfLines={1}>
            {connection.serverUrl}
          </Text>
        </View>
        <Pressable style={styles.smallBtn} onPress={onRescan}>
          <Text style={styles.smallBtnText}>Scan QR</Text>
        </Pressable>
        <Pressable style={styles.smallBtnDanger} onPress={confirmDisconnect}>
          <Text style={styles.smallBtnDangerText}>Reset</Text>
        </Pressable>
      </View>

      <View style={styles.searchBar}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search project or APK…"
          placeholderTextColor="#64748b"
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => void loadProjects(search)}
          returnKeyType="search"
        />
        <Pressable style={styles.searchBtn} onPress={() => void loadProjects(search)}>
          <Text style={styles.searchBtnText}>Search</Text>
        </Pressable>
      </View>

      {cachedBytes > 0 && (
        <View style={styles.cacheBanner}>
          <Text style={styles.cacheText}>
            Downloaded on phone: {formatBytes(cachedBytes)}
          </Text>
          <Pressable
            style={styles.clearCacheBtn}
            disabled={hasActiveDownloads}
            onPress={() => void handleClearAllCache()}
          >
            <Text style={styles.clearCacheBtnText}>Clear Phone Cache</Text>
          </Pressable>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadProjects(search, true)}
            tintColor="#10b981"
          />
        }
      >
        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {loading && projects.length === 0 ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#10b981" />
            <Text style={styles.mutedText}>Loading builds…</Text>
          </View>
        ) : projects.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No APKs Found</Text>
            <Text style={styles.mutedText}>
              Run npx rn-apk-publish in a React Native project to upload your first build.
            </Text>
          </View>
        ) : (
          projects.map((project) => {
            const isCollapsed = Boolean(collapsed[project.projectName]);
            return (
              <View key={project.projectName} style={styles.projectCard}>
                <Pressable
                  style={styles.projectHeader}
                  onPress={() =>
                    setCollapsed((prev) => ({
                      ...prev,
                      [project.projectName]: !prev[project.projectName],
                    }))
                  }
                >
                  <View style={styles.projectHeaderLeft}>
                    <Text style={styles.chevron}>{isCollapsed ? '▸' : '▾'}</Text>
                    <Text style={styles.projectName}>{project.projectName}</Text>
                  </View>
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>
                      {project.totalBuilds} {project.totalBuilds === 1 ? 'APK' : 'APKs'}
                    </Text>
                  </View>
                </Pressable>

                {!isCollapsed &&
                  project.apks.map((apk) => {
                    const dl = activeDownloads[apk.id];
                    const isDownloading = Boolean(dl);
                    const isDownloaded = downloadedFiles.has(apk.filename);
                    const pct = dl ? Math.round(dl.fraction * 100) : 0;

                    return (
                      <View key={apk.id} style={styles.apkRow}>
                        <View style={styles.apkHeaderRow}>
                          <Text style={[styles.apkFilename, { flex: 1 }]}>{apk.filename}</Text>
                          {isDownloaded && (
                            <View style={styles.downloadedBadge}>
                              <Text style={styles.downloadedBadgeText}>On Phone</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.apkMeta}>
                          {apk.version ? `v${apk.version} · ` : ''}
                          {formatBytes(apk.fileSize)} · {formatDate(apk.createdAt)}
                        </Text>
                        {apk.notes ? <Text style={styles.apkNotes}>{apk.notes}</Text> : null}

                        <View style={styles.apkActionsRow}>
                          <Pressable
                            style={[styles.installBtn, isDownloading && styles.installBtnActive]}
                            disabled={isDownloading}
                            onPress={() => void handleDownloadOrInstall(apk)}
                          >
                            <Text style={styles.installBtnText}>
                              {isDownloading
                                ? dl?.status === 'pending'
                                  ? 'Starting download…'
                                  : `Downloading ${pct}%…`
                                : isDownloaded
                                  ? 'Install'
                                  : 'Download & Install'}
                            </Text>
                          </Pressable>

                          {isDownloading ? (
                            <Pressable
                              style={styles.cancelBtn}
                              onPress={() => void handleCancelDownload(apk.id)}
                            >
                              <Text style={styles.cancelBtnText}>Cancel</Text>
                            </Pressable>
                          ) : (
                            <Pressable
                              style={styles.deleteBtn}
                              onPress={() => setDeleteTarget(apk)}
                            >
                              <Text style={styles.deleteBtnText}>Delete</Text>
                            </Pressable>
                          )}
                        </View>

                        {isDownloading && (
                          <>
                            <View style={styles.progressTrack}>
                              <View style={[styles.progressFill, { width: `${pct}%` }]} />
                            </View>
                            <Text style={styles.backgroundHint}>
                              Downloading via Android DownloadManager — safe to minimize or close app.
                            </Text>
                          </>
                        )}
                      </View>
                    );
                  })}
              </View>
            );
          })
        )}
      </ScrollView>

      <Modal
        visible={Boolean(deleteTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Delete APK</Text>
            <Text style={styles.modalFilename}>{deleteTarget?.filename}</Text>
            <Text style={styles.modalDesc}>
              Choose whether to remove this APK only from your phone storage or delete it from
              both your phone and the server.
            </Text>

            <View style={styles.modalActions}>
              <Pressable
                style={[
                  styles.modalOptionBtn,
                  (!targetIsDownloaded || deleting) && styles.btnDisabled,
                ]}
                disabled={!targetIsDownloaded || deleting}
                onPress={() => deleteTarget && void handleDeletePhoneOnly(deleteTarget)}
              >
                <Text style={styles.modalOptionTitle}>Delete from Phone Only</Text>
                <Text style={styles.modalOptionSub}>
                  {targetIsDownloaded
                    ? 'Frees device storage; keeps build on the server'
                    : 'Not currently downloaded on this phone'}
                </Text>
              </Pressable>

              <Pressable
                style={[styles.modalDangerBtn, deleting && styles.btnDisabled]}
                disabled={deleting}
                onPress={() => deleteTarget && void handleDeleteBoth(deleteTarget)}
              >
                <Text style={styles.modalDangerTitle}>
                  {deleting ? 'Deleting…' : 'Remove from Phone & Server'}
                </Text>
                <Text style={styles.modalDangerSub}>
                  Permanently deletes this APK from the server and device
                </Text>
              </Pressable>

              <Pressable
                style={styles.modalCancelBtn}
                disabled={deleting}
                onPress={() => setDeleteTarget(null)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0b1120',
  },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 48,
    paddingBottom: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#1e293b',
    backgroundColor: '#111827',
  },
  brand: {
    fontSize: 20,
    fontWeight: '700',
    color: '#f8fafc',
  },
  serverUrl: {
    fontSize: 12,
    color: '#94a3b8',
  },
  smallBtn: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 8,
  },
  smallBtnText: {
    color: '#e2e8f0',
    fontSize: 12,
    fontWeight: '600',
  },
  smallBtnDanger: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 8,
  },
  smallBtnDangerText: {
    color: '#fca5a5',
    fontSize: 12,
    fontWeight: '600',
  },
  searchBar: {
    flexDirection: 'row',
    gap: 8,
    padding: 14,
    paddingBottom: 6,
  },
  searchInput: {
    flex: 1,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#263244',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#f8fafc',
    fontSize: 14,
  },
  searchBtn: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  searchBtnText: {
    color: '#f8fafc',
    fontWeight: '600',
    fontSize: 13,
  },
  cacheBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 14,
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#263244',
    borderRadius: 10,
  },
  cacheText: {
    color: '#94a3b8',
    fontSize: 12,
  },
  clearCacheBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
  },
  clearCacheBtnText: {
    color: '#e2e8f0',
    fontSize: 12,
    fontWeight: '600',
  },
  listContent: {
    padding: 14,
    paddingBottom: 36,
    gap: 14,
  },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    color: '#fecaca',
    fontSize: 13,
  },
  centerBox: {
    paddingTop: 60,
    alignItems: 'center',
    gap: 12,
  },
  emptyBox: {
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#263244',
    borderStyle: 'dashed',
    borderRadius: 14,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '700',
  },
  mutedText: {
    color: '#94a3b8',
    fontSize: 13,
    textAlign: 'center',
  },
  projectCard: {
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#263244',
    borderRadius: 14,
    overflow: 'hidden',
  },
  projectHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 13,
    backgroundColor: '#172033',
  },
  projectHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  chevron: {
    color: '#94a3b8',
    fontSize: 15,
  },
  projectName: {
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: '700',
    fontFamily: 'monospace',
  },
  badge: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  badgeText: {
    color: '#34d399',
    fontSize: 12,
    fontWeight: '600',
  },
  apkRow: {
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    gap: 6,
  },
  apkHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  apkFilename: {
    color: '#f1f5f9',
    fontSize: 14,
    fontWeight: '600',
  },
  downloadedBadge: {
    backgroundColor: 'rgba(99, 102, 241, 0.2)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  downloadedBadgeText: {
    color: '#a5b4fc',
    fontSize: 11,
    fontWeight: '600',
  },
  apkMeta: {
    color: '#94a3b8',
    fontSize: 12,
  },
  apkNotes: {
    color: '#cbd5e1',
    fontSize: 12,
    marginTop: 2,
  },
  apkActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  installBtn: {
    flex: 1,
    backgroundColor: '#10b981',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  installBtnActive: {
    backgroundColor: '#059669',
  },
  btnDisabled: {
    opacity: 0.45,
  },
  installBtnText: {
    color: '#022c22',
    fontSize: 14,
    fontWeight: '700',
  },
  cancelBtn: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.45)',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#fcd34d',
    fontSize: 13,
    fontWeight: '700',
  },
  deleteBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  deleteBtnText: {
    color: '#fca5a5',
    fontSize: 13,
    fontWeight: '700',
  },
  progressTrack: {
    height: 5,
    backgroundColor: '#1e293b',
    borderRadius: 999,
    overflow: 'hidden',
    marginTop: 4,
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#34d399',
  },
  backgroundHint: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.8)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#263244',
    borderRadius: 18,
    padding: 20,
  },
  modalTitle: {
    color: '#f8fafc',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 4,
  },
  modalFilename: {
    color: '#34d399',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 10,
  },
  modalDesc: {
    color: '#94a3b8',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 16,
  },
  modalActions: {
    gap: 10,
  },
  modalOptionBtn: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 12,
    padding: 14,
  },
  modalOptionTitle: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  modalOptionSub: {
    color: '#94a3b8',
    fontSize: 12,
  },
  modalDangerBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    borderRadius: 12,
    padding: 14,
  },
  modalDangerTitle: {
    color: '#fca5a5',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  modalDangerSub: {
    color: '#fecaca',
    fontSize: 12,
  },
  modalCancelBtn: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#263244',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  modalCancelText: {
    color: '#cbd5e1',
    fontSize: 14,
    fontWeight: '600',
  },
});
