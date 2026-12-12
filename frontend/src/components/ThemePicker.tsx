import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown, Moon, Sun } from 'lucide-react';
import { THEME_LIST, THEMES, type ThemeGroup, type ThemeId } from '../theme/themes';
import { useTheme } from '../theme/ThemeProvider';
import { useOptionalToast } from './ToastProvider';

export function ThemePicker() {
  const { theme, themeId, setTheme, toggleLightDark, matchSystem } = useTheme();
  const toast = useOptionalToast();
  const [open, setOpen] = useState(false);

  const handleSelect = (id: ThemeId) => {
    setTheme(id);
    setOpen(false);
    const next = THEMES[id];
    toast?.showToast(
      'Theme Applied',
      `Switched workbench to ${next.label} (${next.isDark ? 'Dark' : 'Light'}).`,
      'info',
    );
  };

  const handleMatchSystem = () => {
    const nextId = matchSystem();
    const next = THEMES[nextId];
    setOpen(false);
    toast?.showToast(
      'System Theme Synced',
      `Matched OS preference (${next.isDark ? 'Dark' : 'Light'} -> ${next.label}).`,
      'info',
    );
  };

  const handleQuickFlip = () => {
    const nextId = toggleLightDark();
    const next = THEMES[nextId];
    toast?.showToast(
      'Theme Applied',
      `Switched workbench to ${next.label} (${next.isDark ? 'Dark' : 'Light'}).`,
      'info',
    );
  };

  const renderGroup = (title: string, group: ThemeGroup) => {
    const items = THEME_LIST.filter((t) => t.group === group);
    return (
      <div className="space-y-1">
        <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          {title}
        </div>
        {items.map((item) => {
          const active = item.id === themeId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-pressed={active}
              className={`w-full text-left p-2 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                active
                  ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-700 dark:text-cyan-300'
                  : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center -space-x-1 shrink-0">
                  {item.swatches.map((hex) => (
                    <span
                      key={hex}
                      className="w-3.5 h-3.5 rounded-full border border-slate-400/50 shadow-sm"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{item.label}</div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {item.desc}
                  </div>
                </div>
              </div>
              {active && (
                <Check
                  className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex items-center gap-2">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`Choose Workbench Theme (${theme.label})`}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors border border-slate-200 dark:border-slate-700 focus-visible:outline-2 focus-visible:outline-cyan-500"
          >
            <span className="inline-flex items-center -space-x-1" aria-hidden="true">
              {theme.swatches.map((hex) => (
                <span
                  key={hex}
                  className="w-3 h-3 rounded-full border border-slate-400/40"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </span>
            <span className="hidden md:inline text-xs font-medium">{theme.label}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          </button>
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={8}
            collisionPadding={12}
            className="w-72 max-w-[calc(100vw-2rem)] rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden z-50"
          >
            <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Workbench Theme
              </span>
              <button
                type="button"
                onClick={handleMatchSystem}
                className="text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:underline"
              >
                Match OS
              </button>
            </div>
            <div className="p-2.5 space-y-3 max-h-[70vh] overflow-y-auto">
              {renderGroup('Dark Themes', 'dark')}
              {renderGroup('Light Themes', 'light')}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      <button
        type="button"
        onClick={handleQuickFlip}
        title="Quick Flip Light / Dark Mode"
        aria-label={
          theme.isDark ? 'Switch to light theme' : 'Switch to dark theme'
        }
        className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors border border-slate-200 dark:border-slate-700 focus-visible:outline-2 focus-visible:outline-cyan-500"
      >
        {theme.isDark ? (
          <Sun className="w-4 h-4" aria-hidden="true" />
        ) : (
          <Moon className="w-4 h-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
