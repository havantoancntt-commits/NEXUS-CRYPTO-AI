import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, Search, X } from 'lucide-react';
import {
  CoinDirectoryItem,
  CoinSector,
  normalizeCoinQuery,
  searchCoinDirectory,
} from '../engine/coinDirectory';
import { ScannerRow } from '../engine/types';
import { useCoinDirectory } from '../hooks/useCoinDirectory';
import { useLocale } from '../i18n/LocaleContext';
import { formatPct, formatPrice } from '../utils/format';

interface CoinSearchPickerProps {
  value: string;
  onChange: (symbol: string, item?: CoinDirectoryItem) => void;
  scannerRows?: ScannerRow[];
  priceMap?: Record<string, number>;
  label?: string;
  id?: string;
  testId?: string;
  align?: 'left' | 'right';
  compact?: boolean;
  className?: string;
}

const SECTOR_TABS: Array<{ id: CoinSector | 'ALL'; labelVi: string; labelEn: string }> = [
  { id: 'ALL', labelVi: 'Tất cả', labelEn: 'All' },
  { id: 'MAJOR', labelVi: 'Top', labelEn: 'Top' },
  { id: 'LAYER1', labelVi: 'L1', labelEn: 'L1' },
  { id: 'LAYER2', labelVi: 'L2', labelEn: 'L2' },
  { id: 'DEFI', labelVi: 'DeFi', labelEn: 'DeFi' },
  { id: 'AI', labelVi: 'AI', labelEn: 'AI' },
  { id: 'MEME', labelVi: 'Meme', labelEn: 'Meme' },
  { id: 'RWA', labelVi: 'RWA', labelEn: 'RWA' },
];

export const CoinSearchPicker: React.FC<CoinSearchPickerProps> = ({
  value,
  onChange,
  scannerRows,
  priceMap,
  label,
  id,
  testId = 'coin-search-picker',
  align = 'left',
  compact = false,
  className = '',
}) => {
  const { t } = useLocale();
  const { directory, totalMarketTickers, searchRemoteQuery } = useCoinDirectory({
    scannerRows,
    priceMap,
  });

  const [open, setOpen] = useState(false);
  const [resolvedAlign, setResolvedAlign] = useState<'left' | 'right'>(align);
  const [resolvedVertical, setResolvedVertical] = useState<'down' | 'up'>('down');
  const [query, setQuery] = useState('');
  const [sector, setSector] = useState<CoinSector | 'ALL'>('ALL');
  const [activeIdx, setActiveIdx] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const normalizedValue = (value || 'BTCUSDT').toUpperCase();
  const selectedMeta = useMemo(
    () => directory.find((c) => c.symbol === normalizedValue),
    [directory, normalizedValue]
  );

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  // Focus input & resolve safe horizontal alignment on open
  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      if (containerRef.current && typeof window !== 'undefined') {
        const rect = containerRef.current.getBoundingClientRect();
        const isMobile = window.innerWidth < 640;
        const dropdownW = isMobile ? Math.min(310, window.innerWidth - 24) : 370;
        const spaceRight = window.innerWidth - rect.left - 12;
        const spaceLeft = rect.right - 12;
        if (align === 'right') {
          setResolvedAlign(spaceLeft >= dropdownW || spaceLeft >= spaceRight ? 'right' : 'left');
        } else {
          setResolvedAlign(spaceRight >= dropdownW || spaceRight >= spaceLeft ? 'left' : 'right');
        }
        const bottomReserve = window.innerWidth < 1024 ? 76 : 16;
        const spaceBelow = window.innerHeight - rect.bottom - bottomReserve;
        const spaceAbove = rect.top - 16;
        setResolvedVertical(spaceBelow < 320 && spaceAbove > spaceBelow ? 'up' : 'down');
      } else {
        setResolvedAlign(align);
        setResolvedVertical('down');
      }
      const timer = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(timer);
    }
  }, [open, align]);

  // Debounced server-side full-market lookup when typing >= 2 chars
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    const timer = setTimeout(() => {
      void searchRemoteQuery(trimmed);
    }, 180);
    return () => clearTimeout(timer);
  }, [open, query, searchRemoteQuery]);

  const results = useMemo<CoinDirectoryItem[]>(() => {
    return searchCoinDirectory(directory, query, {
      sector,
      limit: 55,
      includeJunk: query.trim().length >= 2,
    });
  }, [directory, query, sector]);

  useEffect(() => {
    setActiveIdx((prev) => Math.min(prev, Math.max(0, results.length - 1)));
  }, [results.length]);

  const customSymbolCandidate = useMemo(() => {
    const { baseGuess } = normalizeCoinQuery(query);
    if (!baseGuess || baseGuess.length < 2 || baseGuess.length > 12) return null;
    const upper = baseGuess.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (upper.length < 2 || !/^[A-Z0-9]{2,12}$/.test(upper)) return null;
    const fullSym = upper.endsWith('USDT') ? upper : `${upper}USDT`;
    if (results.some((r) => r.symbol === fullSym)) return null;
    return fullSym;
  }, [query, results]);

  const handleSelect = (sym: string, item?: CoinDirectoryItem) => {
    onChange(sym.toUpperCase(), item);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (results.length === 0 ? 0 : (prev - 1 + results.length) % results.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[activeIdx]) {
        handleSelect(results[activeIdx].symbol);
      } else if (customSymbolCandidate) {
        handleSelect(customSymbolCandidate);
      }
    }
  };

  const livePrice =
    priceMap?.[normalizedValue] ??
    selectedMeta?.price;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={id} className="block text-xs text-stone-400 mb-1">
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        data-testid={`${testId}-btn`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full inline-flex items-center justify-between gap-2 rounded-lg border border-stone-700 bg-[#0A0908] text-left transition-colors hover:border-amber-500/50 focus:border-amber-500 focus:outline-none ${
          compact ? 'px-2.5 py-1.5 text-xs min-h-[36px]' : 'px-3 py-2 text-xs min-h-[40px]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Search className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="font-mono font-semibold text-stone-100 truncate">
            {normalizedValue.replace('USDT', '')}
            <span className="text-stone-500">/USDT</span>
          </span>
          {selectedMeta?.name && selectedMeta.name !== selectedMeta.baseAsset && !compact && (
            <span className="text-[11px] text-stone-400 truncate hidden sm:inline">
              {selectedMeta.name}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {typeof livePrice === 'number' && livePrice > 0 && !compact && (
            <span className="font-mono tabular-nums text-[11px] text-stone-300">
              {formatPrice(livePrice)}
            </span>
          )}
          <ChevronDown className={`w-3.5 h-3.5 text-stone-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </div>
      </button>

      {open && (
        <div
          data-testid={`${testId}-dropdown`}
          onKeyDown={handleKeyDown}
          className={`absolute z-50 w-[min(310px,calc(100vw-24px))] sm:w-[370px] rounded-xl border border-stone-700 bg-[#12100E] shadow-2xl overflow-hidden ${
            resolvedAlign === 'right' ? 'right-0' : 'left-0'
          } ${resolvedVertical === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}
        >
          {/* Search Input */}
          <div className="flex items-center gap-2 border-b border-stone-800 px-3 py-2.5 bg-[#0A0908]">
            <Search className="w-4 h-4 text-amber-400 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              data-testid={`${testId}-input`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(
                `Tìm ${totalMarketTickers}+ coin (BTC, Solana, MATIC, AI, Meme...)`,
                `Search ${totalMarketTickers}+ coins (BTC, Solana, MATIC, AI, Meme...)`
              )}
              aria-label={t('Tìm kiếm mã coin hoặc tên đồng tiền', 'Search coin symbol or name')}
              className="flex-1 bg-transparent text-xs text-stone-100 placeholder:text-stone-500 focus:outline-none min-w-0"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label={t('Xóa từ khóa tìm kiếm', 'Clear search')}
                className="p-1 text-stone-400 hover:text-stone-100 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Sector Filter Bar */}
          <div className="flex items-center gap-1 overflow-x-auto border-b border-stone-800/80 px-2.5 py-1.5 bg-[#0A0908]/60">
            {SECTOR_TABS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => setSector(sec.id)}
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors min-h-[26px] ${
                  sector === sec.id
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {t(sec.labelVi, sec.labelEn)}
              </button>
            ))}
          </div>

          {/* Coin Options List */}
          <div role="listbox" aria-label={t('Danh sách coin thị trường', 'Market coins list')} className="max-h-72 overflow-y-auto divide-y divide-stone-800/50 p-1.5">
            {results.length === 0 && !customSymbolCandidate ? (
              <div className="py-6 text-center text-xs text-stone-400">
                {t('Không tìm thấy mã coin phù hợp.', 'No matching coins found.')}
              </div>
            ) : (
              <>
                {results.map((item, idx) => {
                  const isSelected = item.symbol === normalizedValue;
                  const isActive = idx === activeIdx;
                  const chg = item.priceChange24hPct;
                  return (
                    <button
                      key={item.symbol}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-testid={`${testId}-opt-${item.symbol}`}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => handleSelect(item.symbol, item)}
                      className={`w-full flex items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                        isActive ? 'bg-amber-500/15 text-stone-50' : 'text-stone-200 hover:bg-stone-800/40'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-4 flex items-center justify-center shrink-0">
                          {isSelected && <Check className="w-3.5 h-3.5 text-amber-400" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-stone-100">
                              {item.baseAsset}
                              <span className="text-stone-500">/USDT</span>
                            </span>
                            {item.marketCapRank && item.marketCapRank <= 250 && (
                              <span className="font-mono text-[10px] text-stone-500">#{item.marketCapRank}</span>
                            )}
                            {item.sector !== 'MARKET' && (
                              <span className="text-[10px] text-amber-300/80 font-mono">{item.sector}</span>
                            )}
                          </div>
                          <div className="text-[11px] text-stone-400 truncate">
                            {item.name}
                            {item.isJunk ? ` · ${t('Thanh khoản thấp', 'Thin liquidity')}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-xs text-stone-100">
                          {item.price && item.price > 0 ? formatPrice(item.price) : '—'}
                        </div>
                        {typeof chg === 'number' && Number.isFinite(chg) && (
                          <div className={`text-[10px] ${chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {formatPct(chg)}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}

                {customSymbolCandidate && (
                  <button
                    type="button"
                    onClick={() => handleSelect(customSymbolCandidate)}
                    className="w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs text-amber-300 hover:bg-amber-500/15"
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                      {t(`Chọn cặp ${customSymbolCandidate}`, `Select pair ${customSymbolCandidate}`)}
                    </span>
                    <span className="font-mono text-[11px] text-stone-400">{t('Mở trực tiếp', 'Open')}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
