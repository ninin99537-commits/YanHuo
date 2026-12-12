import { klona } from 'klona';
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { useHost } from './host';
import { SettingsSchema, type Settings } from './schema';

const SETTINGS_KEY = '烟火_settings';
const 废弃运转键 = ['迫近闯入', '注入隐秘事件', '节令历法', '破限', '头部填充', '头部填充文本'] as const;
const 废弃顶层键 = ['主线'] as const;

let cache: Settings | null = null;
let readAt = 0;

const dropCache = () => { cache = null; readAt = 0; };
export const resetSettingsReadCacheForTest = () => dropCache();

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const eq = (a: any, b: any): boolean => { try { return JSON.stringify(a) === JSON.stringify(b); } catch { return a === b; } };

function deepMerge(prev: any, next: any): any {
  if (!isObj(prev) || !isObj(next)) return klona(next);
  const out: Record<string, any> = klona(prev);
  for (const [k, v] of Object.entries(next)) {
    if (v !== undefined) out[k] = isObj(out[k]) && isObj(v) ? deepMerge(out[k], v) : klona(v);
  }
  return out;
}

function diffObj(base: any, cur: any, path: string[] = []): { has: boolean; val: any; del: string[][] } {
  if (cur === undefined) return { has: false, val: undefined, del: [] };
  if (isObj(base) && isObj(cur)) {
    const val: Record<string, any> = {};
    const del: string[][] = [];
    let has = false;
    for (const [k, v] of Object.entries(cur)) {
      const sub = diffObj(base[k], v, [...path, k]);
      if (sub.has) { val[k] = sub.val; has = true; }
      if (sub.del.length) del.push(...sub.del);
    }
    for (const k of Object.keys(base)) {
      if (!(k in cur) && base[k] !== undefined) { del.push([...path, k]); has = true; }
    }
    return { has, val, del };
  }
  return { has: !eq(base, cur), val: klona(cur), del: [] };
}

function applyDel(target: any, paths: string[][]): any {
  for (const p of paths) {
    let cur: any = target;
    for (let i = 0; i < p.length - 1; i++) cur = isObj(cur) ? cur[p[i]] : undefined;
    if (isObj(cur)) delete cur[p[p.length - 1]];
  }
  return target;
}

function base3(def: any, glob: any, loc: any): any {
  if (isObj(def) && isObj(glob) && isObj(loc)) {
    const out: Record<string, any> = {};
    for (const k of new Set([...Object.keys(def), ...Object.keys(glob), ...Object.keys(loc)])) out[k] = base3(def[k], glob[k], loc[k]);
    return out;
  }
  return eq(loc, def) ? klona(loc) : klona(glob);
}

export function 迁移旧设置键(原始: Record<string, any>): Record<string, any> {
  if (!isObj(原始) || !isObj(原始.运转)) return 原始;
  const r = 原始.运转;
  const mSec = r.注入保密事件 === undefined && typeof r.注入隐秘事件 === 'boolean';
  const mOcc = r.世界日程 === undefined && typeof r.节令历法 === 'boolean';
  if (!mSec && !mOcc) return 原始;
  return { ...原始, 运转: { ...r, ...(mSec ? { 注入保密事件: r.注入隐秘事件 } : {}), ...(mOcc ? { 世界日程: r.节令历法 } : {}) } };
}

function stripLegacy(t: any): any {
  if (!isObj(t)) return t;
  for (const k of 废弃顶层键) delete t[k];
  if (isObj(t.运转)) for (const k of 废弃运转键) delete t.运转[k];
  return t;
}

function readGlobal(): { 设置: Settings; 成功: boolean } {
  let raw: any;
  try { raw = useHost().vars.get({ type: 'global' })?.[SETTINGS_KEY]; }
  catch (e) { console.warn('[烟火] 读取全局设置失败:', e); return { 设置: SettingsSchema.parse({}), 成功: false }; }
  if (raw == null) return { 设置: SettingsSchema.parse({}), 成功: true };
  if (!isObj(raw)) {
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
    st.基线 = base3(SettingsSchema.parse({}), r.设置, settings);
  }
  const d = diffObj(st.基线, settings);
  if (!d.has) return;
  let wrote = false;
  try {
    useHost().vars.update(vars => {
      const prev = vars[SETTINGS_KEY];
      if (prev != null && !isObj(prev)) {
        console.warn('[烟火] 全局设置当前不是对象, 本次写回已放弃(不会用空对象清掉存储里那份):', prev);
        return vars;
      }
      vars[SETTINGS_KEY] = stripLegacy(applyDel(deepMerge(isObj(prev) ? prev : {}, d.val), d.del));
      wrote = true;
      return vars;
    }, { type: 'global' });
  } catch (e) { console.warn('[烟火] 保存全局设置失败(改动留在内存里, 下次设置变化时重试):', e); return; }
  if (!wrote) return;
  st.基线 = klona(applyDel(deepMerge(st.基线, d.val), d.del));
  dropCache();
}

export const useSettingsStore = defineStore('yanhuo-settings', () => {
  const init = readGlobal();
  const settings = ref<Settings>(init.设置);
  const 写回: 写回状态 = { 基线: init.成功 ? klona(init.设置) : null };
  let timer: ReturnType<typeof setTimeout> | null = null;
  watch(settings, v => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; saveToGlobalMerged(klona(v), 写回); }, 300);
  }, { deep: true });
  return { settings, 写回 };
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
  const r = readGlobal();
  readAt = Date.now();
  if (!r.成功) { cache = null; throw Error('读取全局设置失败(或全局设置结构不合法), 无法确认当前配置'); }
  return (cache = r.设置);
}
