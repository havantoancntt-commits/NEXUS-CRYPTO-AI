import React from 'react';
import { Award, Cpu, Layers, ShieldCheck } from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';

export const AppFooter: React.FC = () => {
  const { t } = useLocale();

  return (
    <footer
      aria-label={t('Thông tin phát triển và bản quyền', 'Authorship & Copyright Information')}
      data-testid="app-footer"
      className="mx-auto max-w-7xl px-4 pt-6 pb-4"
    >
      <div className="relative overflow-hidden rounded-2xl border border-stone-800/90 bg-gradient-to-b from-[#13110E] to-[#0C0B09] p-5 sm:p-7">
        {/* Subtle institutional warm gold top hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/45 to-transparent"
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Brand & Author Signature */}
          <div className="lg:col-span-7 space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300">
                <Award className="w-4 h-4" />
              </span>
              <div>
                <div className="font-mono text-[10px] tracking-[0.14em] text-amber-400/90">
                  Quantitative Research &amp; Engineering
                </div>
                <h2 className="font-display text-sm sm:text-base font-bold tracking-tight text-stone-50">
                  NEXUS CRYPTO INTELLIGENCE AI
                </h2>
              </div>
            </div>

            <div className="rounded-xl border border-stone-800/80 bg-[#0A0908]/80 px-4 py-3">
              <p className="text-sm sm:text-[15px] font-semibold text-stone-100">
                {t('Ứng dụng do', 'Architected & engineered by')}{' '}
                <span className="text-amber-300 font-bold tracking-tight">
                  {t('Giáo Sư - Prof.TOAN', 'Prof.TOAN')}
                </span>{' '}
                {t('trực tiếp nghiên cứu, kiến trúc & phát triển.', '— Principal Quant Researcher.')}
              </p>
              <p className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-stone-400">
                {t(
                  'Nền tảng tình báo thị trường tiền điện tử chuẩn định chế: hợp nhất luồng giá đa sàn theo thời gian thực, điều phối 15 AI Agents phản biện 7 vòng độc lập, dự báo biến động EWMA–Parkinson kết hợp AI và trực quan hóa dữ liệu chuyên sâu bằng D3.js, Recharts & Lõi không gian 3D.',
                  'Institutional multi-exchange crypto intelligence terminal: unified real-time order-flow streams, 15 adversarial AI Agents across 7 consensus rounds, EWMA–Parkinson volatility forecasting, and deep D3.js, Recharts & 3D spatial visualization.'
                )}
              </p>
            </div>
          </div>

          {/* Engineering Pillars */}
          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2.5">
            <div className="flex items-start gap-2.5 rounded-xl border border-stone-800/90 bg-[#0A0908]/90 px-3.5 py-2.5">
              <Cpu className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-stone-100">
                  {t('Kiến trúc Đa Tác Nhân', 'Multi-Agent Consensus')}
                </div>
                <div className="text-[11px] text-stone-400">
                  {t(
                    '15 AI Agents chuyên biệt · Phản biện chéo & Veto rủi ro',
                    '15 specialized AI Agents · Cross-examination & Risk Veto'
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-stone-800/90 bg-[#0A0908]/90 px-3.5 py-2.5">
              <Layers className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-stone-100">
                  {t('Trực quan hóa Dữ liệu Thực', 'Live Quant Visualization')}
                </div>
                <div className="text-[11px] text-stone-400">
                  D3.js Candlestick, Treemap Top 50, Volatility &amp; Risk Radar
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-stone-800/90 bg-[#0A0908]/90 px-3.5 py-2.5">
              <ShieldCheck className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-stone-100">
                  {t('Kỷ luật Quản trị Rủi ro', 'Institutional Risk Governance')}
                </div>
                <div className="text-[11px] text-stone-400">
                  {t(
                    'Kiểm định Fail-Safe · Paper Trading & Cảnh báo ngưỡng giá',
                    'Fail-Safe verification · Paper Trading & Price Alert Engine'
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Legal & Authorship Line */}
        <div className="mt-5 pt-3.5 border-t border-stone-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-stone-400">
          <div className="font-mono text-stone-300">
            &copy; 2026 NEXUS CRYPTO INTELLIGENCE AI ·{' '}
            {t('Thiết kế & Phát triển bởi', 'Designed & Built by')}{' '}
            <span className="font-semibold text-amber-300">{t('Giáo Sư - Prof.TOAN', 'Prof.TOAN')}</span>
          </div>
          <div className="text-stone-500">
            {t(
              'Dữ liệu & mô hình định lượng phục vụ nghiên cứu chuyên sâu, không phải khuyến nghị đầu tư tài chính.',
              'Quantitative analytics & models are provided for institutional research only and do not constitute financial advice.'
            )}
          </div>
        </div>
      </div>
    </footer>
  );
};
