import { klona } from 'klona';
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { 三方基线, 取差异, 应用删除, 是普通对象, 深合并 } from '../共用/设置写回';
import { useHost } from './host';
import { SettingsSchema, type Settings } from './schema';

const SETTINGS_KEY = '烟火_settings';
const 废弃运转键 = ['迫近闯入', '注入隐秘事件', '节令历法', '破限', '头部填充', '头部填充文本'] as const;
const 废弃顶层键 = ['主线'] as const;

let cache: Settings | null = null;
let readAt = 0;
let activeFlush: (() => void) | null = null;

const dropCache = () => { cache = null; readAt = 0; };
export const resetSettingsReadCacheForTest = () => dropCache();
export function flushSettings(): void { activeFlush?.(); }

export function 迁移旧设置键(原始: Record<string, any>): Record<string, any> {
  if (!是普通对象(原始) || !是普通对象(原始.运转)) return 原始;
  const r = 原始.运转;
  const mSec = r.注入保密事件 === undefined && typeof r.注入隐秘事件 === 'boolean';
  const mOcc = r.世界日程 === undefined && typeof r.节令历法 === 'boolean';
  if (!mSec && !mOcc) return 原始;
  return { ...原始, 运转: { ...r, ...(mSec ? { 注入保密事件: r.注入隐秘事件 } : {}), ...(mOcc ? { 世界日程: r.节令历法 } : {}) } };
}

function stripLegacy(t: any): any {
  if (!是普通对象(t)) return t;
  for (const k of 废弃顶层键) delete t[k];
  if (是普通对象(t.运转)) for (const k of 废弃运转键) delete t.运转[k];
  return t;
}

function readGlobal(): { 设置: Settings; 成功: boolean } {
  let raw: any;
  try { raw = useHost().vars.get({ type: 'global' })?.[SETTINGS_KEY]; }
  catch (e) { console.warn('[烟火] 读取全局设置失败:', e); return { 设置: SettingsSchema.parse({}), 成功: false }; }
  if (raw == null) return { 设置: SettingsSchema.parse({}), 成功: true };
  if (!是普通对象(raw)) {
    console.warn('[烟火] 全局设置格式异常(不是对象), 已暂停写回(保留原数据, 请检查全局变量 烟火_settings):', raw);
    return { 设置: SettingsSchema.parse({}), 成功: false };
  }
  const res = SettingsSchema.safeParse(迁移旧设置键(raw));
  if (!res.success) {
    console.warn('[烟火] 全局设置解析失败, 已暂停写回(请检查/清理全局变量 烟火_settings):', res.error?.message);
    return { 设置: SettingsSchema.parse({}), 成功: false };
  }
  return { 设置: res.data, 成功: true };
}

interface 写回状态 { 基线: Settings | null; }

function saveToGlobalMerged(settings: Settings, st: 写回状态) {
  if (!st.基线) {
    const r = readGlobal();
    if (!r.成功) { console.warn('[烟火] 尚未成功读到全局设置, 本次改动不落盘(防止用默认值覆盖已配置的接口地址/密钥)'); return; }
    st.基线 = 三方基线(SettingsSchema.parse({}), r.设置, settings);
  }
  const d = 取差异(st.基线, settings, { 收集删除: true });
  if (!d.有) return;
  let wrote = false;
  try {
    useHost().vars.update(vars => {
      const prev = vars[SETTINGS_KEY];
      if (prev != null && !是普通对象(prev)) {
        console.warn('[烟火] 全局设置当前不是对象, 本次写回已放弃(不会用空对象清掉存储里那份):', prev);
        return vars;
      }
      vars[SETTINGS_KEY] = stripLegacy(应用删除(深合并(是普通对象(prev) ? prev : {}, d.值), d.删));
      wrote = true;
      return vars;
    }, { type: 'global' });
  } catch (e) { console.warn('[烟火] 保存全局设置失败(改动留在内存里, 下次设置变化时重试):', e); return; }
  if (!wrote) return;
  st.基线 = klona(应用删除(深合并(st.基线, d.值), d.删));
  dropCache();
}

export const useSettingsStore = defineStore('yanhuo-settings', () => {
  const init = readGlobal();
  const settings = ref<Settings>(init.设置);
  const 写回: 写回状态 = { 基线: init.成功 ? klona(init.设置) : null };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    saveToGlobalMerged(klona(settings.value), 写回);
  };
  activeFlush = flush;
  watch(settings, v => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; saveToGlobalMerged(klona(v), 写回); }, 300);
  }, { deep: true });
  return { settings, 写回, flushSettings: flush };
});

export function getSettings(): Settings {
  const now = Date.now();
  if (now - readAt <= 500) return cache ?? useSettingsStore().settings;
  readAt = now;
  const r = readGlobal();
  if (r.成功) return (cache = r.设置);
  console.warn('[烟火] 读取全局设置失败, 本次回退本地那份(且不会把它写回全局)');
  cache = null;
  return useSettingsStore().settings;
}

export function getFreshSettings(): Settings {
  flushSettings();
  const r = readGlobal();
  readAt = Date.now();
  if (!r.成功) { cache = null; throw Error('读取全局设置失败(或全局设置结构不合法), 无法确认当前配置'); }
  return (cache = r.设置);
}
