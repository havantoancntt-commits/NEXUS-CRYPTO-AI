import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  RotateCcw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  computeIsolatedLiquidationPrice,
  PAPER_MAKER_FEE_RATE,
  PAPER_TAKER_FEE_RATE,
  PaperAccountSummary,
} from '../engine/paperTrading';
import { PaperAccountState, PaperOrder, PaperOrderType, ScannerRow } from '../engine/types';
import {
  DateRangePreset,
  filterByDateRange,
  formatDurationVi,
  formatPrice,
  groupByDateVi,
} from '../utils/format';
import { DateRangeFilterBar } from './DateRangeFilterBar';
import { LiveClockText } from './LiveClockText';
import { useLocale } from '../i18n/LocaleContext';

export interface PaperOrderDraft {
  symbol: string;
  side: 'LONG' | 'SHORT';
  stopLoss?: number;
  takeProfit1?: number;
  takeProfit2?: number;
  signalId?: string;
}

interface PaperTradingViewProps {
  account: PaperAccountState;
  summary: PaperAccountSummary;
  priceMap: Record<string, number>;
  scannerRows: ScannerRow[];
  draft?: PaperOrderDraft | null;
  onClearDraft?: () => void;
  onPlaceOrder: (payload: {
    symbol: string;
    side: 'LONG' | 'SHORT';
    orderType: PaperOrderType;
    leverage: number;
    quantity: number;
    limitPrice?: number;
    stopLoss: number;
    takeProfit1?: number;
    takeProfit2: number;
    trailingStopPct?: number;
    autoBreakeven: boolean;
    signalId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onModifyOrder: (
    orderId: string,
    patch: { stopLoss?: number; takeProfit2?: number; trailingStopPct?: number; autoBreakeven?: boolean }
  ) => Promise<{ ok: boolean; error?: string }>;
  onCloseOrCancelOrder: (orderId: string) => Promise<{ ok: boolean; error?: string }>;
  onResetAccount: (initialBalanceUsd: number) => Promise<void>;
}

const LEVERAGES = [1, 2, 3, 5, 10, 20];

export const PaperTradingView: React.FC<PaperTradingViewProps> = ({
  account,
  summary,
  priceMap,
  scannerRows,
  draft,
  onClearDraft,
  onPlaceOrder,
  onModifyOrder,
  onCloseOrCancelOrder,
  onResetAccount,
}) => {
  const { locale, t, td, fmtFullDateTime, fmtRelTime, fmtSession } = useLocale();
  const symbolOptions = useMemo(() => {
    const base = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'LINKUSDT', 'AVAXUSDT'];
    for (const r of scannerRows.slice(0, 20)) {
      if (!base.includes(r.ticker.symbol)) base.push(r.ticker.symbol);
    }
    return base;
  }, [scannerRows]);

  const [symbol, setSymbol] = useState(draft?.symbol || 'BTCUSDT');
  const [side, setSide] = useState<'LONG' | 'SHORT'>(draft?.side || 'LONG');
  const [orderType, setOrderType] = useState<PaperOrderType>('MARKET');
  const [leverage, setLeverage] = useState(5);
  const [marginPct, setMarginPct] = useState(15);
  const [quantity, setQuantity] = useState('0.05');
  const [limitPrice, setLimitPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit1, setTakeProfit1] = useState('');
  const [takeProfit2, setTakeProfit2] = useState('');
  const [autoBreakeven, setAutoBreakeven] = useState(true);
  const [trailingStopPct, setTrailingStopPct] = useState('0');
  const [signalId, setSignalId] = useState<string | undefined>(draft?.signalId);

  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [orderTab, setOrderTab] = useState<'active' | 'history'>('active');
  const [datePreset, setDatePreset] = useState<DateRangePreset>('ALL');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editSl, setEditSl] = useState('');
  const [editTp2, setEditTp2] = useState('');
  const [editTrail, setEditTrail] = useState('');

  const livePrice = priceMap[symbol] || scannerRows.find((r) => r.ticker.symbol === symbol)?.ticker.price || 0;

  // Apply pre-filled draft from AI Signal / Coin Analysis
  useEffect(() => {
    if (!draft) return;
    setSymbol(draft.symbol);
    setSide(draft.side);
    setSignalId(draft.signalId);
    const ref = priceMap[draft.symbol] || livePrice;
    if (draft.stopLoss) setStopLoss(String(Number(draft.stopLoss.toFixed(4))));
    if (draft.takeProfit1) setTakeProfit1(String(Number(draft.takeProfit1.toFixed(4))));
    if (draft.takeProfit2) setTakeProfit2(String(Number(draft.takeProfit2.toFixed(4))));
    if (ref > 0) {
      setLimitPrice(String(Number(ref.toFixed(4))));
      const targetMargin = Math.max(50, summary.availableBalanceUsd * 0.15);
      const qty = (targetMargin * leverage) / ref;
      setQuantity(qty >= 1 ? qty.toFixed(2) : qty.toFixed(4));
    }
    setFormMsg({
      type: 'ok',
      text: t(
        `Đã nạp thông số từ tín hiệu ${draft.symbol} (${draft.side}). Kiểm tra mức SL/TP trước khi vào lệnh.`,
        `Loaded parameters from ${draft.symbol} (${draft.side}) signal. Review SL/TP levels before submitting.`
      ),
    });
    onClearDraft?.();
  }, [draft]);

  // Auto-populate sensible SL/TP/Qty when switching coin manually without draft
  const applyDefaultLevels = (sym: string, targetSide: 'LONG' | 'SHORT', pctOverride?: number) => {
    const p = priceMap[sym] || scannerRows.find((r) => r.ticker.symbol === sym)?.ticker.price || 0;
    if (p <= 0) return;
    const dec = p >= 100 ? 2 : p >= 1 ? 4 : 6;
    setLimitPrice(p.toFixed(dec));
    if (targetSide === 'LONG') {
      setStopLoss((p * 0.985).toFixed(dec));
      setTakeProfit1((p * 1.018).toFixed(dec));
      setTakeProfit2((p * 1.036).toFixed(dec));
    } else {
      setStopLoss((p * 1.015).toFixed(dec));
      setTakeProfit1((p * 0.982).toFixed(dec));
      setTakeProfit2((p * 0.964).toFixed(dec));
    }
    const usePct = pctOverride ?? marginPct;
    const marginBudget = Math.max(20, summary.availableBalanceUsd * (usePct / 100));
    const q = (marginBudget * leverage) / p;
    setQuantity(q >= 10 ? q.toFixed(2) : q.toFixed(4));
  };

  useEffect(() => {
    if (livePrice > 0 && !stopLoss && !takeProfit2) {
      applyDefaultLevels(symbol, side);
    }
  }, [livePrice]);

  const execPrice = orderType === 'LIMIT' && Number(limitPrice) > 0 ? Number(limitPrice) : livePrice;
  const qtyNum = Math.max(0, Number(quantity) || 0);
  const notionalUsd = execPrice * qtyNum;
  const requiredMarginUsd = notionalUsd / Math.max(1, leverage);
  const estFeeUsd = notionalUsd * (orderType === 'MARKET' ? PAPER_TAKER_FEE_RATE : PAPER_MAKER_FEE_RATE);
  const estLiqPrice = execPrice > 0 ? computeIsolatedLiquidationPrice(execPrice, leverage, side) : 0;
  const slNum = Number(stopLoss) || 0;
  const tp2Num = Number(takeProfit2) || 0;
  const estRR =
    execPrice > 0 && slNum > 0 && tp2Num > 0 && Math.abs(execPrice - slNum) > 0
      ? Number((Math.abs(tp2Num - execPrice) / Math.abs(execPrice - slNum)).toFixed(2))
      : 0;

  const activeOrders = useMemo(
    () =>
      account.orders.filter(
        (o) => o.status === 'PENDING' || o.status === 'OPEN' || o.status === 'PARTIAL_TP1'
      ),
    [account.orders]
  );
  const historyOrders = useMemo(
    () =>
      account.orders.filter(
        (o) => o.status !== 'PENDING' && o.status !== 'OPEN' && o.status !== 'PARTIAL_TP1'
      ),
    [account.orders]
  );

  const visibleOrders = useMemo(() => {
    const base = orderTab === 'active' ? activeOrders : historyOrders;
    return filterByDateRange(
      base,
      (o) => o.closedAt || o.filledAt || o.createdAt,
      datePreset,
      customFrom,
      customTo
    );
  }, [orderTab, activeOrders, historyOrders, datePreset, customFrom, customTo]);

  const groupedOrders = useMemo(
    () => groupByDateVi(visibleOrders, (o) => o.closedAt || o.filledAt || o.createdAt, Date.now(), locale),
    [visibleOrders, locale]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormMsg(null);
    const res = await onPlaceOrder({
      symbol,
      side,
      orderType,
      leverage,
      quantity: qtyNum,
      limitPrice: orderType === 'LIMIT' ? Number(limitPrice) : undefined,
      stopLoss: Number(stopLoss),
      takeProfit1: Number(takeProfit1) > 0 ? Number(takeProfit1) : undefined,
      takeProfit2: Number(takeProfit2),
      trailingStopPct: Number(trailingStopPct) > 0 ? Number(trailingStopPct) : undefined,
      autoBreakeven,
      signalId,
    });
    setSubmitting(false);
    if (res.ok) {
      setFormMsg({
        type: 'ok',
        text: t(
          `Đã gửi lệnh mô phỏng ${orderType} ${side} ${symbol} theo giá thị trường thực tế.`,
          `Submitted paper ${orderType} ${side} order on ${symbol} at live market price.`
        ),
      });
      setSignalId(undefined);
    } else {
      setFormMsg({ type: 'err', text: res.error || t('Không thể đặt lệnh.', 'Unable to place order.') });
    }
  };

  const handleQuickCapitalPct = (pct: number) => {
    setMarginPct(pct);
    if (execPrice <= 0) return;
    const marginBudget = Math.max(10, summary.availableBalanceUsd * (pct / 100));
    const q = (marginBudget * leverage) / execPrice;
    setQuantity(q >= 10 ? q.toFixed(2) : q.toFixed(4));
  };

  const handleStartEdit = (order: PaperOrder) => {
    setEditingOrderId(order.orderId);
    setEditSl(String(order.stopLoss));
    setEditTp2(String(order.takeProfit2));
    setEditTrail(String(order.trailingStopPct || 0));
  };

  const handleSaveEdit = async (orderId: string) => {
    const res = await onModifyOrder(orderId, {
      stopLoss: Number(editSl),
      takeProfit2: Number(editTp2),
      trailingStopPct: Number(editTrail),
    });
    if (res.ok) {
      setEditingOrderId(null);
    } else {
      setFormMsg({ type: 'err', text: res.error || t('Không thể cập nhật SL/TP.', 'Unable to update SL/TP.') });
    }
  };

  const handleMoveToBreakeven = async (order: PaperOrder) => {
    const bePrice =
      order.side === 'LONG' ? order.entryPrice * 1.0006 : order.entryPrice * 0.9994;
    const res = await onModifyOrder(order.orderId, {
      stopLoss: Number(bePrice.toFixed(6)),
      autoBreakeven: true,
    });
    if (!res.ok) {
      setFormMsg({
        type: 'err',
        text: res.error || t('Giá hiện tại chưa đủ xa để dời SL về hòa vốn.', 'Current price is not far enough in profit to move SL to breakeven.'),
      });
    }
  };

  const statusLabel = (s: PaperOrder['status']) => {
    switch (s) {
      case 'PENDING':
        return t('CHỜ KHỚP LIMIT', 'PENDING LIMIT');
      case 'OPEN':
        return t('ĐANG MỞ', 'OPEN');
      case 'PARTIAL_TP1':
        return t('ĐÃ CHỐT TP1 (50%)', 'PARTIAL TP1 (50%)');
      case 'CLOSED_TP':
        return t('CHỐT LỜI TP', 'CLOSED TP');
      case 'CLOSED_SL':
        return t('CHẠM STOP LOSS', 'STOPPED OUT (SL)');
      case 'CLOSED_MANUAL':
        return t('ĐÓNG THỦ CÔNG', 'CLOSED MANUAL');
      case 'LIQUIDATED':
        return t('THANH LÝ', 'LIQUIDATED');
      case 'CANCELLED':
        return t('ĐÃ HỦY', 'CANCELLED');
    }
  };

  return (
    <div className="space-y-4">
      {/* Paper Account Top Equity Bar */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
          <div className="text-stone-400 font-sans">{t('Tổng Tài sản (Equity)', 'Total Equity')}</div>
          <div className="mt-1 text-lg font-bold text-stone-50">${summary.totalEquityUsd.toLocaleString('en-US')}</div>
          <div className={`text-[11px] ${summary.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {summary.netReturnPct >= 0 ? '+' : ''}{summary.netReturnPct}% {t('so với gốc', 'vs initial')}
          </div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
          <div className="text-stone-400 font-sans">{t('Vốn khả dụng / Ký quỹ', 'Available / Margin')}</div>
          <div className="mt-1 text-lg font-bold text-amber-300">${summary.availableBalanceUsd.toLocaleString('en-US')}</div>
          <div className="text-[11px] text-stone-400">{t('Đang ký quỹ:', 'In Margin:')} ${summary.marginInUseUsd.toLocaleString('en-US')}</div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
          <div className="text-stone-400 font-sans">{t('PnL Chưa chốt (Live)', 'Unrealized PnL (Live)')}</div>
          <div className={`mt-1 text-lg font-bold ${summary.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {summary.unrealizedPnlUsd >= 0 ? '+' : ''}${summary.unrealizedPnlUsd.toFixed(2)}
          </div>
          <div className="text-[11px] text-stone-400">
            {summary.openCount} {t('mở', 'open')} · {summary.pendingCount} {t('chờ Limit', 'pending Limit')}
          </div>
        </div>

        <div className="rounded-xl border border-stone-800 bg-[#12100E] p-3.5">
          <div className="text-stone-400 font-sans">{t('PnL Đã chốt & Win Rate', 'Realized PnL & Win Rate')}</div>
          <div className={`mt-1 text-lg font-bold ${summary.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {summary.realizedPnlUsd >= 0 ? '+' : ''}${summary.realizedPnlUsd.toFixed(2)}
          </div>
          <div className="text-[11px] text-stone-400">
            Win Rate: {summary.winRatePct !== null ? `${summary.winRatePct}%` : '—'} · PF {summary.profitFactor ?? '—'}
          </div>
        </div>

        <div className="col-span-2 md:col-span-1 rounded-xl border border-stone-800 bg-[#12100E] p-3.5 flex flex-col justify-between">
          <div className="text-stone-400 font-sans">{t('Tài khoản Mô phỏng', 'Paper Account')}</div>
          <button
            type="button"
            onClick={() => onResetAccount(10000)}
            className="mt-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs font-sans font-medium text-stone-200 hover:bg-stone-800 min-h-[38px]"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
            <span>{t('Đặt lại $10,000', 'Reset $10,000')}</span>
          </button>
        </div>
      </div>

      {/* Main Grid: Order Ticket (Left) + Smart Order Tracker (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Institutional Order Ticket */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3.5"
        >
          <div className="space-y-1.5 border-b border-stone-800/80 pb-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-stone-100">{t('Đặt lệnh Mô phỏng Thời gian thực', 'Live Paper Order Ticket')}</h3>
              </div>
              <span className="font-mono text-xs text-amber-300">
                {livePrice > 0 ? formatPrice(livePrice) : t('Đang nạp giá', 'Loading price')}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-stone-400">
              <span>{t('Giờ khớp thị trường', 'Market Clock')}</span>
              <LiveClockText className="text-stone-300" />
            </div>
          </div>

          {/* Pair & Order Type */}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div>
              <label htmlFor="pt-symbol" className="block text-stone-400 mb-1">{t('Cặp giao dịch', 'Trading Pair')}</label>
              <select
                id="pt-symbol"
                value={symbol}
                onChange={(e) => {
                  const nextSym = e.target.value;
                  setSymbol(nextSym);
                  applyDefaultLevels(nextSym, side);
                }}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
              >
                {symbolOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <span className="block text-stone-400 mb-1">{t('Loại lệnh', 'Order Type')}</span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1">
                {(['MARKET', 'LIMIT'] as const).map((ordType) => (
                  <button
                    key={ordType}
                    type="button"
                    onClick={() => setOrderType(ordType)}
                    className={`py-1.5 rounded text-xs font-semibold min-h-[30px] ${
                      orderType === ordType ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {ordType}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* LONG / SHORT Switch */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setSide('LONG');
                applyDefaultLevels(symbol, 'LONG');
              }}
              className={`py-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 min-h-[42px] ${
                side === 'LONG'
                  ? 'bg-emerald-600 text-white'
                  : 'border border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              <span>{t('MUA / LONG', 'BUY / LONG')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSide('SHORT');
                applyDefaultLevels(symbol, 'SHORT');
              }}
              className={`py-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 min-h-[42px] ${
                side === 'SHORT'
                  ? 'bg-rose-600 text-white'
                  : 'border border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
              }`}
            >
              <TrendingDown className="w-4 h-4" />
              <span>{t('BÁN / SHORT', 'SELL / SHORT')}</span>
            </button>
          </div>

          {/* Leverage Selector */}
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-stone-400">
              <span>{t('Đòn bẩy Isolated', 'Isolated Leverage')}</span>
              <span className="font-mono font-bold text-amber-300">{leverage}x</span>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {LEVERAGES.map((lev) => (
                <button
                  key={lev}
                  type="button"
                  onClick={() => setLeverage(lev)}
                  className={`py-1.5 rounded font-mono text-xs min-h-[34px] ${
                    leverage === lev
                      ? 'bg-amber-500/20 border border-amber-400/60 text-amber-300 font-bold'
                      : 'border border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {lev}x
                </button>
              ))}
            </div>
          </div>

          {/* Limit Price + Quantity + Capital Quick % */}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            {orderType === 'LIMIT' ? (
              <div>
                <label htmlFor="pt-limit" className="block text-stone-400 mb-1">{t('Giá Limit ($)', 'Limit Price ($)')}</label>
                <input
                  id="pt-limit"
                  type="number"
                  step="any"
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
            ) : (
              <div>
                <span className="block text-stone-400 mb-1">{t('Giá khớp Market ước tính', 'Est. Market Fill')}</span>
                <div className="rounded-lg border border-stone-800 bg-[#0A0908] px-3 py-2 font-mono text-stone-200 min-h-[40px] flex items-center">
                  {livePrice > 0 ? formatPrice(livePrice) : '—'}
                </div>
              </div>
            )}
            <div>
              <label htmlFor="pt-qty" className="block text-stone-400 mb-1">
                {t('Khối lượng', 'Quantity')} ({symbol.replace('USDT', '')})
              </label>
              <input
                id="pt-qty"
                type="number"
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5 text-xs font-mono">
            {[10, 25, 50, 75].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => handleQuickCapitalPct(pct)}
                className={`py-1.5 rounded border text-center min-h-[32px] ${
                  marginPct === pct
                    ? 'border-amber-500/60 bg-amber-500/10 text-amber-300'
                    : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
                }`}
              >
                {pct}% {t('vốn', 'cap')}
              </button>
            ))}
          </div>

          {/* SL / TP1 / TP2 */}
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>
              <label htmlFor="pt-sl" className="block text-rose-400 mb-1">Stop Loss ($)</label>
              <input
                id="pt-sl"
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 font-mono text-stone-100 min-h-[40px]"
              />
            </div>
            <div>
              <label htmlFor="pt-tp1" className="block text-emerald-400 mb-1">TP1 50% ($)</label>
              <input
                id="pt-tp1"
                type="number"
                step="any"
                value={takeProfit1}
                onChange={(e) => setTakeProfit1(e.target.value)}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 font-mono text-stone-100 min-h-[40px]"
              />
            </div>
            <div>
              <label htmlFor="pt-tp2" className="block text-emerald-400 mb-1">{t('TP2 Mục tiêu ($)', 'TP2 Target ($)')}</label>
              <input
                id="pt-tp2"
                type="number"
                step="any"
                value={takeProfit2}
                onChange={(e) => setTakeProfit2(e.target.value)}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-2.5 py-2 font-mono text-stone-100 min-h-[40px]"
              />
            </div>
          </div>

          {/* Smart Protection Controls */}
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="pt-autobe" className="text-stone-200 flex items-center gap-1.5 cursor-pointer">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('Tự động Dời SL Hòa vốn (+1R)', 'Auto-Move SL to Breakeven (+1R)')}</span>
              </label>
              <input
                id="pt-autobe"
                type="checkbox"
                checked={autoBreakeven}
                onChange={(e) => setAutoBreakeven(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="pt-trail" className="text-stone-300">{t('Trailing Stop thông minh (%)', 'Smart Trailing Stop (%)')}</label>
              <input
                id="pt-trail"
                type="number"
                step="0.2"
                min={0}
                max={20}
                value={trailingStopPct}
                onChange={(e) => setTrailingStopPct(e.target.value)}
                className="w-24 rounded border border-stone-700 bg-[#12100E] px-2 py-1 text-right font-mono text-stone-100"
              />
            </div>
          </div>

          {/* Pre-trade Margin & Risk Preview */}
          <div className="rounded-lg border border-stone-800 bg-[#0A0908] p-2.5 grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
            <div>
              <span className="text-stone-400">{t('Ký quỹ / Phí:', 'Margin / Fee:')} </span>
              <span className="text-stone-100">${requiredMarginUsd.toFixed(2)} / ${estFeeUsd.toFixed(2)}</span>
            </div>
            <div className="text-right">
              <span className="text-stone-400">{t('R:R ước tính:', 'Est. R:R:')} </span>
              <span className="text-amber-300">1 : {estRR}</span>
            </div>
            <div>
              <span className="text-stone-400">{t('Danh nghĩa:', 'Notional:')} </span>
              <span className="text-stone-200">${notionalUsd.toFixed(0)}</span>
            </div>
            <div className="text-right">
              <span className="text-stone-400">{t('Thanh lý:', 'Est. Liq:')} </span>
              <span className="text-amber-300">{estLiqPrice > 0 ? formatPrice(estLiqPrice) : t('Không', 'None')}</span>
            </div>
          </div>

          {formMsg && (
            <div
              role="status"
              className={`rounded-lg border px-3 py-2 text-xs ${
                formMsg.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-950/20 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-950/20 text-rose-200'
              }`}
            >
              {formMsg.text}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || livePrice <= 0}
            className={`w-full rounded-lg py-2.5 text-xs font-bold text-white transition-colors min-h-[44px] disabled:opacity-50 ${
              side === 'LONG' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
            }`}
          >
            {submitting
              ? t('Đang khớp lệnh...', 'Submitting order...')
              : `${orderType === 'MARKET' ? t('Vào lệnh ngay', 'Execute Market') : t('Đặt lệnh chờ Limit', 'Place Limit')} ${side} ${symbol}`}
          </button>
        </form>

        {/* Smart Order & Position Tracking Panel */}
        <div className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3.5">
          <div className="space-y-2.5 border-b border-stone-800/80 pb-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-stone-100">{t('Theo dõi Lệnh Thông minh (Live Mark-to-Market)', 'Smart Order Tracker (Live Mark-to-Market)')}</h3>
                <p className="text-[11px] text-stone-400">
                  {t(
                    'Tự động đối chiếu WebSocket · Trailing Stop · Auto-BE · TP1/TP2 · Thanh lý Isolated',
                    'Auto WebSocket mark-to-market · Trailing Stop · Auto-BE · TP1/TP2 · Isolated Liquidation'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setOrderTab('active')}
                  className={`px-2.5 py-1 rounded font-medium min-h-[30px] ${
                    orderTab === 'active' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {t('Đang chạy', 'Active')} ({activeOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOrderTab('history')}
                  className={`px-2.5 py-1 rounded font-medium min-h-[30px] ${
                    orderTab === 'history' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {t('Lịch sử', 'History')} ({historyOrders.length})
                </button>
              </div>
            </div>

            <DateRangeFilterBar
              compact
              preset={datePreset}
              onPresetChange={setDatePreset}
              customFrom={customFrom}
              customTo={customTo}
              onCustomFromChange={setCustomFrom}
              onCustomToChange={setCustomTo}
              totalFilteredCount={visibleOrders.length}
              testIdPrefix="paper-date"
            />
          </div>

          {orderTab === 'active' && visibleOrders.length === 0 && (
            <div
              data-testid="paper-active-empty"
              className="rounded-lg border border-stone-800 bg-[#0A0908] px-4 py-10 text-center text-xs text-stone-400"
            >
              {activeOrders.length === 0
                ? t(
                    'Chưa có lệnh mô phỏng nào đang mở hoặc chờ khớp. Hãy đặt lệnh ở bảng bên trái hoặc vào từ một Tín hiệu AI.',
                    'No active or pending paper orders yet. Submit an order on the left or open one from an AI Signal.'
                  )
                : t('Không có lệnh đang chạy nào trong khoảng ngày đã chọn.', 'No active orders match the selected date range.')}
            </div>
          )}

          {orderTab === 'history' && visibleOrders.length === 0 && (
            <div className="rounded-lg border border-stone-800 bg-[#0A0908] px-4 py-10 text-center text-xs text-stone-400">
              {historyOrders.length === 0
                ? t('Chưa có lệnh nào đã đóng trong lịch sử tài khoản mô phỏng.', 'No closed orders in paper trading history yet.')
                : t('Không có lệnh lịch sử nào trong khoảng ngày đã chọn.', 'No closed orders match the selected date range.')}
            </div>
          )}

          <div className="space-y-4 max-h-[640px] overflow-y-auto pr-1">
            {groupedOrders.map((group) => {
              const dayPnl = group.items.reduce((acc, o) => {
                const isAct = o.status === 'OPEN' || o.status === 'PARTIAL_TP1' || o.status === 'PENDING';
                const val = isAct && o.status !== 'PENDING' ? o.unrealizedPnlUsd : o.realizedPnlUsd;
                return acc + val;
              }, 0);
              return (
                <div key={group.dayKey} className="space-y-2.5">
                  <div
                    data-testid={`paper-date-group-${group.dayKey}`}
                    className="flex items-center justify-between border-b border-stone-800/70 pb-1 text-[11px]"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-stone-300">
                      <CalendarClock className="w-3.5 h-3.5 text-amber-400" />
                      <span>{group.label}</span>
                    </span>
                    <span className="font-mono tabular-nums text-stone-400">
                      {group.items.length} {t('lệnh', 'orders')} ·{' '}
                      <strong className={dayPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {dayPnl >= 0 ? '+' : ''}${dayPnl.toFixed(2)}
                      </strong>
                    </span>
                  </div>

                  {group.items.map((order) => {
              const liveCur = priceMap[order.symbol] || order.markPrice || order.entryPrice;
              const isActive = order.status === 'OPEN' || order.status === 'PARTIAL_TP1' || order.status === 'PENDING';
              const isLong = order.side === 'LONG';
              const totalSpan = isLong
                ? order.takeProfit2 - order.stopLoss
                : order.stopLoss - order.takeProfit2;
              const progressPct =
                totalSpan > 0
                  ? Math.max(
                      0,
                      Math.min(
                        100,
                        ((isLong ? liveCur - order.stopLoss : order.stopLoss - liveCur) / totalSpan) * 100
                      )
                    )
                  : 50;
              const entryBarPct =
                totalSpan > 0
                  ? Math.max(
                      0,
                      Math.min(
                        100,
                        ((isLong ? order.entryPrice - order.stopLoss : order.stopLoss - order.entryPrice) /
                          totalSpan) *
                          100
                      )
                    )
                  : 50;
              const inProfitZone = progressPct >= entryBarPct;

              const pnlVal = isActive && order.status !== 'PENDING' ? order.unrealizedPnlUsd : order.realizedPnlUsd;
              const isEditing = editingOrderId === order.orderId;
              const isExpanded = expandedOrderId === order.orderId;

              return (
                <div
                  key={order.orderId}
                  data-testid={`paper-order-${order.symbol}`}
                  className="rounded-lg border border-stone-800 bg-[#0A0908] p-3.5 space-y-2.5 text-xs"
                >
                  {/* Header Row */}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-stone-100">{order.symbol}</span>
                        <span
                          className={`font-mono font-bold ${
                            isLong ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {order.side} {order.leverage}x
                        </span>
                        <span className="text-stone-500">·</span>
                        <span className="font-mono text-[11px] text-amber-300">{statusLabel(order.status)}</span>
                      </div>

                      <div className="text-right font-mono tabular-nums">
                        <span
                          className={`text-sm font-bold ${
                            pnlVal >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {pnlVal >= 0 ? '+' : ''}${pnlVal.toFixed(2)}
                        </span>
                        {order.status !== 'PENDING' && isActive && (
                          <span
                            className={`ml-1.5 text-[11px] ${
                              order.unrealizedRoePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            ({order.unrealizedRoePct >= 0 ? '+' : ''}{order.unrealizedRoePct}% ROE)
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Date, Session & Holding Duration Line */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-400">
                      <span>
                        {t('Đặt:', 'Placed:')} {fmtFullDateTime(order.createdAt)}
                        {order.filledAt && order.filledAt !== order.createdAt
                          ? ` · ${t('Khớp:', 'Filled:')} ${fmtFullDateTime(order.filledAt)}`
                          : ''}
                        {order.closedAt ? ` · ${t('Đóng:', 'Closed:')} ${fmtFullDateTime(order.closedAt)}` : ''}
                      </span>
                      <span className="text-stone-300">
                        {order.status === 'PENDING'
                          ? `${t('Chờ khớp:', 'Pending:')} ${formatDurationVi(Math.max(0, Date.now() - order.createdAt), locale)}`
                          : order.closedAt
                          ? `${t('Giữ lệnh:', 'Held:')} ${formatDurationVi(Math.max(0, order.closedAt - (order.filledAt || order.createdAt)), locale)}`
                          : `${t('Đang giữ:', 'Holding:')} ${formatDurationVi(Math.max(0, Date.now() - (order.filledAt || order.createdAt)), locale)}`}{' '}
                        · {fmtSession(order.filledAt || order.createdAt)}
                      </span>
                    </div>
                  </div>

                  {/* Visual SL -> Entry -> Live Price -> TP Progress Track */}
                  <div className="space-y-1">
                    <div className="relative h-2 rounded-full bg-stone-800 overflow-hidden">
                      <div
                        className={`absolute top-0 bottom-0 left-0 ${
                          inProfitZone ? 'bg-emerald-500/50' : 'bg-rose-500/45'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                      <div
                        title={t('Giá vào lệnh', 'Entry Price')}
                        className="absolute top-0 bottom-0 w-0.5 bg-stone-200"
                        style={{ left: `${entryBarPct}%` }}
                      />
                      <div
                        title={t('Giá thị trường hiện tại', 'Current Market Price')}
                        className="absolute top-0 bottom-0 w-1.5 -ml-0.5 rounded-full bg-amber-400"
                        style={{ left: `${progressPct}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] font-mono tabular-nums text-stone-400">
                      <span className="text-rose-400/90">SL {formatPrice(order.stopLoss)}</span>
                      <span className="text-amber-300">{t('TT:', 'Mkt:')} {formatPrice(liveCur)}</span>
                      <span className="text-emerald-400/90">TP {formatPrice(order.takeProfit2)}</span>
                    </div>
                  </div>

                  {/* Metrics Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-stone-400">{t('Entry · KL', 'Entry · Qty')}</div>
                      <div className="text-stone-100">
                        {formatPrice(order.entryPrice)} · {isActive ? order.remainingQuantity : order.initialQuantity}
                      </div>
                    </div>
                    <div>
                      <div className="text-stone-400">R-Multiple</div>
                      <div className={order.rMultiple >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {order.rMultiple >= 0 ? '+' : ''}{order.rMultiple}R
                      </div>
                    </div>
                    <div>
                      <div className="text-stone-400">MFE / MAE</div>
                      <div className="text-stone-200">+{order.mfePct}% / {order.maePct}%</div>
                    </div>
                    <div>
                      <div className="text-stone-400">{t('Thanh lý', 'Liq. Price')}</div>
                      <div className="text-amber-300">
                        {order.liquidationPrice > 0 ? formatPrice(order.liquidationPrice) : t('Không', 'None')}
                      </div>
                    </div>
                  </div>

                  {/* Inline Smart Protection Editor */}
                  {isEditing && (
                    <div className="rounded-md border border-amber-500/40 bg-[#12100E] p-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 items-end text-[11px]">
                      <div>
                        <label className="block text-rose-400 mb-1">{t('SL mới ($)', 'New SL ($)')}</label>
                        <input
                          type="number"
                          step="any"
                          value={editSl}
                          onChange={(e) => setEditSl(e.target.value)}
                          className="w-full rounded border border-stone-700 bg-[#0A0908] px-2 py-1.5 font-mono text-stone-100"
                        />
                      </div>
                      <div>
                        <label className="block text-emerald-400 mb-1">{t('TP2 mới ($)', 'New TP2 ($)')}</label>
                        <input
                          type="number"
                          step="any"
                          value={editTp2}
                          onChange={(e) => setEditTp2(e.target.value)}
                          className="w-full rounded border border-stone-700 bg-[#0A0908] px-2 py-1.5 font-mono text-stone-100"
                        />
                      </div>
                      <div>
                        <label className="block text-stone-300 mb-1">Trailing (%)</label>
                        <input
                          type="number"
                          step="0.2"
                          value={editTrail}
                          onChange={(e) => setEditTrail(e.target.value)}
                          className="w-full rounded border border-stone-700 bg-[#0A0908] px-2 py-1.5 font-mono text-stone-100"
                        />
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(order.orderId)}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded nexus-cta-gold px-2 py-1.5 font-semibold"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{t('Lưu', 'Save')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingOrderId(null)}
                          className="rounded border border-stone-700 px-2 py-1.5 text-stone-300"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Footer Actions & Timeline Toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-800/70 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 text-stone-400">
                      {order.autoBreakeven && (
                        <span className="text-amber-400">
                          {order.breakevenMoved ? t('Đã dời SL Hòa vốn', 'Moved SL to BE') : t('Auto-BE bật', 'Auto-BE On')}
                        </span>
                      )}
                      {order.trailingStopPct && (
                        <span className="text-amber-300">· Trailing {order.trailingStopPct}%</span>
                      )}
                      {order.exitReason && <span className="text-stone-300">· {td(order.exitReason)}</span>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedOrderId(isExpanded ? null : order.orderId)}
                        className="inline-flex items-center gap-1 text-stone-400 hover:text-stone-200"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>{t('Nhật ký', 'Log')} ({order.events.length})</span>
                        {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>

                      {isActive && (
                        <>
                          {order.status !== 'PENDING' && !order.breakevenMoved && (
                            <button
                              type="button"
                              onClick={() => handleMoveToBreakeven(order)}
                              className="text-amber-400 hover:text-amber-300 font-medium"
                            >
                              {t('Dời SL Hòa vốn', 'Move SL to BE')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleStartEdit(order)}
                            className="inline-flex items-center gap-1 text-stone-300 hover:text-white"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>{t('Sửa SL/TP', 'Edit SL/TP')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onCloseOrCancelOrder(order.orderId)}
                            className="rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 font-semibold text-rose-300 hover:bg-rose-500/20"
                          >
                            {order.status === 'PENDING' ? t('Hủy lệnh', 'Cancel Order') : t('Đóng Market', 'Close Market')}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Expandable Order Lifecycle Timeline */}
                  {isExpanded && (
                    <div className="rounded bg-[#14120F] border border-stone-800/80 p-2.5 space-y-1 text-[11px] font-mono tabular-nums">
                      {order.events.map((ev, idx) => {
                        const deltaMs = Math.max(0, ev.time - order.createdAt);
                        return (
                          <div key={idx} className="flex flex-wrap items-center justify-between gap-2 text-stone-300">
                            <span>• {td(ev.label)} @ {formatPrice(ev.price)}</span>
                            <span className="text-stone-400">
                              {fmtFullDateTime(ev.time)}
                              {idx > 0 ? ` (+${formatDurationVi(deltaMs, locale)})` : ` · ${fmtRelTime(ev.time)}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
