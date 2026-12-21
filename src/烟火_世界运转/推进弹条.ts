import type { Ref } from 'vue';
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { 弹窗兜底配色, 弹窗变量, 层序, 取弹窗配色, 深色 } from './主题';
import { 应显示更新弹条 } from '../共用/更新弹条判定';
import type { 提示条模式 } from '../共用/提示条';

export interface 推进弹条依赖 {
  推进中: Ref<boolean>;
  推进文案: Ref<string>;
  中断推进: () => void;
  提示条模式?: Ref<提示条模式>;
}

export interface 弹条宿主 {
  parentWin: Ref<Window | null>;
  panelOpen: Ref<boolean>;
  贴球锚点: Ref<{ x: number; y: number; r: number }>;
  同步贴球锚点?: (强制?: boolean) => void;
  theme: Ref<'dark' | 'light'>;
  viewportW(): number;
  viewportH(): number;
  clamp(值: number, 低: number, 高: number): number;
}

export function 使用推进弹条(依赖: 推进弹条依赖, 宿主: 弹条宿主) {
  const pillEl = ref<HTMLElement | null>(null);

  function 上色() {
    const el = pillEl.value;
    if (!el) return;
    const 配色 = 取弹窗配色(宿主.theme.value);
    for (const [k, v] of [
      [弹窗变量.bg, 配色.bg],
      [弹窗变量.border, 配色.border],
      [弹窗变量.text, 配色.text],
      [弹窗变量.accent, 配色.accent],
      [弹窗变量.errorBorder, 配色.errorBorder],
    ]) el.style.setProperty(k, v);
  }

  function 定位() {
    const el = pillEl.value;
    if (!el) return;
    const vw = 宿主.viewportW();
    const vh = 宿主.viewportH();
    if (vw < 700) {
      el.style.whiteSpace = 'normal';
      el.style.maxWidth = `${Math.min(240, vw - 96)}px`;
    } else {
      el.style.whiteSpace = 'nowrap';
      el.style.maxWidth = '';
    }
    const w = el.offsetWidth || 160;
    const h = el.offsetHeight || 32;
    const { x: 心x, y: 心y, r: 半径 } = 宿主.贴球锚点.value;
    let left = 心x - 半径 - w - 10;
    if (left < 8) left = 心x + 半径 + 10;
    left = 宿主.clamp(left, 8, Math.max(8, vw - w - 8));
    const top = 宿主.clamp(心y - h / 2, 8, Math.max(8, vh - h - 8));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  let 开始时刻 = 0;
  let 计时器: ReturnType<typeof setInterval> | null = null;
  function 计时文本(): string {
    const 秒 = Math.max(0, Math.floor((Date.now() - (开始时刻 || Date.now())) / 1000));
    return `${String(Math.floor(秒 / 60)).padStart(2, '0')}:${String(秒 % 60).padStart(2, '0')}`;
  }

  function 移除() {
    if (计时器) clearInterval(计时器);
    计时器 = null;
    pillEl.value?.remove();
    pillEl.value = null;
  }

  function 建() {
    const parentDoc = 宿主.parentWin.value?.document;
    if (!parentDoc || pillEl.value) return;
    const 强调 = `var(--yh-toast-accent,${弹窗兜底配色.accent})`;
    const 描边 = `var(--yh-toast-border,${弹窗兜底配色.border})`;
    const el = parentDoc.createElement('div');
    el.dataset.yhPill = '1';
    el.style.cssText =
      'position:fixed;top:0;left:0;display:flex;align-items:center;gap:8px;min-height:36px;padding:6px 6px 6px 13px;border-radius:999px;' +
      `background:var(--yh-toast-bg,${弹窗兜底配色.bg});border:1px solid color-mix(in srgb,${强调} 42%,transparent);color:var(--yh-toast-text,${弹窗兜底配色.text});` +
      `font:13px/1.4 ${深色.sans};box-shadow:0 12px 30px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,244,228,.08);z-index:${层序.更新弹条};cursor:pointer;white-space:nowrap;transform-origin:left center;animation:yhPillIn .22s cubic-bezier(.22,1,.36,1);`;
    const keyframes = parentDoc.createElement('style');
    const 红 = `var(${弹窗变量.errorBorder},${弹窗兜底配色.errorBorder})`;
    keyframes.textContent =
      '@keyframes yhPillSpin{to{transform:rotate(360deg)}}@keyframes yhPillIn{from{opacity:0;transform:translateX(8px)}to{opacity:1;transform:none}}' +
      `[data-yh-pill] button:hover{border-color:${红}!important;color:${红}!important;background:color-mix(in srgb,${红} 14%,transparent)!important}` +
      '@media (prefers-reduced-motion: reduce){[data-yh-pill],[data-yh-pill] *{animation:none!important}}';
    const spin = parentDoc.createElement('span');
    spin.style.cssText = `width:13px;height:13px;border-radius:50%;border:2px solid ${描边};border-top-color:${强调};animation:yhPillSpin .9s linear infinite;flex:none;box-sizing:border-box;`;
    const text = parentDoc.createElement('span');
    text.textContent = 依赖.推进文案.value || '世界运转中…';
    const clock = parentDoc.createElement('span');
    clock.style.cssText = `opacity:.58;font-family:${深色.mono};font-size:12px;font-variant-numeric:tabular-nums;`;
    clock.textContent = 计时文本();
    const btn = parentDoc.createElement('button');
    btn.textContent = '中断';
    btn.title = '中断本次推进, 不会写入任何数据';
    btn.style.cssText = `height:24px;padding:0 10px;border-radius:999px;border:1px solid ${描边};background:transparent;color:inherit;cursor:pointer;font:500 12px ${深色.sans};transition:border-color .15s,color .15s,background .15s;`;
    btn.addEventListener('click', ev => { ev.stopPropagation(); 依赖.中断推进(); });
    el.addEventListener('click', () => { 宿主.panelOpen.value = true; });
    el.append(keyframes, spin, text, clock, btn);
    parentDoc.body.appendChild(el);
    pillEl.value = el;
    计时器 = setInterval(() => { clock.textContent = 计时文本(); }, 1000);
    上色();
    宿主.同步贴球锚点?.();
    定位();
  }

  watch(依赖.推进中, active => { 开始时刻 = active ? Date.now() : 0; }, { immediate: true });
  watch([依赖.推进中, 宿主.panelOpen, () => 依赖.提示条模式?.value ?? '全量'], ([active, open, mode]) => {
    if (应显示更新弹条(!!active, !!open, mode)) 建();
    else 移除();
  });
  watch(依赖.推进文案, msg => { if (pillEl.value) pillEl.value.children[2].textContent = msg || '世界运转中…'; });
  watch(宿主.贴球锚点, () => 定位());
  watch(宿主.theme, () => 上色());
  onMounted(() => { 宿主.parentWin.value?.addEventListener('resize', 定位); });
  onUnmounted(() => { 宿主.parentWin.value?.removeEventListener('resize', 定位); 移除(); });
}
