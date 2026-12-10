import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  type ActiveDownloadHandle,
  type ApkItem,
  clearCachedApks,
  deleteServerApk,
  DownloadCancelledError,
  fetchProjects,
  getCachedApksSizeBytes,
  openUnknownSourcesSettings,
  type ProjectGroup,
  startApkDownloadAndInstall,
} from '../api';
import type { ServerConnection } from '../storage';

interface Props {
  connection: ServerConnection;
  onRescan: () => void;
  onDisconnect: () => void;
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
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cachedBytes, setCachedBytes] = useState(0);

  const activeDownloadRef = useRef<ActiveDownloadHandle | null>(null);

  const refreshCacheSize = useCallback(() => {
    setCachedBytes(getCachedApksSizeBytes());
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
        refreshCacheSize();
      }
    },
    [connection, refreshCacheSize]
  );

  useEffect(() => {
    void loadProjects();
    return () => {
      activeDownloadRef.current?.cancel();
    };
  }, [loadProjects]);

  async function handleInstall(apk: ApkItem) {
    if (downloadingId || deletingId) return;
    setDownloadingId(apk.id);
    setDownloadProgress(0);

    const handle = startApkDownloadAndInstall(connection, apk, (fraction) => {
      setDownloadProgress(fraction);
    });
    activeDownloadRef.current = handle;

    try {
      await handle.promise;
    } catch (err) {
      if (err instanceof DownloadCancelledError) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Download or install failed.';
      Alert.alert('Install APK', message, [
        { text: 'OK', style: 'cancel' },
        {
          text: 'Allow Unknown Apps',
          onPress: () => {
            void openUnknownSourcesSettings();
          },
        },
      ]);
    } finally {
      if (activeDownloadRef.current === handle) {
        activeDownloadRef.current = null;
      }
      setDownloadingId(null);
      setDownloadProgress(0);
      refreshCacheSize();
    }
  }

  function handleCancelDownload() {
    activeDownloadRef.current?.cancel();
    activeDownloadRef.current = null;
    setDownloadingId(null);
    setDownloadProgress(0);
    refreshCacheSize();
  }

  function confirmDeleteApk(apk: ApkItem) {
    if (downloadingId || deletingId) return;
    Alert.alert(
      'Delete APK',
      `Delete "${apk.filename}" from the server and remove any downloaded copy on this phone?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setDeletingId(apk.id);
              setError(null);
              try {
                await deleteServerApk(connection, apk.id, apk.filename);
                await loadProjects(search, true);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to delete APK');
              } finally {
                setDeletingId(null);
                refreshCacheSize();
              }
            })();
          },
        },
      ]
    );
  }

  function handleClearCache() {
    if (downloadingId) return;
    clearCachedApks();
    refreshCacheSize();
  }

  function confirmDisconnect() {
    Alert.alert('Disconnect Server', 'Remove saved server connection and scan a new QR code?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: () => {
          activeDownloadRef.current?.cancel();
          onDisconnect();
        },
      },
    ]);
  }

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
            Downloaded cache: {formatBytes(cachedBytes)}
          </Text>
          <Pressable
            style={styles.clearCacheBtn}
            disabled={Boolean(downloadingId)}
            onPress={handleClearCache}
          >
            <Text style={styles.clearCacheBtnText}>Clear Cache</Text>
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
                    const isDownloading = downloadingId === apk.id;
                    const isDeleting = deletingId === apk.id;
                    const pct = Math.round(downloadProgress * 100);
                    return (
                      <View key={apk.id} style={styles.apkRow}>
                        <Text style={styles.apkFilename}>{apk.filename}</Text>
                        <Text style={styles.apkMeta}>
                          {apk.version ? `v${apk.version} · ` : ''}
                          {formatBytes(apk.fileSize)} · {formatDate(apk.createdAt)}
                        </Text>
                        {apk.notes ? <Text style={styles.apkNotes}>{apk.notes}</Text> : null}

                        <View style={styles.apkActionsRow}>
                          <Pressable
                            style={[
                              styles.installBtn,
                              isDownloading && styles.installBtnActive,
                              (Boolean(downloadingId) || Boolean(deletingId)) &&
                                !isDownloading &&
                                styles.btnDisabled,
                            ]}
                            disabled={Boolean(downloadingId) || Boolean(deletingId)}
                            onPress={() => void handleInstall(apk)}
                          >
                            <Text style={styles.installBtnText}>
                              {isDownloading
                                ? `Downloading ${pct}%…`
                                : isDeleting
                                  ? 'Deleting…'
                                  : 'Download & Install'}
                            </Text>
                          </Pressable>

                          {isDownloading ? (
                            <Pressable style={styles.cancelBtn} onPress={handleCancelDownload}>
                              <Text style={styles.cancelBtnText}>Cancel</Text>
                            </Pressable>
                          ) : (
                            <Pressable
                              style={[
                                styles.deleteBtn,
                                (Boolean(downloadingId) || Boolean(deletingId)) &&
                                  styles.btnDisabled,
                              ]}
                              disabled={Boolean(downloadingId) || Boolean(deletingId)}
                              onPress={() => confirmDeleteApk(apk)}
                            >
                              <Text style={styles.deleteBtnText}>Delete</Text>
                            </Pressable>
                          )}
                        </View>

                        {isDownloading && (
                          <View style={styles.progressTrack}>
                            <View style={[styles.progressFill, { width: `${pct}%` }]} />
                          </View>
                        )}
                      </View>
                    );
                  })}
              </View>
            );
          })
        )}
      </ScrollView>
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
  apkFilename: {
    color: '#f1f5f9',
    fontSize: 14,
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
    opacity: 0.5,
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
});
