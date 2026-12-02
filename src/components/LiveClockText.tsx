import React, { useEffect, useState } from 'react';
import { useLocale } from '../i18n/LocaleContext';

interface LiveClockTextProps {
  showSession?: boolean;
  className?: string;
}

export const LiveClockText: React.FC<LiveClockTextProps> = ({
  showSession = true,
  className = '',
}) => {
  const { fmtFullDateTime, fmtSession } = useLocale();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {fmtFullDateTime(now, true)}
      {showSession ? ` · ${fmtSession(now)}` : ''}
    </span>
  );
};
