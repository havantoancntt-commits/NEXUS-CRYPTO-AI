import React from 'react';
import { Calendar, X } from 'lucide-react';
import { DateRangePreset } from '../utils/dateTime';

interface DateRangeFilterBarProps {
  preset: DateRangePreset;
  onPresetChange: (next: DateRangePreset) => void;
  customFrom: string;
  customTo: string;
  onCustomFromChange: (val: string) => void;
  onCustomToChange: (val: string) => void;
  totalFilteredCount?: number;
  compact?: boolean;
  testIdPrefix?: string;
}

const PRESETS: Array<{ id: DateRangePreset; label: string }> = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'TODAY', label: 'Hôm nay' },
  { id: '7D', label: '7 ngày' },
  { id: '30D', label: '30 ngày' },
  { id: 'CUSTOM', label: 'Tùy chọn ngày' },
];

export const DateRangeFilterBar: React.FC<DateRangeFilterBarProps> = ({
  preset,
  onPresetChange,
  customFrom,
  customTo,
  onCustomFromChange,
  onCustomToChange,
  totalFilteredCount,
  compact = false,
  testIdPrefix = 'date-filter',
}) => {
  return (
    <div
      data-testid={`${testIdPrefix}-bar`}
      className={`w-full min-w-0 flex flex-wrap items-center justify-between gap-2 ${
        compact ? 'text-[11px]' : 'text-xs'
      }`}
    >
      <div className="w-full sm:w-auto min-w-0 flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-stone-400 mr-0.5 shrink-0">
          <Calendar className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden sm:inline">Thời gian:</span>
        </span>
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-stone-800 bg-[#0A0908] p-1 max-w-full">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              data-testid={`${testIdPrefix}-${p.id.toLowerCase()}`}
              onClick={() => onPresetChange(p.id)}
              className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors min-h-[28px] ${
                preset === p.id
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {preset === 'CUSTOM' && (
          <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
            <label className="sr-only" htmlFor={`${testIdPrefix}-from`}>
              Từ ngày
            </label>
            <input
              id={`${testIdPrefix}-from`}
              type="date"
              value={customFrom}
              onChange={(e) => onCustomFromChange(e.target.value)}
              className="rounded-md border border-stone-700 bg-[#0A0908] px-2 py-1 text-[11px] text-stone-100 min-h-[30px]"
            />
            <span className="text-stone-500">→</span>
            <label className="sr-only" htmlFor={`${testIdPrefix}-to`}>
              Đến ngày
            </label>
            <input
              id={`${testIdPrefix}-to`}
              type="date"
              value={customTo}
              onChange={(e) => onCustomToChange(e.target.value)}
              className="rounded-md border border-stone-700 bg-[#0A0908] px-2 py-1 text-[11px] text-stone-100 min-h-[30px]"
            />
            {(customFrom || customTo) && (
              <button
                type="button"
                aria-label="Xóa khoảng ngày"
                onClick={() => {
                  onCustomFromChange('');
                  onCustomToChange('');
                  onPresetChange('ALL');
                }}
                className="p-1 text-stone-400 hover:text-stone-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {typeof totalFilteredCount === 'number' && (
        <span className="font-mono tabular-nums text-stone-400">
          Hiển thị {totalFilteredCount} mục
        </span>
      )}
    </div>
  );
};
