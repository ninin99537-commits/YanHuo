export type 主题模式 = 'dark' | 'light';
export const 悬浮球直径 = 40;

export const 层序 = {
  面板阴影: 2147482997,
  提示条堆栈: 2147482998,
  更新弹条: 2147482999,
  球iframe: 2147483000,
  面板根: 2147483000,
  球: 4,
  面板: 3,
} as const;

export const 层序变量: Record<'面板根' | '球' | '面板', string> = {
  面板根: '--yh-z-root',
  球: '--yh-z-orb',
  面板: '--yh-z-panel',
};

export const 深色 = {
  accent: '#f08a4b',
  accentBright: '#f7a26b',
  accentSoft: 'rgba(240, 138, 75, 0.14)',
  accentLine: 'rgba(240, 138, 75, 0.42)',
  onAccent: '#1d0e05',
  seal: '#e85d56',
  sealSoft: 'rgba(232, 93, 86, 0.14)',
  sealLine: 'rgba(232, 93, 86, 0.38)',
  jade: '#5fb89c',
  jadeSoft: 'rgba(95, 184, 156, 0.14)',
  ink: '#f0ece4',
  inkDim: '#aba79f',
  inkFaint: '#706d68',
  bg: '#0f1116',
  panel: '#14171e',
  panelTop: '#181b23',
  raise: '#1b1f28',
  hover: '#232833',
  field: '#0e1015',
  line: 'rgba(240, 232, 218, 0.085)',
  lineStrong: 'rgba(240, 232, 218, 0.16)',
  innerGlow: 'rgba(255, 244, 228, 0.06)',
  knob: '#fffaf4',
  shadow: '0 28px 72px rgba(0, 0, 0, 0.62), 0 6px 20px rgba(0, 0, 0, 0.38), 0 0 0 1px rgba(255, 240, 220, 0.06)',
  orbBg: 'radial-gradient(circle at 32% 28%, #242834, #14171f 78%)',
  orbShadow: 'inset 0 1px 0 rgba(255, 244, 228, 0.14)',
  serif: "'Source Han Serif SC', 'Noto Serif SC', 'STZhongsong', 'Songti SC', Georgia, serif",
  sans: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Noto Sans SC', system-ui, -apple-system, sans-serif",
  mono: "ui-monospace, 'Cascadia Mono', 'JetBrains Mono', 'SF Mono', Consolas, monospace",
};
export type 主题Token = keyof typeof 深色;

export const 白天: Record<主题Token, string> = {
  accent: '#c85a26',
  accentBright: '#b44c1c',
  accentSoft: 'rgba(200, 90, 38, 0.11)',
  accentLine: 'rgba(200, 90, 38, 0.38)',
  onAccent: '#fffaf5',
  seal: '#c93b34',
  sealSoft: 'rgba(201, 59, 52, 0.1)',
  sealLine: 'rgba(201, 59, 52, 0.35)',
  jade: '#287a64',
  jadeSoft: 'rgba(40, 122, 100, 0.11)',
  ink: '#1f1c18',
  inkDim: '#5c564e',
  inkFaint: '#8f887e',
  bg: '#f3f0e9',
  panel: '#fbfaf6',
  panelTop: '#f6f3ec',
  raise: '#f2eee6',
  hover: '#eae4d9',
  field: '#ffffff',
  line: 'rgba(36, 30, 22, 0.09)',
  lineStrong: 'rgba(36, 30, 22, 0.17)',
  innerGlow: 'rgba(255, 255, 255, 0.85)',
  knob: '#ffffff',
  shadow: '0 24px 64px rgba(32, 24, 14, 0.16), 0 4px 16px rgba(32, 24, 14, 0.08), 0 0 0 1px rgba(36, 30, 22, 0.06)',
  orbBg: 'radial-gradient(circle at 32% 28%, #ffffff, #f2ede4 80%)',
  orbShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.9)',
  serif: 深色.serif,
  sans: 深色.sans,
  mono: 深色.mono,
};

export const 主题表: Record<主题模式, Record<主题Token, string>> = { dark: 深色, light: 白天 };

export interface 弹窗配色 {
  bg: string; border: string; text: string; accent: string;
  errorBg: string; errorBorder: string; errorText: string;
}

export const 弹窗变量: Record<keyof 弹窗配色, string> = {
  bg: '--yh-toast-bg',
  border: '--yh-toast-border',
  text: '--yh-toast-text',
  accent: '--yh-toast-accent',
  errorBg: '--yh-toast-error-bg',
  errorBorder: '--yh-toast-error-border',
  errorText: '--yh-toast-error-text',
};

const 弹窗专有: Record<主题模式, { errorBg: string; errorText: string }> = {
  dark: { errorBg: '#2a1413', errorText: '#ffe3de' },
  light: { errorBg: '#fbe9e7', errorText: '#8c3125' },
};

export function 取弹窗配色(mode: 主题模式): 弹窗配色 {
  const t = 主题表[mode] ?? 深色;
  const p = 弹窗专有[mode] ?? 弹窗专有.dark;
  return { bg: t.panel, border: t.lineStrong, text: t.ink, accent: t.accent, errorBg: p.errorBg, errorBorder: t.seal, errorText: p.errorText };
}

export const 弹窗兜底配色 = 取弹窗配色('dark');

export function 取主题变量(mode: 主题模式): Record<string, string> {
  return Object.fromEntries(
    Object.entries(主题表[mode]).map(([k, v]) => [`--yh-${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, v]),
  );
}

export function 取根变量(mode: 主题模式): Record<string, string> {
  return {
    ...取主题变量(mode),
    '--yh-orb-size': `${悬浮球直径}px`,
    [层序变量.面板根]: String(层序.面板根),
    [层序变量.球]: String(层序.球),
    [层序变量.面板]: String(层序.面板),
  };
}
