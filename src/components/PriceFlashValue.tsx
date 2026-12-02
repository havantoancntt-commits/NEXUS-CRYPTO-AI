import React, { useEffect, useRef, useState } from 'react';
import { formatPrice } from '../utils/format';

interface PriceFlashValueProps {
  value: number | null | undefined;
  className?: string;
}

export const PriceFlashValue: React.FC<PriceFlashValueProps> = ({ value, className = '' }) => {
  const prevRef = useRef<number | null>(null);
  const [flashDir, setFlashDir] = useState<'up' | 'down' | null>(null);
  const [tickKey, setTickKey] = useState(0);

  useEffect(() => {
    if (value === null || value === undefined || !Number.isFinite(value)) return;
    if (prevRef.current !== null && prevRef.current !== value) {
      setFlashDir(value > prevRef.current ? 'up' : 'down');
      setTickKey((k) => k + 1);
    }
    prevRef.current = value;
  }, [value]);

  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className={`font-mono tabular-nums ${className}`}>—</span>;
  }

  const animClass =
    flashDir === 'up' ? 'nexus-flash-up' : flashDir === 'down' ? 'nexus-flash-down' : '';

  return (
    <span key={tickKey} className={`font-mono tabular-nums ${animClass} ${className}`}>
      {formatPrice(value)}
    </span>
  );
};
