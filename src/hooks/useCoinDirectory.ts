import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildCoinDirectoryFromSources,
  CoinDirectoryItem,
  searchCoinDirectory,
} from '../engine/coinDirectory';
import { ScannerRow } from '../engine/types';
import { fetchJsonSafe } from '../utils/api';

interface CoinDirectoryApiResponse {
  totalTickers: number;
  coins: CoinDirectoryItem[];
  source?: string;
  fetchedAt?: number;
}

let sharedLiveCoins: CoinDirectoryItem[] = [];
let sharedTotalTickers = 0;
let sharedFetchedAt = 0;
let inflightDirectoryPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // Ignore closed subscriber
    }
  }
}

async function ensureSharedDirectoryLoaded(force = false): Promise<void> {
  const now = Date.now();
  if (!force && sharedLiveCoins.length > 0 && now - sharedFetchedAt < 90_000) {
    return;
  }
  if (inflightDirectoryPromise) {
    return inflightDirectoryPromise;
  }
  inflightDirectoryPromise = fetchJsonSafe<CoinDirectoryApiResponse>(
    '/api/market/coins?limit=250',
    undefined,
    'Không thể tải danh mục coin'
  )
    .then((res) => {
      if (Array.isArray(res?.coins) && res.coins.length > 0) {
        sharedLiveCoins = res.coins;
        sharedTotalTickers = res.totalTickers || res.coins.length;
        sharedFetchedAt = Date.now();
        notifyListeners();
      }
    })
    .catch(() => {
      // Keep existing scannerRows + POPULAR_COIN_METADATA gracefully
    })
    .finally(() => {
      inflightDirectoryPromise = null;
    });

  return inflightDirectoryPromise;
}

export function useCoinDirectory(params?: {
  scannerRows?: ScannerRow[];
  priceMap?: Record<string, number>;
}) {
  const [, setVersion] = useState(0);
  const [remoteMatches, setRemoteMatches] = useState<CoinDirectoryItem[]>([]);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    listeners.add(bump);
    void ensureSharedDirectoryLoaded(false);
    return () => {
      listeners.delete(bump);
    };
  }, []);

  const directory = useMemo(
    () =>
      buildCoinDirectoryFromSources({
        scannerRows: params?.scannerRows,
        liveCoins: remoteMatches.length > 0 ? [...sharedLiveCoins, ...remoteMatches] : sharedLiveCoins,
        priceMap: params?.priceMap,
        includeUnlistedPopular: true,
      }),
    [params?.scannerRows, params?.priceMap, remoteMatches]
  );

  const searchRemoteQuery = useCallback(async (query: string): Promise<CoinDirectoryItem[]> => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return [];
    try {
      const res = await fetchJsonSafe<CoinDirectoryApiResponse>(
        `/api/market/coins?q=${encodeURIComponent(trimmed)}&limit=80&includeJunk=1`,
        undefined,
        'Lỗi tìm kiếm coin'
      );
      if (Array.isArray(res?.coins) && res.coins.length > 0) {
        setRemoteMatches((prev) => {
          const map = new Map<string, CoinDirectoryItem>();
          for (const item of prev) map.set(item.symbol, item);
          for (const item of res.coins) map.set(item.symbol, item);
          return Array.from(map.values()).slice(-180);
        });
        return res.coins;
      }
    } catch {
      // Graceful local fallback
    }
    return [];
  }, []);

  const searchCoins = useCallback(
    (query: string, limit = 60) => searchCoinDirectory(directory, query, { limit }),
    [directory]
  );

  return {
    directory,
    totalMarketTickers: sharedTotalTickers || directory.length,
    searchCoins,
    searchRemoteQuery,
    refreshDirectory: () => ensureSharedDirectoryLoaded(true),
  };
}
