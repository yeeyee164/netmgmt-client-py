import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ThemeProvider, useTheme } from '../../theme/ThemeProvider';
import { THEMES } from '../../theme/themes';
import { SparklineCard } from './SparklineCard';

function SparklineThemeHarness() {
  const { setTheme } = useTheme();
  return (
    <div>
      <button type="button" onClick={() => setTheme('dark-terminal')}>
        Switch Terminal
      </button>
      <button type="button" onClick={() => setTheme('light-daylight')}>
        Switch Daylight
      </button>
      <SparklineCard
        title="Stream Activity"
        subtitle="Throughput"
        valueLabel="12 ev"
        series={[2, 4, 8, 6, 12]}
        seriesType="throughput"
      />
      <SparklineCard
        title="Telemetry Metric"
        subtitle="CPU / Gauge"
        valueLabel="42%"
        series={[15, 22, 35, 42]}
        seriesType="cpu"
      />
    </div>
  );
}

describe('SparklineCard', () => {
  it('updates SVG stroke and fill palettes dynamically on theme changes', () => {
    window.localStorage.clear();
    render(
      <ThemeProvider>
        <SparklineThemeHarness />
      </ThemeProvider>
    );

    const throughputSvg = screen.getByRole('img', {
      name: /stream activity sparkline/i,
    });
    const cpuSvg = screen.getByRole('img', {
      name: /telemetry metric sparkline/i,
    });

    expect(throughputSvg.getAttribute('data-stroke')).toBe(
      THEMES['dark-obsidian'].sparklines.throughputStroke
    );
    expect(throughputSvg.getAttribute('data-fill')).toBe(
      THEMES['dark-obsidian'].sparklines.throughputFill
    );
    expect(cpuSvg.getAttribute('data-stroke')).toBe(
      THEMES['dark-obsidian'].sparklines.cpuStroke
    );

    fireEvent.click(screen.getByRole('button', { name: /switch terminal/i }));

    expect(throughputSvg.getAttribute('data-stroke')).toBe(
      THEMES['dark-terminal'].sparklines.throughputStroke
    );
    expect(throughputSvg.getAttribute('data-fill')).toBe(
      THEMES['dark-terminal'].sparklines.throughputFill
    );
    expect(cpuSvg.getAttribute('data-stroke')).toBe(
      THEMES['dark-terminal'].sparklines.cpuStroke
    );

    fireEvent.click(screen.getByRole('button', { name: /switch daylight/i }));

    expect(throughputSvg.getAttribute('data-stroke')).toBe(
      THEMES['light-daylight'].sparklines.throughputStroke
    );
    expect(cpuSvg.getAttribute('data-fill')).toBe(
      THEMES['light-daylight'].sparklines.cpuFill
    );
  });
});
