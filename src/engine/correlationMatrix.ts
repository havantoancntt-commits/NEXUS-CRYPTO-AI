import {
  CorrelationClusterGroup,
  CorrelationMatrixAsset,
  CorrelationMatrixCell,
  CorrelationMatrixSummary,
  CorrelationRegime,
  CorrelationWindow,
  MarketTicker,
  OHLCV,
  ScannerRow,
} from './types';

export function classifyCorrelationRegime(r: number): CorrelationRegime {
  if (!Number.isFinite(r)) return 'TRUNG TÍNH';
  if (r >= 0.72) return 'ĐỒNG PHA RẤT MẠNH';
  if (r >= 0.4) return 'ĐỒNG PHA';
  if (r > -0.25) return 'TRUNG TÍNH';
  if (r > -0.6) return 'PHÂN KỲ';
  return 'NGHỊCH PHA';
}

export function getCorrelationCellColor(
  r: number,
  isDiagonal = false
): { fill: string; text: string; border: string } {
  if (isDiagonal) {
    return {
      fill: '#164E63', // cyan-900 subtle anchor
      text: '#E0F2FE',
      border: '#0891B2',
    };
  }
  if (r >= 0.8) {
    return { fill: '#065F46', text: '#ECFDF5', border: '#10B981' };
  }
  if (r >= 0.6) {
    return { fill: '#0F766E', text: '#CCFBF1', border: '#14B8A6' };
  }
  if (r >= 0.35) {
    return { fill: '#0369A1', text: '#E0F2FE', border: '#38BDF8' };
  }
  if (r >= 0.1) {
    return { fill: '#1E293B', text: '#CBD5E1', border: '#334155' };
  }
  if (r > -0.2) {
    return { fill: '#0F172A', text: '#94A3B8', border: '#1E293B' };
  }
  if (r > -0.5) {
    return { fill: '#78350F', text: '#FEF3C7', border: '#F59E0B' };
  }
  return { fill: '#881337', text: '#FFE4E6', border: '#F43F5E' };
}

function buildLogReturnMap(candles: OHLCV[]): Map<number, number> {
  const sorted = [...candles]
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time - b.time);

  const map = new Map<number, number>();
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    // Bucket to nearest 5 minutes so minor millisecond/exchange skew aligns cleanly
    const bucket = Math.round(curr.time / 300_000) * 300_000;
    const lr = Math.log(curr.close / prev.close);
    if (Number.isFinite(lr)) {
      map.set(bucket, lr);
    }
  }
  return map;
}

/**
 * Computes sample Pearson correlation on timestamp-aligned log returns between two OHLCV series.
 */
export function computePearsonCorrelationFromCandles(
  candlesA: OHLCV[],
  candlesB: OHLCV[]
): { correlation: number; samplePairs: number } {
  const mapA = buildLogReturnMap(candlesA);
  const mapB = buildLogReturnMap(candlesB);

  const xs: number[] = [];
  const ys: number[] = [];

  for (const [ts, rA] of mapA.entries()) {
    const rB = mapB.get(ts);
    if (rB !== undefined) {
      xs.push(rA);
      ys.push(rB);
    }
  }

  const n = xs.length;
  if (n < 4) {
    return { correlation: 0, samplePairs: n };
  }

  const meanX = xs.reduce((s, v) => s + v, 0) / n;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }

  const denom = Math.sqrt(varX * varY);
  if (!Number.isFinite(denom) || denom <= 1e-12) {
    return { correlation: 0, samplePairs: n };
  }

  const raw = Math.max(-1, Math.min(1, cov / denom));
  return {
    correlation: Number(raw.toFixed(2)),
    samplePairs: n,
  };
}

function detectAssetClusters(
  assets: CorrelationMatrixAsset[],
  matrix: number[][]
): CorrelationClusterGroup[] {
  const n = assets.length;
  if (n < 2) return [];

  const visited = new Set<number>();
  const clusters: CorrelationClusterGroup[] = [];
  let clusterIndex = 1;

  for (let i = 0; i < n; i++) {
    if (visited.has(i)) continue;
    const queue = [i];
    const component: number[] = [];
    visited.add(i);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      component.push(curr);
      for (let j = 0; j < n; j++) {
        if (!visited.has(j) && matrix[curr][j] >= 0.68) {
          visited.add(j);
          queue.push(j);
        }
      }
    }

    if (component.length >= 2) {
      let sum = 0;
      let count = 0;
      for (let a = 0; a < component.length; a++) {
        for (let b = a + 1; b < component.length; b++) {
          sum += matrix[component[a]][component[b]];
          count++;
        }
      }
      const avgInternal = count > 0 ? Number((sum / count).toFixed(2)) : 0.7;
      const names = component.map((idx) => assets[idx].baseAsset);
      clusters.push({
        id: `cluster-${clusterIndex}`,
        label: `Nhóm Đồng pha #${clusterIndex}`,
        tone: avgInternal >= 0.8 ? 'emerald' : 'cyan',
        assets: names,
        avgInternalCorr: avgInternal,
        summaryVi: `${names.join(', ')} biến động đồng bộ với hệ số tương quan nội nhóm TB r = ${avgInternal.toFixed(2)}.`,
      });
      clusterIndex++;
    }
  }

  // Highlight low-correlation / decoupled diversifiers
  const decoupled = assets
    .filter((a) => a.avgCorrelation < 0.45)
    .map((a) => a.baseAsset);

  if (decoupled.length > 0) {
    const avgDec = Number(
      (
        assets
          .filter((a) => a.avgCorrelation < 0.45)
          .reduce((s, a) => s + a.avgCorrelation, 0) / decoupled.length
      ).toFixed(2)
    );
    clusters.push({
      id: 'cluster-decoupled',
      label: 'Nhóm Phân kỳ / Độc lập',
      tone: 'amber',
      assets: decoupled,
      avgInternalCorr: avgDec,
      summaryVi: `${decoupled.join(', ')} ít phụ thuộc vào nhịp chung (r TB = ${avgDec.toFixed(2)}), phù hợp phân tán rủi ro.`,
    });
  }

  if (clusters.length === 0) {
    clusters.push({
      id: 'cluster-mixed',
      label: 'Phân hóa Đa chiều',
      tone: 'cyan',
      assets: assets.slice(0, 4).map((a) => a.baseAsset),
      avgInternalCorr: 0.45,
      summaryVi: 'Các tài sản đang vận động phân hóa với tương quan ở mức trung bình, chưa hình thành cụm đồng pha cao.',
    });
  }

  return clusters;
}

export function buildCorrelationMatrix(
  seriesList: Array<{ ticker: MarketTicker; candles: OHLCV[] }>,
  window: CorrelationWindow = '7d',
  source = 'Multi-Exchange Klines'
): CorrelationMatrixSummary {
  const n = seriesList.length;
  if (n === 0) {
    return {
      window,
      assets: [],
      cells: [],
      strongestPair: null,
      weakestPair: null,
      avgMarketCorrelation: 0,
      strongPairsCount: 0,
      totalOffDiagonalPairs: 0,
      clusters: [],
      generatedAt: Date.now(),
      source,
    };
  }

  const matrix: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  const sampleCounts: number[][] = Array.from({ length: n }, () => Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1;
    sampleCounts[i][i] = seriesList[i].candles.length;
    for (let j = i + 1; j < n; j++) {
      const { correlation, samplePairs } = computePearsonCorrelationFromCandles(
        seriesList[i].candles,
        seriesList[j].candles
      );
      matrix[i][j] = correlation;
      matrix[j][i] = correlation;
      sampleCounts[i][j] = samplePairs;
      sampleCounts[j][i] = samplePairs;
    }
  }

  const assets: CorrelationMatrixAsset[] = seriesList.map((item, i) => {
    let offSum = 0;
    let offCnt = 0;
    for (let j = 0; j < n; j++) {
      if (i !== j) {
        offSum += matrix[i][j];
        offCnt++;
      }
    }
    return {
      symbol: item.ticker.symbol,
      baseAsset: item.ticker.baseAsset,
      price: item.ticker.price,
      priceChange24hPct: Number(item.ticker.priceChange24hPct.toFixed(2)),
      volume24hQuote: item.ticker.volume24hQuote,
      avgCorrelation: offCnt > 0 ? Number((offSum / offCnt).toFixed(2)) : 0,
    };
  });

  const cells: CorrelationMatrixCell[] = [];
  let strongestPair: CorrelationMatrixSummary['strongestPair'] = null;
  let weakestPair: CorrelationMatrixSummary['weakestPair'] = null;
  let offDiagonalSum = 0;
  let totalOffDiagonalPairs = 0;
  let strongPairsCount = 0;

  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const r = matrix[row][col];
      const isDiagonal = row === col;
      cells.push({
        xIndex: col,
        yIndex: row,
        rowSymbol: assets[row].symbol,
        rowAsset: assets[row].baseAsset,
        colSymbol: assets[col].symbol,
        colAsset: assets[col].baseAsset,
        correlation: r,
        samplePairs: sampleCounts[row][col],
        regime: classifyCorrelationRegime(r),
        isDiagonal,
      });

      if (col > row) {
        offDiagonalSum += r;
        totalOffDiagonalPairs++;
        if (r >= 0.7) strongPairsCount++;

        const pairLabel = `${assets[row].baseAsset} – ${assets[col].baseAsset}`;
        if (!strongestPair || r > strongestPair.correlation) {
          strongestPair = {
            pairLabel,
            a: assets[row].symbol,
            b: assets[col].symbol,
            correlation: r,
          };
        }
        if (!weakestPair || r < weakestPair.correlation) {
          weakestPair = {
            pairLabel,
            a: assets[row].symbol,
            b: assets[col].symbol,
            correlation: r,
          };
        }
      }
    }
  }

  const avgMarketCorrelation =
    totalOffDiagonalPairs > 0
      ? Number((offDiagonalSum / totalOffDiagonalPairs).toFixed(2))
      : 0;

  return {
    window,
    assets,
    cells,
    strongestPair,
    weakestPair,
    avgMarketCorrelation,
    strongPairsCount,
    totalOffDiagonalPairs,
    clusters: detectAssetClusters(assets, matrix),
    generatedAt: Date.now(),
    source,
  };
}

export interface AnchorCorrelationPeer {
  symbol: string;
  baseAsset: string;
  correlation: number;
  regime: CorrelationRegime;
  priceChange24hPct: number;
}

export function buildAnchorCorrelationRanking(
  summary: CorrelationMatrixSummary,
  anchorSymbol: string
): AnchorCorrelationPeer[] {
  const anchor =
    summary.assets.find((a) => a.symbol === anchorSymbol) ?? summary.assets[0];
  if (!anchor) return [];

  const assetMap = new Map(summary.assets.map((a) => [a.symbol, a]));
  return summary.cells
    .filter((c) => c.rowSymbol === anchor.symbol && !c.isDiagonal)
    .map((c) => ({
      symbol: c.colSymbol,
      baseAsset: c.colAsset,
      correlation: c.correlation,
      regime: c.regime,
      priceChange24hPct: assetMap.get(c.colSymbol)?.priceChange24hPct ?? 0,
    }))
    .sort((a, b) => b.correlation - a.correlation);
}

export function buildFallbackCorrelationFromScanner(
  scannerRows: ScannerRow[],
  window: CorrelationWindow = '7d',
  limit = 8
): CorrelationMatrixSummary {
  const topRows = [...scannerRows]
    .sort((a, b) => b.ticker.volume24hQuote - a.ticker.volume24hQuote)
    .slice(0, limit);

  if (topRows.length < 2) {
    return buildCorrelationMatrix([], window, 'Chờ dữ liệu đa sàn');
  }

  // Deterministic preview correlations from 24h momentum & BTC correlation estimate when available
  const n = topRows.length;
  const assets: CorrelationMatrixAsset[] = topRows.map((row) => ({
    symbol: row.ticker.symbol,
    baseAsset: row.ticker.baseAsset,
    price: row.ticker.price,
    priceChange24hPct: Number(row.ticker.priceChange24hPct.toFixed(2)),
    volume24hQuote: row.ticker.volume24hQuote,
    avgCorrelation: 0.65,
  }));

  const matrix: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      const a = topRows[i].ticker.priceChange24hPct;
      const b = topRows[j].ticker.priceChange24hPct;
      const sameSign = a * b >= 0;
      const diff = Math.min(18, Math.abs(a - b));
      const est = sameSign
        ? Math.max(0.25, 0.88 - diff * 0.04)
        : Math.max(-0.65, 0.15 - diff * 0.045);
      const rounded = Number(est.toFixed(2));
      matrix[i][j] = rounded;
      matrix[j][i] = rounded;
    }
  }

  const cells: CorrelationMatrixCell[] = [];
  let strongestPair: CorrelationMatrixSummary['strongestPair'] = null;
  let weakestPair: CorrelationMatrixSummary['weakestPair'] = null;
  let sum = 0;
  let count = 0;
  let strongPairsCount = 0;

  for (let rIdx = 0; rIdx < n; rIdx++) {
    let rowSum = 0;
    for (let cIdx = 0; cIdx < n; cIdx++) {
      const r = matrix[rIdx][cIdx];
      const isDiag = rIdx === cIdx;
      if (!isDiag) rowSum += r;
      cells.push({
        xIndex: cIdx,
        yIndex: rIdx,
        rowSymbol: assets[rIdx].symbol,
        rowAsset: assets[rIdx].baseAsset,
        colSymbol: assets[cIdx].symbol,
        colAsset: assets[cIdx].baseAsset,
        correlation: r,
        samplePairs: 24,
        regime: classifyCorrelationRegime(r),
        isDiagonal: isDiag,
      });
      if (cIdx > rIdx) {
        sum += r;
        count++;
        if (r >= 0.7) strongPairsCount++;
        const pairLabel = `${assets[rIdx].baseAsset} – ${assets[cIdx].baseAsset}`;
        if (!strongestPair || r > strongestPair.correlation) {
          strongestPair = {
            pairLabel,
            a: assets[rIdx].symbol,
            b: assets[cIdx].symbol,
            correlation: r,
          };
        }
        if (!weakestPair || r < weakestPair.correlation) {
          weakestPair = {
            pairLabel,
            a: assets[rIdx].symbol,
            b: assets[cIdx].symbol,
            correlation: r,
          };
        }
      }
    }
    assets[rIdx].avgCorrelation = Number((rowSum / Math.max(1, n - 1)).toFixed(2));
  }

  return {
    window,
    assets,
    cells,
    strongestPair,
    weakestPair,
    avgMarketCorrelation: count > 0 ? Number((sum / count).toFixed(2)) : 0,
    strongPairsCount,
    totalOffDiagonalPairs: count,
    clusters: detectAssetClusters(assets, matrix),
    generatedAt: Date.now(),
    source: 'Ước lượng tức thời từ Market Scanner',
  };
}
