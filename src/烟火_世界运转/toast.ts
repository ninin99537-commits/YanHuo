import { 建提示条, 提示条模式列表, 提示条模式默认, 放行提示条 } from '../共用/提示条';
import type { ToastType, 提示条模式, 提示条配色, 提示条状态事件 } from '../共用/提示条';
import { 层序, 弹窗兜底配色, 弹窗变量, 悬浮球直径, 深色 } from './主题';

export type { ToastType, 提示条模式, 提示条状态事件 };
export { 提示条模式列表, 提示条模式默认 };
export type ToastColors = 提示条配色;

let 当前模式: 提示条模式 = 提示条模式默认;
let 面板内展示中 = false;
export function 设提示条模式(值: unknown): void {
  if ((提示条模式列表 as readonly string[]).includes(String(值))) 当前模式 = 值 as 提示条模式;
}
export const 取提示条模式 = (): 提示条模式 => 当前模式;
export function 设面板内展示(开启: boolean): void {
  面板内展示中 = !!开启;
}

type 状态监听 = (事件: 提示条状态事件 | null) => void;
const 状态监听们 = new Set<状态监听>();
const 广播状态 = (e: 提示条状态事件 | null) => { for (const fn of 状态监听们) try { fn(e); } catch { /* ignore */ } };
export function 订阅提示条状态(监听: 状态监听): () => void {
  状态监听们.add(监听);
  return () => 状态监听们.delete(监听);
}
export const 重置提示条状态 = (): void => 广播状态(null);

const 兜底色 = 弹窗兜底配色;
const 色 = (k: keyof typeof 弹窗变量) => `var(${弹窗变量[k]},${兜底色[k]})`;

const 提示条 = 建提示条({
  前缀: 'yh',
  配色变量: 弹窗变量,
  配色兜底: 兜底色,
  严重度色: { success: 色('accent'), info: 色('border'), warning: 色('text'), error: 色('errorBorder') },
  球半径: 悬浮球直径 / 2,
  兜底锚点: (w, h) => ({ x: w - 60, y: h - 130 }),
  堆栈层序: 层序.提示条堆栈,
  放行: type => !面板内展示中 && 放行提示条(当前模式, type),
  通知状态: 广播状态,
  外观: {
    圆角: 11,
    阴影: '0 12px 30px rgba(0,0,0,.28)',
    边线宽: 3,
    内边距: '10px 14px 10px 12px',
    字体: 深色.sans,
    错误整块换色: true,
    错误大标记: false,
    入场动画: 'yhToastIn .22s ease-out',
    错误动画: 'yhToastIn .22s ease-out',
  },
});

export const showToast = 提示条.showToast;
export const toastSuccess = 提示条.toastSuccess;
export const toastInfo = 提示条.toastInfo;
export const toastWarning = 提示条.toastWarning;
export const toastError = 提示条.toastError;
export const setToastColors = 提示条.setToastColors;
export const setToastAnchor = 提示条.setToastAnchor;
export const setToastSuppressed = 提示条.setToastSuppressed;
export function clearQueuedToasts(): void {
  提示条.destroy?.();
}
