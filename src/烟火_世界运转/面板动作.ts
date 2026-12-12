import type { WorldEvent } from './schema';

export type 阶段筛选 = '全部' | '未结束' | '已结束';

export function 筛事件(活跃: WorldEvent[], 墓碑: WorldEvent[], 阶段: 阶段筛选, 规模: string): WorldEvent[] {
  const revA = [...活跃].reverse();
  const revE = [...墓碑].reverse();
  const list = 阶段 === '未结束' ? revA : 阶段 === '已结束' ? revE : [...revA, ...revE];
  return 规模 === '全部' ? list : list.filter(e => e.规模 === 规模);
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
