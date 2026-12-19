import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { 往返尝试 } from '../共用/模型往返';
import {
  clearAllData,
  DATA_VERSION,
  discardSnapshotAt,
  emptyData,
  loadData,
  saveData,
  SNAPSHOT_LIMIT,
  STORAGE_KEY,
  writeStateSnapshot,
  最近读取失败,
} from './保存世界状态';
import { useHost } from './host';
import type { WorldData } from './schema';

export const WORLDBOOK_ENTRY_NAME = '【烟火】世界动向';
export const UI_KEY = '烟火_界面';
export { clearAllData, DATA_VERSION, discardSnapshotAt, emptyData, loadData, saveData, SNAPSHOT_LIMIT, STORAGE_KEY, writeStateSnapshot };

export const useStateStore = defineStore('yanhuo-state', () => {
  const data = ref<WorldData>(loadData());
  return {
    data,
    reload: () => {
      const next = loadData();
      // 读档失败时保留旧数据：一次读失败不能把界面清成空世界（空世界会让世界书同步删掉烟火条目）
      if (最近读取失败()) { console.warn('[烟火] 读取世界状态失败，界面保留上一份数据，本次不刷新'); return; }
      data.value = next;
    },
    save: () => { saveData(data.value); },
  };
});

export interface DebugLog {
  time: number; model: string; replyIds: number[]; replyPreview: string; timeConstraint?: string;
  addedEvents: string[]; updatedEvents: string[]; removedEvents: string[];
  summary: string; request: string; response: string; error: string;
  尝试?: 往返尝试[]; 版本?: string; 备注?: string[]; 输入来源?: unknown[];
  提交状态?: string; 工作事件?: string[]; 请求统计?: { 次数: number; 毫秒: number };
}

const 空记录 = (): DebugLog => ({
  time: 0, model: '', replyIds: [], replyPreview: '',
  addedEvents: [], updatedEvents: [], removedEvents: [],
  summary: '', request: '', response: '', error: '',
  尝试: [], 版本: '', 备注: [],
});

const LOG_PREFIX = 'yanhuo_debug_log_v1:';
const LOG_INDEX = `${LOG_PREFIX}__index__`;
const MAX_CHATS = 8;
const MAX_CHARS = 24000;

const 裁长文 = (text: string | undefined, 上限 = MAX_CHARS) => {
  const s = String(text ?? '');
  return s.length > 上限 ? `${s.slice(0, 上限)}\n…[已截断，原文 ${s.length} 字符]` : s;
};

const 日志聊天键 = (): string | null => {
  try {
    const id = useHost().chat.currentChatId();
    return id ? String(id) : null;
  } catch { return null; }
};

const 读日志索引 = (): string[] => {
  try {
    const list = JSON.parse(localStorage.getItem(LOG_INDEX) || '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
};

export function 瘦身调试日志(entry: DebugLog): DebugLog {
  const 输入来源 = Array.isArray(entry.输入来源) && entry.输入来源.length
    ? entry.输入来源.map(item => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
        const { text, ...meta } = item as Record<string, unknown>;
        return typeof text === 'string' ? { ...meta, 字数: text.length } : item;
      })
    : entry.输入来源;
  const 尝试 = Array.isArray(entry.尝试)
    ? entry.尝试.map(i => (typeof i?.原文 === 'string' && i.原文.length > MAX_CHARS ? { ...i, 原文: 裁长文(i.原文) } : i))
    : entry.尝试;
  return {
    ...entry,
    request: 裁长文(entry.request),
    response: 裁长文(entry.response),
    replyPreview: 裁长文(entry.replyPreview),
    ...(输入来源 !== undefined ? { 输入来源 } : {}),
    ...(尝试 !== undefined ? { 尝试 } : {}),
  };
}

function 写入本地调试日志(entry: DebugLog) {
  const chatId = 日志聊天键();
  if (!chatId || typeof localStorage === 'undefined') return;
  const key = `${LOG_PREFIX}${chatId}`;
  const 紧凑 = 瘦身调试日志(entry);
  const 试存 = (p: DebugLog) => { try { localStorage.setItem(key, JSON.stringify(p)); return true; } catch { return false; } };
  let ok = 试存(紧凑);
  if (!ok) {
    for (const evicted of 读日志索引().filter(i => i !== chatId)) {
      try { localStorage.removeItem(`${LOG_PREFIX}${evicted}`); } catch { /* ignore */ }
      if ((ok = 试存(紧凑))) break;
    }
    if (!ok && !试存({ ...紧凑, request: 裁长文(紧凑.request, 12000), 尝试: (紧凑.尝试 ?? []).slice(-1) })) return;
  }
  try {
    const next = [...读日志索引().filter(i => i !== chatId && localStorage.getItem(`${LOG_PREFIX}${i}`) !== null), chatId];
    while (next.length > MAX_CHATS) localStorage.removeItem(`${LOG_PREFIX}${next.shift()}`);
    localStorage.setItem(LOG_INDEX, JSON.stringify(next));
  } catch { /* ignore */ }
}

function 读取本地调试日志(): DebugLog | null {
  const chatId = 日志聊天键();
  if (!chatId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${LOG_PREFIX}${chatId}`);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...空记录(), ...parsed } : null;
  } catch { return null; }
}

export const useDebugStore = defineStore('yanhuo-debug', () => {
  const log = ref<DebugLog | null>(null);
  const 写入 = (partial: Partial<DebugLog>, 合并: boolean) => {
    log.value = { ...空记录(), ...(合并 ? (log.value ?? {}) : {}), ...partial, time: partial.time ?? Date.now() };
    写入本地调试日志(log.value);
  };
  return {
    log,
    record: (p: Partial<DebugLog>) => 写入(p, true),
    开始新记录: (p: Partial<DebugLog>) => 写入(p, false),
    恢复: () => { log.value = 读取本地调试日志(); },
    clear: () => { log.value = null; },
  };
});

export const useConsoleStore = defineStore('yanhuo-console', () => {
  const lines = ref<{ time: number; type: string; text: string }[]>([]);
  function record(type: string, ...args: unknown[]) {
    const text = args.map(a => {
      if (typeof a === 'string') return a;
      if (a instanceof Error) return a.stack || a.message;
      try { return JSON.stringify(a); } catch { return String(a); }
    }).join(' ');
    lines.value.push({ time: Date.now(), type, text });
    if (lines.value.length > 300) lines.value = lines.value.slice(-300);
  }
  return { lines, record, clear: () => { lines.value = []; } };
});

let 已接管控制台: Array<{ type: 'log' | 'warn' | 'error' | 'info'; original: (...args: unknown[]) => void; wrapper: (...args: unknown[]) => void }> = [];

export function captureConsole() {
  if (已接管控制台.length > 0) return;
  try {
    const store = useConsoleStore();
    for (const type of ['log', 'warn', 'error', 'info'] as const) {
      const orig = console[type];
      const wrapper = (...args: unknown[]) => {
        try { store.record(type, ...args); } catch { /* ignore */ }
        return orig.apply(console, args);
      };
      console[type] = wrapper;
      已接管控制台.push({ type, original: orig, wrapper });
    }
  } catch { /* ignore */ }
}

export function restoreConsole() {
  for (const { type, original, wrapper } of 已接管控制台) {
    try {
      if (console[type] === wrapper) console[type] = original;
    } catch { /* ignore */ }
  }
  已接管控制台 = [];
}

export const useUpdatingStore = defineStore('yanhuo-updating', () => {
  const active = ref(false);
  const message = ref('');
  const controller = ref<AbortController | null>(null);
  function start(text: string): AbortSignal {
    const abort = new AbortController();
    controller.value?.abort();
    controller.value = abort;
    active.value = true;
    message.value = text;
    return abort.signal;
  }
  return {
    active,
    message,
    start,
    cancel: () => { controller.value?.abort(); },
    stop: () => { controller.value = null; active.value = false; message.value = ''; },
  };
});

const 变更键集 = (前?: Record<string, unknown>, 后?: Record<string, unknown>) =>
  new Set(Object.entries(后 ?? {}).filter(([k, v]) => !前?.[k] || JSON.stringify(前[k]) !== JSON.stringify(v)).map(([k]) => k));
const 数组变更键集 = <T extends Record<string, any>>(前: readonly T[] | undefined, 后: readonly T[] | undefined, key: keyof T) => {
  const oldMap = new Map((前 ?? []).map(item => [String(item[key] ?? ''), JSON.stringify(item)]));
  return new Set((后 ?? []).filter(item => { const k = String(item[key] ?? ''); return k && oldMap.get(k) !== JSON.stringify(item); }).map(item => String(item[key])));
};

export const useDiffStore = defineStore('yanhuo-diff', () => {
  const 新增事件 = ref<Set<string>>(new Set());
  const 变更事件 = ref<Set<string>>(new Set());
  const 变更组织 = ref<Set<string>>(new Set());
  const 变更地区 = ref<Set<string>>(new Set());
  const 变更形势 = ref<Set<string>>(new Set());
  const 变更暗线 = ref<Set<string>>(new Set());
  const 变更日程 = ref<Set<string>>(new Set());
  const 变更指标 = ref<Set<string>>(new Set());
  function record(前: WorldData, 后: WorldData) {
    const 旧事件 = new Map((前.事件 ?? []).map(e => [e.id, e]));
    const 新建 = new Set<string>();
    const 变动 = new Set<string>();
    for (const e of 后.事件 ?? []) {
      if (!e.id) continue;
      const 旧 = 旧事件.get(e.id);
      if (!旧) 新建.add(e.id);
      else if (旧.阶段 !== e.阶段 || 旧.描述 !== e.描述 || 旧.时间 !== e.时间 || (旧.演变?.length ?? 0) !== (e.演变?.length ?? 0)) 变动.add(e.id);
    }
    const 旧已结束 = new Set((前.已结束 ?? []).map(e => e.id));
    for (const e of 后.已结束 ?? []) if (e.id && !旧已结束.has(e.id)) 变动.add(e.id);
    新增事件.value = 新建;
    变更事件.value = 变动;
    变更组织.value = 变更键集(前.组织, 后.组织);
    变更地区.value = 变更键集(前.地区, 后.地区);
    变更形势.value = 变更键集(前.形势, 后.形势);
    变更暗线.value = 数组变更键集(前.暗线, 后.暗线, '标题');
    变更日程.value = 数组变更键集(前.日程, 后.日程, '名称');
    变更指标.value = 变更键集(前.指标, 后.指标);
  }
  function clear() {
    新增事件.value = new Set();
    变更事件.value = new Set();
    变更组织.value = new Set();
    变更地区.value = new Set();
    变更形势.value = new Set();
    变更暗线.value = new Set();
    变更日程.value = new Set();
    变更指标.value = new Set();
  }
  return { 新增事件, 变更事件, 变更组织, 变更地区, 变更形势, 变更暗线, 变更日程, 变更指标, record, clear };
});

