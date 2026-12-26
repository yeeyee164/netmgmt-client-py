import React from 'react';
import { useTheme } from '../../theme/ThemeProvider';

export interface SparklineCardProps {
  title: string;
  subtitle?: string;
  valueLabel: string;
  series: number[];
  seriesType: 'throughput' | 'cpu';
}

const SVG_WIDTH = 240;
const SVG_HEIGHT = 64;
const PADDING_Y = 6;

function buildGeometry(series: number[]): {
  linePoints: string;
  areaPoints: string;
} {
  const values =
    series.length >= 2 ? series : [0, ...(series.length === 1 ? series : [0])];
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = maxVal - minVal || 1;
  const usableHeight = SVG_HEIGHT - PADDING_Y * 2;

  const coords = values.map((value, index) => {
    const x =
      values.length === 1
        ? SVG_WIDTH
        : Number(((index / (values.length - 1)) * SVG_WIDTH).toFixed(2));
    const normalized = (value - minVal) / span;
    const y = Number(
      (SVG_HEIGHT - PADDING_Y - normalized * usableHeight).toFixed(2)
    );
    return { x, y };
  });

  const linePoints = coords.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPoints = `0,${SVG_HEIGHT} ${linePoints} ${SVG_WIDTH},${SVG_HEIGHT}`;
  return { linePoints, areaPoints };
}

export const SparklineCard: React.FC<SparklineCardProps> = ({
  title,
  subtitle,
  valueLabel,
  series,
  seriesType,
}) => {
  const { theme } = useTheme();
  const stroke =
    seriesType === 'throughput'
      ? theme.sparklines.throughputStroke
      : theme.sparklines.cpuStroke;
  const fill =
    seriesType === 'throughput'
      ? theme.sparklines.throughputFill
      : theme.sparklines.cpuFill;

  const { linePoints, areaPoints } = buildGeometry(series);

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {title}
          </h3>
          {subtitle ? (
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          ) : null}
        </div>
        <span
          className="font-mono text-base font-semibold"
          style={{ color: stroke }}
        >
          {valueLabel}
        </span>
      </div>

      <div className="mt-3">
        <svg
          role="img"
          aria-label={`${title} sparkline`}
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          preserveAspectRatio="none"
          data-stroke={stroke}
          data-fill={fill}
          className="h-16 w-full overflow-visible"
        >
          <polygon points={areaPoints} fill={fill} />
          <polyline
            fill="none"
            stroke={stroke}
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={linePoints}
          />
        </svg>
      </div>
    </div>
  );
};
