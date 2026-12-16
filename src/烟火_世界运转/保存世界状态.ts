import { klona } from 'klona';
import { useHost } from './host';
import type { EventEvolution, WorldArchivedFaction, WorldArchivedTrend, WorldData, WorldEvent, WorldFaction, WorldMetric, WorldOccasion, WorldRegion, WorldSeed, WorldTrend } from './schema';
import { 判定结果表, 是传讯速度, 迁移旧键名, type 传讯速度 } from './schema';
import { getSettings } from './settings';
import { toastError } from './toast';
import { 取层, 规范化事件字段, 规范化条目 } from './世界字段表';
import { 取最新有效, type 快照存储 } from '../共用/楼层快照';

export const STORAGE_KEY = '烟火';
export const DATA_VERSION = 2;
export const SNAPSHOT_LIMIT = 10;
export const ARCHIVE_KEY = '烟火_归档';

type 归档池 = Record<string, unknown>;
const 清洗24点 = (s: string) => s.replace(/(^|[\s·T日号])24:00(?=[^\d]|$)/g, '$123:59');
const 是对象 = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const 稳定串 = (v: unknown): string => Array.isArray(v) ? `[${v.map(稳定串).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${稳定串((v as Record<string, unknown>)[k])}`).join(',')}}`
  : JSON.stringify(v ?? null);

function 指纹(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    h2 = (h2 ^ (h2 >>> 15)) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function 归档身份键(p: string, e: unknown): string | null {
  if (!是对象(e)) return null;
  const pick = (...ks: string[]) => ks.map(k => (typeof e[k] === 'string' ? e[k].trim() : '')).find(Boolean) ?? '';
  const id = pick('id', '原id');
  if (id) return `${p}:id:${id}`;
  const name = pick('标题', '名称');
  return name ? `${p}:name:${name}` : null;
}

export function 入池(前缀: string, 条目们: readonly unknown[], 池: 归档池): { 引用: string[]; 新增: 归档池 } {
  const 引用: string[] = [], 新增: 归档池 = {};
  for (const item of 条目们) {
    const ser = 稳定串(item), id = 归档身份键(前缀, item);
    // 键里带内容指纹：归档池**只增不改** —— 任何已有条目都不会被原地覆盖（旧快照引用的老格式键照旧可读，不做 GC）
    const root = id ? `${id}:${指纹(ser)}` : `${前缀}${指纹(ser)}`;
    let key = root;
    for (let n = 2; ; n++) {
      const cur = key in 新增 ? 新增[key] : 池[key];
      if (cur === undefined || 稳定串(cur) === ser) break;
      key = `${root}-${n}`;
    }
    if (!(key in 新增) && 池[key] === undefined) 新增[key] = klona(item);
    if (!引用.includes(key)) 引用.push(key);
  }
  return { 引用, 新增 };
}

/** 归档池读取失败标记：loadData 读/解析失败时置真，下一次成功读取清零；置真期间拒绝写快照（防止拿空池继续写、覆盖已有状态） */
let 存档读取失败 = false;

export function 读归档池(): 归档池 {
  // 读取失败直接抛给上层（loadData 置标记、writeStateSnapshot 拒写），不再静默返回 {}
  const p = useHost().vars.get({ type: 'chat' })?.[ARCHIVE_KEY]?.条目;
  return 是对象(p) ? p : {};
}

function 写归档池(新增: 归档池): boolean {
  if (!Object.keys(新增).length) return true;
  try {
    useHost().vars.update(v => ({ ...v, [ARCHIVE_KEY]: { 版本: 1, 条目: { ...(是对象(v?.[ARCHIVE_KEY]?.条目) ? v[ARCHIVE_KEY].条目 : {}), ...klona(新增) } } }), { type: 'chat' });
    return true;
  } catch (e) { console.error('[烟火] 归档池写入失败, 本次快照不提交:', e); return false; }
}

function 取归档(snap: Record<string, any>, inlineK: string, refK: string, 池: 归档池, miss: string[]): unknown[] | null {
  if (Array.isArray(snap[refK])) {
    return snap[refK].flatMap((k: unknown) => {
      if (typeof k !== 'string') return [];
      const e = 池[k];
      if (e === undefined) { miss.push(k); return []; }
      return [klona(e)];
    });
  }
  return Array.isArray(snap[inlineK]) ? snap[inlineK] : null;
}

export const emptyData = (): WorldData => ({
  版本: DATA_VERSION, 世界: { 时间: '', 氛围: '' }, 地区: {}, 形势: {}, 暗线: [], 日程: [], 指标: {},
  事件: [], 已结束: [], 组织: {}, 小结: '', 统计: { 推进次数: 0, 最后推进: 0 },
  锚点楼层: -1, 处理到楼层: 0, 清空层: 0, 清空截止: null, 修订: 0, 世代: 0, 处理签名: '',
});

export interface ChatMeta { 版本: number; 快照楼层: number[]; 清空层: number; 清空截止?: number | null; 修订?: number; 世代?: number; 提交?: Record<string, string>; 传讯速度?: 传讯速度; }
const emptyMeta = (): ChatMeta => ({ 版本: DATA_VERSION, 快照楼层: [], 清空层: 0, 清空截止: null, 修订: 0, 世代: 0, 提交: {} });
const saveMeta = (m: ChatMeta): boolean => { try { useHost().vars.update(v => ({ ...v, [STORAGE_KEY]: klona(m) }), { type: 'chat' }); return true; } catch (e) { console.error('[烟火] 保存元数据失败:', e); return false; } };

function loadMeta(strict = false): ChatMeta {
  try {
    const raw = useHost().vars.get({ type: 'chat' })?.[STORAGE_KEY];
    if (raw == null) return emptyMeta();
    if (!是对象(raw)) throw Error('烟火聊天索引格式错误');
    const 清空层 = Number.isFinite(raw.清空层) ? raw.清空层 : 0;
    return {
      版本: DATA_VERSION,
      快照楼层: Array.isArray(raw.快照楼层) ? raw.快照楼层.filter((f: unknown) => typeof f === 'number' && Number.isFinite(f)) : [],
      清空层,
      清空截止: raw.清空截止 === null ? null : Number.isFinite(raw.清空截止) ? raw.清空截止 : 清空层 > 0 ? 清空层 : null,
      修订: Number.isFinite(raw.修订) ? raw.修订 : 0,
      世代: Number.isFinite(raw.世代) ? raw.世代 : 0,
      提交: 是对象(raw.提交) ? { ...raw.提交 } : {},
      ...(是传讯速度(raw.传讯速度) && raw.传讯速度 !== '未选' ? { 传讯速度: raw.传讯速度 } : {}),
    };
  } catch (e) {
    if (strict) throw e;
    console.warn('[烟火] 聊天索引暂不可读，未清理已有快照:', e);
    return emptyMeta();
  }
}

const 当前分支 = (f: number): number => useHost().chat.currentSwipe?.(f) ?? 0;
const 分支键 = (f: number): string => `${f}:${当前分支(f)}`;
const 元数据字段 = (m: ChatMeta) => ({ 清空层: m.清空层, 清空截止: m.清空截止 ?? null, 修订: m.修订 ?? 0, 世代: m.世代 ?? 0, ...(m.传讯速度 ? { 传讯速度: m.传讯速度 } : {}) });

export interface 楼层归属 { 聊天: string | null; 楼层: number; 分支: number; 修订: number; 世代: number; }
export function 绑定楼层(floor: number): 楼层归属 {
  const host = useHost(), msg = host.chat.messages(floor)[0];
  if (!msg) throw Error(`楼层 #${floor} 不存在`);
  const m = loadMeta(true);
  return { 聊天: host.chat.currentChatId?.() ?? null, 楼层: floor, 分支: 当前分支(floor), 修订: m.修订 ?? 0, 世代: m.世代 ?? 0 };
}
export function 诊断归属失效(o: 楼层归属): string | null {
  try {
    const h = useHost(), m = loadMeta(true);
    if ((h.chat.currentChatId?.() ?? null) !== o.聊天) return '聊天已切换';
    if (!h.chat.messages(o.楼层)[0]) return `楼层 #${o.楼层} 已不存在`;
    if (当前分支(o.楼层) !== o.分支) return `楼层 #${o.楼层} 分支(swipe)已切换`;
    if ((m.世代 ?? 0) !== o.世代) return '世界已清空(世代变化)';
    if ((m.修订 ?? 0) !== o.修订) return `世界状态修订号变化(${o.修订}→${m.修订 ?? 0}，可能手动修改过或重复启用了烟火脚本)`;
    return null;
  } catch (e) {
    return `读取楼层 #${o.楼层} 归属失败(${e instanceof Error ? e.message : String(e)})`;
  }
}
export function 归属仍有效(o: 楼层归属): boolean {
  return 诊断归属失效(o) === null;
}

function 已接受快照(s: any, m: ChatMeta, k: string): any | null {
  if (!s || typeof s !== 'object') return null;
  const exp = m.提交?.[k];
  if (!s.提交号) return exp ? null : s;
  if (s.提交号 === exp) return s;
  const p = s.前一快照;
  return !p ? null : !p.提交号 && !exp ? p : p.提交号 === exp ? p : null;
}

function 重建事件(list: unknown[]): WorldEvent[] {
  const out: WorldEvent[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as WorldEvent, fields = 规范化事件字段(o as unknown as Record<string, unknown>, '快照');
    if (!fields) continue;
    out.push({
      id: String(o.id ?? ''), ...(fields as unknown as Omit<WorldEvent, 'id' | '演变'>),
      ...Object.fromEntries((['结束原因', '等待条件', '下次判定时间'] as const).filter(k => typeof o[k] === 'string').map(k => [k, k === '下次判定时间' ? 清洗24点(o[k]!) : o[k]])),
      ...(o.判定 && typeof o.判定 === 'object' && typeof o.判定.到期 === 'string' && 判定结果表.includes(o.判定.结果) ? { 判定: { 到期: o.判定.到期, 结果: o.判定.结果 } } : {}),
      演变: Array.isArray(o.演变) ? o.演变.filter((s): s is EventEvolution => !!s && typeof s === 'object' && typeof s.变化 === 'string').map(s => ({ 时间: String(s.时间 ?? ''), 变化: String(s.变化) })) : [],
    });
  }
  return out;
}

/** 层表里没登记、但要随快照原样往返的脚本维护时间戳（已登记的由 规范化条目 带出，这里只补漏） */
const 带时间戳 = <T extends object>(item: T, raw: Record<string, unknown>): T => {
  for (const k of ['更新于', '创建于'] as const) {
    const v = raw[k];
    if (typeof v === 'string' && v.trim() && !(k in item)) (item as Record<string, unknown>)[k] = v.trim();
  }
  return item;
};

const 重建暗线 = (list: unknown[]): WorldSeed[] => list.filter(是对象).map(r => { const s = 规范化条目<WorldSeed>(取层('暗线'), r); if (typeof r.结束原因 === 'string' && r.结束原因) s.结束原因 = r.结束原因; return 带时间戳(s, r); });
const 重建日程 = (list: unknown[]): WorldOccasion[] => list.filter(是对象).map(o => 带时间戳(规范化条目<WorldOccasion>(取层('日程'), o), o));
const 重建命名归档 = <T extends { 名称: string }>(list: unknown[], layer: '组织' | '形势', tk: string, withSt = false): T[] =>
  list.filter(是对象).filter(i => typeof i.名称 === 'string' && i.名称.trim().length > 0).map(raw => {
    const r = raw as Record<string, unknown>;
    return 带时间戳({
      名称: String(r.名称).trim(), ...规范化条目(取层(layer), r),
      ...(typeof r[tk] === 'string' && r[tk] ? { [tk]: r[tk] } : {}),
      ...(typeof r.结束原因 === 'string' && r.结束原因 ? { 结束原因: r.结束原因 } : {}),
      ...(withSt && (r.状态 === '已淡出' || r.状态 === '已解体') ? { 状态: r.状态 } : {}),
    } as unknown as T, r);
  });

function 重建映射层<T extends object>(raw: unknown, layer: '组织' | '地区' | '形势' | '指标'): Record<string, T> {
  const out: Record<string, T> = {}, def = 取层(layer);
  if (!是对象(raw)) return out;
  for (const [n, e] of Object.entries(raw)) {
    if (!e || typeof e !== 'object') continue;
    out[n] = 带时间戳(规范化条目<T>(def, e as Record<string, unknown>), e as Record<string, unknown>);
  }
  return out;
}

export function sanitizeSnapshot(原快照: Record<string, any>, 池: 归档池 = {}): WorldData {
  const snapshot = 迁移旧键名(原快照), data = emptyData(), miss: string[] = [];
  const endSrc = 取归档(snapshot, '已结束', '已结束引用', 池, miss);
  const deadSeedSrc = 取归档(snapshot, '已失效暗线', '已失效暗线引用', 池, miss);
  const expOccSrc = 取归档(snapshot, '已过期日程', '已过期日程引用', 池, miss);
  const deadFacSrc = 取归档(snapshot, '已解体组织', '已解体组织引用', 池, miss);
  const deadTrdSrc = 取归档(snapshot, '已平息形势', '已平息形势引用', 池, miss);
  if (miss.length) console.warn(`[烟火] 快照引用的 ${miss.length} 条归档在归档池里找不到, 已略过: ${miss.slice(0, 5).join(', ')}${miss.length > 5 ? ' …' : ''}`);
  if (snapshot.世界 && typeof snapshot.世界 === 'object') {
    const loc = typeof snapshot.世界.主角所在 === 'string' ? snapshot.世界.主角所在.trim() : '';
    const 文本键 = (k: string) => (typeof snapshot.世界[k] === 'string' && snapshot.世界[k].trim() ? { [k]: snapshot.世界[k].trim() } : {});
    data.世界 = {
      时间: 清洗24点(String(snapshot.世界.时间 ?? '')), 氛围: String(snapshot.世界.氛围 ?? ''), ...(loc ? { 主角所在: loc } : {}),
      ...文本键('历法'), ...文本键('纪元'), ...文本键('天时'),
    } as WorldData['世界'];
  }
  const active = Array.isArray(snapshot.事件) ? 重建事件(snapshot.事件) : [];
  data.事件 = active.filter(e => e.阶段 !== '已结束');
  data.已结束 = [...(endSrc ? 重建事件(endSrc) : []), ...active.filter(e => e.阶段 === '已结束')];
  data.组织 = 重建映射层<WorldFaction>(snapshot.组织, '组织');
  data.地区 = 重建映射层<WorldRegion>(snapshot.地区, '地区');
  data.形势 = 重建映射层<WorldTrend>(snapshot.形势, '形势');
  data.指标 = 重建映射层<WorldMetric>(snapshot.指标, '指标');
  if (Array.isArray(snapshot.暗线)) data.暗线 = 重建暗线(snapshot.暗线);
  if (deadSeedSrc?.length) data.已失效暗线 = 重建暗线(deadSeedSrc);
  if (expOccSrc?.length) data.已过期日程 = 重建日程(expOccSrc);
  if (deadFacSrc?.length) data.已解体组织 = 重建命名归档<WorldArchivedFaction>(deadFacSrc, '组织', '解体时间', true);
  if (deadTrdSrc?.length) data.已平息形势 = 重建命名归档<WorldArchivedTrend>(deadTrdSrc, '形势', '平息时间');
  if (Array.isArray(snapshot.日程)) data.日程 = 重建日程(snapshot.日程);
  data.小结 = String(snapshot.小结 ?? '');
  if (snapshot.统计 && typeof snapshot.统计 === 'object') {
    const major = snapshot.统计.上次重大事件时间 ?? snapshot.统计.上次大事时间;
    data.统计 = {
      推进次数: Number(snapshot.统计.推进次数 ?? 0) || 0, 最后推进: Number(snapshot.统计.最后推进 ?? 0) || 0,
      ...(typeof major === 'string' && major.trim() ? { 上次重大事件时间: major } : {}),
      ...(typeof snapshot.统计.上次新增时间 === 'string' && snapshot.统计.上次新增时间.trim() ? { 上次新增时间: snapshot.统计.上次新增时间 } : {}),
    };
  }
  if (Array.isArray(snapshot.上次注入)) data.上次注入 = snapshot.上次注入.filter((k: unknown): k is string => typeof k === 'string' && k.length > 0);
  if (Array.isArray(snapshot.维护备注)) data.维护备注 = snapshot.维护备注.filter((k: unknown): k is string => typeof k === 'string' && k.length > 0);
  if (typeof snapshot.写入来源 === 'string' && snapshot.写入来源) data.写入来源 = snapshot.写入来源;
  return data;
}

const 建快照存储 = (meta: ChatMeta): 快照存储 => ({
  读索引: () => ({ 快照楼层: [...meta.快照楼层] }),
  写索引: () => false,
  楼层还在: f => { try { return !!useHost().chat.messages(f)[0]; } catch { return false; } },
  读楼层: f => { try { const r = useHost().vars.get({ type: 'message', message_id: f })?.[STORAGE_KEY]; return r && typeof r === 'object' ? r as any : null; } catch { return null; } },
  写楼层: () => { throw new Error('[烟火] 读路径不该写楼层'); },
  删楼层: f => { try { useHost().vars.del(STORAGE_KEY, { type: 'message', message_id: f }); } catch { /* ignore */ } },
  末层: () => useHost().chat.lastMessageId(),
});

export function loadData(excludeFloor = -1): WorldData {
  try {
    // 索引读不到（loadMeta strict 抛错）= 存档不可读：落到 catch 置标记并拒写，绝不拿空索引当"没有存档"继续跑
    const meta = loadMeta(true), floors = [...meta.快照楼层].sort((a, b) => a - b);
    let lastId = -1;
    try { lastId = useHost().chat.lastMessageId(); } catch { /* ignore */ }
    console.info(`[烟火] loadData: 快照楼层=[${floors.join(',')}] lastId=${lastId}`);
    if (floors.length > 0 && lastId < 0) return { ...emptyData(), ...元数据字段(meta) };
    const accMap = new Map<number, any>();
    const res = 取最新有效(建快照存储(meta), {
      跳过: f => f === excludeFloor || (meta.清空截止 != null && f <= meta.清空截止),
      有效: (p, f) => {
        if ((p.世代 ?? 0) !== (meta.世代 ?? 0)) return false;
        const a = 已接受快照(p, meta, 分支键(f));
        if (!a) return false;
        accMap.set(f, a);
        return true;
      },
    });
    if (res.已删楼层.length) { meta.快照楼层 = meta.快照楼层.filter(f => !res.已删楼层.includes(f)); saveMeta(meta); }
    if (!res.载荷) { 存档读取失败 = false; return { ...emptyData(), ...元数据字段(meta) }; }
    const snap = accMap.get(res.楼层) ?? res.载荷;
    const 池 = 读归档池();
    const 读回 = { ...sanitizeSnapshot(snap, 池), 锚点楼层: res.楼层, 处理到楼层: Number(snap.处理到楼层 ?? 0) || 0, 处理签名: String(snap.处理签名 ?? ''), ...元数据字段(meta) };
    存档读取失败 = false;
    return 读回;
  } catch (e) {
    存档读取失败 = true;
    console.error('[烟火] 读取世界状态失败（索引/楼层快照/归档池不可读）, 已暂停写入直到下次读取成功（防止用空状态覆盖已有存档）:', e);
    return emptyData();
  }
}

const 删楼层快照 = (f: number, warn: string) => { try { useHost().vars.del(STORAGE_KEY, { type: 'message', message_id: f }); } catch (e) { console.warn(warn, e); } };

function buildSnapshotPayload(data: WorldData, anchorFloor: number, processedFloor: number, 池: 归档池 = {}) {
  let msg = null;
  try { msg = useHost().chat.messages(anchorFloor)[0] ?? null; } catch { /* ignore */ }
  if (!msg) return null;
  const 新增: 归档池 = {}, refs: Record<string, string[]> = {};
  for (const [p, rk, list] of [
    ['e', '已结束引用', data.已结束], ['s', '已失效暗线引用', data.已失效暗线], ['o', '已过期日程引用', data.已过期日程],
    ['f', '已解体组织引用', data.已解体组织], ['t', '已平息形势引用', data.已平息形势],
  ] as const) {
    const r = 入池(p, list ?? [], 池);
    Object.assign(新增, r.新增);
    if (r.引用.length) refs[rk] = r.引用;
  }
  const payload = {
    版本: DATA_VERSION, 楼层: anchorFloor, 处理到楼层: processedFloor,
    世界: klona(data.世界), 地区: klona(data.地区 ?? {}), 形势: klona(data.形势 ?? {}), 暗线: klona(data.暗线 ?? []),
    日程: klona(data.日程 ?? []), 指标: klona(data.指标 ?? {}), 事件: klona(data.事件), 组织: klona(data.组织), 小结: data.小结 ?? '',
    统计: {
      推进次数: data.统计?.推进次数 ?? 0, 最后推进: data.统计?.最后推进 ?? 0,
      ...(data.统计?.上次重大事件时间 ? { 上次重大事件时间: data.统计.上次重大事件时间 } : {}),
      ...(data.统计?.上次新增时间 ? { 上次新增时间: data.统计.上次新增时间 } : {}),
    },
    处理签名: data.处理签名 ?? '',
    维护备注: data.维护备注 ?? [],
    写入来源: data.写入来源 ?? '',
    ...(data.上次注入?.length ? { 上次注入: [...data.上次注入] } : {}),
    ...refs,
  };
  return { payload, 新增 };
}

const snapshotLimit = () => { try { const n = getSettings().运转.快照保留份数; if (Number.isFinite(n) && n >= 1) return Math.min(100, Math.round(n)); } catch { /* ignore */ } return SNAPSHOT_LIMIT; };
let 孤儿清理水位: { 聊天: string; 锚点: number } | null = null;

function 清理孤儿快照楼层(anchorFloor: number, retainedSet: Set<number>, toRemove: Set<number>): void {
  let chat: string | null = null;
  try { chat = useHost().chat.currentChatId?.() ?? null; } catch { /* ignore */ }
  const start = chat !== null && 孤儿清理水位?.聊天 === chat && anchorFloor >= 孤儿清理水位.锚点 ? Math.max(0, 孤儿清理水位.锚点) : 0;
  for (let fid = start; fid <= anchorFloor; fid++) {
    if (retainedSet.has(fid) || toRemove.has(fid)) continue;
    try { const fv = useHost().vars.get({ type: 'message', message_id: fid }); if (fv && Object.prototype.hasOwnProperty.call(fv, STORAGE_KEY)) toRemove.add(fid); } catch { /* ignore */ }
  }
  if (chat !== null) 孤儿清理水位 = { 聊天: chat, 锚点: anchorFloor };
}

export function writeStateSnapshot(data: WorldData, anchorFloor: number, processedFloor: number, _consumeClearLayer: boolean, metaInput: ChatMeta | null = null, origin?: 楼层归属): boolean {
  try {
    if (origin && !归属仍有效(origin)) return false;
    if (存档读取失败) {
      console.error('[烟火] 上一次读取世界状态失败（存档/归档池不可读），本次快照不提交：等下次读取成功后再写');
      return false;
    }
    const meta = klona(metaInput ?? loadMeta(true)), built = buildSnapshotPayload(data, anchorFloor, processedFloor, 读归档池());
    if (!built || !写归档池(built.新增)) return false;
    const { payload } = built, key = 分支键(anchorFloor), oldRaw = klona(useHost().vars.get({ type: 'message', message_id: anchorFloor })[STORAGE_KEY]);
    const accepted = 已接受快照(oldRaw, meta, key), commitId = `c${Date.now().toString(36)}${Math.random().toString(36)}`;
    const staged: Record<string, any> = { ...payload, 提交号: commitId, 世代: meta.世代 ?? 0, 修订: (meta.修订 ?? 0) + 1 };
    if (accepted) { staged.前一快照 = klona(accepted); delete staged.前一快照.前一快照; }
    useHost().vars.update(v => { v[STORAGE_KEY] = staged; return v; }, { type: 'message', message_id: anchorFloor });

    const allFloors = [...new Set([...meta.快照楼层, anchorFloor])].sort((a, b) => a - b);
    const limit = snapshotLimit(), retained = allFloors.slice(-limit), retainedSet = new Set(retained), minF = retained[0] ?? 0;
    const commits: Record<string, string> = {};
    for (const [k, v] of Object.entries(meta.提交 ?? {})) { const f = Number(k.split(':')[0]); if (!Number.isFinite(f) || retainedSet.has(f) || f >= minF) commits[k] = v; }
    commits[key] = commitId;
    if (!saveMeta({ ...meta, 版本: DATA_VERSION, 修订: staged.修订, 快照楼层: retained, 提交: commits })) {
      try { useHost().vars.update(v => { const r = { ...v }; if (oldRaw === undefined) delete r[STORAGE_KEY]; else r[STORAGE_KEY] = oldRaw; return r; }, { type: 'message', message_id: anchorFloor }); }
      catch (e) { console.error('[烟火] 候选回滚暂未写回；索引仍只接受前一快照:', e); }
      return false;
    }
    if (staged.前一快照) {
      try { useHost().vars.update(v => { const cur = v?.[STORAGE_KEY]; if (cur && typeof cur === 'object' && cur.提交号 === commitId) delete cur.前一快照; return v; }, { type: 'message', message_id: anchorFloor }); }
      catch (e) { console.warn('[烟火] 前一快照暂未清理(不影响读取):', e); }
    }
    const toRemove = new Set<number>(allFloors.filter(f => !retainedSet.has(f)));
    清理孤儿快照楼层(anchorFloor, retainedSet, toRemove);
    for (const r of toRemove) 删楼层快照(r, `[烟火] 旧快照 #${r} 暂未清理:`);
    console.info(`[烟火] 快照写入楼层 #${anchorFloor} (事件=${payload.事件.length}件, 组织=${Object.keys(payload.组织).length}个, 保留${retained.length}/${limit}份)`);
    useHost().events?.emit?.('yanhuo:updated', { floor: anchorFloor });
    return true;
  } catch (e) { console.error('[烟火] 快照未提交:', e); return false; }
}

export function saveData(data: WorldData): boolean {
  try {
    const anchor = useHost().chat.lastMessageId();
    // 面板手改 / 模板导入都走这里：记「手改」，手动推进不得把它当推进基准回滚
    return writeStateSnapshot({ ...data, 写入来源: '手改' }, anchor, data.处理到楼层 === -1 ? anchor : (typeof data.处理到楼层 === 'number' ? data.处理到楼层 : 0), false);
  } catch (e) { console.error('[烟火] 保存世界状态失败:', e); toastError(`烟火: 保存失败 ${e instanceof Error ? e.message : String(e)}`, '烟火'); return false; }
}

export function 保存推进结果(data: WorldData, 锚点楼层: number, origin?: 楼层归属): 存档结果 {
  const 落盘 = writeStateSnapshot({ ...data, 写入来源: '推进', 处理到楼层: 锚点楼层 }, 锚点楼层, 锚点楼层, false, null, origin);
  return { 落盘, 锚点楼层: 落盘 ? 锚点楼层 : -1, 数据: 落盘 ? loadData() : data, 说明: 落盘 ? `世界状态已存进楼层 #${锚点楼层}` : `楼层 #${锚点楼层} 未提交，保留上一份状态` };
}

export const 读取重推基准 = (floorId: number): WorldData => loadData(floorId);
export function discardSnapshotAt(floorId: number): boolean {
  const m = loadMeta(true);
  if (!m.快照楼层.includes(floorId) || !saveMeta({ ...m, 修订: (m.修订 ?? 0) + 1, 快照楼层: m.快照楼层.filter(f => f !== floorId) })) return false;
  删楼层快照(floorId, '[烟火] 已撤销索引，旧快照暂未清理:');
  return true;
}
export const 撤销快照并重读 = (floorId: number): WorldData => { discardSnapshotAt(floorId); return loadData(); };

export function clearAllData(): number {
  const meta = loadMeta(true), cutoff = useHost().chat.lastMessageId();
  if (cutoff < 0) throw Error('聊天尚未就绪，未清空世界');
  if (!saveMeta({ ...emptyMeta(), 清空层: cutoff, 清空截止: cutoff, 修订: (meta.修订 ?? 0) + 1, 世代: (meta.世代 ?? 0) + 1, ...(meta.传讯速度 ? { 传讯速度: meta.传讯速度 } : {}) })) {
    throw Error('清空索引未提交，世界保持原样');
  }
  try { useHost().vars.update(v => { const r = { ...v }; delete r[ARCHIVE_KEY]; return r; }, { type: 'chat' }); } catch (e) { console.warn('[烟火] 清空已生效, 归档池暂未删除:', e); }
  for (const f of meta.快照楼层) 删楼层快照(f, `[烟火] 清空已生效，旧快照 #${f} 暂未物理移除:`);
  return cutoff;
}

export function 设传讯速度(速度: 传讯速度): boolean {
  if (!是传讯速度(速度)) return false;
  const next: ChatMeta = { ...loadMeta(true) };
  if (速度 === '未选') delete next.传讯速度; else next.传讯速度 = 速度;
  return saveMeta(next);
}

export const 读传讯速度 = (): 传讯速度 => loadMeta().传讯速度 ?? '未选';
export interface 存档结果 { 落盘: boolean; 锚点楼层: number; 数据: WorldData; 说明: string; }
export const 世界状态存档 = { 读取: loadData, 保存: saveData, 推进落盘: 保存推进结果, 重推: 撤销快照并重读, 重推基准: 读取重推基准, 撤销楼层: discardSnapshotAt, 清空: clearAllData, 设传讯速度, 读传讯速度 };
