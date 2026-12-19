import type { WorldData, WorldEvent } from './schema';
import { 解析日期 } from './时间校验';

const 一日毫秒 = 86400000;
const 全部事件 = (d: Pick<WorldData, '事件' | '已结束'>): WorldEvent[] => [...(d.事件 ?? []), ...(d.已结束 ?? [])];

function 最晚(times: readonly (string | undefined)[]): string {
  let out = '';
  let best = -Infinity;
  for (const t of times) {
    const d = 解析日期(t)?.天;
    if (d != null && d > best) { best = d; out = String(t); }
  }
  return out;
}

export function 取节奏(data: Pick<WorldData, '事件' | '已结束' | '统计'>): { 上次重大事件时间: string; 上次新增时间: string } {
  const all = 全部事件(data);
  return {
    上次重大事件时间: data.统计?.上次重大事件时间 || 最晚(all.filter(e => e.规模 === '重大').map(e => e.时间)),
    上次新增时间: data.统计?.上次新增时间 || 最晚(all.map(e => e.演变?.[0]?.时间)),
  };
}

function 距离(time: string, now: number | undefined): string {
  if (!time) return '尚无记录';
  const d = 解析日期(time)?.天;
  if (d == null || now == null) return '无法换算';
  const diff = Math.max(0, Math.round((now - d) / 一日毫秒));
  return diff === 0 ? '当日' : `约${diff}世界日`;
}

export function 节奏事实文本(data: Pick<WorldData, '事件' | '已结束' | '统计' | '世界'>): string {
  if (!data.世界?.时间) return '';
  const now = 解析日期(data.世界.时间)?.天;
  const { 上次重大事件时间, 上次新增时间 } = 取节奏(data);
  if (now == null && typeof data.世界?.世界日 === 'number' && Number.isFinite(data.世界.世界日)) {
    return `截至上次推进的世界时间（世界第 ${Math.max(0, Math.floor(data.世界.世界日))} 日），上次重大事件：${上次重大事件时间 || '尚无记录'}；上次新增公共事态：${上次新增时间 || '尚无记录'}。这只是事实，不是额度，也不要求本次必须生事。`;
  }
  return `截至上次推进的世界时间，距上次重大事件：${距离(上次重大事件时间, now)}；距上次新增公共事态：${距离(上次新增时间, now)}。这只是事实，不是额度，也不要求本次必须生事。`;
}

export function 维护节奏(旧: WorldData, 新: WorldData, 新增条数: number): { 上次重大事件时间: string; 上次新增时间: string } {
  const oldVal = 取节奏(旧);
  const newTime = 新.世界?.时间 ?? '';
  const oldStage = new Map(全部事件(旧).map(e => [e.id || e.标题, e.阶段]));
  const majorMoved = 全部事件(新).some(e => e.规模 === '重大' && oldStage.get(e.id || e.标题) !== e.阶段);
  const oldHappened = new Set((旧.已失效暗线 ?? []).filter(s => s.成熟度 === '已发生').map(s => s.标题));
  const seedHappened = (新.已失效暗线 ?? []).some(s => s.成熟度 === '已发生' && !oldHappened.has(s.标题));
  return {
    上次重大事件时间: (majorMoved || seedHappened) && newTime ? newTime : oldVal.上次重大事件时间,
    上次新增时间: 新增条数 > 0 && newTime ? newTime : oldVal.上次新增时间,
  };
}
