import { EVENT_CHANNEL, EVENT_SCALE, EVENT_SECRECY, EVENT_SPREAD, EVENT_STAGE, METRIC_TREND, SEED_MATURITY, 规范化渠道值, 迁移枚举值 } from './schema';
import { 清洗24点 } from './时间校验';

export const REGION_LIMIT = 16;
export const TREND_LIMIT = 8;
export const SEED_LIMIT = 8;
export const OCCASION_LIMIT = 8;
export const METRIC_LIMIT = 8;
export const FACTION_LIMIT = 16;
export const EVENT_LIMIT = 30;

export const 事件枚举 = {
  规模: EVENT_SCALE,
  传播: EVENT_SPREAD,
  渠道: EVENT_CHANNEL,
  阶段: EVENT_STAGE,
  公开性: EVENT_SECRECY,
} as const;

export interface 字段定义 {
  键: string;
  标签?: string;
  枚举?: readonly string[];
  兜底?: string;
  归一化?: (值: unknown) => string;
  可选?: boolean;
  旧名?: string[];
  别名?: string[];
  占位沿用?: boolean;
  多行?: boolean;
  缺省?: string;
  示例值?: string;
}

export type 世界条目层 = '地区' | '形势' | '暗线' | '日程' | '指标';
export type 世界层名 = 世界条目层 | '组织';

export interface 世界层定义 {
  名: 世界层名;
  标签: string;
  形态: '映射' | '数组';
  名称键: string;
  容量: number;
  字段: 字段定义[];
  注入列: string[] | null;
  注入判据?: string[];
  示例名?: string;
}

const 别名字段: 字段定义 = { 键: '别名', 标签: '别名（顿号分隔，用于简称/别称触发）', 别名: ['简称', '别称', '又名'], 示例值: '', 可选: true };
const 范围字段: 字段定义 = { 键: '范围', 标签: '范围(地区名, 空=全境)', 示例值: '' };
const 前情别名 = { 旧名: ['前情'], 别名: ['前情'] };
// 文本 / 占位词 / 布尔归一化 都必须定义在 层表 与 事件层 之前 —— 字段表里引用了它们，
// 声明在后面会踩 TDZ（const 在模块顶层初始化时读取未初始化的绑定 = ReferenceError）
const 文本 = (v: unknown): string => {
  // NaN / Infinity 不许被 String() 写成 "NaN"/"Infinity" 落进存档 —— AI 路径会校验失败重试，快照/模板路径由上层捕获
  if (typeof v === 'number' && !Number.isFinite(v)) throw Error('字段不接受 NaN/Infinity');
  return String(v ?? '').trim();
};
const 占位词正则 = /^(无|没有|无变化|没有变化|无明显变化|暂无变化|依旧|照旧|维持原状|不变|同上|同前|略)[。．.!！?？…\s]*$/;
export const 占位词 = (v: unknown): boolean => 占位词正则.test(文本(v));

/**
 * 布尔归一化：模型/旧档可能把 公开性 写成 secret:true、isPublic:false、1/0、秘密、private… ——
 * 不归一会落成兜底「公开」造成剧透。
 * **非空但无法识别的值一律 fail-closed 判「保密」**；只有空/缺失才返回 ''（让字段兜底默认「公开」）。
 */
const 保密词 = /^(?:秘密|机密|隐秘|保密|不公开|隐匿|hide|hidden|secret|private|confidential|classified)$/i;
const 公开词 = /^(?:公开|对外|明面|public|open|revealed)$/i;
export const 归一化公开性 = (v: unknown): string => {
  if (v === true || v === 1) return '保密';
  if (v === false || v === 0) return '公开';
  const s = 文本(v);
  if (!s) return '';
  if (/^(?:true|是|yes|1)$/i.test(s)) return '保密';
  if (/^(?:false|否|no|0)$/i.test(s)) return '公开';
  if (保密词.test(s)) return '保密';
  if (公开词.test(s)) return '公开';
  // 末尾仍走旧枚举迁移（旧档「隐秘」等）；迁移后仍无法识别 → fail-closed 判「保密」，绝不漏成公开
  const 迁 = 文本(迁移枚举值(s));
  if (!迁) return '';
  return (EVENT_SECRECY as readonly string[]).includes(迁) ? 迁 : '保密';
};
export const 归一化可复发 = (v: unknown): string => {
  if (v === true || v === 1) return '是';
  if (v === false || v === 0) return '否';
  const s = 文本(v);
  if (/^(?:true|是|yes|1)$/i.test(s)) return '是';
  if (/^(?:false|否|no|0)$/i.test(s)) return '否';
  return s;
};

const 建层 = (名: 世界层名, 形态: '映射' | '数组', 名称键: string, 容量: number, 字段: 字段定义[], 注入列: string[] | null, 注入判据?: string[], 示例名?: string): 世界层定义 =>
  ({ 名, 标签: 名, 形态, 名称键, 容量, 字段, 注入列, ...(注入判据 ? { 注入判据 } : {}), ...(示例名 ? { 示例名 } : {}) });

const 层表: Record<世界层名, 世界层定义> = {
  地区: 建层('地区', '映射', '名称', REGION_LIMIT, [
    { 键: '概况', 多行: true }, { 键: '局势', 多行: true }, { 键: '主事方', 旧名: ['当权者'], 别名: ['当权者'] },
    { 键: '外部关系', 多行: true, 旧名: ['对外关系'], 别名: ['对外关系'] },
    { 键: '上级地区', 标签: '上级地区（所属大区/州省，可选）', 示例值: '', 可选: true },
    { 键: '邻近地区', 标签: '邻近地区（顿号分隔，用于消息传播）', 别名: ['相邻地区', '毗邻地区'], 示例值: '', 可选: true }, 别名字段,
  ], ['概况', '局势', '主事方', '外部关系'], ['局势', '概况']),
  形势: 建层('形势', '映射', '名称', TREND_LIMIT, [
    { 键: '概况', 多行: true }, { 键: '进展', 多行: true }, { 键: '走向', 多行: true }, { 键: '背景', 多行: true, 占位沿用: true, ...前情别名 },
    { 键: '更新于', 标签: '更新于（脚本维护）', 示例值: '', 可选: true },
  ], null, ['进展', '概况']),
  暗线: 建层('暗线', '数组', '标题', SEED_LIMIT, [
    { 键: '标题' }, { 键: '线索', 多行: true, 旧名: ['埋设'], 别名: ['埋设'] }, { 键: '指向', 多行: true },
    { 键: '成熟度', 枚举: SEED_MATURITY, 兜底: '酝酿' }, { 键: '触发条件', 多行: true, 别名: ['爆发条件', '推进条件', '成熟条件'], 示例值: '', 可选: true },
    { 键: '关联组织', 标签: '关联组织（顿号分隔，可选）', 示例值: '', 可选: true },
    { 键: '关联地区', 标签: '关联地区（顿号分隔，可选）', 示例值: '', 可选: true },
    { 键: '关联事件', 标签: '关联事件（事件 id 顿号分隔，可选）', 示例值: '', 可选: true },
    { 键: '创建于', 标签: '创建于（脚本维护）', 示例值: '', 可选: true },
    { 键: '更新于', 标签: '更新于（脚本维护）', 示例值: '', 可选: true },
  ], null),
  日程: 建层('日程', '数组', '名称', OCCASION_LIMIT, [
    { 键: '名称' }, { 键: '周期' }, { 键: '时间', 标签: '时间(下次发生)' },
    { 键: '后果', 标签: '后果（到期影响，可选）', 多行: true, 示例值: '', 可选: true },
    { 键: '更新于', 标签: '更新于（脚本维护）', 示例值: '', 可选: true },
    { 键: '概况', 多行: true }, 范围字段,
  ], ['时间', '周期', '概况']),
  指标: 建层('指标', '映射', '名称', METRIC_LIMIT, [
    { 键: '值' },
    { 键: '数值', 标签: '数值（纯数字，可选）', 示例值: '', 可选: true },
    { 键: '单位', 标签: '单位（可选）', 示例值: '', 可选: true },
    { 键: '基线', 标签: '基线（常态参考，可选）', 示例值: '', 可选: true },
    { 键: '历史', 标签: '历史（时间：值；…，可选）', 多行: true, 示例值: '', 可选: true },
    { 键: '趋势', 枚举: METRIC_TREND, 兜底: '平稳' },
    { 键: '更新于', 标签: '更新于（脚本维护）', 示例值: '', 可选: true },
    { 键: '说明', 多行: true }, 范围字段,
  ], ['值', '趋势', '说明'], ['值', '说明']),
  组织: 建层('组织', '映射', '', FACTION_LIMIT, [
    { 键: '目标' }, { 键: '动向' },
    { 键: '现状', 标签: '现状（活跃/蛰伏等，可选）', 示例值: '', 可选: true },
    { 键: '实力', 标签: '实力（体量/资源/武装，可选）', 示例值: '', 可选: true },
    { 键: '背景', 占位沿用: true, ...前情别名 },
    { 键: '所在地区', 标签: '所在地区（总部/主要据点，可选）', 示例值: '', 可选: true },
    { 键: '覆盖范围', 旧名: ['势力范围', '领地'], 别名: ['势力范围', '领地', '根据地', '据点'] },
    { 键: '外部关系', 旧名: ['对外关系'], 别名: ['对外关系'] },
    { 键: '关系', 标签: '关系（对象：性质；…，可选）', 多行: true, 示例值: '', 可选: true },
    { 键: '负责人', 旧名: ['头面人物'], 别名: ['头面人物', '首领', '掌门', '代言人'] }, 别名字段,
    { 键: '公开性', 标签: '公开性（保密组织不进蓝灯/绿灯防剧透）', 枚举: EVENT_SECRECY, 兜底: '公开', 归一化: 归一化公开性, 旧名: ['隐秘'], 别名: ['隐秘', '秘密', '保密'], 可选: true },
  ], null, ['动向', '目标'], '组织名'),
};

export const 档案层顺序: 世界条目层[] = ['地区', '形势', '暗线', '日程', '指标'];
export const 取层 = (名: 世界层名): 世界层定义 => 层表[名];
export const 全部字段 = (l: 世界层定义): 字段定义[] => (l.形态 === '数组' || !l.名称键 ? [...l.字段] : [{ 键: l.名称键, 标签: l.名称键 }, ...l.字段]);
export const 内容字段 = (l: 世界层定义): 字段定义[] => l.字段.filter(f => f.键 !== l.名称键);
export const 内容字段键 = (l: 世界层定义): string[] => 内容字段(l).map(f => f.键);
export const 字段标签 = (f: 字段定义): string => f.标签 ?? f.键;

export interface 表单字段 {
  key: string;
  label: string;
  enum?: readonly string[];
  multiline?: boolean;
}

const 非维护字段 = (fs: readonly 字段定义[]) => fs.filter(f => f.键 !== '更新于' && f.键 !== '创建于');

export const 表单定义 = (l: 世界层定义): 表单字段[] =>
  非维护字段(全部字段(l)).map(f => ({ key: f.键, label: 字段标签(f), enum: f.枚举, multiline: f.多行 }));

function 取原始(f: 字段定义, raw: Record<string, unknown>, alias = true): unknown {
  if (f.键 in raw && raw[f.键] !== undefined) return raw[f.键];
  for (const n of f.旧名 ?? []) if (n in raw && raw[n] !== undefined) return raw[n];
  if (alias) for (const n of f.别名 ?? []) if (n in raw && raw[n] !== undefined) return raw[n];
  return undefined;
}

export function 字段值(f: 字段定义, v: unknown): string {
  if (v != null && typeof v === 'object') throw Error(`「${f.键}」应为文本，不接受对象或数组`);
  if (v === null) return !f.枚举 || f.可选 ? '' : (f.兜底 ?? f.枚举[0]);
  if (!f.枚举) return f.归一化 ? 文本(f.归一化(v)) : 文本(v);
  if (f.可选 && 文本(v) === '') return '';
  const s = 文本(f.归一化 ? f.归一化(v) : 迁移枚举值(v));
  return (f.枚举 as readonly string[]).includes(s) ? s : (f.兜底 ?? f.枚举[0]);
}

export function 规范化条目<T extends object = Record<string, string>>(l: 世界层定义, raw: Record<string, unknown> | undefined): T {
  const src = raw ?? {};
  const out: Record<string, string> = {};
  for (const f of l.字段) {
    const v = 字段值(f, 取原始(f, src));
    if (f.可选 && !v) continue;
    out[f.键] = v;
  }
  return out as unknown as T;
}

export function 沿用条目<T extends Record<string, string> = Record<string, string>>(
  l: 世界层定义, raw: Record<string, unknown>, old: Record<string, unknown> | undefined,
): T {
  const out: Record<string, string> = {};
  for (const f of l.字段) {
    const r = 取原始(f, raw);
    if (r != null && typeof r === 'object') throw Error(`「${f.键}」应为文本，不接受对象或数组`);
    const o = 文本(old?.[f.键]);
    const v = r === null
      ? (!f.枚举 || f.可选 ? '' : 字段值(f, o))
      : 字段值(f, f.占位沿用 && 占位词(r) ? o : 文本(r) || o);
    if (f.可选 && !v) continue;
    out[f.键] = v;
  }
  return out as T;
}

export function 该注入(l: 世界层定义, item: Record<string, any>): boolean {
  const p = l.注入判据;
  return !p || !p.length ? Boolean(item[l.名称键]) : p.some(k => Boolean(item[k]));
}

const JSON字段 = (f: 字段定义) => `"${f.键}":"${f.枚举 ? (f.兜底 ?? f.枚举[0]) : (f.示例值 ?? '...')}"`;
export const 提示词JSON示例 = (l: 世界层定义): string =>
  l.形态 === '数组' ? `"${l.名}":[{${全部字段(l).map(JSON字段).join(',')}}]` : `"${l.名}":{"${l.示例名 ?? l.名称键}":{${内容字段(l).map(JSON字段).join(',')}}}`;

export interface 事件层定义 extends Omit<世界层定义, '名' | '形态'> {
  名: '事件';
  形态: '数组';
}

export const 事件层: 事件层定义 = {
  名: '事件',
  标签: '标题',
  形态: '数组',
  名称键: '标题',
  容量: EVENT_LIMIT,
  字段: [
    { 键: '标题', 别名: ['事件'] },
    { 键: '描述', 多行: true, 缺省: '（无描述）', 别名: ['经过', '详情', '概述'] },
    { 键: '地点', 别名: ['位置'] },
    { 键: '时间', 标签: '时间(最近进展)' },
    { 键: '开始时间', 标签: '开始时间（首次发生，可选）', 示例值: '', 可选: true },
    { 键: '结束时间', 标签: '结束时间（了结时刻，可选）', 示例值: '', 可选: true },
    { 键: '公开时间', 标签: '公开时间（保密转公开时刻，可选）', 示例值: '', 可选: true },
    { 键: '规模', 枚举: EVENT_SCALE, 兜底: '一般' },
    { 键: '传播', 枚举: EVENT_SPREAD, 兜底: '本地', 别名: ['传播范围'] },
    { 键: '渠道', 枚举: EVENT_CHANNEL, 兜底: '风闻', 归一化: 规范化渠道值 },
    { 键: '组织', 示例值: '', 旧名: ['势力'], 别名: ['势力'] },
    { 键: '参与组织', 标签: '参与组织（顿号分隔，可写 组织：角色，可选）', 别名: ['参与方'], 示例值: '', 可选: true },
    { 键: '关联形势', 旧名: ['关联大势'], 别名: ['所属形势', '形势', '关联大势'], 示例值: '', 可选: true },
    { 键: '前因', 标签: '前因（事件 id 顿号分隔，可选）', 示例值: '', 可选: true },
    { 键: '后果', 标签: '后果（衍生事件 id 顿号分隔，可选）', 示例值: '', 可选: true },
    { 键: '源暗线', 标签: '源暗线（暗线标题/标识，可选）', 示例值: '', 可选: true },
    { 键: '可复发', 标签: '可复发（是/否，可选）', 归一化: 归一化可复发, 示例值: '', 可选: true },
    { 键: '阶段', 枚举: EVENT_STAGE, 兜底: '进行中' },
    { 键: '公开性', 枚举: EVENT_SECRECY, 兜底: '公开', 归一化: 归一化公开性, 旧名: ['隐秘'], 别名: ['隐秘', '秘密', '保密'] },
    { 键: '代表人物', 别名: ['人物', '当事人物'], 示例值: '' },
    { 键: '背景', 多行: true, 旧名: ['前情'], 别名: ['前情', '来龙去脉'] },
  ],
  注入列: ['时间', '地点', '描述', '背景', '渠道', '组织', '代表人物'],
};

export type 事件规范化模式 = '快照' | 'AI' | '手改';

export interface 事件规范化选项 {
  世界时间?: string;
}

export function 规范化事件字段(
  源: Record<string, unknown> | null | undefined,
  模式: 事件规范化模式,
  选项: 事件规范化选项 = {},
): Record<string, string> | null {
  const 原 = 源 ?? {};
  const 非快照 = 模式 !== '快照';
  const 条目: Record<string, string> = {};
  for (const 字段 of 事件层.字段) {
    const 原值 = 取原始(字段, 原, 非快照);
    if (原值 != null && typeof 原值 === 'object') throw Error(`事件「${字段.键}」应为文本，不接受对象或数组`);
    let 值 = 文本(原值);
    if (字段.键 === '时间' || 字段.键 === '开始时间' || 字段.键 === '结束时间' || 字段.键 === '公开时间') {
      if (字段.键 === '时间' && !值 && 非快照) 值 = 文本(选项.世界时间);
      值 = 清洗24点(值);
    }
    if (!值 && 非快照 && 字段.缺省) 值 = 字段.缺省;
    // 非枚举字段的归一化（如 可复发）也要走，否则 true 会被原样写成 "true"
    const 终值 = 字段.枚举 ? 字段值(字段, 值) : (字段.归一化 ? 文本(字段.归一化(值)) : 值);
    if (字段.可选 && !终值) continue;
    条目[字段.键] = 终值;
  }
  return 条目.标题 ? 条目 : null;
}

const 事件提示词键序 = [
  'id', '标题', '描述', '背景', '变化', '地点', '时间', '开始时间', '结束时间', '公开时间',
  '规模', '传播', '渠道', '组织', '参与组织', '关联形势', '前因', '后果', '源暗线', '可复发',
  '代表人物', '阶段', '公开性',
];

export function 事件JSON示例(): string {
  const 按名 = new Map(事件层.字段.map(字段 => [字段.键, 字段]));
  return 事件提示词键序
    .map(键 => {
      if (键 === 'id') return '"id":""';
      if (键 === '变化') return '"变化":"..."';
      const 字段 = 按名.get(键);
      if (!字段) throw new Error(`[烟火] 事件提示词键序里有事件层没有的键: ${键}`);
      return JSON字段(字段);
    })
    .join(',');
}
