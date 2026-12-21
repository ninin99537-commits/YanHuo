import type { WorldData, WorldEvent, 到期判定, 判定结果 } from './schema';
import { 提取时分分钟, 解析日期 } from './时间校验';
import { 规范化事件字段 } from './世界字段表';
import { 属于本地 } from './传播';

const 一日毫秒 = 86400000;
const 事件键 = (e: WorldEvent) => e.id || e.标题;

export const 判定权重: Readonly<Record<'常规' | '重大', Readonly<Record<判定结果, number>>>> = {
  常规: { 推进: 40, 僵持: 35, 受挫: 25 },
  重大: { 推进: 30, 僵持: 45, 受挫: 25 },
};

export function 真随机(): number {
  const c = (globalThis as any).crypto;
  if (c?.getRandomValues) {
    const a = new Uint32Array(1);
    c.getRandomValues(a);
    return a[0] / 4294967296;
  }
  return Math.random();
}

export function 按权重取(权重: Readonly<Record<判定结果, number>>, r: number): 判定结果 {
  const p = Math.min(Math.max(r, 0), 0.999999) * (权重.推进 + 权重.僵持 + 权重.受挫);
  return p < 权重.推进 ? '推进' : p < 权重.推进 + 权重.僵持 ? '僵持' : '受挫';
}

export function 掷到期判定(data: Pick<WorldData, '事件' | '世界'>, 至少跨日: number, 随机: () => number = 真随机): Map<string, 到期判定> {
  const out = new Map<string, 到期判定>();
  const base = 解析日期(data.世界?.时间)?.天;
  const days = Math.max(0, 至少跨日);
  if (base == null) {
    // 架空历法兜底：优先按「判定世界日」精准对齐；无判定世界日时，跨日 >= 1 照常字面匹配兜底
    const curWd = typeof data.世界?.世界日 === 'number' && Number.isFinite(data.世界.世界日) ? Math.floor(data.世界.世界日) : null;
    const cur = String(data.世界?.时间 ?? '').trim();
    for (const ev of data.事件 ?? []) {
      const 到期 = String(ev.下次判定时间 ?? '').trim();
      if (!到期) continue;
      const byWorldDay = curWd != null && typeof ev.判定世界日 === 'number' && Number.isFinite(ev.判定世界日) && curWd + days >= ev.判定世界日;
      const byText = days > 0 && (days >= 30 || 到期 === cur || /次日|明日|翌日|今日|本日|当天/.test(到期));
      if (!byWorldDay && !byText) continue;
      const key = 事件键(ev);
      if (days >= 30) out.set(key, { 到期, 结果: '推进' });
      else if (ev.判定?.到期 === 到期) out.set(key, ev.判定);
      else out.set(key, { 到期, 结果: 按权重取(ev.规模 === '重大' ? 判定权重.重大 : 判定权重.常规, 随机()) });
    }
    return out;
  }
  const dueDay = base + days * 一日毫秒;
  const baseMin = days === 0 ? 提取时分分钟(data.世界?.时间) : null;
  for (const ev of data.事件 ?? []) {
    const 到期 = String(ev.下次判定时间 ?? '').trim();
    const d = 解析日期(到期)?.天;
    if (!到期 || d == null || d > dueDay) continue;
    if (days === 0 && d === base) {
      // 当天：到期带时刻时，必须"当前时刻已知且已到点"才掷；当前时刻未知（无法比较）或更早一律不判
      const dm = 提取时分分钟(到期);
      if (dm != null && (baseMin == null || baseMin < dm)) continue;
    }
    const key = 事件键(ev);
    if (days >= 30) out.set(key, { 到期, 结果: '推进' });
    else if (ev.判定?.到期 === 到期) out.set(key, ev.判定);
    else out.set(key, { 到期, 结果: 按权重取(ev.规模 === '重大' ? 判定权重.重大 : 判定权重.常规, 随机()) });
  }
  return out;
}

export const 判定给模型 = (判定们: ReadonlyMap<string, 到期判定>): Record<string, 判定结果> =>
  Object.fromEntries([...判定们].map(([k, j]) => [k, j.结果]));

/** 事件内容签名：事件层字段（按 key 排序）+ 三个可选调度字段 + 演变；忽略 判定 本身。任一内容变了即算"已展开" */
export function 事件内容签名(e: WorldEvent | undefined): string {
  if (!e) return '';
  const 字段 = 规范化事件字段(e as unknown as Record<string, unknown>, '快照') ?? {};
  const 补充 = ['结束原因', '等待条件', '下次判定时间'] as const;
  return JSON.stringify([
    Object.keys(字段).sort().map(k => [k, 字段[k]]),
    补充.map(k => String((e as unknown as Record<string, unknown>)[k] ?? '')),
    (e.演变 ?? []).map(s => [String(s?.时间 ?? ''), String(s?.变化 ?? '')]),
  ]);
}

export function 收尾到期判定(基准: Pick<WorldData, '事件'>, 新: WorldData, 判定们: ReadonlyMap<string, 到期判定>): { 数据: WorldData; 备注: string[] } {
  const 备注: string[] = [];
  const oldMap = new Map((基准.事件 ?? []).map(e => [事件键(e), e]));
  const 事件 = (新.事件 ?? []).map(ev => {
    const k = 事件键(ev);
    const judge = 判定们.get(k);
    const { 判定: _drop, ...clean } = ev;
    const old = oldMap.get(k);
    if (!judge) {
      // 本轮没有新判定：到期点没改就保留旧判定（下一轮沿用同一结果），到期点已改才清掉
      const 沿用 = clean as WorldEvent;
      if (!old?.判定) return 沿用;
      return clean.下次判定时间 === old.判定.到期 ? { ...沿用, 判定: { ...old.判定 } } as WorldEvent : 沿用;
    }
    // 有新判定：事件内容（字段/演变/调度字段）任一变了都算"已展开"；只改 地点/背景/代表人物 等也算
    const 已展开 = !old || 事件内容签名(ev) !== 事件内容签名(old);
    if (已展开) return clean as WorldEvent;
    备注.push(`到期判定「${ev.标题}」→ ${judge.结果} 本轮未展开，下一轮沿用同一结果`);
    return { ...clean, 判定: { ...judge } } as WorldEvent;
  });
  const 已结束 = (新.已结束 ?? []).map(ev => {
    if (!ev.判定) return ev;
    const { 判定: _drop, ...clean } = ev;
    return clean as WorldEvent;
  });
  return { 数据: { ...新, 事件, 已结束 }, 备注 };
}

export interface 阵营点名项 { 组织: string; 结果: 判定结果; 滞后天: number | null; }
export interface 阵营回合 { 跨日数: number; 组织们: 阵营点名项[]; 地区们: string[]; }

const 阵营回合权重: Readonly<Record<判定结果, number>> = { 推进: 45, 僵持: 30, 受挫: 25 };
const 全境覆盖词 = /全境|天下|全国|全球|各国|多国|跨国|跨省|跨州|跨区|全大陆/;

/** 大跨日（>= 7 天）由脚本确定性点名外部滞后组织并掷命运，断绝“省略=冻结”的偷懒路径 */
export function 掷阵营回合(
  data: Pick<WorldData, '世界' | '组织' | '地区'>,
  跨日数: number,
  随机: () => number = 真随机,
): 阵营回合 | null {
  const days = Math.floor(Math.max(0, 跨日数));
  const orgEntries = Object.entries(data.组织 ?? {});
  if (days < 7 || orgEntries.length < 2) return null;
  const loc = String(data.世界?.主角所在 ?? '').trim();
  const baseDay = 解析日期(data.世界?.时间)?.天 ?? null;
  const nowDay = baseDay != null ? baseDay + days * 一日毫秒 : null;
  const 算滞后 = (u?: string): number | null => {
    if (nowDay == null) return null;
    const t = 解析日期(u)?.天;
    return t == null ? days : Math.max(0, Math.round((nowDay - t) / 一日毫秒));
  };
  const 偏外部 = (f: { 所在地区?: string; 覆盖范围?: string } | undefined): boolean => {
    if (!loc) return true;
    const scope = String(f?.覆盖范围 ?? '').trim();
    const base = String(f?.所在地区 ?? '').trim();
    if (scope && 全境覆盖词.test(scope)) return true;
    const place = base || scope;
    return Boolean(place) && !属于本地({ 地点: place }, loc);
  };
  const 目标组织数 = days >= 30
    ? Math.min(3, orgEntries.length)
    : orgEntries.length <= 3 ? 1 : Math.min(2, orgEntries.length);
  const 排序池 = orgEntries
    .map(([name, f]) => ({ name, ext: 偏外部(f), lag: 算滞后(f?.更新于), tie: 随机() }))
    .sort((a, b) => Number(b.ext) - Number(a.ext) || (b.lag ?? days) - (a.lag ?? days) || a.tie - b.tie);
  const 组织们: 阵营点名项[] = 排序池.slice(0, 目标组织数).map(x => ({
    组织: x.name,
    结果: 按权重取(阵营回合权重, 随机()),
    滞后天: x.lag,
  }));

  const 地区们: string[] = [];
  if (days >= 30) {
    const extRegs = Object.entries(data.地区 ?? {})
      .filter(([name]) => !loc || !属于本地({ 地点: name }, loc))
      .map(([name, r]) => ({ name, lag: 算滞后(r?.更新于), tie: 随机() }))
      .sort((a, b) => (b.lag ?? days) - (a.lag ?? days) || a.tie - b.tie);
    for (const r of extRegs.slice(0, 2)) 地区们.push(r.name);
  }
  return { 跨日数: days, 组织们, 地区们 };
}
