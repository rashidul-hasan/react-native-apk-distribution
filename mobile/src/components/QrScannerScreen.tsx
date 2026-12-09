import { CameraView, useCameraPermissions } from 'expo-camera';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { parseQrPayload, verifyConnection } from '../api';
import { type ServerConnection } from '../storage';

interface Props {
  onConnected: (conn: ServerConnection) => Promise<void>;
  onCancel?: () => void;
}

export function QrScannerScreen({ onConnected, onCancel }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanningPaused, setScanningPaused] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState('');
  const [tokenInput, setTokenInput] = useState('');

  async function connectAndSave(conn: ServerConnection) {
    setVerifying(true);
    setError(null);
    try {
      await verifyConnection(conn);
      await onConnected(conn);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect to server.');
      setScanningPaused(false);
    } finally {
      setVerifying(false);
    }
  }

  function handleBarcodeScanned({ data }: { data: string }) {
    if (scanningPaused || verifying) return;
    setScanningPaused(true);

    const parsed = parseQrPayload(data);
    if (!parsed) {
      setError('Invalid QR code. Scan the QR code shown in your APK Distribution Server UI.');
      setTimeout(() => setScanningPaused(false), 1800);
      return;
    }

    void connectAndSave(parsed);
  }

  function handleManualSubmit() {
    const cleanUrl = serverUrlInput.trim().replace(/\/+$/, '');
    const cleanToken = tokenInput.trim();
    if (!/^https?:\/\/.+/.test(cleanUrl)) {
      setError('Server URL must start with http:// or https://');
      return;
    }
    if (!cleanToken) {
      setError('Access token is required.');
      return;
    }
    void connectAndSave({ serverUrl: cleanUrl, token: cleanToken });
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.header}>
          <Text style={styles.title}>Connect to Server</Text>
          <Text style={styles.subtitle}>
            Scan the QR code from your APK Distribution Server Web UI to pair this phone.
          </Text>
        </View>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {!manualMode ? (
          <View style={styles.scannerSection}>
            {!permission ? (
              <View style={styles.permissionBox}>
                <ActivityIndicator color="#10b981" />
                <Text style={styles.mutedText}>Checking camera permission…</Text>
              </View>
            ) : !permission.granted ? (
              <View style={styles.permissionBox}>
                <Text style={styles.permissionTitle}>Camera Permission Needed</Text>
                <Text style={styles.mutedText}>
                  Allow camera access to scan the server QR code in one tap.
                </Text>
                <Pressable style={styles.primaryBtn} onPress={() => void requestPermission()}>
                  <Text style={styles.primaryBtnText}>Grant Camera Access</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.cameraWrapper}>
                <CameraView
                  style={styles.camera}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={handleBarcodeScanned}
                />
                <View style={styles.scanOverlay} pointerEvents="none">
                  <View style={styles.scanFrame} />
                </View>
                {verifying && (
                  <View style={styles.verifyingOverlay}>
                    <ActivityIndicator size="large" color="#10b981" />
                    <Text style={styles.verifyingText}>Connecting…</Text>
                  </View>
                )}
              </View>
            )}
          </View>
        ) : (
          <View style={styles.manualCard}>
            <Text style={styles.label}>Server Base URL</Text>
            <TextInput
              style={styles.input}
              placeholder="http://192.168.1.50:4000"
              placeholderTextColor="#64748b"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              value={serverUrlInput}
              onChangeText={setServerUrlInput}
            />

            <Text style={styles.label}>Access Token</Text>
            <TextInput
              style={styles.input}
              placeholder="apkd_..."
              placeholderTextColor="#64748b"
              autoCapitalize="none"
              autoCorrect={false}
              value={tokenInput}
              onChangeText={setTokenInput}
            />

            <Pressable
              style={[styles.primaryBtn, verifying && styles.disabledBtn]}
              disabled={verifying}
              onPress={handleManualSubmit}
            >
              <Text style={styles.primaryBtnText}>
                {verifying ? 'Connecting…' : 'Connect'}
              </Text>
            </Pressable>
          </View>
        )}

        <View style={styles.footerActions}>
          <Pressable style={styles.secondaryBtn} onPress={() => setManualMode((v) => !v)}>
            <Text style={styles.secondaryBtnText}>
              {manualMode ? 'Use QR Scanner Instead' : 'Enter URL & Token Manually'}
            </Text>
          </Pressable>

          {onCancel && (
            <Pressable style={styles.secondaryBtn} onPress={onCancel}>
              <Text style={styles.secondaryBtnText}>Cancel</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0b1120',
  },
  scrollContent: {
    padding: 20,
    paddingTop: 48,
    paddingBottom: 40,
  },
  header: {
    marginBottom: 20,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: '#f8fafc',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 14,
    color: '#94a3b8',
    lineHeight: 20,
  },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.45)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    color: '#fecaca',
    fontSize: 14,
  },
  scannerSection: {
    marginBottom: 20,
  },
  permissionBox: {
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#263244',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  permissionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#f8fafc',
  },
  mutedText: {
    color: '#94a3b8',
    fontSize: 14,
    textAlign: 'center',
  },
  cameraWrapper: {
    height: 360,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#263244',
    backgroundColor: '#020617',
  },
  camera: {
    flex: 1,
  },
  scanOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanFrame: {
    width: 220,
    height: 220,
    borderRadius: 20,
    borderWidth: 3,
    borderColor: '#10b981',
    backgroundColor: 'transparent',
  },
  verifyingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  verifyingText: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '600',
  },
  manualCard: {
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#263244',
    borderRadius: 16,
    padding: 18,
    marginBottom: 20,
    gap: 10,
  },
  label: {
    color: '#cbd5e1',
    fontSize: 13,
    fontWeight: '600',
  },
  input: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#f8fafc',
    fontSize: 15,
    marginBottom: 6,
  },
  primaryBtn: {
    backgroundColor: '#10b981',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
    marginTop: 6,
  },
  disabledBtn: {
    opacity: 0.6,
  },
  primaryBtnText: {
    color: '#022c22',
    fontSize: 15,
    fontWeight: '700',
  },
  footerActions: {
    gap: 10,
  },
  secondaryBtn: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: '#e2e8f0',
    fontSize: 14,
    fontWeight: '600',
  },
});
