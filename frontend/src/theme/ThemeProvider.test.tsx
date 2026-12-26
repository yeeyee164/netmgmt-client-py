import { render, screen, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemePicker } from '../components/ThemePicker';
import { ToastProvider } from '../components/ToastProvider';
import { ThemeProvider, useTheme } from './ThemeProvider';
import { THEME_LIST, THEME_STORAGE_KEY, THEMES, type ThemeId } from './themes';

function ThemeProbe() {
  const { themeId, theme, followSystem, setTheme, toggleLightDark, matchSystem } =
    useTheme();
  return (
    <div>
      <div data-testid="theme-id">{themeId}</div>
      <div data-testid="theme-dark">{String(theme.isDark)}</div>
      <div data-testid="follow-system">{String(followSystem)}</div>
      <div data-testid="sparkline-stroke">{theme.sparklines.throughputStroke}</div>
      <button type="button" onClick={() => setTheme('dark-nord')}>
        set-nord
      </button>
      <button type="button" onClick={() => setTheme('light-solarized')}>
        set-solarized
      </button>
      <button type="button" onClick={() => toggleLightDark()}>
        flip
      </button>
      <button type="button" onClick={() => matchSystem()}>
        match-system
      </button>
    </div>
  );
}

describe('ThemeProvider & ThemePicker', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('data-theme');
    let meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'color-scheme');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'light dark');
  });

  it('defaults to dark-obsidian and applies CSS variables and .dark class', () => {
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('theme-id')).toHaveTextContent('dark-obsidian');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.theme).toBe('dark-obsidian');
    expect(document.documentElement.style.getPropertyValue('--c-cyan-500')).toBe(
      THEMES['dark-obsidian'].vars['--c-cyan-500'],
    );
  });

  it('supports switching across all 6 themes and updates sparkline tokens & color-scheme', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ToastProvider>
          <ThemePicker />
          <ThemeProbe />
        </ToastProvider>
      </ThemeProvider>,
    );

    for (const item of THEME_LIST) {
      const trigger = screen.getByRole('button', {
        name: /choose workbench theme/i,
      });
      await user.click(trigger);
      const dialog = await screen.findByRole('dialog');
      const option = within(dialog).getByRole('button', {
        name: new RegExp(item.label, 'i'),
      });
      await user.click(option);

      expect(screen.getByTestId('theme-id')).toHaveTextContent(item.id);
      expect(document.documentElement.classList.contains('dark')).toBe(item.isDark);
      expect(document.documentElement.dataset.theme).toBe(item.id);
      expect(screen.getByTestId('sparkline-stroke')).toHaveTextContent(
        item.sparklines.throughputStroke,
      );
      expect(
        document.querySelector('meta[name="color-scheme"]')?.getAttribute('content'),
      ).toBe(item.isDark ? 'dark' : 'light');
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(item.id);
    }
  });

  it('persists theme across unmount/remount via localStorage', async () => {
    const user = userEvent.setup();
    const first = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    await user.click(screen.getByText('set-nord'));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark-nord');
    first.unmount();

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('theme-id')).toHaveTextContent('dark-nord');
  });

  it('remembers last dark and light themes on quick flip', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    await user.click(screen.getByText('set-nord'));
    await user.click(screen.getByText('set-solarized'));
    expect(screen.getByTestId('theme-id')).toHaveTextContent('light-solarized');

    await user.click(screen.getByText('flip'));
    expect(screen.getByTestId('theme-id')).toHaveTextContent('dark-nord');

    await user.click(screen.getByText('flip'));
    expect(screen.getByTestId('theme-id')).toHaveTextContent('light-solarized');
  });

  it('responds to OS color scheme and change events in Match OS mode', async () => {
    const user = userEvent.setup();
    let matchesDark = false;
    const listeners = new Set<(e: MediaQueryListEvent) => void>();

    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('dark') ? matchesDark : !matchesDark,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => {
        listeners.add(cb);
      },
      removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => {
        listeners.delete(cb);
      },
      dispatchEvent: () => true,
    }));

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    await user.click(screen.getByText('match-system'));
    expect(screen.getByTestId('follow-system')).toHaveTextContent('true');
    expect(screen.getByTestId('theme-id')).toHaveTextContent('light-daylight' satisfies ThemeId);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();

    act(() => {
      matchesDark = true;
      for (const cb of listeners) {
        cb({ matches: true } as MediaQueryListEvent);
      }
    });

    expect(screen.getByTestId('theme-id')).toHaveTextContent('dark-obsidian');
    vi.unstubAllGlobals();
  });
});
