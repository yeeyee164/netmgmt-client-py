export type ThemeId =
  | 'dark-obsidian'
  | 'dark-nord'
  | 'dark-terminal'
  | 'dark-hc'
  | 'light-daylight'
  | 'light-solarized';

export type ThemeGroup = 'dark' | 'light';

export interface SparklinePalette {
  throughputStroke: string;
  throughputFill: string;
  cpuStroke: string;
  cpuFill: string;
}

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  group: ThemeGroup;
  isDark: boolean;
  desc: string;
  swatches: [string, string, string];
  sparklines: SparklinePalette;
  vars: Record<string, string>;
}

export const THEME_STORAGE_KEY = 'netmgmt_workbench_theme';
export const DEFAULT_DARK_THEME: ThemeId = 'dark-obsidian';
export const DEFAULT_LIGHT_THEME: ThemeId = 'light-daylight';

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  'dark-obsidian': {
    id: 'dark-obsidian',
    label: 'Obsidian Dark',
    group: 'dark',
    isDark: true,
    desc: 'Deep slate with crisp cyan & indigo accents',
    swatches: ['#020617', '#06b6d4', '#6366f1'],
    sparklines: {
      throughputStroke: '#06b6d4',
      throughputFill: 'rgba(6, 182, 212, 0.14)',
      cpuStroke: '#6366f1',
      cpuFill: 'rgba(99, 102, 241, 0.15)',
    },
    vars: {
      '--c-surface': '255 255 255',
      '--c-term-bg': '2 6 23',
      '--c-term-hover': '15 23 42',
      '--c-term-text': '226 232 240',
      '--c-slate-50': '248 250 252',
      '--c-slate-100': '241 245 249',
      '--c-slate-200': '226 232 240',
      '--c-slate-300': '203 213 225',
      '--c-slate-400': '148 163 184',
      '--c-slate-500': '100 116 139',
      '--c-slate-600': '71 85 105',
      '--c-slate-700': '51 65 85',
      '--c-slate-800': '30 41 59',
      '--c-slate-900': '15 23 42',
      '--c-slate-950': '2 6 23',
      '--c-cyan-200': '165 243 252',
      '--c-cyan-300': '103 232 249',
      '--c-cyan-400': '34 211 238',
      '--c-cyan-500': '6 182 212',
      '--c-cyan-600': '8 145 178',
      '--c-cyan-700': '14 116 144',
      '--c-indigo-300': '165 180 252',
      '--c-indigo-400': '129 140 248',
      '--c-indigo-500': '99 102 241',
      '--c-indigo-600': '79 70 229',
      '--c-indigo-700': '67 56 202',
    },
  },
  'dark-nord': {
    id: 'dark-nord',
    label: 'Nord Frost',
    group: 'dark',
    isDark: true,
    desc: 'Arctic blue-gray polar night with frost accents',
    swatches: ['#2e3440', '#88c0d0', '#b48ead'],
    sparklines: {
      throughputStroke: '#88c0d0',
      throughputFill: 'rgba(136, 192, 208, 0.18)',
      cpuStroke: '#b48ead',
      cpuFill: 'rgba(180, 142, 173, 0.18)',
    },
    vars: {
      '--c-surface': '236 239 244',
      '--c-term-bg': '28 32 41',
      '--c-term-hover': '46 52 64',
      '--c-term-text': '216 222 233',
      '--c-slate-50': '236 239 244',
      '--c-slate-100': '229 233 240',
      '--c-slate-200': '216 222 233',
      '--c-slate-300': '194 203 219',
      '--c-slate-400': '148 163 184',
      '--c-slate-500': '117 132 158',
      '--c-slate-600': '94 108 132',
      '--c-slate-700': '76 86 106',
      '--c-slate-800': '59 66 82',
      '--c-slate-900': '46 52 64',
      '--c-slate-950': '34 39 49',
      '--c-cyan-200': '194 231 240',
      '--c-cyan-300': '143 188 187',
      '--c-cyan-400': '136 192 208',
      '--c-cyan-500': '112 173 194',
      '--c-cyan-600': '94 129 172',
      '--c-cyan-700': '76 108 148',
      '--c-indigo-300': '198 168 192',
      '--c-indigo-400': '180 142 173',
      '--c-indigo-500': '158 118 151',
      '--c-indigo-600': '135 98 130',
      '--c-indigo-700': '112 78 108',
    },
  },
  'dark-terminal': {
    id: 'dark-terminal',
    label: 'Midnight Terminal',
    group: 'dark',
    isDark: true,
    desc: 'Classic NOC console with phosphor emerald & amber',
    swatches: ['#040806', '#10b981', '#f59e0b'],
    sparklines: {
      throughputStroke: '#34d399',
      throughputFill: 'rgba(52, 211, 153, 0.16)',
      cpuStroke: '#fbbf24',
      cpuFill: 'rgba(251, 191, 36, 0.16)',
    },
    vars: {
      '--c-surface': '240 253 244',
      '--c-term-bg': '2 5 3',
      '--c-term-hover': '11 22 16',
      '--c-term-text': '209 250 229',
      '--c-slate-50': '240 253 244',
      '--c-slate-100': '226 244 233',
      '--c-slate-200': '194 222 205',
      '--c-slate-300': '156 191 171',
      '--c-slate-400': '113 148 128',
      '--c-slate-500': '82 115 97',
      '--c-slate-600': '58 84 70',
      '--c-slate-700': '34 56 45',
      '--c-slate-800': '20 34 27',
      '--c-slate-900': '11 19 15',
      '--c-slate-950': '4 8 6',
      '--c-cyan-200': '167 243 208',
      '--c-cyan-300': '110 231 183',
      '--c-cyan-400': '52 211 153',
      '--c-cyan-500': '16 185 129',
      '--c-cyan-600': '5 150 105',
      '--c-cyan-700': '4 120 87',
      '--c-indigo-300': '252 211 77',
      '--c-indigo-400': '251 191 36',
      '--c-indigo-500': '245 158 11',
      '--c-indigo-600': '217 119 6',
      '--c-indigo-700': '180 83 9',
    },
  },
  'dark-hc': {
    id: 'dark-hc',
    label: 'High Contrast NOC',
    group: 'dark',
    isDark: true,
    desc: 'Pure black & crisp borders for wall displays',
    swatches: ['#000000', '#38bdf8', '#c084fc'],
    sparklines: {
      throughputStroke: '#38bdf8',
      throughputFill: 'rgba(56, 189, 248, 0.22)',
      cpuStroke: '#c084fc',
      cpuFill: 'rgba(192, 132, 252, 0.22)',
    },
    vars: {
      '--c-surface': '255 255 255',
      '--c-term-bg': '0 0 0',
      '--c-term-hover': '20 24 32',
      '--c-term-text': '255 255 255',
      '--c-slate-50': '255 255 255',
      '--c-slate-100': '250 250 250',
      '--c-slate-200': '240 240 245',
      '--c-slate-300': '220 225 235',
      '--c-slate-400': '190 198 212',
      '--c-slate-500': '165 174 190',
      '--c-slate-600': '120 130 148',
      '--c-slate-700': '92 104 125',
      '--c-slate-800': '52 60 76',
      '--c-slate-900': '10 12 16',
      '--c-slate-950': '0 0 0',
      '--c-cyan-200': '186 230 253',
      '--c-cyan-300': '125 211 252',
      '--c-cyan-400': '56 189 248',
      '--c-cyan-500': '14 165 233',
      '--c-cyan-600': '2 132 199',
      '--c-cyan-700': '3 105 161',
      '--c-indigo-300': '233 213 255',
      '--c-indigo-400': '192 132 252',
      '--c-indigo-500': '168 85 247',
      '--c-indigo-600': '147 51 234',
      '--c-indigo-700': '126 34 206',
    },
  },
  'light-daylight': {
    id: 'light-daylight',
    label: 'Daylight Light',
    group: 'light',
    isDark: false,
    desc: 'Clean white studio cards with ocean cyan',
    swatches: ['#f8fafc', '#0891b2', '#4f46e5'],
    sparklines: {
      throughputStroke: '#0891b2',
      throughputFill: 'rgba(8, 145, 178, 0.14)',
      cpuStroke: '#4f46e5',
      cpuFill: 'rgba(79, 70, 229, 0.14)',
    },
    vars: {
      '--c-surface': '255 255 255',
      '--c-term-bg': '15 23 42',
      '--c-term-hover': '30 41 59',
      '--c-term-text': '241 245 249',
      '--c-slate-50': '248 250 252',
      '--c-slate-100': '241 245 249',
      '--c-slate-200': '226 232 240',
      '--c-slate-300': '203 213 225',
      '--c-slate-400': '148 163 184',
      '--c-slate-500': '100 116 139',
      '--c-slate-600': '71 85 105',
      '--c-slate-700': '51 65 85',
      '--c-slate-800': '30 41 59',
      '--c-slate-900': '15 23 42',
      '--c-slate-950': '2 6 23',
      '--c-cyan-200': '165 243 252',
      '--c-cyan-300': '103 232 249',
      '--c-cyan-400': '34 211 238',
      '--c-cyan-500': '6 182 212',
      '--c-cyan-600': '8 145 178',
      '--c-cyan-700': '14 116 144',
      '--c-indigo-300': '165 180 252',
      '--c-indigo-400': '129 140 248',
      '--c-indigo-500': '99 102 241',
      '--c-indigo-600': '79 70 229',
      '--c-indigo-700': '67 56 202',
    },
  },
  'light-solarized': {
    id: 'light-solarized',
    label: 'Solarized Paper',
    group: 'light',
    isDark: false,
    desc: 'Warm low-glare parchment with muted teal & violet',
    swatches: ['#fdf6e3', '#2aa198', '#6c71c4'],
    sparklines: {
      throughputStroke: '#2aa198',
      throughputFill: 'rgba(42, 161, 152, 0.16)',
      cpuStroke: '#6c71c4',
      cpuFill: 'rgba(108, 113, 196, 0.16)',
    },
    vars: {
      '--c-surface': '253 246 227',
      '--c-term-bg': '0 43 54',
      '--c-term-hover': '7 54 66',
      '--c-term-text': '238 232 213',
      '--c-slate-50': '245 238 218',
      '--c-slate-100': '238 232 213',
      '--c-slate-200': '219 211 189',
      '--c-slate-300': '194 185 163',
      '--c-slate-400': '147 161 161',
      '--c-slate-500': '131 148 150',
      '--c-slate-600': '101 123 131',
      '--c-slate-700': '88 110 117',
      '--c-slate-800': '7 54 66',
      '--c-slate-900': '0 43 54',
      '--c-slate-950': '0 33 43',
      '--c-cyan-200': '153 246 228',
      '--c-cyan-300': '94 234 212',
      '--c-cyan-400': '45 212 191',
      '--c-cyan-500': '42 161 152',
      '--c-cyan-600': '32 138 130',
      '--c-cyan-700': '23 108 102',
      '--c-indigo-300': '168 173 230',
      '--c-indigo-400': '132 138 212',
      '--c-indigo-500': '108 113 196',
      '--c-indigo-600': '87 92 178',
      '--c-indigo-700': '68 72 152',
    },
  },
};

export const THEME_LIST: ThemeDefinition[] = Object.values(THEMES);

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && value in THEMES;
}
