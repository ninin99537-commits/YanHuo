import { parse as parseJson5 } from 'json5';
import type { WorldData, WorldEvent, WorldFaction } from './schema';
import { EVENT_STAGE } from './schema';
import { getSettings } from './settings';
import { clearAllData, emptyData, saveData, useDiffStore, useStateStore } from './state';
import { syncWorldbookEntry } from './inject';
import { 世界状态存档, sanitizeSnapshot } from './保存世界状态';
import { toastWarning } from './toast';
import { pickEnum, 签事件id, 有世界数据 } from './世界数据';
import type { 世界条目层, 世界层定义 } from './世界字段表';
import { EVENT_LIMIT, 取层, 字段值, 内容字段, 全部字段, 规范化事件字段 } from './世界字段表';

/**
 * 「世界数据变更」: 改世界数据的唯一一道门。
 *
 * 面板以前是就地改 data.value: 删事件按对象引用找(AI 换过数据树就找不到, 静默什么也不做)、
 * 存事件用 indexOf 找不到就丢弃、组织整对象覆盖、清空之后还要重读存储去猜"清干净没有"。
 * 现在四种改法(五层条目 / 事件 / 组织 / 世界概述 / 清空)都从这里走:
 * - 门自己算新数据, 不碰 store、不读存储, 也不直接弹提示(要告诉用户的话走 环境.提醒) —— 界面只消费返回值;
 * - 上限、同名、id 签发、字段规范化与 AI 那条路用同一份(世界数据.ts);
 * - 依赖走 世界数据环境: 生产环境(建世界数据环境)连真实的 state.ts / inject.ts / settings.ts,
 *   测试里换成假的就能把每种改法各跑一遍, 不需要酒馆。
 *
 * 与 AI 那条路有意保留的两点不同(那是"防 AI 编造"的规矩, 不是数据健康的规矩):
 * - 面板手动可以给事件选任意阶段(人是作者, 不是要被防的 AI);
 * - 面板填的字段就是保存后的值(空就是空), 不做"漏带沿用旧值"那套兜底。
 */

/** 门与外界(存储/世界书/设置)之间的接缝: 生产实现见 建世界数据环境 */
export interface 世界数据环境 {
  /** 是否开启「注入世界动向到主AI」——变更后要不要重同步世界书条目, 只由这一处决定 */
  注入世界书条目: boolean;
  /** 写一份快照**并把同一份提交给界面**(ADR-0002): 锚在最新楼层, 不推进"已推进到哪"; 返回是否真的写进了楼层。
   *  "界面看到的就是刚落盘那份"这条不变量只在这里成立 —— 调用方不再自己补 `data.value = 结果.数据`。 */
  保存: (数据: WorldData) => boolean;
  /** 物理删除所有楼层的快照 + 重置元数据(记录清空层), 并把空数据提交给界面; 返回提交的那一份(可选) */
  清空: () => WorldData | void;
  /** 重同步世界书条目: 写入=true 表示"照这份数据写成条目", false 表示"删掉条目" */
  同步世界书: (数据: WorldData, 写入: boolean) => unknown;
  /** 有话说给用户听时走这里(生产环境接 toast); 不传就只是记日志 */
  提醒?: (文本: string) => void;
}

/** 生产环境: 连真实的 保存/清空/世界书同步, 闸门从设置取。保存与清空都**连提交一起做**(ADR-0002)。 */
export function 建世界数据环境(): 世界数据环境 {
  const settings = getSettings();
  return {
    注入世界书条目: Boolean(settings.启用运转 && settings.运转.注入世界书条目),
    保存: 数据 => {
      const 落盘 = saveData(数据);
      if (落盘) useStateStore().reload();
      return 落盘;
    },
    清空: () => {
      clearAllData();
      const 空 = 世界状态存档.读取();
      useStateStore().data = 空;
      return 空;
    },
    同步世界书: (数据, 写入) => syncWorldbookEntry(数据, 写入, getSettings()),
    提醒: 文本 => toastWarning(文本, '烟火'),
  };
}

export interface 变更返回 {
  /** 变更后的世界(被拒绝时就是原样那一份, 界面可以放心覆盖) */
  数据: WorldData;
  /** 给用户看的一句话(成功时才有效) */
  说明: string;
  /** 有值表示这次变更被拦下了(超上限/同名/名称为空), 内容是要告诉用户的原因 */
  拒绝?: string;
}



/** 五层常驻档案的层名与字段清单只在 世界字段表.ts 一处(候选 4): 这里按层名取定义,
 *  上限 / 名称键 / 字段(含枚举与兜底) / 该写进条目还是数组 全从表来 */
function 层定义(层: 世界条目层): 世界层定义 {
  return 取层(层);
}

export type { 世界条目层 };

function 文本(值: unknown): string {
  return String(值 ?? '').trim();
}

/** 按字段表拼一条「名称→字段」或数组条目的最终值(名称那一条由调用方给) */
function 表条目(定义: 世界层定义, 字段: Record<string, any>, 名称?: string): Record<string, string> {
  const 条目: Record<string, string> = {};
  for (const f of 全部字段(定义)) {
    const 值 = f.键 === 定义.名称键 && 定义.名称键 ? (名称 ?? '') : 字段值(f, 字段[f.键]);
    if (f.可选 && !值) continue;
    条目[f.键] = 值;
  }
  return 条目;
}

function 拒绝(数据: WorldData, 原因: string): 变更返回 {
  return { 数据, 说明: '', 拒绝: 原因 };
}

/** 只写"你动过的"字段: 草稿里与打开编辑时的基准相同的字段, 保留数据里当前的值。
 *  面板编辑期间 AI 可能刚好推进过——不这么写, 那次推进的这个字段会被旧草稿盖掉。 */
function 只写改动(草稿: Record<string, any>, 基准: Record<string, any> | undefined, 现值: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [键, 值] of Object.entries(草稿)) {
    const 没动 = 基准 ? JSON.stringify(基准[键] ?? '') === JSON.stringify(值 ?? '') : false;
    out[键] = 没动 && 键 in 现值 ? 现值[键] : 值;
  }
  return out;
}

/** 重同步世界书条目: 空世界 = 删条目, 有数据 = 写条目。
 *  返回值只描述世界书同步这一步，界面不再把"快照已保存"和"投影已同步"混成一句话。 */
function 同步世界书(数据: WorldData, 环境: 世界数据环境): '已同步' | '同步中' | '未启用' {
  if (!环境.注入世界书条目) return '未启用';
  try {
    const 结果 = 环境.同步世界书(数据, 有世界数据(数据));
    if (结果 && typeof (结果 as Promise<unknown>).then === 'function') {
      (结果 as Promise<any>).then(value => {
        if (value?.状态 && value.状态 !== '已同步') 环境.提醒?.(`世界书同步未完成：${value.说明 ?? value.状态}`);
      }).catch(error => {
        console.error('[烟火] 同步世界书条目失败:', error);
        环境.提醒?.('世界书同步失败；世界快照已保存，稍后可重试同步');
      });
      return '同步中';
    }
    if ((结果 as any)?.状态 && (结果 as any).状态 !== '已同步') {
      环境.提醒?.(`世界书同步未完成：${(结果 as any).说明 ?? (结果 as any).状态}`);
      return '同步中';
    }
    return '已同步';
  }
  catch (error) {
    console.error('[烟火] 同步世界书条目失败:', error);
    环境.提醒?.('世界书同步失败；世界快照已保存，稍后可重试同步');
    return '同步中';
  }
}

/** 每个入口的固定顺序: 落快照 → 重同步世界书 → 返回新数据与说明 */
function 落盘并同步(新数据: WorldData, 环境: 世界数据环境, 说明: string): 变更返回 {
  // 以前这里不看返回值: 楼层快照没写进去(楼层已被删除 / 锚点取不到)时, 界面照样报"已保存",
  // 用户以为存住了, 刷新之后改动消失。现在写不进去就明确说一声(改动本身仍然生效, 只是没落盘)。
  const 落上了 = 环境.保存(新数据);
  if (落上了 === false) {
    环境.提醒?.('改动已生效, 但快照没能写进楼层(楼层可能已被删除), 刷新后会丢——请先推进一次世界再改');
  }
  const 同步 = 同步世界书(新数据, 环境);
  const 同步说明 = 同步 === '未启用' ? ', 世界书注入已关闭' : 同步 === '同步中' ? ', 世界书同步进行中' : ', 世界书条目已同步';
  return { 数据: 新数据, 说明: `${说明}${同步说明}` };
}

/** 保存世界概述(时间/主角所在/氛围) */
type 概述草稿 = { 时间?: string; 主角所在?: string; 氛围?: string };
export function 保存世界概述(数据: WorldData, 草稿: 概述草稿, 环境: 世界数据环境, 基准?: 概述草稿): 变更返回 {
  const 取 = (来源: 概述草稿) => ({ 时间: 文本(来源.时间), 主角所在: 文本(来源.主角所在), 氛围: 文本(来源.氛围) });
  const 字段 = 只写改动(取(草稿), 基准 ? 取(基准) : undefined, { ...数据.世界, 主角所在: 数据.世界.主角所在 ?? '' } as unknown as Record<string, any>);
  // 主角所在(v2.9.4 面板可改): 清空 = 未知, 去掉这个键(与 validateAndNormalize 的形状一致); 键顺序 时间 → 主角所在 → 氛围
  const 所在 = 文本(字段.主角所在);
  const 新数据: WorldData = {
    ...数据,
    世界: { 时间: 文本(字段.时间), ...(所在 ? { 主角所在: 所在 } : {}), 氛围: 文本(字段.氛围) },
  };
  return 落盘并同步(新数据, 环境, '已保存世界概述');
}

/** 保存五层里的一条(地区/形势/指标/暗线/日程): 原名='' 表示新增, 否则是按原名改(含改名) */
export function 保存世界条目(
  数据: WorldData,
  层: 世界条目层,
  原名: string,
  草稿: Record<string, string>,
  环境: 世界数据环境,
  基准?: Record<string, string>,
): 变更返回 {
  const 定义 = 层定义(层);
  const 键 = 定义.名称键;
  const 旧名 = 文本(原名);
  const 名字 = 文本(草稿[键]);
  if (!名字) return 拒绝(数据, `${键}不能为空`);
  const 上限 = 定义.容量;

  if (定义.形态 === '映射') {
    const 表 = { ...(数据[层] as unknown as Record<string, Record<string, string>>) };
    const 目标名 = 名字;
    if (目标名 !== 旧名 && 表[目标名]) return 拒绝(数据, `「${目标名}」已经存在, 请换个名字`);
    const 旧条目 = (旧名 ? 表[旧名] : undefined) ?? {};
    if (!旧名 && Object.keys(表).length >= 上限) return 拒绝(数据, `${层}最多 ${上限} 条, 请先删掉一条再添加`);
    const 字段 = 只写改动(草稿, 基准, 旧条目);
    // 枚举字段(指标的「趋势」)按表纠偏, 其余去首尾空白——与 AI 那条路同一把尺
    // 可选字段若草稿根本没传该键，保留旧值不静默抹空；传了空串则明确清空
    const 新条目: Record<string, string> = {};
    for (const f of 内容字段(定义)) {
      const 原始 = f.可选 && !(f.键 in 字段) ? 旧条目[f.键] : 字段[f.键];
      const 值 = 字段值(f, 原始);
      if (f.可选 && !值) continue;
      新条目[f.键] = 值;
    }
    if (层 === '地区') {
      const 局势变了 = !旧名 || 新条目.局势 !== 文本(旧条目.局势);
      const 更新于 = 局势变了 && 数据.世界.时间 ? 数据.世界.时间 : 文本(旧条目.更新于);
      if (更新于) 新条目.更新于 = 更新于;
    }
    if (旧名 && 旧名 !== 目标名) delete 表[旧名];
    表[目标名] = 新条目;
    const 同步所在 = 层 === '地区' && !!旧名 && 旧名 !== 目标名 && 文本(数据.世界?.主角所在) === 旧名;
    const 下一世界 = 同步所在 ? { ...数据.世界, 主角所在: 目标名 } : 数据.世界;
    return 落盘并同步({ ...数据, 世界: 下一世界, [层]: 表 } as WorldData, 环境, `已保存${层}「${目标名}」`);
  }

  const 列表 = [...((数据[层] ?? []) as any[])];
  const 位置 = 旧名 ? 列表.findIndex(条目 => 条目[键] === 旧名) : -1;
  const 目标名 = 名字;
  if (列表.some((条目, i) => 条目[键] === 目标名 && i !== 位置)) return 拒绝(数据, `「${目标名}」已经存在, 请换个名字`);
  if (位置 < 0 && 列表.length >= 上限) return 拒绝(数据, `${层}最多 ${上限} 条, 请先删掉一条再添加`);
  const 字段 = 只写改动(草稿, 基准, 位置 >= 0 ? 列表[位置] : {});
  const 条目 = 表条目(定义, 字段, 目标名);
  if (位置 >= 0) 列表[位置] = 条目;
  else 列表.push(条目);
  return 落盘并同步({ ...数据, [层]: 列表 } as WorldData, 环境, `已保存${层}「${目标名}」`);
}

/** 移除五层里的一条(按名字找, 不按对象引用) */
export function 移除世界条目(数据: WorldData, 层: 世界条目层, 名: string, 环境: 世界数据环境): 变更返回 {
  const 目标 = 文本(名);
  const 定义 = 层定义(层);
  if (定义.形态 === '映射') {
    const 表 = { ...((数据[层] ?? {}) as Record<string, unknown>) };
    delete 表[目标];
    return 落盘并同步({ ...数据, [层]: 表 } as WorldData, 环境, `已移除${层}「${目标}」`);
  }
  const 键 = 定义.名称键;
  const 列表 = ((数据[层] ?? []) as any[]).filter(条目 => 条目[键] !== 目标);
  return 落盘并同步({ ...数据, [层]: 列表 } as WorldData, 环境, `已移除${层}「${目标}」`);
}

/** 保存一条事件: 草稿.id 能对上既有事件就是改它(id 沿用, 改名也不丢历史), 对不上就当新增并签发 id。
 *  事件分两个桶(活跃 `事件` / 墓碑 `已结束`), 所以"改阶段"等于**换桶**:
 *  草稿阶段=已结束 → 搬进 `已结束`; 墓碑被改回 酝酿/进行中/收尾 → 搬回 `事件`。 */
export function 保存事件(数据: WorldData, 草稿: WorldEvent, 环境: 世界数据环境, 基准?: WorldEvent): 变更返回 {
  const 标题 = 文本(草稿.标题);
  if (!标题) return 拒绝(数据, '事件标题不能为空');
  const 活跃列表 = [...(数据.事件 ?? [])];
  const 墓碑列表 = [...(数据.已结束 ?? [])];
  const id = 文本(草稿.id);
  // 命中要在两个桶里都找: 一条墓碑也能被打开编辑(改回进行 = 重新开张, 或继续改字段)
  const 唯一旧标题 = 基准?.标题 ?? 草稿.标题;
  const 活跃位置 = 活跃列表.findIndex(条目 => id ? 条目.id === id : !条目.id && 条目.标题 === 唯一旧标题);
  const 墓碑位置 = 墓碑列表.findIndex(条目 => id ? 条目.id === id : !条目.id && 条目.标题 === 唯一旧标题);
  const 已存在 = 活跃位置 >= 0 || 墓碑位置 >= 0;
  const 现值 = (活跃位置 >= 0 ? 活跃列表[活跃位置] : 墓碑位置 >= 0 ? 墓碑列表[墓碑位置] : {}) as unknown as Record<string, any>;
  const 字段 = 只写改动(草稿 as unknown as Record<string, any>, 基准 as unknown as Record<string, any> | undefined, 现值);
  // 改完落在哪个桶只认**最终阶段**一处(草稿与数据仓可能不一致: 编辑期间 AI 刚把它了结/重新开张)
  const 最终阶段 = pickEnum(字段.阶段, EVENT_STAGE, '进行中');
  const 目标活跃 = 最终阶段 !== '已结束';
  // 同名按目标桶判(与旧行为一致: 自己那一条不算撞)
  const 撞名 = 目标活跃
    ? 活跃列表.some((条目, i) => 条目.标题 === 标题 && i !== 活跃位置)
    : 墓碑列表.some((条目, i) => 条目.标题 === 标题 && i !== 墓碑位置);
  if (撞名) return 拒绝(数据, `已有同名事件「${标题}」, 请改个标题`);
  if (目标活跃 && 活跃位置 < 0 && 活跃列表.length >= EVENT_LIMIT) return 拒绝(数据, `事件最多 ${EVENT_LIMIT} 条, 请先删掉一条再添加`);
  // 字段口径走 世界字段表.事件层的「手改」模式: 认别名、时间回落世界时间、空描述填默认
  const 事件字段 = 规范化事件字段({ ...现值, ...字段, 阶段: 最终阶段 }, '手改', { 世界时间: 数据.世界.时间 });
  if (!事件字段) return 拒绝(数据, '事件标题不能为空');
  // 事件.时间 = 最近一次进展时间：用户显式改了时间就尊重手填值；未改时间但改了描述/阶段/背景则刷新为当前世界时间；其余保留原时间。
  const 原时间 = 文本((现值 as any).时间);
  const 草稿时间 = 文本((字段 as any).时间);
  const 改了时间 = !!草稿时间 && 草稿时间 !== 原时间;
  const 有实质改动 = ['描述', '阶段', '背景'].some(key => JSON.stringify((字段 as any)[key]) !== JSON.stringify((现值 as any)[key]));
  const 时间值 = 改了时间 ? 草稿时间 : (有实质改动 && 数据.世界.时间 ? 数据.世界.时间 : 原时间);
  // 三个可选字段不在事件层的固定字段表里，但手工保存不能把它们丢掉：
  // 用户没编辑它们时沿用现值，编辑过就按草稿原样写（空串表示明确清空）。
  const 可选字段: Record<string, string> = {};
  for (const key of ['结束原因', '等待条件', '下次判定时间'] as const) {
    const 草稿值 = (字段 as Record<string, any>)[key];
    const 现值_ = (现值 as Record<string, any>)[key];
    const 最终 = 草稿值 !== undefined ? 文本(草稿值) : 文本(现值_);
    if (最终) 可选字段[key] = 最终;
  }
  // 到期判定(v2.9.3 脚本独占字段): 手改保存不能丢 —— 事件还在进行、下次判定时间没被改掉, 就原样留着,
  // 下一轮到期沿用同一结果; 改了判定时间或把事件了结了, 旧判定作废(下次到期重掷)。
  const 原判定 = (现值 as WorldEvent).判定;
  const 留判定 = 目标活跃 && !!原判定 && 可选字段.下次判定时间 === 原判定.到期;
  const 条目: WorldEvent = {
    // id 由脚本独占签发: 认领回的一条沿用旧 id, 新的一条新签(草稿里带什么 id 都不作数)
    id: 已存在 && 现值.id ? 现值.id : 签事件id(),
    ...(事件字段 as unknown as Omit<WorldEvent, 'id' | '演变'>),
    ...(时间值 ? { 时间: 时间值 } : {}),
    ...可选字段,
    ...(留判定 ? { 判定: { ...原判定! } } : {}),
    演变: 已存在 ? [...((现值.演变 as WorldEvent['演变']) ?? [])] : [],
  };
  // 换桶: 同桶就是"就地改"(位置不变, 与旧行为一致——清单按时间从早到晚排, 改一条不该把它挪到末尾);
  // 换了桶才搬家(活跃 → 墓碑 = 了结, 墓碑 → 活跃 = 重新开张), 新增的补在末尾
  let 新活跃 = 活跃列表;
  let 新墓碑 = 墓碑列表;
  if (!目标活跃) {
    新墓碑 = 墓碑位置 >= 0 ? 墓碑列表.map((旧, i) => (i === 墓碑位置 ? 条目 : 旧)) : [...墓碑列表, 条目];
    if (活跃位置 >= 0) 新活跃 = 活跃列表.filter((_, i) => i !== 活跃位置);
  }
  else {
    新活跃 = 活跃位置 >= 0 ? 活跃列表.map((旧, i) => (i === 活跃位置 ? 条目 : 旧)) : [...活跃列表, 条目];
    if (墓碑位置 >= 0) 新墓碑 = 墓碑列表.filter((_, i) => i !== 墓碑位置);
  }
  // 完整结束记录保留，不用回顾列表的展示容量阻止真实结案。
  return 落盘并同步({ ...数据, 事件: 新活跃, 已结束: 新墓碑 }, 环境, '已保存事件修改');
}

/** 移除一条事件: 按 id 找(不按对象引用——AI 换过数据树之后引用就失效了); 两个桶都找 */
export function 移除事件(数据: WorldData, id: string, 环境: 世界数据环境): 变更返回 {
  const 目标 = 文本(id);
  if (!目标) return 拒绝(数据, '事件标识为空，请先保存这条旧事件以分配标识');
  const 活跃列表 = 数据.事件 ?? [];
  const 墓碑列表 = 数据.已结束 ?? [];
  const 目标事件 = 活跃列表.find(条目 => 条目.id === 目标) ?? 墓碑列表.find(条目 => 条目.id === 目标);
  if (!目标事件) return { 数据, 说明: '这条事件已经不在清单里了' };
  const 新数据: WorldData = {
    ...数据,
    事件: 活跃列表.filter(条目 => 条目.id !== 目标),
    已结束: 墓碑列表.filter(条目 => 条目.id !== 目标),
  };
  return 落盘并同步(新数据, 环境, `已移除事件「${目标事件.标题}」`);
}

/** 保存一条组织(按名字找; 只写用户改过的字段, 不整对象覆盖) */
export function 保存组织(数据: WorldData, 原名: string, 草稿: WorldFaction, 环境: 世界数据环境, 基准?: WorldFaction): 变更返回 {
  const 名 = 文本(原名);
  const 旧条目 = 数据.组织?.[名];
  if (!名 || !旧条目) return 拒绝(数据, '这条组织已经不在清单里了');
  const 字段 = 只写改动(草稿 as unknown as Record<string, any>, 基准 as unknown as Record<string, any> | undefined, 旧条目 as unknown as Record<string, any>);
  // 组织字段清单(含「背景」「别名」)只在 世界字段表.ts: 可选字段若草稿未传该键则沿用旧值
  const 组织定义 = 取层('组织');
  const 补齐字段: Record<string, any> = { ...字段 };
  for (const f of 全部字段(组织定义)) {
    if (f.可选 && !(f.键 in 补齐字段)) 补齐字段[f.键] = (旧条目 as Record<string, any>)[f.键];
  }
  const 条目 = 表条目(组织定义, 补齐字段) as unknown as WorldFaction;
  const 动向变了 = 条目.动向 !== 文本(旧条目.动向);
  const 更新于 = 动向变了 && 数据.世界.时间 ? 数据.世界.时间 : 文本(旧条目.更新于);
  if (更新于) 条目.更新于 = 更新于;
  return 落盘并同步({ ...数据, 组织: { ...数据.组织, [名]: 条目 } }, 环境, '已保存组织修改');
}

/** 添加一条组织(上限与 AI 那条路同一把尺) */
export function 添加组织(数据: WorldData, 名: string, 草稿: WorldFaction, 环境: 世界数据环境): 变更返回 {
  const 组织层 = 取层('组织');
  const 目标名 = 文本(名);
  if (!目标名) return 拒绝(数据, '组织名不能为空');
  if (数据.组织?.[目标名]) return 拒绝(数据, `「${目标名}」已经存在, 请换个名字`);
  if (Object.keys(数据.组织 ?? {}).length >= 组织层.容量) return 拒绝(数据, `组织最多 ${组织层.容量} 条, 请先删掉一条再添加`);
  const 条目 = 表条目(组织层, 草稿 as unknown as Record<string, any>) as unknown as WorldFaction;
  if (数据.世界.时间 && 条目.动向) 条目.更新于 = 数据.世界.时间;
  return 落盘并同步({ ...数据, 组织: { ...数据.组织, [目标名]: 条目 } }, 环境, `已添加组织「${目标名}」`);
}

/** 移除一条组织 */
export function 移除组织(数据: WorldData, 名: string, 环境: 世界数据环境): 变更返回 {
  const 目标 = 文本(名);
  const 组织 = { ...(数据.组织 ?? {}) };
  if (!组织[目标]) return { 数据, 说明: '这条组织已经不在清单里了' };
  delete 组织[目标];
  return 落盘并同步({ ...数据, 组织 }, 环境, `已移除组织「${目标}」`);
}

/** 清空全部: 物理删快照 + 重置元数据 + 删掉世界书条目(不写快照), 返回空数据。
 *  生产环境的 清空 已经把空数据提交给界面(ADR-0002), 这里用返回的那一份; 测试里的假环境返回 void 时自己造。 */
export function 清空世界(环境: 世界数据环境): 变更返回 {
  const 提交的 = 环境.清空();
  try { useDiffStore().clear(); } catch { /* 测试里可能未挂 pinia */ }
  const 空数据 = 提交的 ?? emptyData();
  同步世界书(空数据, 环境);
  return { 数据: 空数据, 说明: '世界已归零: 快照清空, 世界书条目已删除, 之后只推进新楼层' };
}

/** 导出纯净的初始世界模板 JSON（剥离聊天绑定、楼层计数与运行态粘性字段，供作者随角色卡分发） */
export function 导出初始世界模板(数据: WorldData): string {
  const 模板 = {
    烟火模板版本: 1,
    世界: 数据.世界,
    地区: 数据.地区 ?? {},
    形势: 数据.形势 ?? {},
    暗线: 数据.暗线 ?? [],
    日程: 数据.日程 ?? [],
    指标: 数据.指标 ?? {},
    组织: 数据.组织 ?? {},
    事件: (数据.事件 ?? []).map(({ 判定: _drop, ...rest }) => rest),
  };
  return JSON.stringify(模板, null, 2);
}

/** 从初始世界模板 JSON 导入并落盘同步到当前聊天 */
export function 导入初始世界模板(文本内容: string, 环境: 世界数据环境, 当前数据: WorldData): 变更返回 {
  const 原文 = String(文本内容 ?? '').trim();
  if (!原文) return 拒绝(当前数据, '请先粘贴初始世界模板 JSON');
  let 解析: unknown;
  try {
    解析 = parseJson5(原文);
  } catch (error) {
    return 拒绝(当前数据, `模板 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!解析 || typeof 解析 !== 'object' || Array.isArray(解析)) {
    return 拒绝(当前数据, '模板格式不正确：顶层必须是对象');
  }
  const 规范 = sanitizeSnapshot(解析);
  if (!有世界数据(规范)) {
    return 拒绝(当前数据, '模板里没有有效的世界档案数据');
  }
  const 新数据: WorldData = {
    ...规范,
    事件: 规范.事件.map(e => ({ ...e, id: e.id || 签事件id() })),
    已结束: [],
    已失效暗线: [],
    已过期日程: [],
    已解体组织: [],
    已平息形势: [],
    // 聊天中途导入模板时以当前最新楼层作为已处理基线(-1 由 saveData 落盘时对齐到锚点楼层)，避免把导入前的旧楼层当未处理全量重扫
    处理到楼层: Math.max(当前数据.处理到楼层 ?? 0, 当前数据.锚点楼层 ?? 0) > 0
      ? Math.max(当前数据.处理到楼层 ?? 0, 当前数据.锚点楼层 ?? 0)
      : -1,
    小结: '',
    统计: { 推进次数: 0, 最后推进: 0 },
  };
  try { useDiffStore().clear(); } catch { /* 测试里可能未挂 pinia */ }
  return 落盘并同步(新数据, 环境, '已导入初始世界模板');
}
