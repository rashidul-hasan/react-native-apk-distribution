import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { ProjectsScreen } from './src/components/ProjectsScreen';
import { QrScannerScreen } from './src/components/QrScannerScreen';
import {
  clearConnection,
  loadConnection,
  saveConnection,
  type ServerConnection,
} from './src/storage';

export default function App() {
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] = useState<ServerConnection | null>(null);
  const [showScanner, setShowScanner] = useState(false);

  useEffect(() => {
    loadConnection()
      .then((saved) => {
        setConnection(saved);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  async function handleConnected(conn: ServerConnection) {
    const saved = await saveConnection(conn);
    setConnection(saved);
    setShowScanner(false);
  }

  async function handleDisconnect() {
    await clearConnection();
    setConnection(null);
    setShowScanner(false);
  }

  if (loading) {
    return (
      <View style={styles.splash}>
        <StatusBar style="light" />
        <ActivityIndicator size="large" color="#10b981" />
      </View>
    );
  }

  if (!connection || showScanner) {
    return (
      <>
        <StatusBar style="light" />
        <QrScannerScreen
          onConnected={handleConnected}
          onCancel={connection ? () => setShowScanner(false) : undefined}
        />
      </>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <ProjectsScreen
        connection={connection}
        onRescan={() => setShowScanner(true)}
        onDisconnect={() => {
          void handleDisconnect();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: '#0b1120',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
