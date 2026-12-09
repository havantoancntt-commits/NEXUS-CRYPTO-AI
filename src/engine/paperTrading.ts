import { PaperAccountState, PaperOrder, PaperOrderType } from './types';

export const PAPER_TAKER_FEE_RATE = 0.0005; // 0.05%
export const PAPER_MAKER_FEE_RATE = 0.0002; // 0.02%
export const PAPER_MARKET_SLIPPAGE_RATE = 0.0002; // 0.02%

export interface CreatePaperOrderInput {
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: PaperOrderType;
  leverage: number;
  quantity: number;
  liveMarketPrice: number;
  bestBid?: number;
  bestAsk?: number;
  limitPrice?: number;
  stopLoss: number;
  takeProfit1?: number;
  takeProfit2: number;
  trailingStopPct?: number;
  autoBreakeven?: boolean;
  signalId?: string;
}

export function computeIsolatedLiquidationPrice(
  entryPrice: number,
  leverage: number,
  side: 'LONG' | 'SHORT'
): number {
  const safeLev = Math.max(1, leverage);
  if (safeLev <= 1) return side === 'LONG' ? 0 : entryPrice * 100;
  const maintFactor = 0.9 / safeLev;
  return side === 'LONG'
    ? Number((entryPrice * (1 - maintFactor)).toFixed(6))
    : Number((entryPrice * (1 + maintFactor)).toFixed(6));
}

export function createPaperOrder(
  input: CreatePaperOrderInput,
  availableBalanceUsd: number,
  now = Date.now()
): { order?: PaperOrder; marginReservedUsd: number; feePaidUsd: number; error?: string } {
  const symbol = input.symbol.toUpperCase().trim();
  const leverage = Math.min(50, Math.max(1, Math.round(input.leverage || 1)));
  const quantity = Number(input.quantity);

  if (!symbol || !Number.isFinite(quantity) || quantity <= 0) {
    return { marginReservedUsd: 0, feePaidUsd: 0, error: 'Mã coin hoặc khối lượng đặt lệnh không hợp lệ.' };
  }
  if (!Number.isFinite(input.liveMarketPrice) || input.liveMarketPrice <= 0) {
    return { marginReservedUsd: 0, feePaidUsd: 0, error: 'Chưa có giá thị trường trực tiếp để khớp lệnh.' };
  }

  let entryPrice = input.liveMarketPrice;
  if (input.orderType === 'MARKET') {
    const baseExec =
      input.side === 'LONG'
        ? input.bestAsk && input.bestAsk > 0
          ? input.bestAsk
          : input.liveMarketPrice
        : input.bestBid && input.bestBid > 0
        ? input.bestBid
        : input.liveMarketPrice;
    entryPrice =
      input.side === 'LONG'
        ? baseExec * (1 + PAPER_MARKET_SLIPPAGE_RATE)
        : baseExec * (1 - PAPER_MARKET_SLIPPAGE_RATE);
  } else {
    if (!input.limitPrice || !Number.isFinite(input.limitPrice) || input.limitPrice <= 0) {
      return { marginReservedUsd: 0, feePaidUsd: 0, error: 'Lệnh Limit yêu cầu nhập giá chờ khớp hợp lệ.' };
    }
    entryPrice = input.limitPrice;
  }

  // Determine immediate Limit cross before SL/TP/balance/liquidation checks
  const limitImmediatelyCrosses =
    input.orderType === 'LIMIT' &&
    ((input.side === 'LONG' && input.liveMarketPrice <= entryPrice) ||
      (input.side === 'SHORT' && input.liveMarketPrice >= entryPrice));

  const isFilledNow = input.orderType === 'MARKET' || limitImmediatelyCrosses;
  const actualFillPrice = limitImmediatelyCrosses ? input.liveMarketPrice : entryPrice;
  const feeRate = input.orderType === 'MARKET' ? PAPER_TAKER_FEE_RATE : PAPER_MAKER_FEE_RATE;
  const actualFee = isFilledNow ? actualFillPrice * quantity * feeRate : 0;
  const actualMargin = (actualFillPrice * quantity) / leverage;
  const roundedMargin = Number(actualMargin.toFixed(2));
  const roundedFee = Number(actualFee.toFixed(4));

  const sl = Number(input.stopLoss);
  const tp2 = Number(input.takeProfit2);
  const tp1 = input.takeProfit1 && input.takeProfit1 > 0 ? Number(input.takeProfit1) : undefined;

  if (!Number.isFinite(sl) || sl <= 0 || !Number.isFinite(tp2) || tp2 <= 0) {
    return { marginReservedUsd: 0, feePaidUsd: 0, error: 'Stop Loss và Take Profit phải lớn hơn 0.' };
  }

  if (input.side === 'LONG') {
    if (sl >= actualFillPrice) {
      return {
        marginReservedUsd: 0,
        feePaidUsd: 0,
        error: 'Lệnh LONG yêu cầu Stop Loss phải thấp hơn giá khớp dự kiến.',
      };
    }
    if (tp2 <= actualFillPrice) {
      return {
        marginReservedUsd: 0,
        feePaidUsd: 0,
        error: 'Lệnh LONG yêu cầu Take Profit phải cao hơn giá khớp dự kiến.',
      };
    }
    if (tp1 !== undefined && (tp1 <= actualFillPrice || tp1 >= tp2)) {
      return { marginReservedUsd: 0, feePaidUsd: 0, error: 'TP1 của lệnh LONG phải nằm giữa giá khớp và TP2.' };
    }
  } else {
    if (sl <= actualFillPrice) {
      return {
        marginReservedUsd: 0,
        feePaidUsd: 0,
        error: 'Lệnh SHORT yêu cầu Stop Loss phải cao hơn giá khớp dự kiến.',
      };
    }
    if (tp2 >= actualFillPrice) {
      return {
        marginReservedUsd: 0,
        feePaidUsd: 0,
        error: 'Lệnh SHORT yêu cầu Take Profit phải thấp hơn giá khớp dự kiến.',
      };
    }
    if (tp1 !== undefined && (tp1 >= actualFillPrice || tp1 <= tp2)) {
      return { marginReservedUsd: 0, feePaidUsd: 0, error: 'TP1 của lệnh SHORT phải nằm giữa giá khớp và TP2.' };
    }
  }

  if (roundedMargin + roundedFee > availableBalanceUsd) {
    return {
      marginReservedUsd: 0,
      feePaidUsd: 0,
      error: `Số dư khả dụng ($${availableBalanceUsd.toFixed(2)}) không đủ cho ký quỹ & phí ($${(roundedMargin + roundedFee).toFixed(2)}).`,
    };
  }

  const liqPrice = computeIsolatedLiquidationPrice(actualFillPrice, leverage, input.side);
  if (
    leverage > 1 &&
    ((input.side === 'LONG' && liqPrice >= sl) ||
      (input.side === 'SHORT' && liqPrice <= sl))
  ) {
    return {
      marginReservedUsd: 0,
      feePaidUsd: 0,
      error: `Đòn bẩy ${leverage}x khiến giá thanh lý ($${liqPrice.toLocaleString('en-US')}) kích hoạt trước Stop Loss ($${sl.toLocaleString('en-US')}). Hãy giảm đòn bẩy hoặc thu hẹp Stop Loss.`,
    };
  }

  const trailingStopPct =
    input.trailingStopPct && input.trailingStopPct > 0
      ? Math.min(20, Math.max(0.2, Number(input.trailingStopPct)))
      : undefined;

  const isLong = input.side === 'LONG';
  const excursionPct = isFilledNow
    ? isLong
      ? ((input.liveMarketPrice - actualFillPrice) / actualFillPrice) * 100
      : ((actualFillPrice - input.liveMarketPrice) / actualFillPrice) * 100
    : 0;
  const roundedExcursion = Number(excursionPct.toFixed(2));
  const initialUnrealizedPnl = isFilledNow
    ? Number(
        (
          (isLong
            ? input.liveMarketPrice - actualFillPrice
            : actualFillPrice - input.liveMarketPrice) * quantity
        ).toFixed(2)
      )
    : 0;
  const initialUnrealizedRoe =
    isFilledNow && roundedMargin > 0
      ? Number(((initialUnrealizedPnl / roundedMargin) * 100).toFixed(2))
      : 0;
  const riskPerUnit = Math.max(1e-9, Math.abs(actualFillPrice - sl));
  const initialMove = isFilledNow
    ? isLong
      ? input.liveMarketPrice - actualFillPrice
      : actualFillPrice - input.liveMarketPrice
    : 0;
  const initialRMultiple = isFilledNow ? Number((initialMove / riskPerUnit).toFixed(2)) : 0;
  const peakFavorablePrice = isFilledNow
    ? isLong
      ? Math.max(actualFillPrice, input.liveMarketPrice)
      : Math.min(actualFillPrice, input.liveMarketPrice)
    : actualFillPrice;

  const order: PaperOrder = {
    orderId: `PO-${now.toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    symbol,
    side: input.side,
    orderType: input.orderType,
    status: isFilledNow ? 'OPEN' : 'PENDING',
    leverage,
    initialQuantity: quantity,
    remainingQuantity: quantity,
    limitPrice: input.orderType === 'LIMIT' ? Number(entryPrice.toFixed(6)) : undefined,
    entryPrice: Number(actualFillPrice.toFixed(6)),
    markPrice: input.liveMarketPrice,
    stopLoss: Number(sl.toFixed(6)),
    originalStopLoss: Number(sl.toFixed(6)),
    takeProfit1: tp1 ? Number(tp1.toFixed(6)) : undefined,
    takeProfit2: Number(tp2.toFixed(6)),
    trailingStopPct,
    autoBreakeven: Boolean(input.autoBreakeven),
    breakevenMoved: false,
    tp1Filled: false,
    peakFavorablePrice,
    marginUsedUsd: roundedMargin,
    feesPaidUsd: roundedFee,
    realizedPnlUsd: Number((-roundedFee).toFixed(4)),
    unrealizedPnlUsd: initialUnrealizedPnl,
    unrealizedRoePct: initialUnrealizedRoe,
    liquidationPrice: liqPrice,
    mfePct: Math.max(0, roundedExcursion),
    maePct: Math.min(0, roundedExcursion),
    rMultiple: initialRMultiple,
    signalId: input.signalId,
    createdAt: now,
    filledAt: isFilledNow ? now : undefined,
    events: [
      {
        time: now,
        label:
          input.orderType === 'MARKET'
            ? `Khớp lệnh Market ${input.side} (${leverage}x)`
            : limitImmediatelyCrosses
            ? `Đặt & khớp ngay Limit ${input.side}`
            : `Đặt lệnh chờ Limit ${input.side}`,
        price: Number(actualFillPrice.toFixed(6)),
      },
    ],
  };

  return {
    order,
    marginReservedUsd: roundedMargin,
    feePaidUsd: roundedFee,
  };
}

export function evaluatePaperAccountWithPrices(
  account: PaperAccountState,
  priceMap: Record<string, number>,
  now = Date.now()
): { account: PaperAccountState; changed: boolean; alerts: Array<{ symbol: string; title: string; message: string; priority: 'CAO' | 'TRUNG BÌNH' }> } {
  let balanceUsd = account.balanceUsd;
  let changed = false;
  const alerts: Array<{ symbol: string; title: string; message: string; priority: 'CAO' | 'TRUNG BÌNH' }> = [];

  const updatedOrders = account.orders.map((order): PaperOrder => {
    if (
      order.status !== 'PENDING' &&
      order.status !== 'OPEN' &&
      order.status !== 'PARTIAL_TP1'
    ) {
      return order;
    }

    const livePrice = priceMap[order.symbol];
    if (!livePrice || !Number.isFinite(livePrice) || livePrice <= 0) {
      return order;
    }

    let next: PaperOrder = { ...order, markPrice: livePrice, events: [...order.events] };
    const isLong = next.side === 'LONG';

    // 1. Check PENDING Limit Fill
    if (next.status === 'PENDING' && next.limitPrice) {
      const hitLimit = isLong ? livePrice <= next.limitPrice : livePrice >= next.limitPrice;
      if (!hitLimit) return next;

      const fillPrice = next.limitPrice;
      const notional = fillPrice * next.remainingQuantity;
      const fee = notional * PAPER_MAKER_FEE_RATE;
      const rawMargin = notional / next.leverage;
      const fromBal = Math.min(Math.max(0, balanceUsd), fee);
      const feeShortfall = fee - fromBal;
      const adjustedMargin = Math.max(0.01, rawMargin - feeShortfall);
      balanceUsd = Number((balanceUsd - fromBal).toFixed(4));
      const effectiveLev = feeShortfall > 0 ? Math.max(next.leverage, notional / adjustedMargin) : next.leverage;

      next = {
        ...next,
        status: 'OPEN',
        entryPrice: fillPrice,
        marginUsedUsd: Number(adjustedMargin.toFixed(2)),
        feesPaidUsd: Number((next.feesPaidUsd + fee).toFixed(4)),
        realizedPnlUsd: Number((next.realizedPnlUsd - fee).toFixed(4)),
        liquidationPrice: computeIsolatedLiquidationPrice(fillPrice, effectiveLev, next.side),
        peakFavorablePrice: isLong
          ? Math.max(fillPrice, livePrice)
          : Math.min(fillPrice, livePrice),
        filledAt: now,
      };
      next.events.push({ time: now, label: 'Khớp lệnh Limit', price: fillPrice });
      changed = true;
      alerts.push({
        symbol: next.symbol,
        title: `${next.symbol}: Khớp lệnh Limit ${next.side}`,
        message: `Lệnh mô phỏng ${next.side} (${next.leverage}x) đã khớp tại $${fillPrice.toLocaleString('en-US')}.`,
        priority: 'TRUNG BÌNH',
      });
    }

    // 2. Mark-to-Market Metrics (MFE, MAE, Peak Price, Unrealized PnL)
    const excursionPct = isLong
      ? ((livePrice - next.entryPrice) / next.entryPrice) * 100
      : ((next.entryPrice - livePrice) / next.entryPrice) * 100;
    const mfePct = Math.max(next.mfePct, Number(excursionPct.toFixed(2)));
    const maePct = Math.min(next.maePct, Number(excursionPct.toFixed(2)));
    const peakFavorablePrice = isLong
      ? Math.max(next.peakFavorablePrice || next.entryPrice, livePrice)
      : Math.min(next.peakFavorablePrice || next.entryPrice, livePrice);

    const riskPerUnit = Math.max(1e-9, Math.abs(next.entryPrice - next.originalStopLoss));
    const currentMove = isLong ? livePrice - next.entryPrice : next.entryPrice - livePrice;
    const rMultiple = Number((currentMove / riskPerUnit).toFixed(2));

    // 3. Auto-Breakeven when reaching +1R
    if (next.autoBreakeven && !next.breakevenMoved && rMultiple >= 1.0) {
      const bePrice = isLong ? next.entryPrice * 1.0006 : next.entryPrice * 0.9994;
      if ((isLong && bePrice > next.stopLoss) || (!isLong && bePrice < next.stopLoss)) {
        next.stopLoss = Number(bePrice.toFixed(6));
        next.breakevenMoved = true;
        next.events.push({ time: now, label: 'Auto-BE (+1R): Dời SL hòa vốn', price: next.stopLoss });
        changed = true;
      }
    }

    // 4. Trailing Stop Ratchet (only tightens SL, never loosens)
    if (next.trailingStopPct && next.trailingStopPct > 0) {
      const trailCandidate = isLong
        ? peakFavorablePrice * (1 - next.trailingStopPct / 100)
        : peakFavorablePrice * (1 + next.trailingStopPct / 100);
      if (isLong && trailCandidate > next.stopLoss && trailCandidate < livePrice) {
        next.stopLoss = Number(trailCandidate.toFixed(6));
        changed = true;
      } else if (!isLong && trailCandidate < next.stopLoss && trailCandidate > livePrice) {
        next.stopLoss = Number(trailCandidate.toFixed(6));
        changed = true;
      }
    }

    // 5. Liquidation Check (highest priority)
    const hitLiq =
      next.leverage > 1 &&
      (isLong ? livePrice <= next.liquidationPrice : livePrice >= next.liquidationPrice);
    if (hitLiq) {
      const exitFee = livePrice * next.remainingQuantity * PAPER_TAKER_FEE_RATE;
      const loss = -next.marginUsedUsd;
      // Margin is forfeited on liquidation
      changed = true;
      next = {
        ...next,
        status: 'LIQUIDATED',
        remainingQuantity: 0,
        marginUsedUsd: 0,
        feesPaidUsd: Number((next.feesPaidUsd + exitFee).toFixed(4)),
        realizedPnlUsd: Number((next.realizedPnlUsd + loss).toFixed(2)),
        unrealizedPnlUsd: 0,
        unrealizedRoePct: -100,
        mfePct,
        maePct,
        rMultiple: -next.leverage,
        exitPrice: livePrice,
        exitReason: 'Thanh lý ký quỹ (Liquidation)',
        closedAt: now,
      };
      next.events.push({ time: now, label: 'Chạm giá Thanh lý', price: livePrice });
      alerts.push({
        symbol: next.symbol,
        title: `${next.symbol}: Thanh lý vị thế mô phỏng`,
        message: `Vị thế ${next.side} (${next.leverage}x) bị thanh lý tại $${livePrice.toLocaleString('en-US')}.`,
        priority: 'CAO',
      });
      return next;
    }

    // 6. Stop Loss Check
    const hitSl = isLong ? livePrice <= next.stopLoss : livePrice >= next.stopLoss;
    if (hitSl) {
      const exitFee = livePrice * next.remainingQuantity * PAPER_TAKER_FEE_RATE;
      const grossPnl = isLong
        ? (livePrice - next.entryPrice) * next.remainingQuantity
        : (next.entryPrice - livePrice) * next.remainingQuantity;
      const netPnl = Math.max(-next.marginUsedUsd, grossPnl - exitFee);
      balanceUsd = Number(Math.max(0, balanceUsd + next.marginUsedUsd + netPnl).toFixed(4));
      changed = true;

      next = {
        ...next,
        status: 'CLOSED_SL',
        remainingQuantity: 0,
        marginUsedUsd: 0,
        feesPaidUsd: Number((next.feesPaidUsd + exitFee).toFixed(4)),
        realizedPnlUsd: Number((next.realizedPnlUsd + netPnl).toFixed(2)),
        unrealizedPnlUsd: 0,
        unrealizedRoePct: 0,
        mfePct,
        maePct,
        rMultiple,
        exitPrice: livePrice,
        exitReason: next.breakevenMoved ? 'Chạm Stop Loss (Hòa vốn/Trailing)' : 'Chạm Stop Loss',
        closedAt: now,
      };
      next.events.push({ time: now, label: next.exitReason || 'Chạm SL', price: livePrice });
      alerts.push({
        symbol: next.symbol,
        title: `${next.symbol}: ${next.exitReason}`,
        message: `Đóng lệnh ${next.side} tại $${livePrice.toLocaleString('en-US')} (PnL: ${next.realizedPnlUsd >= 0 ? '+' : ''}$${next.realizedPnlUsd}).`,
        priority: 'CAO',
      });
      return next;
    }

    // 7. Partial TP1 (50%) Check
    if (next.takeProfit1 && !next.tp1Filled) {
      const hitTp1 = isLong ? livePrice >= next.takeProfit1 : livePrice <= next.takeProfit1;
      if (hitTp1) {
        const closeQty = next.remainingQuantity * 0.5;
        const remainQty = next.remainingQuantity - closeQty;
        const exitFee = livePrice * closeQty * PAPER_TAKER_FEE_RATE;
        const grossPnl = isLong
          ? (livePrice - next.entryPrice) * closeQty
          : (next.entryPrice - livePrice) * closeQty;
        const freedMargin = Number((next.marginUsedUsd * 0.5).toFixed(2));
        const netPnl = Math.max(-freedMargin, grossPnl - exitFee);
        balanceUsd = Number(Math.max(0, balanceUsd + freedMargin + netPnl).toFixed(4));

        const beSl = isLong ? next.entryPrice * 1.0005 : next.entryPrice * 0.9995;
        const movedSl =
          (isLong && beSl > next.stopLoss) || (!isLong && beSl < next.stopLoss)
            ? Number(beSl.toFixed(6))
            : next.stopLoss;

        next = {
          ...next,
          status: 'PARTIAL_TP1',
          tp1Filled: true,
          remainingQuantity: Number(remainQty.toFixed(6)),
          marginUsedUsd: Number((next.marginUsedUsd - freedMargin).toFixed(2)),
          stopLoss: movedSl,
          breakevenMoved: movedSl !== next.stopLoss ? true : next.breakevenMoved,
          feesPaidUsd: Number((next.feesPaidUsd + exitFee).toFixed(4)),
          realizedPnlUsd: Number((next.realizedPnlUsd + netPnl).toFixed(2)),
        };
        next.events.push({
          time: now,
          label: 'Chốt TP1 (50% KL) & dời SL an toàn',
          price: livePrice,
        });
        changed = true;
        alerts.push({
          symbol: next.symbol,
          title: `${next.symbol}: Đạt TP1 (50% khối lượng)`,
          message: `Đã chốt lời một nửa vị thế tại $${livePrice.toLocaleString('en-US')} (+$${netPnl.toFixed(2)}).`,
          priority: 'TRUNG BÌNH',
        });
      }
    }

    // 8. Final TP2 Check
    const hitTp2 = isLong ? livePrice >= next.takeProfit2 : livePrice <= next.takeProfit2;
    if (hitTp2) {
      const exitFee = livePrice * next.remainingQuantity * PAPER_TAKER_FEE_RATE;
      const grossPnl = isLong
        ? (livePrice - next.entryPrice) * next.remainingQuantity
        : (next.entryPrice - livePrice) * next.remainingQuantity;
      const netPnl = Math.max(-next.marginUsedUsd, grossPnl - exitFee);
      balanceUsd = Number(Math.max(0, balanceUsd + next.marginUsedUsd + netPnl).toFixed(4));
      changed = true;

      next = {
        ...next,
        status: 'CLOSED_TP',
        remainingQuantity: 0,
        marginUsedUsd: 0,
        feesPaidUsd: Number((next.feesPaidUsd + exitFee).toFixed(4)),
        realizedPnlUsd: Number((next.realizedPnlUsd + netPnl).toFixed(2)),
        unrealizedPnlUsd: 0,
        unrealizedRoePct: 0,
        mfePct,
        maePct,
        rMultiple,
        exitPrice: livePrice,
        exitReason: 'Chạm Take Profit mục tiêu',
        closedAt: now,
      };
      next.events.push({ time: now, label: 'Đạt Take Profit (100%)', price: livePrice });
      alerts.push({
        symbol: next.symbol,
        title: `${next.symbol}: Chốt lời TP mục tiêu`,
        message: `Đóng hoàn tất lệnh ${next.side} tại $${livePrice.toLocaleString('en-US')} (+$${netPnl.toFixed(2)}).`,
        priority: 'TRUNG BÌNH',
      });
      return next;
    }

    // 9. Update Open Unrealized PnL
    const unrealizedPnlUsd = Number(
      (
        (isLong
          ? livePrice - next.entryPrice
          : next.entryPrice - livePrice) * next.remainingQuantity
      ).toFixed(2)
    );
    const unrealizedRoePct =
      next.marginUsedUsd > 0
        ? Number(((unrealizedPnlUsd / next.marginUsedUsd) * 100).toFixed(2))
        : 0;

    return {
      ...next,
      peakFavorablePrice,
      mfePct,
      maePct,
      rMultiple,
      unrealizedPnlUsd,
      unrealizedRoePct,
    };
  });

  return {
    account: {
      ...account,
      balanceUsd: Number(balanceUsd.toFixed(2)),
      orders: updatedOrders,
    },
    changed,
    alerts,
  };
}

export function closeOrCancelPaperOrderPure(
  account: PaperAccountState,
  orderId: string,
  livePrice?: number,
  now = Date.now()
): { account: PaperAccountState; order?: PaperOrder; error?: string } {
  const idx = account.orders.findIndex((o) => o.orderId === orderId);
  if (idx === -1) return { account, error: 'Không tìm thấy lệnh mô phỏng.' };

  const target = account.orders[idx];
  const updatedOrders = [...account.orders];
  let balanceUsd = account.balanceUsd;

  if (target.status === 'PENDING') {
    balanceUsd = Number((balanceUsd + target.marginUsedUsd).toFixed(2));
    const cancelled: PaperOrder = {
      ...target,
      status: 'CANCELLED',
      marginUsedUsd: 0,
      closedAt: now,
      exitReason: 'Hủy lệnh Limit chờ khớp',
      events: [...target.events, { time: now, label: 'Hủy lệnh chờ (Hoàn ký quỹ)', price: target.markPrice }],
    };
    updatedOrders[idx] = cancelled;
    return { account: { ...account, balanceUsd, orders: updatedOrders }, order: cancelled };
  }

  if (target.status !== 'OPEN' && target.status !== 'PARTIAL_TP1') {
    return { account, error: 'Lệnh này đã được đóng trước đó.' };
  }

  const execPrice = livePrice && livePrice > 0 ? livePrice : target.markPrice || target.entryPrice;
  const isLong = target.side === 'LONG';
  const exitFee = execPrice * target.remainingQuantity * PAPER_TAKER_FEE_RATE;
  const grossPnl = isLong
    ? (execPrice - target.entryPrice) * target.remainingQuantity
    : (target.entryPrice - execPrice) * target.remainingQuantity;
  const netPnl = Math.max(-target.marginUsedUsd, grossPnl - exitFee);
  balanceUsd = Number(Math.max(0, balanceUsd + target.marginUsedUsd + netPnl).toFixed(2));

  const riskPerUnit = Math.max(1e-9, Math.abs(target.entryPrice - target.originalStopLoss));
  const move = isLong ? execPrice - target.entryPrice : target.entryPrice - execPrice;

  const closed: PaperOrder = {
    ...target,
    status: 'CLOSED_MANUAL',
    markPrice: execPrice,
    remainingQuantity: 0,
    marginUsedUsd: 0,
    feesPaidUsd: Number((target.feesPaidUsd + exitFee).toFixed(4)),
    realizedPnlUsd: Number((target.realizedPnlUsd + netPnl).toFixed(2)),
    unrealizedPnlUsd: 0,
    unrealizedRoePct: 0,
    rMultiple: Number((move / riskPerUnit).toFixed(2)),
    exitPrice: execPrice,
    exitReason: 'Đóng chủ động theo giá thị trường',
    closedAt: now,
    events: [...target.events, { time: now, label: 'Đóng lệnh thủ công (Market)', price: execPrice }],
  };

  updatedOrders[idx] = closed;
  return { account: { ...account, balanceUsd, orders: updatedOrders }, order: closed };
}

export interface PaperAccountSummary {
  availableBalanceUsd: number;
  marginInUseUsd: number;
  unrealizedPnlUsd: number;
  totalEquityUsd: number;
  realizedPnlUsd: number;
  netReturnPct: number;
  openCount: number;
  pendingCount: number;
  closedCount: number;
  winRatePct: number | null;
  profitFactor: number | null;
}

export function computePaperAccountSummary(account: PaperAccountState): PaperAccountSummary {
  let marginInUseUsd = 0;
  let pendingMarginUsd = 0;
  let unrealizedPnlUsd = 0;
  let openCount = 0;
  let pendingCount = 0;
  let closedCount = 0;
  let wins = 0;
  let grossWinUsd = 0;
  let grossLossUsd = 0;
  let totalRealizedUsd = 0;

  for (const o of account.orders) {
    if (o.status === 'OPEN' || o.status === 'PARTIAL_TP1') {
      openCount++;
      marginInUseUsd += o.marginUsedUsd;
      unrealizedPnlUsd += o.unrealizedPnlUsd;
      totalRealizedUsd += o.realizedPnlUsd;
    } else if (o.status === 'PENDING') {
      pendingCount++;
      pendingMarginUsd += o.marginUsedUsd;
    } else if (o.status !== 'CANCELLED') {
      closedCount++;
      totalRealizedUsd += o.realizedPnlUsd;
      if (o.realizedPnlUsd > 0) {
        wins++;
        grossWinUsd += o.realizedPnlUsd;
      } else if (o.realizedPnlUsd < 0) {
        grossLossUsd += Math.abs(o.realizedPnlUsd);
      }
    }
  }

  const totalEquityUsd = account.balanceUsd + marginInUseUsd + pendingMarginUsd + unrealizedPnlUsd;
  const netReturnPct =
    account.initialBalanceUsd > 0
      ? ((totalEquityUsd - account.initialBalanceUsd) / account.initialBalanceUsd) * 100
      : 0;

  return {
    availableBalanceUsd: Number(account.balanceUsd.toFixed(2)),
    marginInUseUsd: Number(marginInUseUsd.toFixed(2)),
    unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
    totalEquityUsd: Number(totalEquityUsd.toFixed(2)),
    realizedPnlUsd: Number(totalRealizedUsd.toFixed(2)),
    netReturnPct: Number(netReturnPct.toFixed(2)),
    openCount,
    pendingCount,
    closedCount,
    winRatePct: closedCount > 0 ? Number(((wins / closedCount) * 100).toFixed(1)) : null,
    profitFactor:
      grossLossUsd > 0
        ? Number((grossWinUsd / grossLossUsd).toFixed(2))
        : grossWinUsd > 0
        ? 99.9
        : null,
  };
}
