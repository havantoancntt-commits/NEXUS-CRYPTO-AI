import { getCacheKeyForUrl } from './syncCore';

export const SYNC_SCHEMA_VERSION = 2;
const DB_NAME = 'nexus-crypto-sync-v1';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';

export interface StoredSyncSnapshot<T = unknown> {
  key: string;
  data: T;
  etag?: string | null;
  savedAt: number;
  sourceMode: string;
  schemaVersion: number;
}

const ETAG_STORAGE_KEY = 'nexus_etag_mirror_v1';
const IDB_OPEN_TIMEOUT_MS = 900;
const IDB_TX_TIMEOUT_MS = 650;

const memoryFallbackStore = new Map<string, StoredSyncSnapshot>();
let dbInstance: IDBDatabase | null = null;
let dbOpenPromise: Promise<IDBDatabase | null> | null = null;

function readEtagMirror(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(ETAG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeEtagMirror(key: string, etag: string | null | undefined): void {
  if (!etag || typeof window === 'undefined' || !window.localStorage) return;
  try {
    const current = readEtagMirror();
    current[key] = etag;
    const keys = Object.keys(current);
    if (keys.length > 40) {
      for (const oldKey of keys.slice(0, keys.length - 40)) {
        delete current[oldKey];
      }
    }
    window.localStorage.setItem(ETAG_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota or private-mode restriction
  }
}

function openSyncDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }
  if (dbOpenPromise) {
    return dbOpenPromise;
  }

  dbOpenPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!db) {
        // Clear pending promise so future calls can recover if WebAPK IDB unlocks later
        dbOpenPromise = null;
      }
      resolve(db);
    };

    const timer = setTimeout(() => {
      finish(null);
    }, IDB_OPEN_TIMEOUT_MS);

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        } catch {
          // Ignore upgrade schema race
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          try {
            db.close();
          } catch {
            // Ignore
          }
          return;
        }
        dbInstance = db;
        db.onclose = () => {
          dbInstance = null;
          dbOpenPromise = null;
        };
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // Ignore
          }
          dbInstance = null;
          dbOpenPromise = null;
        };
        finish(db);
      };
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });

  return dbOpenPromise;
}

export async function readSyncSnapshot<T>(
  rawKey: string,
  maxAgeMs = 12 * 3_600_000
): Promise<StoredSyncSnapshot<T> | null> {
  const key = getCacheKeyForUrl(rawKey);
  const now = Date.now();

  const mem = memoryFallbackStore.get(key) as StoredSyncSnapshot<T> | undefined;
  if (mem && mem.schemaVersion === SYNC_SCHEMA_VERSION && now - mem.savedAt <= maxAgeMs) {
    return mem;
  }

  const db = await openSyncDatabase();
  if (!db) return null;

  return new Promise((resolve) => {
    let settled = false;
    const done = (val: StoredSyncSnapshot<T> | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done(null), IDB_TX_TIMEOUT_MS);

    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as StoredSyncSnapshot<T> | undefined;
        if (
          !rec ||
          rec.schemaVersion !== SYNC_SCHEMA_VERSION ||
          typeof rec.savedAt !== 'number' ||
          now - rec.savedAt > maxAgeMs
        ) {
          done(null);
          return;
        }
        memoryFallbackStore.set(key, rec);
        done(rec);
      };
      req.onerror = () => done(null);
      tx.onabort = () => done(null);
    } catch {
      dbInstance = null;
      dbOpenPromise = null;
      done(null);
    }
  });
}

export async function writeSyncSnapshot<T>(
  rawKey: string,
  data: T,
  meta?: { etag?: string | null; sourceMode?: string }
): Promise<void> {
  const key = getCacheKeyForUrl(rawKey);
  const record: StoredSyncSnapshot<T> = {
    key,
    data,
    etag: meta?.etag ?? null,
    savedAt: Date.now(),
    sourceMode: meta?.sourceMode ?? 'BACKEND_REST',
    schemaVersion: SYNC_SCHEMA_VERSION,
  };
  memoryFallbackStore.set(key, record);
  writeEtagMirror(key, meta?.etag);

  const db = await openSyncDatabase();
  if (!db) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, IDB_TX_TIMEOUT_MS);

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record);
      req.onsuccess = done;
      req.onerror = done;
      tx.onabort = done;
    } catch {
      dbInstance = null;
      dbOpenPromise = null;
      done();
    }
  });
}

export function clearStoredEtag(rawKey: string): void {
  const key = getCacheKeyForUrl(rawKey);
  const mem = memoryFallbackStore.get(key);
  if (mem) {
    mem.etag = null;
  }
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const current = readEtagMirror();
    if (key in current) {
      delete current[key];
      window.localStorage.setItem(ETAG_STORAGE_KEY, JSON.stringify(current));
    }
  } catch {
    // Ignore storage quota or private-mode restriction
  }
}

export async function getStoredEtag(rawKey: string): Promise<string | null> {
  const key = getCacheKeyForUrl(rawKey);
  const snap = await readSyncSnapshot(rawKey, 24 * 3_600_000);
  if (!snap) {
    // Never send If-None-Match when we do not actually have a valid cached payload (prevents body-less HTTP 304 errors)
    clearStoredEtag(rawKey);
    return null;
  }
  if (snap.etag) return snap.etag;

  const mirror = readEtagMirror();
  return mirror[key] ?? null;
}

export type CrossTabSyncMessage =
  | {
      type: 'SNAPSHOT_UPDATED';
      key: string;
      data: unknown;
      savedAt: number;
      sourceMode: string;
      senderId: string;
    }
  | {
      type: 'LIVE_TICKS';
      ticks: Record<string, { price: number; priceChange24hPct: number; volumeQuote: number }>;
      senderId: string;
      ts: number;
    };

const TAB_SENDER_ID = `tab-${Math.random().toString(36).slice(2, 10)}`;
let channelInstance: BroadcastChannel | null = null;
const crossTabListeners = new Set<(msg: CrossTabSyncMessage) => void>();

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof BroadcastChannel === 'undefined'
  ) {
    return null;
  }
  if (!channelInstance) {
    try {
      channelInstance = new BroadcastChannel('nexus-crypto-sync-v1');
      (channelInstance as unknown as { unref?: () => void }).unref?.();
      channelInstance.onmessage = (event: MessageEvent<CrossTabSyncMessage>) => {
        const msg = event.data;
        if (!msg || msg.senderId === TAB_SENDER_ID) return;
        if (msg.type === 'SNAPSHOT_UPDATED') {
          memoryFallbackStore.set(getCacheKeyForUrl(msg.key), {
            key: getCacheKeyForUrl(msg.key),
            data: msg.data,
            savedAt: msg.savedAt,
            sourceMode: msg.sourceMode,
            schemaVersion: SYNC_SCHEMA_VERSION,
          });
        }
        for (const cb of crossTabListeners) {
          try {
            cb(msg);
          } catch {
            // Ignore closed listener
          }
        }
      };
    } catch {
      return null;
    }
  }
  return channelInstance;
}

export function broadcastSnapshotUpdated(key: string, data: unknown, sourceMode: string): void {
  const ch = ensureBroadcastChannel();
  if (!ch) return;
  try {
    const msg: CrossTabSyncMessage = {
      type: 'SNAPSHOT_UPDATED',
      key: getCacheKeyForUrl(key),
      data,
      savedAt: Date.now(),
      sourceMode,
      senderId: TAB_SENDER_ID,
    };
    ch.postMessage(msg);
  } catch {
    // Ignore serialization/postMessage limits on oversized payloads
  }
}

export function broadcastLiveTicks(
  ticks: Record<string, { price: number; priceChange24hPct: number; volumeQuote: number }>
): void {
  const ch = ensureBroadcastChannel();
  if (!ch) return;
  try {
    const msg: CrossTabSyncMessage = {
      type: 'LIVE_TICKS',
      ticks,
      senderId: TAB_SENDER_ID,
      ts: Date.now(),
    };
    ch.postMessage(msg);
  } catch {
    // Ignore
  }
}

export function subscribeCrossTabSync(cb: (msg: CrossTabSyncMessage) => void): () => void {
  ensureBroadcastChannel();
  crossTabListeners.add(cb);
  return () => {
    crossTabListeners.delete(cb);
  };
}
