import type { WorldData, WorldEvent, 事件渠道, 传讯速度 } from './schema';
import { 规范化渠道值 } from './schema';
import { 解析日期 } from './时间校验';
import { 归到地区 } from './世界数据';

const 一日毫秒 = 86400000;

export const 传讯时滞表: Readonly<Record<Exclude<传讯速度, '未选'>, { 全域: number; 区域: number }>> = {
  古代: { 全域: 7, 区域: 4 },
  近代: { 全域: 2, 区域: 1 },
  现代: { 全域: 0, 区域: 0 },
};

export type 地缘关系 = '本地' | '邻近' | '远方';
export type 传播等级 = '本地' | '区域' | '全域';

export function 属于本地(event: Pick<WorldEvent, '地点'>, 主角所在: string): boolean {
  const loc = String(event.地点 ?? '').trim();
  const cur = String(主角所在 ?? '').trim();
  if (!loc || !cur) return false;
  // includes 匹配要求较短方至少 2 个字：单字/短后缀（如「城」「府」）不再误判成本地
  if (Math.min(loc.length, cur.length) >= 2 && (loc.includes(cur) || cur.includes(loc))) return true;
  const a = loc.split(/[/／]/).map(s => s.trim()).filter(Boolean);
  const b = cur.split(/[/／]/).map(s => s.trim()).filter(Boolean);
  return a.length > 1 && b.length > 1 && a[0].length >= 2 && a[0] === b[0];
}

/** 整体词：全境/全国/全域/全网/全球/各国/全大陆 等，事发地不落在某一个具体地区 */
const 整体地点 = /^(?:全|整)?(?:境|国|域|网|球|大陆|世界|天下|朝廷|朝野|全国|全网|全球|全境|全域|各国|全大陆|世界各地|举国|天下)$/;

export function 判地缘(event: Pick<WorldEvent, '地点'>, data: Pick<WorldData, '地区'>, 主角所在: string): 地缘关系 {
  if (属于本地(event, 主角所在)) return '本地';
  const loc = String(event.地点 ?? '').trim();
  if (!loc) return '邻近';
  if (整体地点.test(loc)) return '邻近';
  const regions = data.地区 ?? {};
  const names = Object.keys(regions);
  const evRegion = 归到地区(loc, names);
  if (evRegion && (evRegion === 主角所在 || 属于本地({ 地点: evRegion }, 主角所在))) return '本地';
  const target = evRegion ?? loc;
  const splitAdj = (v: unknown) => String(v ?? '').split(/[、,，；;\r\n]+/).map(s => s.trim()).filter(Boolean);
  const sameCity = names.filter(n => n === 主角所在 || 属于本地({ 地点: n }, 主角所在));
  const localRing = sameCity.length ? sameCity : [主角所在];
  const localAdj = new Set(localRing.flatMap(n => splitAdj(regions[n]?.邻近地区)));
  const hitTarget = (n: string) => n === target || (!!evRegion && n === evRegion) || 属于本地({ 地点: n }, target);
  if ([...localAdj].some(hitTarget)) return '邻近';
  if (evRegion && splitAdj(regions[evRegion]?.邻近地区).some(n => localRing.some(l => n === l || 属于本地({ 地点: n }, l)))) return '邻近';
  const localRels = localRing.map(n => String(regions[n]?.外部关系 ?? '').trim()).filter(Boolean);
  if (!localRels.length && !localAdj.size) return '邻近';
  if (localRels.some(r => r.includes(target))) return '邻近';
  if (evRegion && localRing.some(l => String(regions[evRegion]?.外部关系 ?? '').includes(l))) return '邻近';
  return '远方';
}

export function 实际传播(event: Pick<WorldEvent, '传播' | '规模'>): 传播等级 {
  const base: 传播等级 = (['本地', '区域', '全域'] as const).includes(event.传播 as 传播等级) ? (event.传播 as 传播等级) : '本地';
  return event.规模 !== '重大' ? base : base === '本地' ? '区域' : '全域';
}

export function 时滞天数(等级: 传播等级, 关系: 地缘关系, 速度: Exclude<传讯速度, '未选'>): number | null {
  if (关系 === '本地') return 0;
  if (等级 === '本地') return 关系 === '邻近' ? (速度 === '现代' ? 0 : 速度 === '近代' ? 1 : null) : null;
  if (等级 === '区域') return 关系 === '邻近' ? 传讯时滞表[速度].区域 : null;
  return 传讯时滞表[速度].全域;
}

export interface 所闻 {
  到达: boolean;
  最新: boolean;
  关系: 地缘关系;
  公告: boolean;
  渠道性质: 事件渠道;
  原因?: '传不到' | '在途';
  预计剩余天数?: number;
  听到时间?: string;
  听到变化?: string;
  距今天数?: number;
}

export interface 传播上下文 {
  data: Pick<WorldData, '地区'>;
  主角所在: string;
  今: number;
  速度: Exclude<传讯速度, '未选'>;
  按世界日?: boolean;
}

export function 推算所闻(event: WorldEvent, 上下文: 传播上下文): 所闻 {
  // 没写地点、且实际只在本级传播的事件：按本地算（古代也能到达，不再"邻近→传不到"）
  const 关系: 地缘关系 = !String(event.地点 ?? '').trim() && 实际传播(event) === '本地' ? '本地' : 判地缘(event, 上下文.data, 上下文.主角所在);
  const level = 实际传播(event);
  const lag = 时滞天数(level, 关系, 上下文.速度);
  const rawCh = 规范化渠道值(event.渠道);
  if (lag == null) return { 到达: false, 最新: false, 关系, 公告: rawCh === '公告', 渠道性质: rawCh, 原因: '传不到' };
  const relayed = (关系 !== '本地' && lag > 0) || (level === '本地' && 关系 === '邻近');
  const 渠道性质: 事件渠道 = relayed ? '风闻' : rawCh;
  const 公告 = 渠道性质 === '公告';
  const 步天 = (t: unknown, wd?: number): number | null => {
    const parsed = 解析日期(t)?.天;
    if (parsed != null) return parsed;
    return 上下文.按世界日 && typeof wd === 'number' && Number.isFinite(wd) ? Math.max(0, Math.floor(wd)) * 一日毫秒 : null;
  };
  const latestDay = 步天(event.时间, event.世界日);
  if (latestDay == null) return { 到达: true, 最新: true, 关系, 公告, 渠道性质 };

  // 有「公开时间」：早于公开时间的历史演变步不参与传播；过滤后无步则用公开时间合成一步
  const 公开天 = 解析日期((event as { 公开时间?: string }).公开时间)?.天;
  const 全部步 = [
    ...(event.演变 ?? []).map(s => ({ 天: 步天(s.时间, s.世界日) ?? latestDay, 时间: s.时间 || event.时间, 变化: s.变化 })),
    { 天: latestDay, 时间: event.时间, 变化: '' },
  ];
  const steps = 公开天 == null ? 全部步 : 全部步.filter(s => s.天 >= 公开天);
  const 可用步 = steps.length ? steps
    : [{ 天: 公开天!, 时间: String((event as { 公开时间?: string }).公开时间 ?? ''), 变化: String(event.描述 ?? '') }];
  const maxDay = Math.max(...可用步.map(s => s.天));
  const arrived = 可用步.filter(s => (上下文.今 - s.天) / 一日毫秒 >= lag);
  if (!arrived.length) {
    const minDay = Math.min(...可用步.map(s => s.天));
    return { 到达: false, 最新: false, 关系, 公告, 渠道性质, 原因: '在途', 预计剩余天数: Math.max(1, Math.ceil(lag - (上下文.今 - minDay) / 一日毫秒)) };
  }
  const heard = arrived.reduce((a, b) => (b.天 >= a.天 ? b : a));
  if (heard.天 >= maxDay) return { 到达: true, 最新: true, 关系, 公告, 渠道性质 };
  return { 到达: true, 最新: false, 关系, 公告, 渠道性质, 听到时间: heard.时间, 听到变化: heard.变化, 距今天数: Math.round((上下文.今 - heard.天) / 一日毫秒) };
}

export interface 传播判定 { 生效: boolean; 说明: string; 上下文?: 传播上下文; }

export function 判传播(开关: boolean, 速度: 传讯速度 | undefined, 主角所在: string, 今: number | undefined, data: Pick<WorldData, '地区'> & { 世界?: { 世界日?: number } }): 传播判定 {
  if (!开关) return { 生效: false, 说明: '' };
  const 虚拟今 = 今 ?? (typeof data.世界?.世界日 === 'number' && Number.isFinite(data.世界.世界日) ? Math.max(0, Math.floor(data.世界.世界日)) * 一日毫秒 : undefined);
  const missing = [
    ...(!速度 || 速度 === '未选' ? ['传讯速度未选'] : []),
    ...(!主角所在 ? ['主角所在未知'] : []),
    ...(虚拟今 == null ? ['世界时间无法换算成公历'] : []),
  ];
  if (missing.length) return { 生效: false, 说明: `${missing.join(' / ')}，传播时滞未生效` };
  return { 生效: true, 说明: '', 上下文: { data, 主角所在, 今: 虚拟今!, 速度: 速度 as Exclude<传讯速度, '未选'>, ...(今 == null ? { 按世界日: true } : {}) } };
}
