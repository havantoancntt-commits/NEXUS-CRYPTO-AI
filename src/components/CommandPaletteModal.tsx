import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowRight,
  Bell,
  Box,
  CandlestickChart,
  Cpu,
  LayoutDashboard,
  LayoutGrid,
  Network,
  Radar,
  RefreshCw,
  Search,
  Signal,
  X,
} from 'lucide-react';
import {
  normalizeCoinQuery,
  normalizeSearchText,
  searchCoinDirectory,
} from '../engine/coinDirectory';
import { ScannerRow } from '../engine/types';
import { useCoinDirectory } from '../hooks/useCoinDirectory';
import { useLocale } from '../i18n/LocaleContext';
import { formatPct, formatPrice } from '../utils/format';

export type CommandAction =
  | {
      type: 'tab';
      tab: 'overview' | 'scanner' | 'signals' | 'agents' | 'workspace';
      subTab?: 'paper' | 'alerts' | 'portfolio' | 'correlation' | '3d' | 'governance' | 'table' | 'heatmap';
    }
  | { type: 'coin'; symbol: string }
  | { type: 'refresh' }
  | { type: 'debate'; symbol: string };

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  scannerRows: ScannerRow[];
  priceMap?: Record<string, number>;
  onExecute: (action: CommandAction) => void;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  sublabel: string;
  rightText?: string;
  rightTone?: 'up' | 'down' | 'neutral';
  icon: React.FC<{ className?: string }>;
  action: CommandAction;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  onClose,
  scannerRows,
  priceMap,
  onExecute,
}) => {
  const { locale, t, td } = useLocale();
  const { directory, totalMarketTickers, searchRemoteQuery } = useCoinDirectory({
    scannerRows,
    priceMap,
  });
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      const timer = setTimeout(() => inputRef.current?.focus(), 40);
      return () => clearTimeout(timer);
    }
  }, [open]);

  // Debounced live remote query so long-tail coins outside initial 250 load immediately
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    const timer = setTimeout(() => {
      void searchRemoteQuery(trimmed);
    }, 160);
    return () => clearTimeout(timer);
  }, [open, query, searchRemoteQuery]);

  const scannerRowBySymbol = useMemo(() => {
    const map = new Map<string, ScannerRow>();
    for (const r of scannerRows) {
      map.set(r.ticker.symbol.toUpperCase(), r);
    }
    return map;
  }, [scannerRows]);

  const items = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim();
    const qNorm = normalizeSearchText(trimmed);

    const staticActions: PaletteItem[] = [
      {
        id: 'nav-overview',
        group: t('Điều hướng nhanh', 'Quick Navigation'),
        label: t('Tổng quan & Dự báo Biến động D3.js', 'Overview & D3.js Volatility Forecast'),
        sublabel: 'Market Regime, 15 AI Agents & 24h Volatility Forecast',
        icon: LayoutDashboard,
        action: { type: 'tab', tab: 'overview' },
      },
      {
        id: 'nav-scanner',
        group: t('Điều hướng nhanh', 'Quick Navigation'),
        label: t('Market Scanner Đa sàn', 'Multi-Exchange Market Scanner'),
        sublabel: t('Quét toàn bộ cặp thanh khoản theo thời gian thực', 'Scan all liquid multi-exchange pairs in real time'),
        icon: Radar,
        action: { type: 'tab', tab: 'scanner', subTab: 'table' },
      },
      {
        id: 'nav-heatmap',
        group: t('Điều hướng nhanh', 'Quick Navigation'),
        label: t('Bản đồ nhiệt Khối Top 50 (D3.js Heatmap)', 'Top 50 Volume Treemap (D3.js Heatmap)'),
        sublabel: t('Treemap theo khối lượng 24h & màu sắc biến động 24h', 'Treemap sized by 24h volume & colored by 24h return'),
        icon: LayoutGrid,
        action: { type: 'tab', tab: 'scanner', subTab: 'heatmap' },
      },
      {
        id: 'nav-signals',
        group: t('Điều hướng nhanh', 'Quick Navigation'),
        label: 'Signals & Backtest Engine',
        sublabel: t('Theo dõi MFE/MAE, hiệu suất thực tế & mô phỏng lịch sử', 'Live MFE/MAE ledger & historical simulation'),
        icon: Signal,
        action: { type: 'tab', tab: 'signals' },
      },
      {
        id: 'nav-agents',
        group: t('Điều hướng nhanh', 'Quick Navigation'),
        label: t('15 AI Agents — Phản biện 7 vòng', '15 AI Agents — 7-Round Debate'),
        sublabel: t('Xem phiên tranh luận và kiểm định đồng thuận', 'Inspect consensus debates and risk veto'),
        icon: Cpu,
        action: { type: 'tab', tab: 'agents' },
      },
      {
        id: 'nav-paper',
        group: t('Công cụ Thực thi', 'Execution Tools'),
        label: t('Giao dịch Mô phỏng (Paper Trading)', 'Paper Trading Terminal'),
        sublabel: t('Đặt lệnh Market/Limit theo giá thị trường trực tiếp', 'Execute Market/Limit orders against live market prices'),
        icon: CandlestickChart,
        action: { type: 'tab', tab: 'workspace', subTab: 'paper' },
      },
      {
        id: 'nav-alerts',
        group: t('Công cụ Thực thi', 'Execution Tools'),
        label: t('Ngưỡng Cảnh báo Giá & Push Notifications', 'Price Alerts & Push Notifications'),
        sublabel: t('Quản lý quy tắc ngưỡng giá và lịch sử thông báo đẩy', 'Manage threshold rules & alert history'),
        icon: Bell,
        action: { type: 'tab', tab: 'workspace', subTab: 'alerts' },
      },
      {
        id: 'nav-workspace-3d',
        group: t('Công cụ Thực thi', 'Execution Tools'),
        label: t('Không gian Lõi 3D / Danh mục & Rủi ro', '3D Core Space / Portfolio & Risk'),
        sublabel: t('Biểu đồ phân bổ tài sản và tính khối lượng lệnh', 'Asset allocation & position sizing calculator'),
        icon: Box,
        action: { type: 'tab', tab: 'workspace', subTab: '3d' },
      },
      {
        id: 'nav-workspace-correlation',
        group: t('Công cụ Thực thi', 'Execution Tools'),
        label: t('Workspace — Ma trận Tương quan & Rủi ro Hệ thống', 'Workspace — Correlation Matrix & Systemic Risk'),
        sublabel: t('Đo lường đồng pha đa tài sản, N_eff & trùng lặp vị thế', 'Multi-asset co-movement, N_eff & exposure overlap'),
        icon: Network,
        action: { type: 'tab', tab: 'workspace', subTab: 'correlation' },
      },
      {
        id: 'act-refresh',
        group: t('Tác vụ Hệ thống', 'System Actions'),
        label: t('Quét lại toàn bộ thị trường ngay', 'Rescan Full Market Now'),
        sublabel: t('Đồng bộ lại Binance · Bybit · OKX & RSS', 'Sync Binance · Bybit · OKX & RSS feeds'),
        icon: RefreshCw,
        action: { type: 'refresh' },
      },
      {
        id: 'act-debate-btc',
        group: t('Tác vụ Hệ thống', 'System Actions'),
        label: t('Chạy Tranh luận 7 vòng cho BTCUSDT', 'Run 7-Round AI Debate on BTCUSDT'),
        sublabel: t('Kích hoạt 15 AI Agents phân tích BTC khung 1H', 'Launch 15-Agent BTC 1H analysis'),
        icon: Activity,
        action: { type: 'debate', symbol: 'BTCUSDT' },
      },
    ];

    const matchedCoins = searchCoinDirectory(directory, trimmed, {
      limit: trimmed ? 30 : 8,
      includeJunk: trimmed.length >= 2,
    });

    const coinItems: PaletteItem[] = matchedCoins.map((coin) => {
      const row = scannerRowBySymbol.get(coin.symbol);
      const sublabel = row
        ? row.coinQuality?.isJunk
          ? `${coin.name} · [${t('Coin rác', 'Junk Coin')} · ${row.coinQuality.score}/100]`
          : `${coin.name} · ${row.preliminaryBias} · RSI ${row.rsi14}`
        : `${coin.name}${coin.sector !== 'MARKET' ? ` · ${coin.sector}` : ''}${
            coin.marketCapRank && coin.marketCapRank <= 250 ? ` · #${coin.marketCapRank}` : ''
          }`;

      const hasPrice = typeof coin.price === 'number' && coin.price > 0;
      const rightText = hasPrice
        ? `${formatPrice(coin.price as number)}${
            typeof coin.priceChange24hPct === 'number' ? ` (${formatPct(coin.priceChange24hPct)})` : ''
          }`
        : undefined;

      return {
        id: `coin-${coin.symbol}`,
        group: t('Phân tích Cặp tiền tệ', 'Pair Deep Dive'),
        label: `${coin.baseAsset}/USDT`,
        sublabel,
        rightText,
        rightTone:
          typeof coin.priceChange24hPct === 'number'
            ? coin.priceChange24hPct >= 0
              ? 'up'
              : 'down'
            : 'neutral',
        icon: ArrowRight,
        action: { type: 'coin', symbol: coin.symbol },
      };
    });

    if (!qNorm) {
      return [...staticActions, ...coinItems].slice(0, 16);
    }

    const matchingActions = staticActions.filter(
      (item) =>
        normalizeSearchText(item.label).includes(qNorm) ||
        normalizeSearchText(item.sublabel).includes(qNorm) ||
        normalizeSearchText(item.group).includes(qNorm)
    );

    const { baseGuess } = normalizeCoinQuery(trimmed);
    const cleanedTicker = baseGuess.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const customSym =
      cleanedTicker.length >= 2 && cleanedTicker.length <= 12 && /^[A-Z0-9]{2,12}$/.test(cleanedTicker)
        ? cleanedTicker.endsWith('USDT')
          ? cleanedTicker
          : `${cleanedTicker}USDT`
        : null;

    const customItems: PaletteItem[] =
      customSym && !matchedCoins.some((c) => c.symbol === customSym)
        ? [
            {
              id: `coin-custom-${customSym}`,
              group: t('Mở cặp trực tiếp', 'Open Direct Pair'),
              label: `${customSym.replace('USDT', '')}/USDT`,
              sublabel: t('Truy vấn trực tiếp từ dữ liệu đa sàn', 'Query live exchange market feed'),
              icon: ArrowRight,
              action: { type: 'coin', symbol: customSym },
            },
          ]
        : [];

    return [...coinItems, ...matchingActions, ...customItems].slice(0, 18);
  }, [query, directory, scannerRowBySymbol, locale, t, td]);

  useEffect(() => {
    setActiveIndex((prev) => Math.min(prev, Math.max(0, items.length - 1)));
  }, [items.length]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length === 0 ? 0 : (prev + 1) % items.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length === 0 ? 0 : (prev - 1 + items.length) % items.length));
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      onExecute(items[activeIndex].action);
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={t('Bảng lệnh tìm nhanh', 'Command Palette')}
          data-testid="command-palette-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-16 sm:pt-24 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-stone-700/80 bg-[#12100E] shadow-2xl"
          >
            <div className="flex items-center gap-3 border-b border-stone-800 px-4 py-3">
              <Search className="h-4 w-4 text-amber-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                data-testid="command-palette-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(
                  `Tìm thông minh ${totalMarketTickers}+ coin (BTC, Solana, MATIC, AI, Meme...) hoặc tính năng...`,
                  `Smart search ${totalMarketTickers}+ coins (BTC, Solana, MATIC, AI, Meme...) or jump to view...`
                )}
                aria-label={t('Tìm nhanh mã coin hoặc tính năng', 'Search coin or feature')}
                className="flex-1 bg-transparent text-sm text-stone-100 placeholder:text-stone-500 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  aria-label={t('Xóa từ khóa tìm kiếm', 'Clear search query')}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                >
                  {t('Xóa', 'Clear')}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label={t('Đóng bảng lệnh', 'Close command palette')}
                className="rounded-md p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[360px] overflow-y-auto divide-y divide-stone-800/60 p-2">
              {items.length === 0 ? (
                <div className="py-10 text-center text-xs text-stone-400">
                  {t('Không tìm thấy lệnh hoặc mã tài sản phù hợp với', 'No matching commands or assets found for')} &ldquo;{query}&rdquo;.
                </div>
              ) : (
                items.map((item, idx) => {
                  const Icon = item.icon;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onExecute(item.action);
                        onClose();
                      }}
                      className={`w-full flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                        isActive ? 'bg-amber-500/15 text-stone-50' : 'text-stone-300 hover:bg-stone-800/40'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-amber-300' : 'text-stone-400'}`} />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{item.label}</div>
                          <div className="text-[11px] text-stone-400 truncate">
                            {item.group} · {item.sublabel}
                          </div>
                        </div>
                      </div>
                      {item.rightText && (
                        <span
                          className={`text-[11px] font-mono tabular-nums shrink-0 ${
                            item.rightTone === 'up'
                              ? 'text-emerald-400'
                              : item.rightTone === 'down'
                              ? 'text-rose-400'
                              : 'text-stone-400'
                          }`}
                        >
                          {item.rightText}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-stone-800 bg-[#0A0908] px-4 py-2 text-[11px] text-stone-400">
              <span>{t('↑↓ chọn · Enter mở · Esc đóng', '↑↓ navigate · Enter open · Esc close')}</span>
              <span className="font-mono text-amber-300/80">⌘K / Ctrl+K</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
