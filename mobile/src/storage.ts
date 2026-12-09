import AsyncStorage from '@react-native-async-storage/async-storage';

export interface ServerConnection {
  serverUrl: string;
  token: string;
}

const STORAGE_KEY = 'apk_dist_server_connection_v1';

export async function loadConnection(): Promise<ServerConnection | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ServerConnection>;
    if (
      typeof parsed.serverUrl === 'string' &&
      parsed.serverUrl.trim() &&
      typeof parsed.token === 'string' &&
      parsed.token.trim()
    ) {
      return {
        serverUrl: parsed.serverUrl.trim().replace(/\/+$/, ''),
        token: parsed.token.trim(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveConnection(conn: ServerConnection): Promise<ServerConnection> {
  const normalized: ServerConnection = {
    serverUrl: conn.serverUrl.trim().replace(/\/+$/, ''),
    token: conn.token.trim(),
  };
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export async function clearConnection(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEY);
}
