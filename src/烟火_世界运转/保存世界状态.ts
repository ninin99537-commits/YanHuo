import { klona } from 'klona';
import { useHost } from './host';
import type { EventEvolution, WorldArchivedFaction, WorldArchivedTrend, WorldData, WorldEvent, WorldFaction, WorldMetric, WorldOccasion, WorldRegion, WorldSeed, WorldTrend } from './schema';
import { 判定结果表, 是世界历法, 是传讯速度, 迁移旧键名, type 传讯速度 } from './schema';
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
/** 快照里的数值只收有限数：NaN / Infinity / 非数字一律回 0，绝不让 "NaN" 或 Infinity 进存档 */
const 有限数 = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
/** 对象键安全：非空且不是 __proto__ / constructor / prototype（这三个当键名赋值会改原型或撞内置） */
const 安全键名 = (k: unknown): k is string => typeof k === 'string' && k.trim().length > 0 && k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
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
    // root 键已含内容指纹：命中即视为同内容复用，不再对旧条目重算 稳定串(cur)（那会让每轮 O(总归档)）。
    // 指纹是 64 位，同键不同内容只可能是哈希碰撞 —— 那时按"同内容复用"处理（已有条目不会被覆盖，代价是这一条不另存副本）
    const 已占 = Object.prototype.hasOwnProperty.call(新增, root) || Object.prototype.hasOwnProperty.call(池, root);
    if (!已占) 新增[root] = klona(item);
    if (!引用.includes(root)) 引用.push(root);
  }
  return { 引用, 新增 };
}

/** 归档池读取失败标记：loadData 读/解析失败时置真，下一次成功读取清零；置真期间拒绝写快照（防止拿空池继续写、覆盖已有状态） */
let 存档读取失败 = false;

export function 读归档池(): 归档池 {
  // 读取失败直接抛给上层（loadData 置标记、writeStateSnapshot 拒写），不再静默返回 {}
  const 池 = useHost().vars.get({ type: 'chat' })?.[ARCHIVE_KEY];
  if (池 == null) return {}; // 根本没有归档键 = 新存档，正常
  if (!是对象(池)) throw Error('[烟火] 归档池结构损坏');
  const 条目 = 池.条目;
  if (条目 == null) return {};
  if (!是对象(条目)) throw Error('[烟火] 归档池结构损坏');
  return 条目;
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
      id: typeof o.id === 'string' ? o.id : '', ...(fields as unknown as Omit<WorldEvent, 'id' | '演变'>),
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
    if (typeof v === 'string' && v.trim() && !Object.prototype.hasOwnProperty.call(item, k)) (item as Record<string, unknown>)[k] = v.trim();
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
    // 键名安全：__proto__ / constructor / prototype 不当键名用（赋值会改原型或撞内置成员）
    if (!安全键名(n) || !e || typeof e !== 'object') continue;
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
    const 串 = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    const 文本键 = (k: string) => (串(snapshot.世界[k]) ? { [k]: 串(snapshot.世界[k]) } : {});
    const 历法 = 串(snapshot.世界.历法);
    data.世界 = {
      时间: 清洗24点(串(snapshot.世界.时间)), 氛围: 串(snapshot.世界.氛围), ...(串(snapshot.世界.主角所在) ? { 主角所在: 串(snapshot.世界.主角所在) } : {}),
      // 历法是枚举：非法值不放进存档（避免读回后被当成有效历法）
      ...(是世界历法(历法) ? { 历法 } : {}), ...文本键('纪元'), ...文本键('天时'),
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
  data.小结 = typeof snapshot.小结 === 'string' ? snapshot.小结 : '';
  if (snapshot.统计 && typeof snapshot.统计 === 'object') {
    const major = snapshot.统计.上次重大事件时间 ?? snapshot.统计.上次大事时间;
    data.统计 = {
      推进次数: 有限数(snapshot.统计.推进次数), 最后推进: 有限数(snapshot.统计.最后推进),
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
  // 读楼层不吞异常：vars.get 抛错 = 平台/存档不可读，让它冒到 loadData 的 catch（置标记、拒写）；
  // 读不到（没有这个键）仍返回 null = 这一层没存过快照，正常
  读楼层: f => { const r = useHost().vars.get({ type: 'message', message_id: f })?.[STORAGE_KEY]; return r && typeof r === 'object' ? r as any : null; },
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
    if (floors.length > 0 && lastId < 0) {
      // 有快照却拿不到末层 = 聊天没就绪：同样不当"读成功"，置标记（否则会用空世界去覆盖存档）
      存档读取失败 = true;
      console.warn('[烟火] 聊天尚未就绪（拿不到末层）但索引里有快照，按空状态展示并暂停写入，等下次读取再判');
      return { ...emptyData(), ...元数据字段(meta) };
    }
    const accMap = new Map<number, any>();
    const res = 取最新有效(建快照存储(meta), {
      // 只跳过调用方显式排除的那一层；清空截止不能在这里按楼层号一刀切 ——
      // 清空后立刻手改/导入模板会写在同一层或更低楼层，那份新世代快照必须读得到
      跳过: f => f === excludeFloor,
      有效: (p, f) => {
        if ((p.世代 ?? 0) !== (meta.世代 ?? 0)) return false;
        // 清空截止只对"世代还是 0 的老档"按楼层号过滤（那时清空靠楼层号表达）；新世代由上面的世代检查负责
        if ((meta.世代 ?? 0) === 0 && meta.清空截止 != null && f <= meta.清空截止) return false;
        const a = 已接受快照(p, meta, 分支键(f));
        if (!a) return false;
        accMap.set(f, a);
        return true;
      },
    });
    // 未就绪 / 平台状态可疑 = 存档现在读不得：置标记（下次读成功才清），不保存"已删楼层"，也不当成功
    if (res.未就绪 || res.平台状态可疑) {
      存档读取失败 = true;
      console.warn(`[烟火] 存档当前不可读（${res.未就绪 ? '聊天未就绪' : '平台状态可疑'}），按空状态展示并暂停写入，等下次读取再判`);
      return { ...emptyData(), ...元数据字段(meta) };
    }
    if (res.已删楼层.length) { meta.快照楼层 = meta.快照楼层.filter(f => !res.已删楼层.includes(f)); saveMeta(meta); }
    if (!res.载荷) { 存档读取失败 = false; return { ...emptyData(), ...元数据字段(meta) }; }
    const snap = accMap.get(res.楼层) ?? res.载荷;
    const 池 = 读归档池();
    const 读回 = { ...sanitizeSnapshot(snap, 池), 锚点楼层: res.楼层, 处理到楼层: 有限数(snap.处理到楼层), 处理签名: typeof snap.处理签名 === 'string' ? snap.处理签名 : '', ...元数据字段(meta) };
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

const 引用键名 = ['已结束引用', '已失效暗线引用', '已过期日程引用', '已解体组织引用', '已平息形势引用'] as const;

/** 递归收集一份快照载荷（及其 前一快照 链）引用的归档池键 */
function 收集载荷引用(载荷: unknown, 收集: Set<string>, 深度 = 0): void {
  if (!是对象(载荷) || 深度 > 4) return;
  for (const k of 引用键名) {
    const refs = 载荷[k];
    if (Array.isArray(refs)) for (const r of refs) if (typeof r === 'string' && r) 收集.add(r);
  }
  if (载荷.前一快照) 收集载荷引用(载荷.前一快照, 收集, 深度 + 1);
}

/**
 * 安全归档池 GC：只删"没有任何保留快照引用"的池条目；**任何一处读不到/结构异常就整次放弃，绝不删**。
 * 保留引用 = 本次 payload（含 前一快照）+ retained 里每一层当前实际存储的载荷（含 前一快照 链）。
 */
function 清扫归档池(保留引用: ReadonlySet<string>): void {
  let 池: 归档池;
  try { 池 = 读归档池(); } catch (e) { console.warn('[烟火] 归档池不可读，放弃本次清扫:', e); return; }
  const 待删 = Object.keys(池).filter(k => !保留引用.has(k));
  if (!待删.length) return;
  try {
    useHost().vars.update(v => {
      const 外层 = 是对象(v?.[ARCHIVE_KEY]) ? v[ARCHIVE_KEY] : {};
      const 旧条目 = 是对象(外层.条目) ? 外层.条目 : {};
      const 新条目: 归档池 = {};
      for (const k of Object.keys(旧条目)) if (保留引用.has(k)) 新条目[k] = 旧条目[k];
      return { ...v, [ARCHIVE_KEY]: { ...外层, 条目: 新条目 } };
    }, { type: 'chat' });
    console.info(`[烟火] 归档池清扫：释放 ${待删.length} 条无引用条目（保留 ${Object.keys(池).length - 待删.length} 条）`);
  } catch (e) { console.warn('[烟火] 归档池清扫写入失败(不影响本次快照):', e); }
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
    const { payload } = built, key = 分支键(anchorFloor), oldRaw = klona(useHost().vars.get({ type: 'message', message_id: anchorFloor })?.[STORAGE_KEY]);
    const accepted = 已接受快照(oldRaw, meta, key), commitId = `c${Date.now().toString(36)}${Math.random().toString(36)}`;
    const staged: Record<string, any> = { ...payload, 提交号: commitId, 世代: meta.世代 ?? 0, 修订: (meta.修订 ?? 0) + 1 };
    if (accepted) { staged.前一快照 = klona(accepted); delete staged.前一快照.前一快照; }
    useHost().vars.update(v => { v[STORAGE_KEY] = staged; return v; }, { type: 'message', message_id: anchorFloor });

    const allFloors = [...new Set([...meta.快照楼层, anchorFloor])].sort((a, b) => a - b);
    const limit = snapshotLimit();
    // 本次锚点必须留在保留名单里：否则「更高楼层已有手改快照」时刚写的这份会被当场裁掉
    let retained = allFloors.slice(-limit);
    if (!retained.includes(anchorFloor)) {
      retained = [...retained.slice(Math.max(0, retained.length - Math.max(0, limit - 1))), anchorFloor].sort((a, b) => a - b);
    }
    const retainedSet = new Set(retained), minF = retained[0] ?? 0;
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
    // 归档池 GC：旧楼层已删、anchor 的 前一快照 已清理之后做，此时 retained 各层读到的就是"当前实际存储"的载荷。
    // 触发条件：本次删过旧楼层，或覆盖同层留下过 前一快照（那种副本的引用也已经没人要了）
    if (toRemove.size > 0 || staged.前一快照) {
      const 保留引用 = new Set<string>();
      收集载荷引用(payload, 保留引用);
      let 可清扫 = true;
      for (const f of retained) {
        let 载荷: unknown;
        try { 载荷 = useHost().vars.get({ type: 'message', message_id: f })?.[STORAGE_KEY]; } catch { 可清扫 = false; break; }
        if (!是对象(载荷)) { 可清扫 = false; break; } // 任一保留楼层读不到 → 放弃整次 GC
        收集载荷引用(载荷, 保留引用);
      }
      if (可清扫) 清扫归档池(保留引用);
      else console.warn('[烟火] 有保留楼层的快照读不到，本次放弃归档池清扫（宁可多留，不误删）');
    }
    console.info(`[烟火] 快照写入楼层 #${anchorFloor} (事件=${payload.事件.length}件, 组织=${Object.keys(payload.组织).length}个, 保留${retained.length}/${limit}份)`);
    useHost().events?.emit?.('yanhuo:updated', { floor: anchorFloor });
    return true;
  } catch (e) { console.error('[烟火] 快照未提交:', e); return false; }
}

/** 手改/模板导入的锚点：优先落在当前世界快照所在的楼层；没有快照（或那一层已被删）时取最近的可见 AI 楼层，最后才退回末层 */
function 取手改锚点(data: WorldData): number {
  const 现有 = typeof data.锚点楼层 === 'number' && data.锚点楼层 >= 0 ? data.锚点楼层 : -1;
  if (现有 >= 0) {
    try { if (useHost().chat.messages(现有)[0]) return 现有; } catch { /* 读不到就往下走 */ }
  }
  const lastId = useHost().chat.lastMessageId();
  if (lastId < 0) return lastId;
  try {
    // 只看尾部 60 层，不读全量楼层
    const 最近 = useHost().chat.messages(`${Math.max(0, lastId - 60)}-${lastId}`);
    for (let i = 最近.length - 1; i >= 0; i--) {
      const m = 最近[i];
      if (m && m.role === 'assistant' && !m.is_hidden) return m.message_id;
    }
  } catch { /* 读不到就退回末层 */ }
  return lastId;
}

export function saveData(data: WorldData): boolean {
  try {
    const anchor = 取手改锚点(data);
    // 面板手改 / 模板导入都走这里：记「手改」，手动推进不得把它当推进基准回滚
    return writeStateSnapshot({ ...data, 写入来源: '手改' }, anchor, (typeof data.处理到楼层 === 'number' && Number.isFinite(data.处理到楼层) ? data.处理到楼层 : 0), false);
  } catch (e) { console.error('[烟火] 保存世界状态失败:', e); toastError(`烟火: 保存失败 ${e instanceof Error ? e.message : String(e)}`, '烟火'); return false; }
}

/** 上一次 loadData 是否读档失败（索引/楼层快照/归档池不可读）。为真时调用方不得把空状态当真，也不得据此清世界书 */
export function 最近读取失败(): boolean { return 存档读取失败; }

export function 保存推进结果(data: WorldData, 锚点楼层: number, origin?: 楼层归属): 存档结果 {
  const 落盘 = writeStateSnapshot({ ...data, 写入来源: '推进', 处理到楼层: 锚点楼层 }, 锚点楼层, 锚点楼层, false, null, origin);
  // 落盘成功但回读失败：返回刚写的候选数据，绝不把空状态交给 store/世界书同步（否则会清空世界书条目）
  const 回读 = 落盘 ? loadData() : data;
  // 回读到的不是本轮锚点（更高楼层另有手改快照）或读档失败：本轮结果仍必须进 store / 公开摘要 / 世界书，
  // 否则这一轮模型结果对界面"消失"，世界书也会停在上一次手改的版本
  const 需自证 = 落盘 && (最近读取失败() || 回读.锚点楼层 !== 锚点楼层);
  const 数据 = 需自证 ? { ...data, 处理到楼层: 锚点楼层, 锚点楼层, 写入来源: '推进' } : 回读;
  const 说明 = !落盘 ? `楼层 #${锚点楼层} 未提交，保留上一份状态`
    : 最近读取失败() ? `世界状态已存进楼层 #${锚点楼层}`
    : 需自证 ? `世界状态已存进楼层 #${锚点楼层}；更高楼层另有快照，本轮结果按本层提交`
    : `世界状态已存进楼层 #${锚点楼层}`;
  return { 落盘, 锚点楼层: 落盘 ? 锚点楼层 : -1, 数据, 说明 };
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
  // 索引损坏/读不到时不能卡死在这里（否则用户永远清不掉世界、也永远写不进）：
  // 退到空索引继续清空流程，用新的修订/世代覆盖旧索引；索引正常时行为一字不变
  let meta: ChatMeta;
  try { meta = loadMeta(true); }
  catch (e) {
    console.warn('[烟火] 聊天索引不可读（格式损坏或读取失败），按空索引继续清空世界:', e);
    meta = emptyMeta();
  }
  const cutoff = useHost().chat.lastMessageId();
  if (cutoff < 0) throw Error('聊天尚未就绪，未清空世界');
  if (!saveMeta({ ...emptyMeta(), 清空层: cutoff, 清空截止: cutoff, 修订: (meta.修订 ?? 0) + 1, 世代: (meta.世代 ?? 0) + 1, ...(meta.传讯速度 ? { 传讯速度: meta.传讯速度 } : {}) })) {
    throw Error('清空索引未提交，世界保持原样');
  }
  // 清空已提交：读档标记必须清零，否则清空后仍然写不进任何快照
  存档读取失败 = false;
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
