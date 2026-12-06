import { computeQuantumConformalAnalysis, QuantumConformalAnalysis } from '../engine/quantumSignals';
import { OHLCV, Timeframe } from '../engine/types';

export interface QuantWorkerRequest {
  requestId: number;
  candles: OHLCV[];
  symbol: string;
  timeframe: Timeframe;
  horizonBars: number;
  simulations: number;
  seed?: number;
}

export interface QuantWorkerResponse {
  requestId: number;
  result?: QuantumConformalAnalysis;
  error?: string;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<QuantWorkerRequest>) => void) | null;
  postMessage: (msg: QuantWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<QuantWorkerRequest>) => {
  const req = event.data;
  if (!req || typeof req.requestId !== 'number') return;
  try {
    const result = computeQuantumConformalAnalysis({
      candles: req.candles,
      symbol: req.symbol,
      timeframe: req.timeframe,
      horizonBars: req.horizonBars,
      simulations: req.simulations,
      seed: req.seed,
    });
    workerScope.postMessage({ requestId: req.requestId, result });
  } catch (err) {
    workerScope.postMessage({
      requestId: req.requestId,
      error: err instanceof Error ? err.message : 'Quant worker execution failed',
    });
  }
};
