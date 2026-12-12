import type { Settings, WorldArchivedFaction, WorldArchivedTrend, WorldData, WorldEvent, WorldFaction, WorldMetric, WorldOccasion, WorldSeed, WorldTrend } from './schema';
import { SEED_MATURITY, 迁移枚举值, 迁移旧键名 } from './schema';
import { EVENT_LIMIT, 内容字段键, 取层, 占位词, 沿用条目, 规范化事件字段, 规范化条目, 事件层 } from './世界字段表';
import { 保底世界时间, 已过时刻, 替换日期文本, 解析日期, type 世界时间约束 } from './时间校验';
import { 取运转策略, type 运转密度 } from './运转策略';

export const 签事件id = (): string => `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const 有世界数据 = (d: WorldData): boolean => Boolean(
  d.世界.时间 || d.世界.氛围 || d.事件.length || d.暗线?.length || d.日程?.length
  || [d.组织, d.地区, d.形势, d.指标].some(m => Object.keys(m ?? {}).length),
);
export const pickEnum = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => {
  const s = String(迁移枚举值(v) ?? '').trim();
  return (allowed as readonly string[]).includes(s) ? s as T : 迁移枚举值(fallback) as T;
};

const 清洗24点 = (v: string) => v.replace(/(^|[\s·T日号])24:00(?=[^\d]|$)/g, '$123:59');
const 对象 = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const 文本 = (v: unknown, f = '字段'): string => {
  if (v != null && typeof v === 'object') throw Error(`「${f}」应为完整文本，不接受对象或数组`);
  return String(v ?? '').trim();
};
const 合并文本 = (v: unknown, old: string | undefined, f: string) => { const t = 文本(v, f); return !t || (f === '背景' && 占位词(t)) ? old ?? '' : t; };
const 取字段合并 = (raw: Record<string, unknown>, old: Record<string, any> | undefined, fs: string[]) => Object.fromEntries(fs.map(f => [f, 合并文本(raw[f], old?.[f], f)]));
const 设可选 = (o: Record<string, any>, k: string, v: string) => { if (v) o[k] = v; else delete o[k]; };
const 取主城 = (k: string) => { const p = k.split(/[/／]/).map(s => s.trim()).filter(Boolean); return p.length > 1 ? p[0] : ''; };
const 切双字词 = (s: string) => { const c = s.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, ''); return Array.from({ length: Math.max(0, c.length - 1) }, (_, i) => c.slice(i, i + 2)); };

export function normalizeEvent(raw: any, worldTime: string, old?: WorldEvent): (WorldEvent & { 变化: string }) | null {
  if (!对象(raw)) return null;
  const src: Record<string, unknown> = {};
  for (const f of 事件层.字段) {
    const k = [f.键, ...(f.别名 ?? []), ...(f.旧名 ?? [])].find(n => raw[n] != null);
    let v = k === undefined ? (old as any)?.[f.键] : raw[k];
    v = f.归一化 ? f.归一化(v) : f.枚举 ? 迁移枚举值(v) : v;
    if (old && f.枚举 && !f.枚举.includes(文本(v, f.键))) v = (old as any)[f.键];
    src[f.键] = f.键 === '背景' ? 合并文本(v, old?.背景, f.键) : v;
  }
  const fields = 规范化事件字段(src, 'AI', { 世界时间: worldTime });
  if (!fields) return null;
  const opt: Record<string, string> = {};
  for (const k of ['结束原因', '等待条件', '下次判定时间']) {
    const t = raw[k] != null ? 合并文本(raw[k], undefined, k) : (old as any)?.[k] != null ? 合并文本(undefined, (old as any)[k], k) : '';
    if (t) opt[k] = t;
  }
  if (opt.下次判定时间) opt.下次判定时间 = 清洗24点(opt.下次判定时间);
  if (opt.结束原因 && (文本(迁移枚举值(raw.阶段)) || old?.阶段 || '进行中') !== '已结束') delete opt.结束原因;
  return { id: 文本(raw.id ?? raw.标识 ?? old?.id), ...(fields as unknown as Omit<WorldEvent, 'id' | '演变'>), ...opt, 演变: [], 变化: 文本(raw.变化 ?? raw.本次变化 ?? raw.本次推进) };
}

export function normalizeLayer(raw: unknown, old: Record<string, any>, limit: number, fields: string[]): Record<string, any> {
  const out: Record<string, any> = { ...old };
  if (!对象(raw)) return out;
  for (const [n, item] of Object.entries(raw)) {
    const k = 文本(n);
    if (k && 对象(item) && (k in out || Object.keys(out).length < limit)) out[k] = 取字段合并(item, old[k], fields);
  }
  return out;
}

export interface 维护选项 { 密度?: 运转密度; 运转?: Partial<Settings['运转']>; 工作事件?: readonly string[]; 正文?: string; }

const 所在占位 = /^(未知|不详|不明|不清楚|不确定|无|暂无|待定|同上|同前|无变化|—+|-+)$/;
const 室内微地点尾 = /(?:卧室|主卧|次卧|睡房|客厅|起居室|书房|厨房|卫生间|洗手间|浴室|厕所|阳台|走廊|楼道|楼梯间|玄关|衣帽间|储藏室|地下室|阁楼|宿舍|寝室|房间|屋子|小屋|出租屋|办公室|会议室|病房|诊室|包厢|包间|电梯|洗手台|车厢|驾驶座|后座|床边|床上|沙发)[里内中旁上]?$/;
const 室内微地点整 = /^(?:家里|家中|屋里|屋内|室内|房里|房内|车里|车内|床边|床上|(?:主角|玩家|我|他|她|其|自己|自家|某人)的?(?:家|住处|住所|公寓|屋|房|车))$/;

export const 是室内微地点 = (v: string): boolean => { const s = String(v ?? '').trim(); return Boolean(s) && (室内微地点整.test(s) || 室内微地点尾.test(s)); };
export const 归到地区 = (v: string, list: readonly string[]): string | null =>
  list.includes(v) ? v : list.filter(n => Math.min(n.length, v.length) >= 2 && (v.includes(n) || n.includes(v))).sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))[0] ?? null;

export function 定主角所在(给值: unknown, 旧值: string | undefined, 地区名: readonly string[], 正文 = ''): string {
  const list = 地区名.map(n => String(n ?? '').trim()).filter(Boolean);
  const pick = (v: unknown) => { const s = String(v ?? '').trim(); return !s || 所在占位.test(s) ? '' : (归到地区(s, list) ?? (是室内微地点(s) ? '' : s)); };
  const hit = pick(文本(给值, '世界.主角所在')) || pick(旧值);
  if (hit) return hit;
  let last = '', end = -1;
  for (const n of list) {
    const i = 正文.lastIndexOf(n);
    if (i >= 0 && (i + n.length > end || (i + n.length === end && n.length > last.length))) { end = i + n.length; last = n; }
  }
  return last;
}

const 周期步长表: readonly [RegExp, number, number, number][] = [
  [/每两年|两年/, 2, 0, 0], [/每年|一年/, 1, 0, 0], [/每半年|半年/, 0, 6, 0], [/每季|一季|季度/, 0, 3, 0],
  [/每月|一月|月度/, 0, 1, 0], [/每两周|两周|双周|半月/, 0, 0, 14], [/每旬|十日|旬休/, 0, 0, 10], [/每周|一周|星期/, 0, 0, 7], [/每天|每日/, 0, 0, 1],
];

function 算下一次日程(时间: string, 周期: string, 世界日: number): { 时间: string; 跨期数: number } | null {
  const hit = 周期步长表.find(([re]) => re.test(String(周期 ?? '').trim()));
  let d = hit ? 解析日期(时间) : null;
  if (!hit || !d) return null;
  const [, dy, dm, dd] = hit;
  for (let i = 0; i < 500; i++) {
    const b: Date = new Date(d.天);
    if (dy) b.setUTCFullYear(b.getUTCFullYear() + dy);
    if (dm) b.setUTCMonth(b.getUTCMonth() + dm);
    if (dd) b.setUTCDate(b.getUTCDate() + dd);
    const next: number = b.getTime();
    if (next <= 世界日) { d = { 年: b.getUTCFullYear(), 月: b.getUTCMonth() + 1, 日: b.getUTCDate(), 天: next }; continue; }
    const s = 替换日期文本(时间, b);
    return s ? { 时间: s, 跨期数: i } : null;
  }
  return null;
}

const 解体状态 = /^(已解体|已消亡|已解散|已覆灭|已破产|已兼并|已并入|已瓦解|已取缔|已退场|已淡出|解体|消亡|解散|覆灭|破产|淡出)$/;
const 平息状态 = /^(已平息|已结束|已终结|已消退|已停止|已完结|已退场|平息|结束|终结)$/;
const 停用状态 = /^(已停用|已移除|已作废|已结束|停用|移除|作废)$/;
const 一次性周期 = /^(?:一次性|单次|一次|仅一次|仅此一次|非周期|不重复|无)?$/;
const 阶段性日程名 = /首批|首期|初秋|开学|首轮|首发|试行|筹备/;

function 合并可归档层<T extends Record<string, any>, A extends { 名称: string }>(
  cfg: {
    label: string; enabled?: boolean; rawMap: unknown; oldMap?: Record<string, T>; oldArchived?: A[]; limit: number;
    endRe: RegExp; endWord: (st: string) => string; reviveMsg: (n: string) => string; fullMsg: (n: string) => string;
    reason: (r: Record<string, any>) => string; merge: (r: Record<string, any>, o?: T) => T;
    toArchived: (n: string, m: T, reason: string, st: string) => A; onActive?: (next: T, old?: T) => void;
  },
  notes: string[],
): { active: Record<string, T>; archived: A[] } {
  const archived = [...(cfg.oldArchived ?? [])];
  const archNames = new Set(archived.map(x => x.名称));
  const active: Record<string, T> = { ...(cfg.oldMap ?? {}) };
  if (cfg.enabled === false || !对象(cfg.rawMap)) return { active, archived };
  for (const [rn, raw] of Object.entries(cfg.rawMap)) {
    const n = 文本(rn);
    if (!n || !对象(raw)) continue;
    const st = 文本(raw.状态);
    if (cfg.endRe.test(st)) {
      const w = cfg.endWord(st), old = active[n], reason = cfg.reason(raw);
      if (!old) { notes.push(`${cfg.label}「${n}」不在活跃清单里，无法直接判${w}`); continue; }
      if (!reason) { notes.push(`${cfg.label}「${n}」${w}缺少完整结束原因，原${cfg.label}保留`); continue; }
      const merged = cfg.merge(raw, old);
      delete active[n];
      if (!archNames.has(n)) { archived.push(cfg.toArchived(n, merged, reason, st)); archNames.add(n); }
      continue;
    }
    if (!(n in active) && archNames.has(n)) { notes.push(cfg.reviveMsg(n)); continue; }
    if (!(n in active) && Object.keys(active).length >= cfg.limit) { notes.push(cfg.fullMsg(n)); continue; }
    const old = cfg.oldMap?.[n], next = cfg.merge(raw, old);
    cfg.onActive?.(next, old);
    active[n] = next;
  }
  return { active, archived };
}

export function validateAndNormalize(原载荷: any, oldData: WorldData, 时间约束?: 世界时间约束, options: 维护选项 = {}): WorldData {
  if (!对象(原载荷)) throw Error('AI 返回的 JSON 顶层必须是对象');
  const parsed = 迁移旧键名(原载荷);
  if (!对象(parsed.世界)) throw Error('缺少「世界」对象(应包含 时间/氛围)，请重新输出');
  const rawTime = 文本(parsed.世界.时间, '世界.时间');
  if (!rawTime) throw Error('「世界.时间」为空；没有新时间依据时原样沿用上次时间');
  const tRes = 保底世界时间(rawTime, oldData.世界.时间, 时间约束);
  const time = tRes.时间;
  if (!Array.isArray(parsed.事件)) throw Error('「事件」必须是数组(无事件时返回 [])');
  for (const l of ['地区', '形势', '指标', '组织']) if (parsed[l] !== undefined && !对象(parsed[l])) throw Error(`「${l}」必须是对象`);
  for (const l of ['暗线', '日程']) if (parsed[l] !== undefined && !Array.isArray(parsed[l])) throw Error(`「${l}」必须是数组`);

  const notes: string[] = tRes.备注 ? [tRes.备注] : [];
  const policy = 取运转策略({ 世界密度: options.密度 ?? options.运转?.世界密度 ?? '正常', ...options.运转 });
  const oldEvents = oldData.事件 ?? [];
  const byId = new Map(oldEvents.filter(e => e.id).map(e => [e.id, e]));
  const byTitle = new Map(oldEvents.map(e => [e.标题, e]));
  const ended = [...(oldData.已结束 ?? [])];
  const endIds = new Set(ended.map(e => e.id).filter(Boolean));
  const endTitles = new Set(ended.map(e => e.标题));
  const used = new Set<WorldEvent>(), updated = new Map<WorldEvent, WorldEvent>(), newborn: WorldEvent[] = [], seen = new Set<string>();
  const workIds = options.工作事件 ? new Set(options.工作事件) : null;

  for (const raw of parsed.事件) {
    if (!对象(raw)) { notes.push('跳过非对象的事件候选'); continue; }
    const title = 文本(raw.标题 ?? raw.事件), rawId = 文本(raw.id ?? raw.标识);
    const old = byId.get(rawId) ?? byTitle.get(title);
    if (old && used.has(old)) { notes.push(`重复认领「${old.标题}」，只接受一份完整更新`); continue; }
    if (!old && (endIds.has(rawId) || endTitles.has(title))) { notes.push(`「${title}」已经结束，未因旧回忆重开`); continue; }
    if (old && workIds && !workIds.has(old.id || old.标题)) { notes.push(`「${old.标题}」不在本轮工作集内，已跳过修改`); continue; }
    const ev = normalizeEvent(raw, time, old);
    if (!ev) { notes.push(`缺少事件标题，候选未入账：${JSON.stringify(raw)}`); continue; }
    if (seen.has(ev.标题)) { notes.push(`事件标题「${ev.标题}」重复，未另开条目`); continue; }
    seen.add(ev.标题);
    if (!old && ev.阶段 === '已结束') { notes.push(`新事件「${ev.标题}」不能未经记录直接结束`); continue; }

    const { 变化, ...fields } = ev;
    const change = 占位词(变化) ? '' : 变化;
    const evo = [...(old?.演变 ?? [])];
    if (change && change !== evo.at(-1)?.变化) evo.push({ 时间: time, 变化: change });
    const item: WorldEvent = { ...fields, id: old?.id || 签事件id(), 演变: evo };
    const rawT = 清洗24点(文本(raw.时间));
    const changed = !!change || (old ? item.阶段 !== old.阶段 || item.描述 !== old.描述 : true);
    if (old && !rawT) item.时间 = changed ? time : old.时间;
    if (old && change && rawT && old.下次判定时间 && rawT === 清洗24点(old.下次判定时间) && 已过时刻(time, rawT)) item.时间 = time;

    if (old) {
      used.add(old);
      if (item.阶段 !== old.阶段 && !(item.结束原因 || change)) { notes.push(`「${old.标题}」阶段变化没有依据，沿用原阶段`); item.阶段 = old.阶段; }
      if (item.公开性 !== old.公开性 && !(change || (item.描述 && item.描述 !== old.描述))) { item.公开性 = old.公开性; notes.push(`「${old.标题}」未提供曝光依据，沿用原公开性`); }
      if (item.阶段 === '已结束' && !item.结束原因) notes.push(`「${old.标题}」已结束但缺少完整结束原因；仍按已结束入档，原因请在下一轮补全`);
      if (item.阶段 === '已结束' && old.阶段 !== '已结束' && (!文本(raw.时间) || 文本(raw.时间) === old.时间)) item.时间 = time;
      if (item.阶段 === '已结束') ended.push(item); else updated.set(old, item);
    } else {
      if (item.阶段 !== '已结束' && !change) notes.push(`新事件「${item.标题}」没有一句本次变化：只作为档案入册，别指望下一轮还能从一句话里看出它为什么发生`);
      newborn.push(item);
    }
  }

  const active = oldEvents.filter(e => !used.has(e) || updated.has(e)).map(e => updated.get(e) ?? e);
  const omitted = oldEvents.filter(e => !used.has(e)).length;
  if (omitted) notes.push(`保留${omitted}条未被带回或未参与本轮推演的旧事件；省略不代表结束`);
  const oldDate = 解析日期(oldData.世界.时间), newDate = 解析日期(time);
  const configured = options.密度 !== undefined || options.运转 !== undefined;
  const cap = configured ? policy.进行中上限 : EVENT_LIMIT;
  const quota = configured ? (oldDate && newDate && newDate.天 > oldDate.天 ? policy.大跳新增 : policy.每轮新增) : EVENT_LIMIT;
  let admitted = 0;
  for (const ev of newborn) {
    if (admitted >= quota || active.length >= cap) { notes.push(`新候选「${ev.标题}」超过本轮准入额度，未添加；旧记录完整保留`); continue; }
    active.push(ev); admitted++;
  }
  if (active.length > cap) notes.push(`旧档保留${active.length}条事态，超过${cap}条准入参考；停止额外新增，不强行判结束`);

  const fLayer = 取层('组织');
  const { active: factions, archived: archivedFactions } = 合并可归档层<WorldFaction, WorldArchivedFaction>({
    label: '组织', rawMap: parsed.组织, oldMap: oldData.组织, oldArchived: oldData.已解体组织, limit: fLayer.容量,
    endRe: 解体状态, endWord: st => (/^已?淡出$/.test(st) ? '淡出' : '解体'),
    reviveMsg: n => `组织「${n}」已经解体，未因旧回忆复活`, fullMsg: n => `组织「${n}」暂无新名额，旧实体不被挤掉`,
    reason: r => 文本(r.结束原因 ?? r.解体原因 ?? r.消亡原因 ?? r.淡出原因),
    merge: (r, o) => 沿用条目(fLayer, r, o as any) as unknown as WorldFaction,
    toArchived: (n, m, reason, st) => ({ 名称: n, ...m, ...(/^已?淡出$/.test(st) ? { 状态: '已淡出' as const } : {}), 解体时间: time, 结束原因: reason }),
    onActive: (next, old) => { const u = !old || next.动向 !== old.动向 ? time : (old?.更新于 ?? ''); if (u) next.更新于 = u; },
  }, notes);

  const fRegions: Record<string, any> = {};
  if (对象(parsed.地区)) {
    const has = new Set(Object.keys(oldData.地区 ?? {})), cityCnt = new Map<string, number>();
    for (const k of has) { const c = 取主城(k); if (c) cityCnt.set(c, (cityCnt.get(c) ?? 0) + 1); }
    for (const [rn, item] of Object.entries(parsed.地区)) {
      const k = 文本(rn);
      if (!k || !对象(item)) continue;
      if (!has.has(k)) {
        const c = 取主城(k);
        if (c && (cityCnt.get(c) ?? 0) >= 3) { notes.push(`地区「${k}」所属主城「${c}」已有 ${cityCnt.get(c)} 个子片区，跳过细碎里坊建档以留出外部宏观地区槽位`); continue; }
        if (c) cityCnt.set(c, (cityCnt.get(c) ?? 0) + 1);
      }
      fRegions[k] = item;
    }
  }
  const rFields = 内容字段键(取层('地区')).filter(k => k !== '邻近地区' && k !== '别名');
  const regions = normalizeLayer(fRegions, oldData.地区 ?? {}, 取层('地区').容量, rFields);
  for (const n of Object.keys(regions)) {
    const o = oldData.地区?.[n], r = fRegions[n] as Record<string, unknown> | undefined;
    设可选(regions[n], '邻近地区', 文本(r?.邻近地区 ?? r?.相邻地区 ?? r?.毗邻地区 ?? o?.邻近地区));
    设可选(regions[n], '别名', 文本(r?.别名 ?? r?.简称 ?? r?.别称 ?? r?.又名 ?? o?.别名));
    const u = !o || regions[n].局势 !== o.局势 ? time : (o?.更新于 ?? '');
    if (u) regions[n].更新于 = u;
  }

  const tLayer = 取层('形势'), tFields = 内容字段键(tLayer);
  const { active: trends, archived: archivedTrends } = 合并可归档层<WorldTrend, WorldArchivedTrend>({
    label: '形势', enabled: options.运转?.世界形势 !== false, rawMap: parsed.形势, oldMap: oldData.形势, oldArchived: oldData.已平息形势, limit: tLayer.容量,
    endRe: 平息状态, endWord: () => '平息',
    reviveMsg: n => `形势「${n}」已经平息，未因旧回忆重开`, fullMsg: n => `形势「${n}」暂无新名额，旧形势不被挤掉`,
    reason: r => 文本(r.结束原因 ?? r.平息原因), merge: (r, o) => 取字段合并(r, o, tFields) as unknown as WorldTrend,
    toArchived: (n, m, reason) => ({ 名称: n, ...m, 平息时间: time, 结束原因: reason }),
  }, notes);

  const mLayer = 取层('指标'), metrics: Record<string, WorldMetric> = {}, stopped = new Set<string>(), mClean: Record<string, any> = {};
  if (options.运转?.世界指标 !== false && 对象(parsed.指标)) {
    for (const [rn, r] of Object.entries(parsed.指标)) {
      const n = 文本(rn);
      if (!n || !对象(r)) continue;
      if (停用状态.test(文本(r.状态))) { if (n in (oldData.指标 ?? {})) { stopped.add(n); notes.push(`指标「${n}」已停用并移出活跃清单`); } continue; }
      mClean[n] = r;
    }
  }
  const mOld = Object.fromEntries(Object.entries(oldData.指标 ?? {}).filter(([k]) => !stopped.has(k)));
  const mRaw = options.运转?.世界指标 === false ? (oldData.指标 ?? {}) : normalizeLayer(mClean, mOld, mLayer.容量, 内容字段键(mLayer));
  for (const [n, entry] of Object.entries(mRaw)) {
    const val = 规范化条目<WorldMetric>(mLayer, entry);
    if (oldData.指标?.[n]?.值 === val.值) val.趋势 = oldData.指标[n].趋势;
    metrics[n] = val;
  }

  const invalidSeeds = [...(oldData.已失效暗线 ?? [])], seeds = [...(oldData.暗线 ?? [])];
  const oldSeeds = new Map(seeds.map(e => [e.标题, e])), seedSeen = new Set<string>();
  for (const raw of parsed.暗线 ?? []) {
    const n = 对象(raw) ? 文本(raw.标题) : '';
    if (!n || seedSeen.has(n) || invalidSeeds.some(e => e.标题 === n)) continue;
    seedSeen.add(n);
    const old = oldSeeds.get(n);
    const trig = 合并文本(raw.触发条件 ?? raw.爆发条件 ?? raw.推进条件 ?? raw.成熟条件, old?.触发条件, '触发条件');
    const stop = 合并文本(raw.结束原因, old?.结束原因, '结束原因');
    const item: WorldSeed = {
      标题: n, 线索: 合并文本(raw.线索, old?.线索, '线索'), 指向: 合并文本(raw.指向, old?.指向, '指向'),
      成熟度: pickEnum(raw.成熟度, SEED_MATURITY, old?.成熟度 ?? '酝酿'), ...(trig ? { 触发条件: trig } : {}), ...(stop ? { 结束原因: stop } : {}),
    };
    const idx = seeds.findIndex(e => e.标题 === n);
    if (item.成熟度 === '已发生' || item.成熟度 === '已失效') {
      if (!old || !文本(raw.结束原因 ?? raw.变化)) { notes.push(`暗线「${n}」终止缺少依据，原线头保留`); continue; }
      if (idx >= 0) seeds.splice(idx, 1);
      invalidSeeds.push(item);
    } else if (idx >= 0) seeds[idx] = item;
    else if (seeds.length < 取层('暗线').容量) seeds.push(item);
    else notes.push(`暗线「${n}」暂无新名额，未替换旧线头`);
  }
  for (let i = seeds.length - 1; i >= 0; i--) {
    const s = seeds[i], st = s.标题.trim();
    if (st.length < 3) continue;
    const sg = new Set(切双字词(st));
    const hit = active.find(ev => {
      const et = ev.标题.trim();
      if (et.length < 3) return false;
      if (et.includes(st) || st.includes(et)) return true;
      const eg = 切双字词(et), ov = eg.filter(g => sg.has(g)).length, ml = Math.min(sg.size, eg.length);
      return ov >= 3 && ml > 0 && ov / ml >= 0.25;
    });
    if (hit) {
      seeds.splice(i, 1);
      if (!invalidSeeds.some(e => e.标题 === s.标题)) invalidSeeds.push({ ...s, 成熟度: '已发生', 结束原因: s.结束原因 || `已公开演化为进行中事态「${hit.标题}」` });
      notes.push(`暗线「${s.标题}」已演化为事件「${hit.标题}」，自动转为已发生归档`);
    }
  }

  const expired = [...(oldData.已过期日程 ?? [])];
  const pushExp = (x: WorldOccasion) => { if (!expired.some(e => e.名称 === x.名称 && e.时间 === x.时间)) expired.push(x); };
  let occasions = (oldData.日程 ?? []).map(e => ({ ...e }));
  if (options.运转?.世界日程 !== false) {
    const rawMap = new Map<string, Record<string, any>>();
    for (const r of parsed.日程 ?? []) { const n = 对象(r) ? 文本(r.名称) : ''; if (n && !rawMap.has(n)) rawMap.set(n, r); }
    const oldMap = new Map(occasions.map(e => [e.名称, e]));
    for (const [n, r] of rawMap) {
      const o = oldMap.get(n);
      const scope = 合并文本(r.范围, o?.范围, '范围');
      const item: WorldOccasion = { 名称: n, 周期: 合并文本(r.周期, o?.周期, '周期'), 时间: 清洗24点(合并文本(r.时间, o?.时间, '时间')), 概况: 合并文本(r.概况, o?.概况, '概况'), ...(scope ? { 范围: scope } : {}) };
      if (!o && /^(?:每天|每日|日常|天天)$/.test(item.周期)) { notes.push(`日程「${n}」周期为每天/每日例行作息，不占用公共日程槽位`); continue; }
      const idx = occasions.findIndex(e => e.名称 === n);
      if (idx >= 0) occasions[idx] = item;
      else if (occasions.length < 取层('日程').容量) occasions.push(item);
      else notes.push(`日程「${n}」暂无新名额，尚未来临的旧节点保持`);
    }
    occasions = occasions.filter(item => {
      if (item.时间) item.时间 = 清洗24点(item.时间);
      const d = 解析日期(item.时间);
      if (!newDate || !d) return true;
      if (一次性周期.test(String(item.周期 ?? '').trim())) { if (!已过时刻(time, item.时间)) return true; pushExp(item); return false; }
      if (d.天 >= newDate.天) return true;
      const nxt = 算下一次日程(item.时间, item.周期, newDate.天);
      if (!nxt) { notes.push(`日程「${item.名称}」已过，但周期「${item.周期}」或日期无法按公历解析，保留原写法，请人工确认`); return true; }
      const phased = 阶段性日程名.test(item.名称);
      if ((phased && nxt.跨期数 >= 3) || (nxt.跨期数 >= 6 && !rawMap.has(item.名称))) {
        pushExp(item);
        notes.push(phased ? `日程「${item.名称}」含阶段性字样且已跨过 ${nxt.跨期数} 个周期，自动过期归档不再顺延` : `日程「${item.名称}」单轮跨越 ${nxt.跨期数} 个周期且未再提及，自动过期归档`);
        return false;
      }
      item.时间 = 清洗24点(nxt.时间);
      notes.push(`日程「${item.名称}」已过，按周期「${item.周期}」顺延到下一次 ${item.时间}（若名称或概况含旧月份/旧季节词，请同步刷新为通用周期描述）`);
      return true;
    }).sort((a, b) => (解析日期(a.时间)?.天 ?? Infinity) - (解析日期(b.时间)?.天 ?? Infinity));
  }

  const loc = 定主角所在(parsed.世界.主角所在, oldData.世界.主角所在, Object.keys(regions), options.正文);
  return {
    ...oldData,
    世界: { 时间: time, ...(loc ? { 主角所在: loc } : {}), 氛围: 合并文本(parsed.世界.氛围, oldData.世界.氛围, '氛围') },
    地区: regions, 形势: trends, 暗线: seeds, 日程: occasions, 指标: metrics, 事件: active, 已结束: ended, 组织: factions,
    小结: 文本(parsed.小结 ?? parsed.小小结), 已失效暗线: invalidSeeds, 已过期日程: expired,
    ...(archivedFactions.length ? { 已解体组织: archivedFactions } : {}),
    ...(archivedTrends.length ? { 已平息形势: archivedTrends } : {}),
    维护备注: notes,
  };
}

export function 事件账目(oldEvents: WorldEvent[], newEvents: WorldEvent[]) {
  const idOf = (e: WorldEvent) => e.id || `标题:${e.标题}`;
  const oldMap = new Map(oldEvents.map(e => [idOf(e), e])), keys = new Set(newEvents.map(idOf));
  const added: string[] = [], updated: string[] = [];
  for (const e of newEvents) {
    const o = oldMap.get(idOf(e));
    if (!o) added.push(e.标题); else if (JSON.stringify(o) !== JSON.stringify(e)) updated.push(e.标题);
  }
  return { added, updated, removed: oldEvents.filter(e => !keys.has(idOf(e))).map(e => e.标题) };
}

export function 构建推进弹窗文案(
  oldData: Pick<WorldData, '世界' | '地区' | '形势' | '暗线' | '日程' | '指标' | '组织'>,
  newData: Pick<WorldData, '世界' | '地区' | '形势' | '暗线' | '日程' | '指标' | '组织'>,
  diff: { added: readonly string[]; updated: readonly string[]; removed: readonly string[] },
  维护备注: readonly string[] = [],
): string {
  const ev = [diff.added.length ? `新增${diff.added.length}条` : '', diff.updated.length ? `更新${diff.updated.length}条` : '', diff.removed.length ? `了结${diff.removed.length}条` : ''].filter(Boolean);
  const layers = (['组织', '地区', '形势', '暗线', '日程', '指标'] as const).filter(l => JSON.stringify(oldData[l] ?? null) !== JSON.stringify(newData[l] ?? null));
  const blocked = 维护备注.filter(s => /超过本轮准入额度|不在本轮工作集内/.test(s)).length;
  const main = ev.length ? `事件${ev.join('、')}；${layers.length ? `同步更新${layers.join('、')}` : '其余记录完整保留'}`
    : layers.length ? `事件无变动；已更新${layers.join('、')}`
    : JSON.stringify(oldData.世界 ?? null) !== JSON.stringify(newData.世界 ?? null) ? '事件无变动；已更新世界时间与概览'
    : '本轮无新变化；其余记录完整保留';
  return blocked ? `${main}（另有${blocked}条候选未入账，见日志）` : main;
}
