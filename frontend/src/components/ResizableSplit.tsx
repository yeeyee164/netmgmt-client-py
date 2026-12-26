import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

export interface ResizableSplitProps {
  direction: 'horizontal' | 'vertical';
  storageKey?: string;
  defaultRatio?: number;
  minRatio?: number;
  maxRatio?: number;
  minHeightPx?: number;
  maxHeightPx?: number;
  firstCollapsed?: boolean;
  secondCollapsed?: boolean;
  first: ReactNode;
  second: ReactNode;
  className?: string;
  separatorLabel?: string;
}

function clampRatio(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function clampHeight(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(val)));
}

function readStoredRatio(
  storageKey: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!storageKey || typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return clampRatio(parsed, min, max);
  } catch {
    return fallback;
  }
}

function readStoredVerticalHeight(
  storageKey: string | undefined,
  minHeightPx: number,
  maxHeightPx: number,
): number | null {
  if (!storageKey || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < minHeightPx || parsed > maxHeightPx) {
      return null;
    }
    return Math.round(parsed);
  } catch {
    return null;
  }
}

export function ResizableSplit({
  direction,
  storageKey,
  defaultRatio = 0.4,
  minRatio = 0.15,
  maxRatio = 0.85,
  minHeightPx = 180,
  maxHeightPx = 1200,
  firstCollapsed = false,
  secondCollapsed = false,
  first,
  second,
  className = '',
  separatorLabel = 'Resize panel',
}: ResizableSplitProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const firstPaneRef = useRef<HTMLDivElement | null>(null);
  const [ratio, setRatio] = useState<number>(() =>
    readStoredRatio(storageKey, defaultRatio, minRatio, maxRatio),
  );
  const [verticalHeightPx, setVerticalHeightPx] = useState<number | null>(() =>
    direction === 'vertical'
      ? readStoredVerticalHeight(storageKey, minHeightPx, maxHeightPx)
      : null,
  );
  const [hasUserAdjusted, setHasUserAdjusted] = useState<boolean>(() => {
    if (!storageKey || typeof localStorage === 'undefined') return false;
    try {
      return localStorage.getItem(storageKey) !== null;
    } catch {
      return false;
    }
  });
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!storageKey || typeof localStorage === 'undefined') {
      return;
    }
    if (direction === 'horizontal') {
      if (!hasUserAdjusted) return;
      try {
        localStorage.setItem(storageKey, ratio.toFixed(4));
      } catch {
        // ignore quota / sandbox storage errors
      }
      return;
    }
    if (verticalHeightPx === null) return;
    try {
      localStorage.setItem(storageKey, String(verticalHeightPx));
    } catch {
      // ignore quota / sandbox storage errors
    }
  }, [direction, ratio, verticalHeightPx, hasUserAdjusted, storageKey]);

  const updateRatio = (next: number) => {
    setHasUserAdjusted(true);
    setRatio(clampRatio(next, minRatio, maxRatio));
  };

  const resetRatio = () => {
    setHasUserAdjusted(false);
    setRatio(defaultRatio);
    setVerticalHeightPx(null);
    if (storageKey && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    event.preventDefault();
    const rect = containerRef.current.getBoundingClientRect();
    const startY = event.clientY;
    const measuredFirstHeight = firstPaneRef.current?.getBoundingClientRect().height;
    const startHeightPx =
      measuredFirstHeight && measuredFirstHeight > 0
        ? measuredFirstHeight
        : verticalHeightPx ?? 420;
    setIsDragging(true);

    const onMove = (moveEv: PointerEvent) => {
      if (direction === 'horizontal') {
        if (rect.width <= 0 || !Number.isFinite(moveEv.clientX)) return;
        const next = (moveEv.clientX - rect.left) / rect.width;
        updateRatio(next);
      } else {
        const currentY = Number.isFinite(moveEv.clientY) ? moveEv.clientY : startY;
        const nextHeight = clampHeight(
          startHeightPx + (currentY - startY),
          minHeightPx,
          maxHeightPx,
        );
        if (Number.isFinite(nextHeight)) {
          setVerticalHeightPx(nextHeight);
        }
      }
    };

    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = 0.04;
    if (direction === 'horizontal') {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        updateRatio(ratio - step);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        updateRatio(ratio + step);
      } else if (event.key === 'Home') {
        event.preventDefault();
        updateRatio(minRatio);
      } else if (event.key === 'End') {
        event.preventDefault();
        updateRatio(maxRatio);
      }
      return;
    }

    const measuredFirstHeight = firstPaneRef.current?.getBoundingClientRect().height;
    const currentHeight = Math.round(
      verticalHeightPx ??
        (measuredFirstHeight && measuredFirstHeight > 0 ? measuredFirstHeight : 420),
    );
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setVerticalHeightPx(clampHeight(currentHeight - 32, minHeightPx, maxHeightPx));
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setVerticalHeightPx(clampHeight(currentHeight + 32, minHeightPx, maxHeightPx));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setVerticalHeightPx(minHeightPx);
    } else if (event.key === 'End') {
      event.preventDefault();
      setVerticalHeightPx(maxHeightPx);
    }
  };

  if (firstCollapsed && secondCollapsed) {
    return (
      <div className={`min-w-0 w-full space-y-2 ${className}`}>
        <div className="min-w-0">{first}</div>
        <div className="min-w-0">{second}</div>
      </div>
    );
  }

  if (firstCollapsed) {
    return (
      <div
        className={`flex ${direction === 'horizontal' ? 'flex-col lg:flex-row' : 'flex-col'} gap-3 min-w-0 w-full ${className}`}
      >
        <div className="shrink-0 min-w-0">{first}</div>
        <div className="flex-1 min-w-0">{second}</div>
      </div>
    );
  }

  if (secondCollapsed) {
    return (
      <div
        className={`flex ${direction === 'horizontal' ? 'flex-col lg:flex-row' : 'flex-col'} gap-3 min-w-0 w-full ${className}`}
      >
        <div className="flex-1 min-w-0">{first}</div>
        <div className="shrink-0 min-w-0">{second}</div>
      </div>
    );
  }

  if (direction === 'horizontal') {
    const pct = `${(ratio * 100).toFixed(2)}%`;
    return (
      <div
        ref={containerRef}
        style={{ '--split-first': pct } as CSSProperties}
        className={`flex flex-col lg:flex-row items-stretch gap-3 lg:gap-1 min-w-0 w-full ${className}`}
      >
        <div className="min-w-0 w-full lg:w-[var(--split-first)] lg:shrink-0">
          {first}
        </div>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={separatorLabel}
          aria-valuenow={Math.round(ratio * 100)}
          aria-valuemin={Math.round(minRatio * 100)}
          aria-valuemax={Math.round(maxRatio * 100)}
          tabIndex={0}
          title="Drag to resize panels (double-click to reset)"
          onPointerDown={handlePointerDown}
          onDoubleClick={resetRatio}
          onKeyDown={handleKeyDown}
          className={`hidden lg:flex w-2.5 shrink-0 cursor-col-resize items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-cyan-500 ${
            isDragging
              ? 'bg-cyan-500/20'
              : 'hover:bg-slate-200/70 dark:hover:bg-slate-800/80'
          }`}
        >
          <span
            aria-hidden="true"
            className={`h-8 w-0.5 rounded-full transition-colors ${
              isDragging
                ? 'bg-cyan-500'
                : 'bg-slate-300 dark:bg-slate-700'
            }`}
          />
        </div>
        <div className="flex-1 min-w-0">{second}</div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`flex flex-col gap-2 min-w-0 w-full ${className}`}
    >
      <div
        ref={firstPaneRef}
        className="min-w-0"
        style={
          verticalHeightPx !== null
            ? { height: `${verticalHeightPx}px`, overflowY: 'auto' }
            : undefined
        }
      >
        {first}
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={separatorLabel}
        aria-valuenow={verticalHeightPx ?? Math.round(defaultRatio * 760)}
        aria-valuemin={minHeightPx}
        aria-valuemax={maxHeightPx}
        tabIndex={0}
        title="Drag to resize panels vertically (double-click to reset)"
        onPointerDown={handlePointerDown}
        onDoubleClick={resetRatio}
        onKeyDown={handleKeyDown}
        className={`flex h-2.5 w-full cursor-row-resize items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-cyan-500 ${
          isDragging
            ? 'bg-cyan-500/20'
            : 'hover:bg-slate-200/70 dark:hover:bg-slate-800/80'
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-0.5 w-12 rounded-full transition-colors ${
            isDragging
              ? 'bg-cyan-500'
              : 'bg-slate-300 dark:bg-slate-700'
          }`}
        />
      </div>
      <div className="min-w-0">{second}</div>
    </div>
  );
}
