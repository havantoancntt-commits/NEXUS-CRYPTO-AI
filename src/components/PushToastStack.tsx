import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BellRing, Crosshair, X } from 'lucide-react';
import { AlertEvent } from '../engine/types';
import { PaperOrderDraft } from './PaperTradingView';
import { useLocale } from '../i18n/LocaleContext';

interface PushToastStackProps {
  toasts: AlertEvent[];
  onDismiss: (id: string) => void;
  onDismissAll?: () => void;
  onOpenCoin: (symbol: string) => void;
  onOpenPaperTrade: (draft: PaperOrderDraft) => void;
}

export const PushToastStack: React.FC<PushToastStackProps> = ({
  toasts,
  onDismiss,
  onDismissAll,
  onOpenCoin,
  onOpenPaperTrade,
}) => {
  const { t: tr, fmtFullDateTime } = useLocale();
  const visibleToasts = toasts.slice(0, 2);

  if (visibleToasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-5 right-4 z-50 flex flex-col gap-2 w-[min(348px,calc(100vw-2rem))] pointer-events-none"
    >
      {toasts.length > 1 && onDismissAll && (
        <div className="pointer-events-auto flex justify-end">
          <button
            type="button"
            onClick={onDismissAll}
            className="rounded-md border border-stone-700/80 bg-[#12100E]/95 px-2.5 py-1 text-[11px] font-medium text-stone-300 hover:text-white shadow-lg backdrop-blur"
          >
            {tr(`Đóng tất cả (${toasts.length})`, `Dismiss all (${toasts.length})`)}
          </button>
        </div>
      )}
      <AnimatePresence initial={false}>
        {visibleToasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 24, scale: 0.96 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            data-testid="push-toast-item"
            className="pointer-events-auto relative overflow-hidden rounded-xl border border-amber-500/45 bg-[#12100E]/95 shadow-2xl p-3 text-xs space-y-1.5 backdrop-blur"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <BellRing className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-bold text-stone-100 leading-snug line-clamp-1">{t.title}</div>
                  <div className="mt-0.5 text-stone-300 leading-relaxed line-clamp-2">{t.message}</div>
                  <div className="mt-1 font-mono tabular-nums text-[10px] text-stone-500">
                    {fmtFullDateTime(t.timestamp)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label={tr('Đóng thông báo', 'Dismiss notification')}
                onClick={() => onDismiss(t.id)}
                className="p-1 text-stone-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {t.symbol !== 'SYSTEM' && (
              <div className="flex items-center justify-end gap-3 pt-1 border-t border-stone-800/80 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    onOpenCoin(t.symbol);
                    onDismiss(t.id);
                  }}
                  className="text-amber-300 hover:text-amber-200 font-medium"
                >
                  {tr(`Phân tích ${t.symbol}`, `Analyze ${t.symbol}`)}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenPaperTrade({
                      symbol: t.symbol,
                      side: t.suggestedSide || 'LONG',
                    });
                    onDismiss(t.id);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-emerald-600/20 border border-emerald-500/40 px-2 py-0.5 text-emerald-300 font-semibold hover:bg-emerald-600/30"
                >
                  <Crosshair className="w-3 h-3" />
                  <span>{tr('Vào lệnh', 'Trade')}</span>
                </button>
              </div>
            )}

            <motion.div
              initial={{ scaleX: 1 }}
              animate={{ scaleX: 0 }}
              transition={{ duration: 5.5, ease: 'linear' }}
              style={{ transformOrigin: 'left' }}
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber-400/70"
            />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
