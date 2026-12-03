import { AlertEvent, PaperOrder, TradingSignal } from './types';

const TERMINAL_SIGNAL_STATUSES = new Set<TradingSignal['status']>([
  'SL đạt',
  'TP3 đạt',
  'Hết hiệu lực',
  'Hủy',
  'Không đủ dữ liệu',
]);

export const UNFILLED_SIGNAL_EXPIRY_MS = 72 * 3_600_000; // 72h max wait for unentered setups

export interface SignalLifecycleEvalResult {
  signals: TradingSignal[];
  newlyTriggeredAlerts: AlertEvent[];
  changed: boolean;
  shouldPersist: boolean;
}

/**
 * Pure deterministic lifecycle evaluator for stored trading signals.
 * Prevents phantom TP wins on signals that never entered Entry Zone,
 * expires stale unfilled setups after 72h, computes realizedNetR and holdingTimeMs
 * when hitting SL/TP, and avoids redundant state churn.
 */
export function evaluateSignalsWithPrices(
  signals: TradingSignal[],
  priceMap: Record<string, number>,
  existingAlertIds: Set<string> = new Set(),
  now = Date.now()
): SignalLifecycleEvalResult {
  const newlyTriggeredAlerts: AlertEvent[] = [];
  let changed = false;
  let shouldPersist = false;

  const updatedSignals = signals.map((sig) => {
    const livePrice = priceMap[sig.symbol];
    if (!Number.isFinite(livePrice) || livePrice <= 0) return sig;
    if (TERMINAL_SIGNAL_STATUSES.has(sig.status)) return sig;

    if (sig.direction !== 'LONG' && sig.direction !== 'SHORT') {
      const prevPrice = sig.lastCheckedPrice || sig.referencePrice;
      const relMove = prevPrice > 0 ? Math.abs(livePrice - prevPrice) / prevPrice : 1;
      const ageSinceCheck = now - (sig.lastCheckedAt || sig.detectedAt);
      if (relMove < 0.0025 && ageSinceCheck < 1_800_000) {
        return sig;
      }
      changed = true;
      if (ageSinceCheck >= 1_800_000) {
        shouldPersist = true;
      }
      return {
        ...sig,
        lastCheckedPrice: livePrice,
        lastCheckedAt: now,
      };
    }

    const isLong = sig.direction === 'LONG';
    const entryMin = Math.min(sig.entryZone.min, sig.entryZone.max);
    const entryMax = Math.max(sig.entryZone.min, sig.entryZone.max);
    const entryMid = (entryMin + entryMax) / 2;
    const tolMin = entryMin * 0.998;
    const tolMax = entryMax * 1.002;
    const inEntryZoneNow = livePrice >= tolMin && livePrice <= tolMax;

    const refPrice = sig.referencePrice || entryMid;
    const startedInZone = refPrice >= tolMin && refPrice <= tolMax;
    const wasAlreadyEntered =
      sig.status === 'Đang hoạt động' ||
      sig.status === 'TP1 đạt' ||
      sig.status === 'TP2 đạt' ||
      startedInZone;

    let newStatus: TradingSignal['status'] = sig.status;
    let entered = wasAlreadyEntered;

    if (!entered && inEntryZoneNow) {
      newStatus = 'Đang hoạt động';
      entered = true;
    }

    if (!entered) {
      const expired = now - sig.detectedAt >= UNFILLED_SIGNAL_EXPIRY_MS;
      const missedPastTp1 = isLong ? livePrice >= sig.takeProfit1 : livePrice <= sig.takeProfit1;
      const invalidatedBeforeEntry = isLong ? livePrice <= sig.stopLoss : livePrice >= sig.stopLoss;
      if (expired || missedPastTp1 || invalidatedBeforeEntry) {
        newStatus = 'Hết hiệu lực';
      }
    } else {
      if (newStatus === 'Mới phát hiện' || newStatus === 'Chờ xác nhận') {
        newStatus = 'Đang hoạt động';
      }
      if (isLong) {
        if (livePrice <= sig.stopLoss) newStatus = 'SL đạt';
        else if (livePrice >= sig.takeProfit3) newStatus = 'TP3 đạt';
        else if (livePrice >= sig.takeProfit2 && sig.status !== 'TP3 đạt') newStatus = 'TP2 đạt';
        else if (livePrice >= sig.takeProfit1 && sig.status !== 'TP2 đạt' && sig.status !== 'TP3 đạt') {
          newStatus = 'TP1 đạt';
        }
      } else {
        if (livePrice >= sig.stopLoss) newStatus = 'SL đạt';
        else if (livePrice <= sig.takeProfit3) newStatus = 'TP3 đạt';
        else if (livePrice <= sig.takeProfit2 && sig.status !== 'TP3 đạt') newStatus = 'TP2 đạt';
        else if (livePrice <= sig.takeProfit1 && sig.status !== 'TP2 đạt' && sig.status !== 'TP3 đạt') {
          newStatus = 'TP1 đạt';
        }
      }
    }

    let mfePct = sig.mfePct || 0;
    let maePct = sig.maePct || 0;
    let realizedNetR = sig.realizedNetR;
    let holdingTimeMs = sig.holdingTimeMs;

    if (entered) {
      const excursionAnchor = startedInZone ? refPrice : entryMid;
      const excursionPct = isLong
        ? ((livePrice - excursionAnchor) / excursionAnchor) * 100
        : ((excursionAnchor - livePrice) / excursionAnchor) * 100;
      const roundedExc = Number(excursionPct.toFixed(2));
      mfePct = Math.max(mfePct, roundedExc);
      maePct = Math.min(maePct, roundedExc);

      if (
        newStatus === 'SL đạt' ||
        newStatus === 'TP1 đạt' ||
        newStatus === 'TP2 đạt' ||
        newStatus === 'TP3 đạt'
      ) {
        const slDist = Math.max(Math.abs(excursionAnchor - sig.stopLoss), excursionAnchor * 0.002);
        const signedMove = isLong ? livePrice - excursionAnchor : excursionAnchor - livePrice;
        const estCostPct = sig.estimatedCostPct ?? 0.18;
        const riskPct = (slDist / excursionAnchor) * 100;
        const costR = riskPct > 0 ? estCostPct / riskPct : 0;
        realizedNetR = Number((signedMove / slDist - costR).toFixed(2));
        holdingTimeMs = Math.max(0, now - sig.detectedAt);
      }
    }

    const prevPrice = sig.lastCheckedPrice || refPrice;
    const relMove = prevPrice > 0 ? Math.abs(livePrice - prevPrice) / prevPrice : 1;
    const statusChanged = newStatus !== sig.status;
    const statsChanged =
      mfePct !== (sig.mfePct || 0) ||
      maePct !== (sig.maePct || 0) ||
      realizedNetR !== sig.realizedNetR;

    if (!statusChanged && !statsChanged && relMove < 0.0002) {
      return sig;
    }

    changed = true;
    if (statusChanged || statsChanged) {
      shouldPersist = true;
    }

    if (statusChanged && (newStatus === 'SL đạt' || newStatus.startsWith('TP'))) {
      const alertId = `ALT-${sig.signalId}-${newStatus}`;
      if (!existingAlertIds.has(alertId)) {
        existingAlertIds.add(alertId);
        newlyTriggeredAlerts.push({
          id: alertId,
          type: newStatus === 'SL đạt' ? 'SL_HIT' : 'TP_HIT',
          priority: newStatus === 'SL đạt' ? 'CAO' : 'TRUNG BÌNH',
          symbol: sig.symbol,
          title: `${sig.symbol}: ${newStatus}`,
          message: `Tín hiệu ${sig.direction} (${sig.timeframe}) đã chạm ${newStatus} tại giá ${livePrice.toLocaleString('en-US')}.`,
          timestamp: now,
          acknowledged: false,
        });
        shouldPersist = true;
      }
    }

    return {
      ...sig,
      status: newStatus,
      mfePct,
      maePct,
      realizedNetR,
      holdingTimeMs,
      lastCheckedPrice: livePrice,
      lastCheckedAt: now,
    };
  });

  return {
    signals: updatedSignals,
    newlyTriggeredAlerts,
    changed,
    shouldPersist,
  };
}

export interface PaperProtectionPatch {
  stopLoss?: number;
  takeProfit1?: number;
  takeProfit2?: number;
  trailingStopPct?: number;
  autoBreakeven?: boolean;
}

export function validatePaperOrderModificationPure(
  cur: PaperOrder,
  patch: PaperProtectionPatch
): {
  valid: boolean;
  error?: string;
  stopLoss?: number;
  takeProfit1?: number;
  takeProfit2?: number;
  trailingStopPct?: number;
  autoBreakeven?: boolean;
} {
  if (cur.status !== 'OPEN' && cur.status !== 'PARTIAL_TP1' && cur.status !== 'PENDING') {
    return { valid: false, error: 'Chỉ có thể chỉnh sửa lệnh đang mở hoặc chờ khớp.' };
  }

  const nextSl =
    typeof patch.stopLoss === 'number' && Number.isFinite(patch.stopLoss) && patch.stopLoss > 0
      ? patch.stopLoss
      : cur.stopLoss;
  const nextTp2 =
    typeof patch.takeProfit2 === 'number' && Number.isFinite(patch.takeProfit2) && patch.takeProfit2 > 0
      ? patch.takeProfit2
      : cur.takeProfit2;
  const nextTp1 =
    patch.takeProfit1 !== undefined
      ? Number.isFinite(patch.takeProfit1) && patch.takeProfit1 > 0
        ? patch.takeProfit1
        : undefined
      : cur.takeProfit1;
  const nextTrail =
    patch.trailingStopPct !== undefined
      ? Number.isFinite(patch.trailingStopPct) && patch.trailingStopPct > 0
        ? Math.min(20, Math.max(0.2, patch.trailingStopPct))
        : undefined
      : cur.trailingStopPct;
  const nextBe = typeof patch.autoBreakeven === 'boolean' ? patch.autoBreakeven : cur.autoBreakeven;

  const isLong = cur.side === 'LONG';
  const refPrice = cur.markPrice || cur.entryPrice;

  if (cur.status === 'PENDING') {
    if (isLong && nextSl >= cur.entryPrice) {
      return { valid: false, error: 'Stop Loss lệnh chờ LONG phải thấp hơn giá Limit vào lệnh.' };
    }
    if (!isLong && nextSl <= cur.entryPrice) {
      return { valid: false, error: 'Stop Loss lệnh chờ SHORT phải cao hơn giá Limit vào lệnh.' };
    }
  } else {
    if (isLong && nextSl >= refPrice) {
      return { valid: false, error: 'Stop Loss mới của lệnh LONG phải thấp hơn giá hiện tại.' };
    }
    if (!isLong && nextSl <= refPrice) {
      return { valid: false, error: 'Stop Loss mới của lệnh SHORT phải cao hơn giá hiện tại.' };
    }
  }

  if (cur.liquidationPrice > 0) {
    if (isLong && nextSl <= cur.liquidationPrice) {
      return {
        valid: false,
        error: `Stop Loss ($${nextSl}) không được thấp hơn hoặc bằng giá thanh lý ($${cur.liquidationPrice}).`,
      };
    }
    if (!isLong && nextSl >= cur.liquidationPrice) {
      return {
        valid: false,
        error: `Stop Loss ($${nextSl}) không được cao hơn hoặc bằng giá thanh lý ($${cur.liquidationPrice}).`,
      };
    }
  }

  if ((isLong && nextTp2 <= cur.entryPrice) || (!isLong && nextTp2 >= cur.entryPrice)) {
    return { valid: false, error: 'Take Profit mục tiêu không hợp lý so với giá vào.' };
  }

  if (nextTp1 !== undefined) {
    if (isLong && (nextTp1 <= cur.entryPrice || nextTp1 >= nextTp2)) {
      return {
        valid: false,
        error: 'Take Profit 1 lệnh LONG phải nằm giữa Giá vào và Take Profit 2.',
      };
    }
    if (!isLong && (nextTp1 >= cur.entryPrice || nextTp1 <= nextTp2)) {
      return {
        valid: false,
        error: 'Take Profit 1 lệnh SHORT phải nằm giữa Giá vào và Take Profit 2.',
      };
    }
  }

  return {
    valid: true,
    stopLoss: Number(nextSl.toFixed(6)),
    takeProfit1: nextTp1 !== undefined ? Number(nextTp1.toFixed(6)) : undefined,
    takeProfit2: Number(nextTp2.toFixed(6)),
    trailingStopPct: nextTrail,
    autoBreakeven: nextBe,
  };
}
