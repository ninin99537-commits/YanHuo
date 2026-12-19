import type { EventEvolution, WorldEvent } from './schema';
import type { 公开摘要结果 } from './公开摘要';
import { 解析日期 } from './时间校验';

export type 阶段筛选 = '全部' | '未结束' | '已结束';
export type 事件可见态 = { 态: '蓝灯' | '绿灯' | '在途' | '传不到' | '保密'; 文案: string; 说明: string };

export function 筛事件(活跃: WorldEvent[], 墓碑: WorldEvent[], 阶段: 阶段筛选, 规模: string): WorldEvent[] {
  const revA = [...活跃].reverse();
  const revE = [...墓碑].reverse();
  const list = 阶段 === '未结束' ? revA : 阶段 === '已结束' ? revE : [...revA, ...revE];
  return 规模 === '全部' ? list : list.filter(e => e.规模 === 规模);
}

export function 计算事件可见态(
  event: WorldEvent,
  摘要: Pick<公开摘要结果, 'selectedIds' | 'omittedIds' | '了结Ids' | '在途'>,
  选项: { 注入开启: boolean; 拆分绿灯: boolean; 注入保密: boolean },
): 事件可见态 | null {
  if (!选项.注入开启) return null;
  const key = event.id || event.标题;
  if (event.公开性 === '保密') {
    if (选项.注入保密 && 摘要.selectedIds.includes(key)) {
      return { 态: '蓝灯', 文案: '保密注入', 说明: '已按保密背景注入主AI（禁止主角无依据知晓）' };
    }
    return {
      态: '保密',
      文案: event.外在征兆 ? '仅异象' : '上帝视角',
      说明: event.外在征兆 ? '底牌保密，主角在当地时仅向主AI注入外在异常表象' : '保密事态，仅在面板中可见，未注入主AI',
    };
  }
  const transit = 摘要.在途.find(t => t.标题 === event.标题 && (!event.地点 || t.地点 === event.地点));
  if (transit) {
    return transit.原因 === '在途'
      ? { 态: '在途', 文案: transit.预计剩余天数 != null ? `在途·${transit.预计剩余天数}天` : '在途', 说明: '消息仍在传播途中，主AI暂未收到' }
      : { 态: '传不到', 文案: '传不到本地', 说明: '传播范围不足以抵达主角所在地，主AI未收到' };
  }
  if (摘要.selectedIds.includes(key) || 摘要.了结Ids.includes(key)) {
    return { 态: '蓝灯', 文案: '主AI可见', 说明: '已写入常驻简报，主AI本轮可直接感知' };
  }
  if (选项.拆分绿灯 && (摘要.omittedIds.includes(key) || (event.阶段 === '已结束' && Boolean(event.结束原因)))) {
    return { 态: '绿灯', 文案: '提及触发', 说明: '未占常驻栏位，正文提及标题或人物时由绿灯自动唤醒' };
  }
  return null;
}

export function 可打听事件(event: Pick<WorldEvent, '公开性'>, vis: 事件可见态 | null): boolean {
  if (event.公开性 !== '公开') return false;
  return !vis || (vis.态 !== '在途' && vis.态 !== '传不到');
}

export function 见闻可见事件(event: Pick<WorldEvent, '公开性'>, vis: 事件可见态 | null): boolean {
  return 可打听事件(event, vis);
}

export function 取组织关联事件(活跃: WorldEvent[], 墓碑: WorldEvent[], 组织名: string, 上限 = 8): WorldEvent[] {
  const f = String(组织名 ?? '').trim();
  if (!f) return [];
  const match = (e: WorldEvent) => e.组织 === f || (e.参与组织 ?? '').includes(f);
  const act = 活跃.filter(match).reverse();
  const end = 墓碑.filter(match).reverse();
  return [...act, ...end].slice(0, Math.max(0, 上限));
}

export function 构建打听文案(event: Pick<WorldEvent, '标题' | '地点' | '组织'>): string {
  const where = event.地点 ? `关于${event.地点}` : '关于';
  return `（向周围打听${where}「${event.标题}」的最新消息与动向）`;
}

function 事件排序时间戳(e: WorldEvent): number {
  const t = e.时间 || e.结束时间 || e.演变?.at(-1)?.时间 || '';
  const parsed = 解析日期(t);
  if (parsed) {
    const hm = /(\d{1,2}):(\d{2})/.exec(t);
    const min = hm ? Number(hm[1]) * 60 + Number(hm[2]) : 0;
    return parsed.天 + min * 60000;
  }
  if (typeof e.世界日 === 'number' && Number.isFinite(e.世界日)) return e.世界日 * 86400000;
  return -Infinity;
}

export interface 编年史节点 {
  id: string;
  标题: string;
  时间: string;
  地点: string;
  规模: WorldEvent['规模'];
  阶段: WorldEvent['阶段'];
  公开性: WorldEvent['公开性'];
  摘要: string;
  演变: EventEvolution[];
  原事件: WorldEvent;
}
export function 构建编年史(活跃: WorldEvent[], 墓碑: WorldEvent[]): 编年史节点[] {
  const all: Array<{ e: WorldEvent; active: boolean; idx: number; ts: number }> = [
    ...活跃.map((e, idx) => ({ e, active: true, idx, ts: 事件排序时间戳(e) })),
    ...墓碑.map((e, idx) => ({ e, active: false, idx, ts: 事件排序时间戳(e) })),
  ];
  all.sort((a, b) => b.ts - a.ts || Number(b.active) - Number(a.active) || b.idx - a.idx);
  return all.map(({ e }) => ({
    id: e.id || e.标题,
    标题: e.标题,
    时间: e.时间 || e.结束时间 || e.演变?.at(-1)?.时间 || '时间未知',
    地点: e.地点 || '',
    规模: e.规模,
    阶段: e.阶段,
    公开性: e.公开性,
    摘要: e.阶段 === '已结束' && e.结束原因 ? `结因：${e.结束原因}` : (e.演变?.at(-1)?.变化 || e.描述 || ''),
    演变: e.演变 ?? [],
    原事件: e,
  }));
}

export interface 尝试项 { 次: number; 原文: string | null; 错误: string | null; }
export interface 推进记录 {
  time?: number; model?: string; replyIds?: number[]; summary?: string;
  addedEvents?: string[]; updatedEvents?: string[]; removedEvents?: string[];
  request?: string; response?: string; error?: string; 备注?: string[]; 尝试?: 尝试项[];
}

export function 尝试段落(尝试?: 尝试项[]): string[] {
  if (!尝试 || 尝试.length <= 1) return [];
  return 尝试.map(x => `\n── 第 ${x.次} 次尝试${x.错误 ? `（失败: ${x.错误}）` : '（通过）'} ──\n${x.原文 || '(这次没拿到输出)'}`);
}

const 尾部日志段 = (log: 推进记录 | null | undefined, emptyErr?: string): string[] => [
  ...(log?.request ? ['\n── 发送给世界引擎的内容 ──\n' + log.request] : []),
  ...(log?.response ? ['\n── 世界引擎输出 ──\n' + log.response] : []),
  ...(log?.error ? ['\n── 报错 ──\n' + log.error] : emptyErr ? [emptyErr] : []),
  ...(log?.备注 ?? []).map(s => `备注: ${s}`),
  ...尝试段落(log?.尝试),
];

export function 构建推进记录(log: 推进记录 | null | undefined, 时间文本: (t?: number) => string): string {
  if (!log) return '(暂无推进记录)';
  const ids = log.replyIds?.length ? log.replyIds.map(id => `#${id}`).join(', ') : '(无)';
  return [
    '[烟火] 推进记录',
    `时间: ${时间文本(log.time)} / 模型: ${log.model || '(未选)'} / 楼层: ${ids} / 小结: ${log.summary || '(无)'}`,
    ...(log.addedEvents?.length ? [`新增事件: ${log.addedEvents.join('、')}`] : []),
    ...(log.updatedEvents?.length ? [`推进事件: ${log.updatedEvents.join('、')}`] : []),
    ...(log.removedEvents?.length ? [`了结事件: ${log.removedEvents.join('、')}`] : []),
    ...尾部日志段(log),
  ].join('\n');
}

export function 构建报错报告(log: 推进记录 | null | undefined, 模型: string, 版本: string, 时间文本: (t?: number) => string): string {
  return [
    `[烟火] 报错报告 · ${版本}`,
    `时间: ${时间文本(log?.time)} / 模型: ${模型 || '(未选)'}`,
    ...(log?.replyIds?.length ? [`楼层: ${log.replyIds.map(id => `#${id}`).join(', ')}`] : []),
    ...尾部日志段(log, '\n(无报错记录——请描述你遇到的问题)'),
  ].join('\n');
}
