import { klona } from 'klona';
import type { WorldData, WorldEvent, WorldFaction, 世界历法 } from './schema';
import { 规范化渠道值 } from './schema';
import type { 世界数据环境, 变更返回 } from './世界数据变更';
import { 保存世界概述, 保存世界条目, 保存事件, 保存组织 } from './世界数据变更';
import type { 世界条目层 } from './世界字段表';
import { 全部字段, 取层 } from './世界字段表';

export type 编辑目标 =
  | { 种类: '条目'; 层: 世界条目层; 键: string }
  | { 种类: '事件'; id: string }
  | { 种类: '组织'; 名: string }
  | { 种类: '概述' };

export interface 会话骨架<草稿, 基准> { 目标: 编辑目标; 基准: 基准; 原稿: 草稿; 草稿: 草稿; }
export interface 条目草稿 { layer: 世界条目层; key: string; fields: Record<string, string>; }
export interface 世界概述 { 时间: string; 主角所在: string; 氛围: string; 历法: 世界历法 | ''; 纪元: string; 天时: string; }
export interface 条目编辑会话 extends 会话骨架<条目草稿, Record<string, string> | null> { 目标: { 种类: '条目'; 层: 世界条目层; 键: string }; }
export interface 事件编辑会话 extends 会话骨架<WorldEvent, WorldEvent | null> { 目标: { 种类: '事件'; id: string }; }
export interface 组织编辑会话 extends 会话骨架<WorldFaction, WorldFaction | null> { 目标: { 种类: '组织'; 名: string }; }
export interface 概述编辑会话 extends 会话骨架<世界概述, 世界概述 | null> { 目标: { 种类: '概述' }; }
export type 任意编辑会话 = 条目编辑会话 | 事件编辑会话 | 组织编辑会话 | 概述编辑会话;

const 文本 = (v: unknown) => String(v ?? '').trim();

export function 数据里那一条(数据: WorldData, 层: 世界条目层, 键: string): Record<string, any> | undefined {
  const def = 取层(层);
  return def.形态 === '映射'
    ? (数据[层] as Record<string, any> | undefined)?.[键]
    : ((数据[层] as unknown as Record<string, any>[]) ?? []).find(e => e?.[def.名称键] === 键);
}

export function 打开条目会话(数据: WorldData, 层: 世界条目层, 键 = ''): 条目编辑会话 {
  const def = 取层(层);
  const name = 文本(键);
  const old = name ? 数据里那一条(数据, 层, name) : undefined;
  const fields: Record<string, string> = {};
  for (const f of 全部字段(def)) {
    const init = def.名称键 && f.键 === def.名称键 ? name : (old || !f.枚举 ? '' : String(f.兜底 ?? f.枚举[0]));
    fields[f.键] = String(old?.[f.键] ?? init);
  }
  const 草稿: 条目草稿 = { layer: 层, key: name, fields };
  return { 目标: { 种类: '条目', 层, 键: name }, 基准: old ? { ...old } : null, 原稿: klona(草稿), 草稿 };
}

export function 打开新事件会话(世界时间 = ''): 事件编辑会话 {
  const blank: WorldEvent = {
    id: '',
    标题: '',
    描述: '',
    地点: '',
    时间: 世界时间,
    规模: '一般',
    传播: '本地',
    渠道: '风闻',
    阶段: '进行中',
    组织: '',
    公开性: '公开',
    代表人物: '',
    背景: '',
    外在征兆: '',
    公开时间: '',
    关联形势: '',
    等待条件: '',
    下次判定时间: '',
    结束原因: '',
    演变: [],
  };
  return { 目标: { 种类: '事件', id: '' }, 基准: null, 原稿: klona(blank), 草稿: klona(blank) };
}

export function 打开事件会话(事件: WorldEvent): 事件编辑会话 {
  const norm: WorldEvent = {
    ...klona(事件),
    渠道: 规范化渠道值(事件.渠道),
    开始时间: 事件.开始时间 ?? '',
    结束时间: 事件.结束时间 ?? '',
    公开时间: 事件.公开时间 ?? '',
    前因: 事件.前因 ?? '',
    后果: 事件.后果 ?? '',
    参与组织: 事件.参与组织 ?? '',
    可复发: 事件.可复发 ?? '',
    源暗线: 事件.源暗线 ?? '',
    外在征兆: 事件.外在征兆 ?? '',
    关联形势: 事件.关联形势 ?? '',
    等待条件: 事件.等待条件 ?? '',
    下次判定时间: 事件.下次判定时间 ?? '',
    结束原因: 事件.结束原因 ?? '',
  };
  return { 目标: { 种类: '事件', id: 文本(事件.id) }, 基准: klona(事件), 原稿: klona(norm), 草稿: klona(norm) };
}

export function 打开组织会话(数据: WorldData, 名: string): 组织编辑会话 | null {
  const name = 文本(名);
  const old = 数据.组织?.[name];
  if (!old) return null;
  const norm: WorldFaction = {
    ...klona(old),
    现状: old.现状 ?? '',
    实力: old.实力 ?? '',
    关系: old.关系 ?? '',
    所在地区: old.所在地区 ?? '',
    别名: old.别名 ?? '',
    公开性: old.公开性 ?? '公开',
  };
  // 基准与草稿采用同一缺省公开性：后台推进把公开性改成保密后，手改其它字段不会被「基准缺键」误判成改动而冲回公开
  const 基准: WorldFaction = { ...klona(old), 公开性: old.公开性 ?? '公开' };
  return { 目标: { 种类: '组织', 名: name }, 基准: klona(基准), 原稿: klona(norm), 草稿: klona(norm) };
}

export function 打开概述会话(数据: WorldData): 概述编辑会话 {
  const orig: 世界概述 = {
    时间: 数据.世界.时间,
    主角所在: 数据.世界.主角所在 ?? '',
    氛围: 数据.世界.氛围,
    历法: 数据.世界.历法 ?? '',
    纪元: 数据.世界.纪元 ?? '',
    天时: 数据.世界.天时 ?? '',
  };
  return { 目标: { 种类: '概述' }, 基准: klona(orig), 原稿: klona(orig), 草稿: klona(orig) };
}

export function 会话冲突(会话: 任意编辑会话, 数据: WorldData): string | null {
  if (!会话.基准) return null;
  const t = 会话.目标;
  if (t.种类 === '条目') return !t.键 || 数据里那一条(数据, t.层, t.键) ? null : `${t.层}「${t.键}」已经不在清单里了, 请重新打开再改`;
  if (t.种类 === '事件') {
    if (!t.id) return null;
    const exists = (数据.事件 ?? []).some(e => e.id === t.id) || (数据.已结束 ?? []).some(e => e.id === t.id);
    return exists ? null : '这条事件已经不在清单里了, 请重新打开再改';
  }
  if (t.种类 === '组织') return 数据.组织?.[t.名] ? null : '这条组织已经不在清单里了';
  return null;
}

export function 提交会话(会话: 任意编辑会话 | null, 数据: WorldData, 环境: 世界数据环境): 变更返回 | null {
  if (!会话) return null;
  const conflict = 会话冲突(会话, 数据);
  if (conflict) return { 数据, 说明: '', 拒绝: conflict };
  const t = 会话.目标;
  if (t.种类 === '条目') return 保存世界条目(数据, t.层, t.键, (会话 as 条目编辑会话).草稿.fields, 环境, (会话.基准 as Record<string, string> | null) ?? undefined);
  if (t.种类 === '事件') return 保存事件(数据, (会话 as 事件编辑会话).草稿, 环境, (会话.基准 as WorldEvent | null) ?? undefined);
  if (t.种类 === '组织') return 保存组织(数据, t.名, (会话 as 组织编辑会话).草稿, 环境, (会话.基准 as WorldFaction | null) ?? undefined);
  return 保存世界概述(数据, (会话 as 概述编辑会话).草稿, 环境, (会话.基准 as 世界概述 | null) ?? undefined);
}

export const 取消会话 = (): null => null;
