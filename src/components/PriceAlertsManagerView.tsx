import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  Crosshair,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  AlertCategoryFilter,
  AlertPriorityFilter,
  computeDistanceToThresholdPct,
  countAlertsByPriority,
  filterAlerts,
  normalizeAlertPriorityTier,
} from '../engine/priceAlerts';
import {
  AlertEvent,
  PriceAlertCondition,
  PriceAlertRule,
  ScannerRow,
} from '../engine/types';
import { formatPrice } from '../utils/format';
import { BrowserPushPermission } from '../utils/notifications';
import { PaperOrderDraft } from './PaperTradingView';
import { PWAInstallButton } from './PWAInstallButton';
import { useLocale } from '../i18n/LocaleContext';

export interface PriceAlertDraft {
  symbol: string;
  condition?: PriceAlertCondition;
  targetPrice?: number;
  zoneMin?: number;
  zoneMax?: number;
  suggestedSide?: 'LONG' | 'SHORT';
  note?: string;
}

interface PriceAlertsManagerViewProps {
  rules: PriceAlertRule[];
  alerts: AlertEvent[];
  priceMap: Record<string, number>;
  scannerRows: ScannerRow[];
  draft?: PriceAlertDraft | null;
  pushPermission: BrowserPushPermission;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onRequestPushPermission: () => Promise<void>;
  onSendTestPush: () => void;
  onClearDraft?: () => void;
  onCreateRule: (payload: {
    symbol: string;
    condition: PriceAlertCondition;
    targetPrice?: number;
    zoneMin?: number;
    zoneMax?: number;
    note?: string;
    suggestedSide?: 'LONG' | 'SHORT';
    repeatMode: 'ONCE' | 'RECURRING';
    pushEnabled: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateRule: (
    id: string,
    patch: { status?: 'ACTIVE' | 'PAUSED'; pushEnabled?: boolean; repeatMode?: 'ONCE' | 'RECURRING' }
  ) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
  onAckAlerts: (id?: string) => void;
  onDeleteAlert: (id: string) => Promise<void>;
  onClearReadAlerts: () => Promise<void>;
  onOpenCoin?: (symbol: string) => void;
  onOpenPaperTrade?: (draft: PaperOrderDraft) => void;
}

export const PriceAlertsManagerView: React.FC<PriceAlertsManagerViewProps> = ({
  rules,
  alerts,
  priceMap,
  scannerRows,
  draft,
  pushPermission,
  soundEnabled,
  onToggleSound,
  onRequestPushPermission,
  onSendTestPush,
  onClearDraft,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
  onAckAlerts,
  onDeleteAlert,
  onClearReadAlerts,
  onOpenCoin,
  onOpenPaperTrade,
}) => {
  const { t, td, fmtFullDateTime, fmtShortDateTime } = useLocale();
  const symbolOptions = useMemo(() => {
    const base = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'LINKUSDT', 'AVAXUSDT', 'PEPEUSDT'];
    for (const r of scannerRows.slice(0, 25)) {
      if (!base.includes(r.ticker.symbol)) base.push(r.ticker.symbol);
    }
    if (draft?.symbol && !base.includes(draft.symbol)) base.unshift(draft.symbol);
    return base;
  }, [scannerRows, draft]);

  const [symbol, setSymbol] = useState(draft?.symbol || 'BTCUSDT');
  const [condition, setCondition] = useState<PriceAlertCondition>(draft?.condition || 'ABOVE');
  const [targetPrice, setTargetPrice] = useState('');
  const [zoneMin, setZoneMin] = useState('');
  const [zoneMax, setZoneMax] = useState('');
  const [suggestedSide, setSuggestedSide] = useState<'NONE' | 'LONG' | 'SHORT'>(draft?.suggestedSide || 'NONE');
  const [repeatMode, setRepeatMode] = useState<'ONCE' | 'RECURRING'>('ONCE');
  const [pushEnabled, setPushEnabled] = useState(true);
  const [note, setNote] = useState(draft?.note || '');
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [panelTab, setPanelTab] = useState<'rules' | 'history'>('rules');
  const [ruleFilter, setRuleFilter] = useState<'ALL' | 'ACTIVE' | 'TRIGGERED' | 'PAUSED'>('ALL');
  const [alertFilter, setAlertFilter] = useState<AlertCategoryFilter>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<AlertPriorityFilter>('ALL');

  const livePrice =
    priceMap[symbol] || scannerRows.find((r) => r.ticker.symbol === symbol)?.ticker.price || 0;

  const formatInputPrice = (p: number) => {
    const dec = p >= 100 ? 2 : p >= 1 ? 4 : 6;
    return Number(p.toFixed(dec)).toString();
  };

  useEffect(() => {
    if (!draft) return;
    setSymbol(draft.symbol);
    const nextCond = draft.condition || 'ABOVE';
    setCondition(nextCond);
    setSuggestedSide(draft.suggestedSide || 'NONE');
    setNote(draft.note || '');
    const ref = priceMap[draft.symbol] || scannerRows.find((r) => r.ticker.symbol === draft.symbol)?.ticker.price || 0;
    if (draft.zoneMin && draft.zoneMax) {
      setZoneMin(formatInputPrice(draft.zoneMin));
      setZoneMax(formatInputPrice(draft.zoneMax));
    } else if (ref > 0) {
      setZoneMin(formatInputPrice(ref * 0.992));
      setZoneMax(formatInputPrice(ref * 1.008));
    }
    if (draft.targetPrice) {
      setTargetPrice(formatInputPrice(draft.targetPrice));
    } else if (ref > 0) {
      setTargetPrice(formatInputPrice(nextCond === 'BELOW' ? ref * 0.985 : ref * 1.015));
    }
    setPanelTab('rules');
    setFormMsg({
      type: 'ok',
      text: t(
        `Đã nạp cặp ${draft.symbol} để thiết lập ngưỡng cảnh báo điểm vào lệnh.`,
        `Loaded ${draft.symbol} to configure an entry price alert.`
      ),
    });
    onClearDraft?.();
  }, [draft]);

  useEffect(() => {
    if (livePrice > 0 && !targetPrice && !zoneMin) {
      setTargetPrice(formatInputPrice(condition === 'BELOW' ? livePrice * 0.985 : livePrice * 1.015));
      setZoneMin(formatInputPrice(livePrice * 0.992));
      setZoneMax(formatInputPrice(livePrice * 1.008));
    }
  }, [livePrice]);

  const applyQuickOffset = (pct: number) => {
    if (livePrice <= 0) return;
    if (condition === 'CROSS_ENTRY_ZONE') {
      const center = livePrice * (1 + pct / 100);
      setZoneMin(formatInputPrice(center * 0.996));
      setZoneMax(formatInputPrice(center * 1.004));
    } else {
      setCondition(pct >= 0 ? 'ABOVE' : 'BELOW');
      setTargetPrice(formatInputPrice(livePrice * (1 + pct / 100)));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormMsg(null);
    const res = await onCreateRule({
      symbol,
      condition,
      targetPrice: condition !== 'CROSS_ENTRY_ZONE' ? Number(targetPrice) : undefined,
      zoneMin: condition === 'CROSS_ENTRY_ZONE' ? Number(zoneMin) : undefined,
      zoneMax: condition === 'CROSS_ENTRY_ZONE' ? Number(zoneMax) : undefined,
      note: note.trim() || undefined,
      suggestedSide: suggestedSide === 'NONE' ? undefined : suggestedSide,
      repeatMode,
      pushEnabled,
    });
    setSubmitting(false);
    if (res.ok) {
      setFormMsg({
        type: 'ok',
        text: t(
          `Đã lưu ngưỡng theo dõi ${symbol}. Hệ thống đang đối chiếu giá trực tiếp mỗi giây.`,
          `Saved ${symbol} price alert rule. Monitoring live market feed every second.`
        ),
      });
      setNote('');
    } else {
      setFormMsg({ type: 'err', text: res.error || t('Không thể tạo ngưỡng giá.', 'Unable to create alert rule.') });
    }
  };

  const activeCount = rules.filter((r) => r.status === 'ACTIVE').length;
  const triggeredCount = rules.filter((r) => r.status === 'TRIGGERED').length;
  const unreadCount = alerts.filter((a) => !a.acknowledged).length;

  const filteredRules = rules.filter((r) => (ruleFilter === 'ALL' ? true : r.status === ruleFilter));
  const priorityCounts = useMemo(
    () => countAlertsByPriority(alerts, alertFilter),
    [alerts, alertFilter]
  );
  const filteredAlerts = useMemo(
    () => filterAlerts(alerts, alertFilter, priorityFilter),
    [alerts, alertFilter, priorityFilter]
  );

  const conditionBadge = (cond: PriceAlertCondition) => {
    if (cond === 'ABOVE') return t('Vượt lên >=', 'Crosses Above >=');
    if (cond === 'BELOW') return t('Giảm xuống <=', 'Drops Below <=');
    return t('Vào Entry Zone', 'Enters Zone');
  };

  return (
    <div className="space-y-4">
      {/* Top Push Notification Center Strip */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-stone-100">
              {t('Trung tâm Ngưỡng Giá Tùy chỉnh & Thông báo Đẩy (Push Alerts)', 'Custom Price Alerts & Push Notification Center')}
            </h3>
          </div>
          <p className="text-xs text-stone-400">
            {t(
              `Theo dõi ${activeCount} ngưỡng đang canh · ${triggeredCount} ngưỡng đã chạm · ${unreadCount} thông báo chưa đọc`,
              `Watching ${activeCount} active rules · ${triggeredCount} triggered · ${unreadCount} unread alerts`
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PWAInstallButton compact />

          <button
            type="button"
            onClick={onToggleSound}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800 min-h-[38px]"
          >
            {soundEnabled ? (
              <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-stone-400" />
            )}
            <span>{soundEnabled ? t('Âm báo: Bật', 'Sound: On') : t('Âm báo: Tắt', 'Sound: Off')}</span>
          </button>

          {pushPermission === 'default' && (
            <button
              type="button"
              onClick={onRequestPushPermission}
              className="inline-flex items-center gap-1.5 rounded-lg nexus-cta-gold px-3 py-2 text-xs font-semibold min-h-[38px]"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>{t('Bật Push Trình duyệt', 'Enable Browser Push')}</span>
            </button>
          )}

          {pushPermission === 'denied' && (
            <span
              title={t(
                'Trình duyệt đang chặn thông báo hệ thống; thông báo đẩy In-App vẫn hoạt động theo thời gian thực.',
                'Browser OS notifications are blocked; real-time In-App alerts remain active.'
              )}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs text-stone-400 min-h-[38px]"
            >
              <BellOff className="w-3.5 h-3.5 text-stone-500" />
              <span>{t('Push OS bị chặn · Dùng In-App', 'OS Push Blocked · In-App Active')}</span>
            </span>
          )}

          {pushPermission === 'granted' && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 min-h-[38px]">
              <Check className="w-3.5 h-3.5" />
              <span>{t('Push Trình duyệt: Đã bật', 'Browser Push: Enabled')}</span>
            </span>
          )}

          <button
            type="button"
            onClick={onSendTestPush}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-xs font-medium text-amber-300 hover:bg-stone-800 min-h-[38px]"
          >
            <BellRing className="w-3.5 h-3.5" />
            <span>{t('Gửi thông báo thử', 'Send Test Alert')}</span>
          </button>
        </div>
      </div>

      {/* Main 12-Col Grid: Builder (Left) + Management Lists (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Custom Price Threshold Rule Builder */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between border-b border-stone-800/80 pb-2.5">
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-amber-400" />
              <h4 className="text-sm font-semibold text-stone-100">{t('Đặt Ngưỡng Giá Mới', 'New Price Alert Rule')}</h4>
            </div>
            <span className="font-mono text-xs text-amber-300">
              {livePrice > 0 ? `${t('TT:', 'Mkt:')} ${formatPrice(livePrice)}` : t('Đang nạp giá', 'Loading')}
            </span>
          </div>

          {/* Symbol & Suggested Entry Side */}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div>
              <label htmlFor="pa-symbol" className="block text-stone-400 mb-1">{t('Cặp tiền điện tử', 'Crypto Pair')}</label>
              <select
                id="pa-symbol"
                value={symbol}
                onChange={(e) => {
                  const next = e.target.value;
                  setSymbol(next);
                  const p =
                    priceMap[next] || scannerRows.find((r) => r.ticker.symbol === next)?.ticker.price || 0;
                  if (p > 0) {
                    setTargetPrice(formatInputPrice(condition === 'BELOW' ? p * 0.985 : p * 1.015));
                    setZoneMin(formatInputPrice(p * 0.992));
                    setZoneMax(formatInputPrice(p * 1.008));
                  }
                }}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
              >
                {symbolOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="pa-side" className="block text-stone-400 mb-1">{t('Hướng điểm vào lệnh', 'Bias Direction')}</label>
              <select
                id="pa-side"
                value={suggestedSide}
                onChange={(e) => setSuggestedSide(e.target.value as 'NONE' | 'LONG' | 'SHORT')}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[40px]"
              >
                <option value="NONE">{t('Chỉ theo dõi giá', 'Price Watch Only')}</option>
                <option value="LONG">{t('Điểm vào LONG', 'LONG Entry')}</option>
                <option value="SHORT">{t('Điểm vào SHORT', 'SHORT Entry')}</option>
              </select>
            </div>
          </div>

          {/* Condition Type */}
          <div className="text-xs">
            <span className="block text-stone-400 mb-1">{t('Điều kiện kích hoạt', 'Trigger Condition')}</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'ABOVE' as const, label: t('Vượt lên >=', 'Above >=') },
                  { id: 'BELOW' as const, label: t('Giảm xuống <=', 'Below <=') },
                  { id: 'CROSS_ENTRY_ZONE' as const, label: 'Entry Zone' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCondition(c.id)}
                  className={`py-2 rounded-lg font-medium min-h-[36px] ${
                    condition === c.id
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                      : 'border border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {/* Quick % Presets */}
          <div className="space-y-1 text-xs">
            <span className="block text-stone-400">{t('Chọn nhanh biên độ so với giá hiện tại', 'Quick % offset from live price')}</span>
            <div className="grid grid-cols-6 gap-1 font-mono">
              {[-5, -3, -1.5, 1.5, 3, 5].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => applyQuickOffset(pct)}
                  className="py-1.5 rounded border border-stone-800 bg-[#0A0908] text-stone-300 hover:border-amber-500/50 hover:text-amber-300 text-[11px]"
                >
                  {pct > 0 ? `+${pct}%` : `${pct}%`}
                </button>
              ))}
            </div>
          </div>

          {/* Target Price or Entry Zone Min/Max */}
          {condition === 'CROSS_ENTRY_ZONE' ? (
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label htmlFor="pa-zmin" className="block text-stone-400 mb-1">{t('Vùng Entry Thấp ($)', 'Entry Zone Low ($)')}</label>
                <input
                  id="pa-zmin"
                  type="number"
                  step="any"
                  value={zoneMin}
                  onChange={(e) => setZoneMin(e.target.value)}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
              <div>
                <label htmlFor="pa-zmax" className="block text-stone-400 mb-1">{t('Vùng Entry Cao ($)', 'Entry Zone High ($)')}</label>
                <input
                  id="pa-zmax"
                  type="number"
                  step="any"
                  value={zoneMax}
                  onChange={(e) => setZoneMax(e.target.value)}
                  className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
                />
              </div>
            </div>
          ) : (
            <div className="text-xs">
              <label htmlFor="pa-target" className="block text-stone-400 mb-1">
                {t('Ngưỡng giá kích hoạt ($)', 'Target Trigger Price ($)')}
              </label>
              <input
                id="pa-target"
                type="number"
                step="any"
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 font-mono text-stone-100 min-h-[40px]"
              />
            </div>
          )}

          {/* Repeat Mode & Push Toggle */}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div>
              <label htmlFor="pa-repeat" className="block text-stone-400 mb-1">{t('Tần suất báo', 'Repeat Mode')}</label>
              <select
                id="pa-repeat"
                value={repeatMode}
                onChange={(e) => setRepeatMode(e.target.value as 'ONCE' | 'RECURRING')}
                className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 min-h-[40px]"
              >
                <option value="ONCE">{t('Báo 1 lần', 'Trigger Once')}</option>
                <option value="RECURRING">{t('Lặp lại (5 phút/lần)', 'Recurring (Every 5m)')}</option>
              </select>
            </div>
            <div className="flex items-end">
              <label
                htmlFor="pa-push"
                className="w-full flex items-center justify-between rounded-lg border border-stone-800 bg-[#0A0908] px-3 py-2 text-stone-200 cursor-pointer min-h-[40px]"
              >
                <span>Push Notification</span>
                <input
                  id="pa-push"
                  type="checkbox"
                  checked={pushEnabled}
                  onChange={(e) => setPushEnabled(e.target.checked)}
                  className="h-4 w-4 accent-amber-500"
                />
              </label>
            </div>
          </div>

          {/* Note */}
          <div className="text-xs">
            <label htmlFor="pa-note" className="block text-stone-400 mb-1">
              {t('Ghi chú kế hoạch vào lệnh (tùy chọn)', 'Trade Plan Note (optional)')}
            </label>
            <input
              id="pa-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('Ví dụ: Hồi về Order Block H1 thì mở Long 5x...', 'e.g. Pullback into H1 Order Block for 5x Long...')}
              className="w-full rounded-lg border border-stone-700 bg-[#0A0908] px-3 py-2 text-stone-100 placeholder:text-stone-500 min-h-[40px]"
            />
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
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg nexus-cta-gold py-2.5 text-xs font-bold disabled:opacity-50 min-h-[42px]"
          >
            <Bell className="w-4 h-4" />
            <span>
              {submitting ? t('Đang lưu ngưỡng...', 'Saving rule...') : t(`Tạo ngưỡng theo dõi ${symbol}`, `Create Alert Rule (${symbol})`)}
            </span>
          </button>
        </form>

        {/* Right Panel: Threshold Rules & Push Notification Management List */}
        <div className="lg:col-span-7 rounded-xl border border-stone-800 bg-[#12100E] p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2.5">
            <div className="flex items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1 text-xs">
              <button
                type="button"
                onClick={() => setPanelTab('rules')}
                className={`px-3 py-1.5 rounded font-medium min-h-[32px] ${
                  panelTab === 'rules' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t('Ngưỡng giá', 'Alert Rules')} ({rules.length})
              </button>
              <button
                type="button"
                onClick={() => setPanelTab('history')}
                className={`px-3 py-1.5 rounded font-medium min-h-[32px] ${
                  panelTab === 'history' ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t('Danh sách Thông báo Đẩy', 'Push History')} ({alerts.length})
              </button>
            </div>

            {panelTab === 'rules' ? (
              <div className="flex items-center gap-1 text-[11px]">
                {(
                  [
                    { id: 'ALL' as const, label: t('Tất cả', 'All') },
                    { id: 'ACTIVE' as const, label: t('Đang canh', 'Watching') },
                    { id: 'TRIGGERED' as const, label: t('Đã chạm', 'Triggered') },
                    { id: 'PAUSED' as const, label: t('Tạm dừng', 'Paused') },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setRuleFilter(f.id)}
                    className={`px-2 py-1 rounded ${
                      ruleFilter === f.id
                        ? 'bg-stone-800 text-amber-300 font-semibold'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => onAckAlerts()}
                  className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{t('Đọc tất cả', 'Mark All Read')}</span>
                </button>
                <button
                  type="button"
                  onClick={onClearReadAlerts}
                  className="text-stone-400 hover:text-rose-300"
                >
                  {t('Xóa đã đọc', 'Clear Read')}
                </button>
              </div>
            )}
          </div>

          {/* Tab 1: Price Threshold Rules List */}
          {panelTab === 'rules' && (
            <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-1">
              {filteredRules.length === 0 ? (
                <div
                  data-testid="price-rules-empty"
                  className="rounded-lg border border-stone-800 bg-[#0A0908] px-4 py-10 text-center text-xs text-stone-400"
                >
                  {t(
                    'Chưa có ngưỡng giá tùy chỉnh nào trong bộ lọc này. Hãy đặt ngưỡng bên trái để hệ thống canh điểm vào lệnh theo thời gian thực.',
                    'No custom price rules in this filter. Create a threshold on the left to track entry points in real time.'
                  )}
                </div>
              ) : (
                filteredRules.map((rule) => {
                  const cur = priceMap[rule.symbol] || rule.lastCheckedPrice || rule.createdPrice;
                  const distPct = computeDistanceToThresholdPct(rule, cur);
                  const absDist = Math.abs(distPct);
                  const proximityPct = Math.max(4, Math.min(100, 100 - absDist * 10));

                  return (
                    <div
                      key={rule.id}
                      data-testid={`price-rule-${rule.symbol}`}
                      className={`rounded-lg border p-3 space-y-2 text-xs ${
                        rule.status === 'TRIGGERED'
                          ? 'border-emerald-500/40 bg-emerald-950/15'
                          : rule.status === 'PAUSED'
                          ? 'border-stone-800/70 bg-[#0A0908]/60 opacity-80'
                          : 'border-stone-800 bg-[#0A0908]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-stone-100">{rule.symbol}</span>
                          <span className="font-mono text-[11px] text-amber-300">
                            {conditionBadge(rule.condition)}
                          </span>
                          {rule.suggestedSide && (
                            <span
                              className={`font-mono font-bold text-[11px] ${
                                rule.suggestedSide === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              · {rule.suggestedSide}
                            </span>
                          )}
                          <span className="text-stone-500">·</span>
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              rule.status === 'ACTIVE'
                                ? 'text-amber-400'
                                : rule.status === 'TRIGGERED'
                                ? 'text-emerald-400'
                                : 'text-stone-400'
                            }`}
                          >
                            {rule.status === 'ACTIVE'
                              ? t('ĐANG CANH', 'WATCHING')
                              : rule.status === 'TRIGGERED'
                              ? t('ĐÃ CHẠM NGƯỠNG', 'TRIGGERED')
                              : t('TẠM DỪNG', 'PAUSED')}
                          </span>
                        </div>

                        <div className="font-mono tabular-nums text-right">
                          <span className="font-bold text-stone-100">
                            {rule.condition === 'CROSS_ENTRY_ZONE' && rule.zoneMin && rule.zoneMax
                              ? `${formatPrice(rule.zoneMin)} – ${formatPrice(rule.zoneMax)}`
                              : formatPrice(rule.targetPrice)}
                          </span>
                        </div>
                      </div>

                      {/* Live Price & Proximity Bar */}
                      <div className="space-y-1">
                        <div className="h-1.5 rounded-full bg-stone-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              distPct === 0 || rule.status === 'TRIGGERED'
                                ? 'bg-emerald-400'
                                : 'bg-amber-500/75'
                            }`}
                            style={{ width: `${rule.status === 'TRIGGERED' ? 100 : proximityPct}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-400">
                          <span>{t('Giá TT:', 'Mkt:')} {formatPrice(cur)}</span>
                          <span className={distPct === 0 ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                            {distPct === 0
                              ? t('Đang nằm trong vùng kích hoạt', 'Inside trigger zone')
                              : t(`Cách ngưỡng ${distPct > 0 ? '+' : ''}${distPct}%`, `Distance ${distPct > 0 ? '+' : ''}${distPct}%`)}
                          </span>
                          <span>
                            {rule.repeatMode === 'RECURRING'
                              ? t(`Lặp 5p (${rule.triggerCount} lần)`, `5m Repeat (${rule.triggerCount}x)`)
                              : t('1 lần', 'Once')}
                          </span>
                        </div>
                      </div>

                      {rule.note && <div className="text-[11px] text-stone-300">{t('Ghi chú:', 'Note:')} {rule.note}</div>}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-800/70 text-[11px]">
                        <span className="font-mono text-stone-500">
                          {t('Tạo lúc', 'Created')} {fmtShortDateTime(rule.createdAt)}
                          {rule.triggeredAt ? ` · ${t('Chạm lúc', 'Triggered')} ${fmtShortDateTime(rule.triggeredAt)}` : ''}
                        </span>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onUpdateRule(rule.id, { pushEnabled: !rule.pushEnabled })}
                            aria-label={t(`Bật tắt Push cho ${rule.symbol}`, `Toggle Push for ${rule.symbol}`)}
                            className={`inline-flex items-center gap-1 ${
                              rule.pushEnabled ? 'text-amber-300' : 'text-stone-500'
                            }`}
                          >
                            {rule.pushEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                            <span>{rule.pushEnabled ? t('Push Bật', 'Push On') : t('Push Tắt', 'Push Off')}</span>
                          </button>

                          {rule.status === 'ACTIVE' ? (
                            <button
                              type="button"
                              onClick={() => onUpdateRule(rule.id, { status: 'PAUSED' })}
                              className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200"
                            >
                              <Pause className="w-3.5 h-3.5" />
                              <span>{t('Tạm dừng', 'Pause')}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onUpdateRule(rule.id, { status: 'ACTIVE' })}
                              className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300"
                            >
                              {rule.status === 'TRIGGERED' ? (
                                <RotateCcw className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5" />
                              )}
                              <span>{rule.status === 'TRIGGERED' ? t('Canh lại', 'Re-arm') : t('Tiếp tục', 'Resume')}</span>
                            </button>
                          )}

                          {onOpenPaperTrade && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenPaperTrade({
                                  symbol: rule.symbol,
                                  side:
                                    rule.suggestedSide ||
                                    (rule.condition === 'ABOVE' ? 'LONG' : 'SHORT'),
                                })
                              }
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-300 hover:bg-emerald-500/20"
                            >
                              <Crosshair className="w-3 h-3" />
                              <span>{t('Vào lệnh', 'Trade')}</span>
                            </button>
                          )}

                          {onOpenCoin && (
                            <button
                              type="button"
                              onClick={() => onOpenCoin(rule.symbol)}
                              className="inline-flex items-center gap-1 text-stone-300 hover:text-white"
                            >
                              <TrendingUp className="w-3 h-3" />
                              <span>{t('Biểu đồ', 'Chart')}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            aria-label={t(`Xóa ngưỡng ${rule.symbol}`, `Delete rule ${rule.symbol}`)}
                            onClick={() => onDeleteRule(rule.id)}
                            className="p-1 text-stone-400 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Tab 2: Push Notification History & Management */}
          {panelTab === 'history' && (
            <div className="space-y-3">
              {/* Category Filter Row */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {(
                  [
                    { id: 'ALL' as const, label: t('Tất cả', 'All') },
                    { id: 'UNREAD' as const, label: `${t('Chưa đọc', 'Unread')} (${unreadCount})` },
                    { id: 'PRICE' as const, label: t('Ngưỡng giá & Entry', 'Price & Entry') },
                    { id: 'SIGNALS' as const, label: t('Tín hiệu & TP/SL', 'Signals & TP/SL') },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={alertFilter === f.id}
                    onClick={() => setAlertFilter(f.id)}
                    className={`px-2.5 py-1.5 rounded border min-h-[32px] transition-colors ${
                      alertFilter === f.id
                        ? 'border-amber-500/50 bg-amber-500/10 text-amber-300 font-semibold'
                        : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Priority Filter Row (CAO / TRUNG BÌNH / THẤP) */}
              <div
                role="group"
                aria-label={t('Lọc thông báo theo mức độ ưu tiên', 'Filter alerts by priority')}
                className="flex flex-wrap items-center gap-1.5 text-[11px] pt-1 border-t border-stone-800/70"
              >
                <span className="text-stone-400 font-medium mr-1">{t('Mức độ ưu tiên:', 'Priority:')}</span>
                {(
                  [
                    {
                      id: 'ALL' as const,
                      label: t('Tất cả mức', 'All Tiers'),
                      dotClass: 'bg-amber-400',
                      activeClass: 'border-amber-500/60 bg-amber-500/15 text-amber-200 font-semibold',
                    },
                    {
                      id: 'CAO' as const,
                      label: t('CAO', 'HIGH'),
                      dotClass: 'bg-rose-400',
                      activeClass: 'border-rose-500/60 bg-rose-500/15 text-rose-200 font-semibold',
                    },
                    {
                      id: 'TRUNG BÌNH' as const,
                      label: t('TRUNG BÌNH', 'MEDIUM'),
                      dotClass: 'bg-amber-400',
                      activeClass: 'border-amber-500/60 bg-amber-500/15 text-amber-200 font-semibold',
                    },
                    {
                      id: 'THẤP' as const,
                      label: t('THẤP', 'LOW'),
                      dotClass: 'bg-stone-400',
                      activeClass: 'border-stone-500/60 bg-stone-700/40 text-stone-100 font-semibold',
                    },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`alert-priority-filter-${p.id}`}
                    aria-pressed={priorityFilter === p.id}
                    onClick={() => setPriorityFilter(p.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border min-h-[32px] transition-colors ${
                      priorityFilter === p.id
                        ? p.activeClass
                        : 'border-stone-800 bg-[#0A0908] text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${p.dotClass}`} />
                    <span>{p.label}</span>
                    <span className="font-mono tabular-nums text-[10px] opacity-80">
                      ({priorityCounts[p.id]})
                    </span>
                  </button>
                ))}
              </div>

              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1" data-testid="alerts-history-list">
                {filteredAlerts.length === 0 ? (
                  <div
                    data-testid="alerts-empty-state"
                    className="rounded-lg border border-stone-800 bg-[#0A0908] px-4 py-10 text-center text-xs text-stone-400 space-y-3"
                  >
                    <div>
                      {priorityFilter !== 'ALL'
                        ? t(
                            `Không có thông báo nào ở mức độ ưu tiên ${priorityFilter} trong mục này.`,
                            `No ${td(priorityFilter)} priority alerts in this category.`
                          )
                        : t('Chưa có thông báo đẩy nào trong mục này.', 'No push alerts in this category yet.')}
                    </div>
                    {(alertFilter !== 'ALL' || priorityFilter !== 'ALL') && (
                      <button
                        type="button"
                        onClick={() => {
                          setAlertFilter('ALL');
                          setPriorityFilter('ALL');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-amber-300 hover:border-amber-500/50 hover:text-amber-200"
                      >
                        {t('Đặt lại bộ lọc', 'Reset Filters')}
                      </button>
                    )}
                  </div>
                ) : (
                  filteredAlerts.map((a) => {
                    const tier = normalizeAlertPriorityTier(a.priority);
                    const priorityColor =
                      tier === 'CAO'
                        ? 'text-rose-300'
                        : tier === 'TRUNG BÌNH'
                        ? 'text-amber-300'
                        : 'text-stone-400';
                    const cardTone = a.acknowledged
                      ? 'border-stone-800/70 bg-[#0A0908]/60 text-stone-400'
                      : tier === 'CAO'
                      ? 'border-rose-500/45 bg-rose-950/15 text-stone-100'
                      : tier === 'TRUNG BÌNH'
                      ? 'border-amber-500/40 bg-amber-950/15 text-stone-100'
                      : 'border-amber-500/35 bg-amber-950/10 text-stone-100';

                    return (
                      <div
                        key={a.id}
                        data-testid={`push-alert-${a.symbol}`}
                        data-priority-tier={tier}
                        className={`rounded-lg border p-3 text-xs space-y-2 ${cardTone}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="font-semibold leading-snug">
                              <span className={`font-mono mr-1.5 ${priorityColor}`}>[{td(a.priority)}]</span>
                              <span>{td(a.title)}</span>
                            </div>
                            <p className="mt-0.5 text-stone-400 leading-relaxed">{td(a.message)}</p>
                          </div>
                          <span className="font-mono text-[11px] text-stone-500 shrink-0 tabular-nums">
                            {fmtFullDateTime(a.timestamp)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2.5 text-[11px]">
                          {a.symbol !== 'SYSTEM' && onOpenCoin && (
                            <button
                              type="button"
                              onClick={() => onOpenCoin(a.symbol)}
                              className="text-stone-300 hover:text-white"
                            >
                              {t(`Phân tích ${a.symbol}`, `Analyze ${a.symbol}`)}
                            </button>
                          )}
                          {a.symbol !== 'SYSTEM' && onOpenPaperTrade && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenPaperTrade({
                                  symbol: a.symbol,
                                  side: a.suggestedSide || 'LONG',
                                })
                              }
                              className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-semibold"
                            >
                              <Crosshair className="w-3 h-3" />
                              <span>{t('Vào lệnh Mô phỏng', 'Paper Trade')}</span>
                            </button>
                          )}
                          {!a.acknowledged && (
                            <button
                              type="button"
                              onClick={() => onAckAlerts(a.id)}
                              className="text-amber-400 hover:text-amber-300"
                            >
                              {t('Đã xem', 'Mark Read')}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={t(`Xóa thông báo ${a.symbol}`, `Delete alert ${a.symbol}`)}
                            onClick={() => onDeleteAlert(a.id)}
                            className="text-stone-400 hover:text-rose-400"
                          >
                            {t('Xóa', 'Delete')}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
