import { z } from 'zod';
import { 提示条模式列表, 提示条模式默认 } from '../共用/提示条';
import _ from 'lodash';

const 空串转未定义 = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const 限整 = (def: number, min: number, max?: number) =>
  z.preprocess(
    空串转未定义,
    z.coerce.number().default(def).transform(v => {
      const n = Math.round(v);
      return max === undefined ? Math.max(min, n) : Math.max(min, Math.min(max, n));
    }),
  );
const 选整 = (min: number, max: number) =>
  z.preprocess(空串转未定义, z.coerce.number().int().min(min).max(max).optional());
const bool = (d: boolean) => z.boolean().default(d);
const str = (d = '') => z.string().default(d);

export const ApiConfigSchema = z.object({
  地址: str(),
  密钥: str(),
  模型: str(),
  模型列表: z.array(z.string()).default([]),
  直连: bool(true),
  流式: bool(false),
  温度: z.preprocess(空串转未定义, z.coerce.number().default(0.8).transform(v => _.clamp(v, 0, 2))),
  最大token: 限整(8192, 1, 131072),
}).prefault({});
export type ApiConfig = z.infer<typeof ApiConfigSchema>;

export const SettingsSchema = z.object({
  启用运转: bool(true),
  接口: ApiConfigSchema,
  接口预设: z.record(z.string(), ApiConfigSchema).default({}),
  决策: z.object({
    启用: bool(false),
    地址: str('https://generativelanguage.googleapis.com/v1beta/decisions'),
    密钥: str(),
    模型: str('gemini-decision-1'),
    超时秒数: 限整(15, 3, 60),
    前置信号: bool(true),
    工作集补充: bool(true),
    语义去重: bool(true),
    后置质检: bool(true),
    质检处置: z.enum(['仅告警', '回退命中']).default('仅告警'),
    拦截阈值: z.preprocess(
      空串转未定义,
      z.coerce.number().default(0.78).transform(v => Math.max(0.5, Math.min(0.98, Number.isFinite(v) ? v : 0.78))),
    ),
  }).prefault({}),
  运转: z.object({
    自动更新: bool(true),
    慢一步: bool(false),
    同日节流: bool(false),
    更新频率: 限整(1, 1),
    自动推进最短字数: 限整(200, 0, 5000),
    快照保留份数: 限整(10, 1, 100),
    读取最近回复数: 限整(3, 1, 20),
    注入世界书条目: bool(true),
    拆分绿灯条目: bool(true),
    世界书写入目标: z.enum(['角色卡主世界书', '聊天世界书']).default('聊天世界书'),
    注入保密事件: bool(false),
    传播时滞: bool(true),
    到期掷骰: bool(true),
    联动彼方: bool(true),
    世界形势: bool(true),
    世界日程: bool(true),
    世界指标: bool(true),
    世界密度: z.enum(['稀疏', '正常', '密集']).default('正常'),
    每轮新增上限: 选整(0, 30),
    大跳新增上限: 选整(0, 30),
    重点跟进数: 选整(1, 30),
    公开摘要条数: 选整(0, 30),
    摘要目标字符: 选整(500, 200000),
    读取世界书: bool(true),
    首次建档补扫绿灯: bool(true),
    读取全局世界书: bool(false),
    世界书排除: z.array(z.string()).default([]),
    预填充: bool(false),
    重试次数: 限整(2, 0, 10),
    提示条模式: z.enum(提示条模式列表).default(提示条模式默认),
    自定义提示词: str(),
  }).prefault({}),
  标签: z.object({
    模式: z.enum(['排除', '只读']).default('排除'),
    列表: z.array(z.string()).default(['aftertalk']),
  }).prefault({}),
}).prefault({});
export type Settings = z.infer<typeof SettingsSchema>;

export type 事件规模 = '一般' | '重大';
export type 事件传播 = '本地' | '区域' | '全域';
export type 事件阶段 = '酝酿' | '进行中' | '收尾' | '已结束';
export type 事件公开性 = '公开' | '保密';
export type 事件渠道 = '公告' | '业内' | '风闻';
export type 暗线成熟度 = '酝酿' | '临近' | '已发生' | '已失效';
export type 指标趋势 = '上升' | '下降' | '平稳';
export type 传讯速度 = '未选' | '古代' | '近代' | '现代';
export type 世界历法 = '公历' | '年号' | '自定义';
export const 传讯速度表: readonly 传讯速度[] = ['未选', '古代', '近代', '现代'];
export const 世界历法表: readonly 世界历法[] = ['公历', '年号', '自定义'];
export const 是传讯速度 = (v: unknown): v is 传讯速度 => typeof v === 'string' && (传讯速度表 as readonly string[]).includes(v);
export const 是世界历法 = (v: unknown): v is 世界历法 => typeof v === 'string' && (世界历法表 as readonly string[]).includes(v);

export interface EventEvolution { 时间: string; 变化: string; 世界日?: number; }
export type 判定结果 = '推进' | '僵持' | '受挫';
export const 判定结果表: readonly 判定结果[] = ['推进', '僵持', '受挫'];
export interface 到期判定 { 到期: string; 结果: 判定结果; }

export interface WorldEvent {
  id: string; 标题: string; 描述: string; 地点: string; 时间: string;
  /** @deprecated */ 开始时间?: string; /** @deprecated */ 结束时间?: string; 公开时间?: string;
  规模: 事件规模; 传播: 事件传播; 渠道: 事件渠道; 组织: string;
  /** @deprecated */ 参与组织?: string;
  关联形势?: string; 阶段: 事件阶段; 公开性: 事件公开性;
  /** @deprecated */ 前因?: string; /** @deprecated */ 后果?: string; /** @deprecated */ 可复发?: string; /** @deprecated */ 源暗线?: string;
  代表人物: string; 背景: string; 外在征兆?: string; 关键词?: string; 演变: EventEvolution[];
  结束原因?: string; 等待条件?: string; 下次判定时间?: string; 判定?: 到期判定;
  世界日?: number; 判定世界日?: number;
}

export interface WorldFaction {
  目标: string; 动向: string; 背景: string; 覆盖范围: string; 外部关系: string; 负责人: string;
  现状?: string; 实力?: string; /** @deprecated */ 关系?: string; 所在地区?: string;
  别名?: string; 公开性?: 事件公开性; 更新于?: string;
}

export interface WorldArchivedFaction extends WorldFaction {
  名称: string; 状态?: '已解体' | '已淡出'; 解体时间?: string; 结束原因?: string;
}

export interface WorldRegion {
  概况: string; 局势: string; 主事方: string; 外部关系: string;
  /** @deprecated */ 上级地区?: string; 邻近地区?: string; 别名?: string; 更新于?: string;
}

export interface WorldTrend { 概况: string; 进展: string; 走向: string; 背景: string; 公开性?: 事件公开性; 更新于?: string; }
export interface WorldArchivedTrend extends WorldTrend { 名称: string; 平息时间?: string; 结束原因?: string; }
export interface WorldSeed {
  标题: string; 线索: string; 指向: string; 成熟度: 暗线成熟度; 触发条件?: string; 结束原因?: string;
  /** @deprecated */ 关联组织?: string; /** @deprecated */ 关联地区?: string; /** @deprecated */ 关联事件?: string; /** @deprecated */ 创建于?: string; 更新于?: string;
}
export interface WorldOccasion { 名称: string; 周期: string; 时间: string; 概况: string; 范围?: string; /** @deprecated */ 后果?: string; 更新于?: string; 目标世界日?: number; }
export interface WorldMetric { 值: string; 趋势: 指标趋势; 说明: string; 范围?: string; /** @deprecated */ 数值?: string; /** @deprecated */ 单位?: string; /** @deprecated */ 基线?: string; /** @deprecated */ 历史?: string; 更新于?: string; }
export interface WorldInfo { 时间: string; 氛围: string; 主角所在?: string; 历法?: 世界历法; 纪元?: string; 天时?: string; 世界日?: number; }
export interface WorldStats { 推进次数: number; 最后推进: number; 上次重大事件时间?: string; 上次新增时间?: string; }

export interface WorldData {
  版本: number;
  世界: WorldInfo;
  地区: Record<string, WorldRegion>;
  形势: Record<string, WorldTrend>;
  暗线: WorldSeed[];
  日程: WorldOccasion[];
  指标: Record<string, WorldMetric>;
  事件: WorldEvent[];
  已结束: WorldEvent[];
  组织: Record<string, WorldFaction>;
  小结: string;
  统计: WorldStats;
  锚点楼层: number;
  处理到楼层: number;
  清空层: number;
  清空截止?: number | null;
  传讯速度?: 传讯速度;
  修订?: number;
  世代?: number;
  处理签名?: string;
  上次注入?: string[];
  关注?: string[];
  已失效暗线?: WorldSeed[];
  已过期日程?: WorldOccasion[];
  已解体组织?: WorldArchivedFaction[];
  已平息形势?: WorldArchivedTrend[];
  维护备注?: string[];
  写入来源?: string;
}

export const EVENT_SCALE: 事件规模[] = ['一般', '重大'];
export const EVENT_SPREAD: 事件传播[] = ['本地', '区域', '全域'];
export const EVENT_STAGE: 事件阶段[] = ['酝酿', '进行中', '收尾', '已结束'];
export const EVENT_SECRECY: 事件公开性[] = ['公开', '保密'];
export const EVENT_CHANNEL: 事件渠道[] = ['公告', '业内', '风闻'];
export const SEED_MATURITY: 暗线成熟度[] = ['酝酿', '临近', '已发生', '已失效'];
export const METRIC_TREND: 指标趋势[] = ['上升', '下降', '平稳'];

const 业内词 = /业内|行业|行内|商界|官场|内部|密报|密谋|封锁|暗报|政事堂|衙门|公署|卷宗/;
const 公告词 = /告示|榜文|布告|公告|官宣|邸报|官报|通报|公文|报道|新闻|快讯|通告|诏书|敕令|官榜|公示|热搜|媒体/;

export function 规范化渠道值(值: unknown): 事件渠道 {
  const s = String(值 ?? '').trim();
  if (s === '公告' || s === '业内' || s === '风闻') return s;
  if (!s) return '风闻';
  return 业内词.test(s) ? '业内' : 公告词.test(s) ? '公告' : '风闻';
}

export const 旧枚举值: Readonly<Record<string, string>> = {
  要事: '一般', 大事: '重大', 本埠: '本地', 天下: '全域', 进行: '进行中',
  尾声: '收尾', 隐秘: '保密', 将熟: '临近', 已爆发: '已发生', 已消亡: '已失效',
};

export const 旧层名: Readonly<Record<string, string>> = {
  地域: '地区', 大势: '形势', 伏笔: '暗线', 节令: '日程', 势力: '组织',
  已了结: '已结束', 已失效伏笔: '已失效暗线', 已过期节令: '已过期日程',
  已了结引用: '已结束引用', 已失效伏笔引用: '已失效暗线引用', 已过期节令引用: '已过期日程引用',
};

export const 旧字段名: Readonly<Record<string, string>> = {
  前情: '背景', 埋设: '线索', 当权者: '主事方', 对外关系: '外部关系',
  头面人物: '负责人', 势力范围: '覆盖范围', 势力: '组织', 隐秘: '公开性', 关联大势: '关联形势',
};

function 搬键(obj: Record<string, unknown>, map: Readonly<Record<string, string>>): void {
  const orig = new Set(Object.keys(obj));
  const res: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const nk = map[k] ?? k;
    if ((nk !== k && orig.has(nk)) || nk in res) continue;
    res[nk] = v;
  }
  for (const k of Object.keys(obj)) delete obj[k];
  Object.assign(obj, res);
}

export function 迁移条目键<T>(条目: T): T {
  if (!条目 || typeof 条目 !== 'object' || Array.isArray(条目)) return 条目;
  const out = { ...(条目 as Record<string, unknown>) };
  搬键(out, 旧字段名);
  return out as T;
}

export function 迁移旧键名<T>(载荷: T): T {
  if (!载荷 || typeof 载荷 !== 'object' || Array.isArray(载荷)) return 载荷;
  const out = { ...(载荷 as Record<string, any>) };
  搬键(out, 旧层名);
  for (const l of ['地区', '形势', '组织', '指标']) {
    const m = out[l];
    if (m && typeof m === 'object' && !Array.isArray(m)) out[l] = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, 迁移条目键(v)]));
  }
  for (const l of ['暗线', '日程', '事件', '已结束', '已失效暗线', '已过期日程']) {
    if (Array.isArray(out[l])) out[l] = out[l].map(迁移条目键);
  }
  return out as T;
}

export function 迁移枚举值<T>(值: T): T | string {
  if (typeof 值 !== 'string') return 值;
  const s = 值.trim();
  return Object.prototype.hasOwnProperty.call(旧枚举值, s) ? 旧枚举值[s] : 值;
}

export const 是对象 = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export const 安全键名 = (k: unknown): k is string => typeof k === 'string' && k.trim().length > 0 && k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
