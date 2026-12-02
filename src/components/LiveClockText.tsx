import React, { useEffect, useState } from 'react';
import { formatFullDateTimeVi, getTradingSessionVi } from '../utils/dateTime';

interface LiveClockTextProps {
  showSession?: boolean;
  className?: string;
}

export const LiveClockText: React.FC<LiveClockTextProps> = ({
  showSession = true,
  className = '',
}) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {formatFullDateTimeVi(now, true)}
      {showSession ? ` · ${getTradingSessionVi(now)}` : ''}
    </span>
  );
};
