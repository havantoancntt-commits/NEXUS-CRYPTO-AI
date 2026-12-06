import { computeQuantumConformalAnalysis, QuantumConformalAnalysis } from '../engine/quantumSignals';
import { OHLCV, Timeframe } from '../engine/types';
import type { QuantWorkerRequest, QuantWorkerResponse } from '../workers/quantCompute.worker';

export interface QuantWorkerExecutionOutput {
  analysis: QuantumConformalAnalysis;
  executionEngine: 'WEB_WORKER' | 'MAIN_THREAD';
}

let sharedWorker: Worker | null = null;
let workerFailed = false;
let nextRequestId = 1;

const pendingResolvers = new Map<
  number,
  {
    resolve: (res: QuantWorkerExecutionOutput) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();

function ensureWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined' || workerFailed) {
    return null;
  }
  if (!sharedWorker) {
    try {
      sharedWorker = new Worker(new URL('../workers/quantCompute.worker.ts', import.meta.url), {
        type: 'module',
      });
      sharedWorker.onmessage = (event: MessageEvent<QuantWorkerResponse>) => {
        const msg = event.data;
        if (!msg || typeof msg.requestId !== 'number') return;
        const entry = pendingResolvers.get(msg.requestId);
        if (!entry) return;
        clearTimeout(entry.timer);
        pendingResolvers.delete(msg.requestId);
        if (msg.error || !msg.result) {
          entry.reject(new Error(msg.error || 'Empty quant worker response'));
        } else {
          entry.resolve({
            analysis: msg.result,
            executionEngine: 'WEB_WORKER',
          });
        }
      };
      sharedWorker.onerror = () => {
        workerFailed = true;
        sharedWorker?.terminate();
        sharedWorker = null;
        for (const [id, entry] of pendingResolvers.entries()) {
          clearTimeout(entry.timer);
          pendingResolvers.delete(id);
          entry.reject(new Error('Web Worker runtime unavailable'));
        }
      };
    } catch {
      workerFailed = true;
      sharedWorker = null;
      return null;
    }
  }
  return sharedWorker;
}

export async function runQuantumAnalysisInWorker(params: {
  candles: OHLCV[];
  symbol: string;
  timeframe: Timeframe;
  horizonBars?: number;
  simulations?: number;
  seed?: number;
}): Promise<QuantWorkerExecutionOutput> {
  const horizonBars = params.horizonBars ?? 12;
  const simulations = params.simulations ?? 5000;
  const worker = ensureWorker();

  if (!worker) {
    return {
      analysis: computeQuantumConformalAnalysis({
        candles: params.candles,
        symbol: params.symbol,
        timeframe: params.timeframe,
        horizonBars,
        simulations,
        seed: params.seed,
      }),
      executionEngine: 'MAIN_THREAD',
    };
  }

  const requestId = nextRequestId++;
  try {
    return await new Promise<QuantWorkerExecutionOutput>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingResolvers.delete(requestId);
        reject(new Error('Quant worker timed out'));
      }, 6000);

      pendingResolvers.set(requestId, { resolve, reject, timer });
      const payload: QuantWorkerRequest = {
        requestId,
        candles: params.candles,
        symbol: params.symbol,
        timeframe: params.timeframe,
        horizonBars,
        simulations,
        seed: params.seed,
      };
      worker.postMessage(payload);
    });
  } catch {
    return {
      analysis: computeQuantumConformalAnalysis({
        candles: params.candles,
        symbol: params.symbol,
        timeframe: params.timeframe,
        horizonBars,
        simulations,
        seed: params.seed,
      }),
      executionEngine: 'MAIN_THREAD',
    };
  }
}
