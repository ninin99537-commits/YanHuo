import { parse as parseJson5 } from 'json5';
import { chatCompletion, type ChatMessage, type ChatOptions } from './api';
import { 去信封 } from '../共用/去信封';
import { 安全键名, 是对象, type WorldData, type WorldFaction } from './schema';
import { 取层, 规范化条目 } from './世界字段表';

export interface 组织整合项 {
  目标名: string;
  来源: string[];
  理由: string;
  合并后: WorldFaction;
}

export interface 组织整合方案 {
  方案: 组织整合项[];
  说明: string;
}

const 文本 = (v: unknown): string => (typeof v === 'number' && !Number.isFinite(v) ? '' : String(v ?? '').trim());
const 拆别名 = (v?: string): string[] =>
  String(v ?? '').split(/[、,，；;\r\n]+/).map(s => s.trim()).filter(s => s.length >= 2);

const 整合系统提示 = `你是虚构世界档案整理助手，负责将同一阵营下被拆得过细的下属机构合并归入顶层组织，为外部独立组织腾出名额。
原则：
1. 只合并「明显属于同一阵营且没有公开权力对抗/独立利益」的下属部门、分堂、科室、分队或重复建档的同义组织。
2. 保留真正独立的外部组织；同一阵营内若有公开对立或独立利益诉求的派系（如互相制衡的两大机构），不要强行合并。
3. 若当前组织划分已很清晰、没有需要合并的条目，直接返回 {"方案":[],"说明":"当前组织划分清晰，无需整合"}。
4. 每组合并必须包含至少 2 个当前已存在的组织名（来源）；目标名优先沿用其中最具代表性的顶层组织名（也可拟更贴切的顶层总名）。
5. 合并后档案需保留各来源的关键信息（目标/动向/现状/实力/背景/所在地区/覆盖范围/外部关系/负责人），并把所有被合并的下属名称和常用简称写入「别名」（顿号分隔，作绿灯触发词）。
6. 严格保护保密性：若来源全部为「保密」，合并后必须为「保密」。
只返回简体中文 JSON 对象，无解释或代码块围栏。格式：
{"方案":[{"目标名":"保留或新总名","来源":["旧组织A","旧组织B"],"理由":"一句话说明为何归并","合并后":{"目标":"...","动向":"...","现状":"","实力":"","背景":"...","所在地区":"","覆盖范围":"...","外部关系":"...","负责人":"","别名":"下属A、下属B、简称","公开性":"公开"}}],"说明":"一句总结"}`;

function 提取JSON对象(raw: string): unknown {
  const cleaned = 去信封(String(raw ?? '')).trim();
  const attempts: string[] = [cleaned];
  const fenced = cleaned.match(/```(?:json|json5)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) attempts.unshift(fenced[1].trim());
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) attempts.push(cleaned.slice(first, last + 1));
  for (const s of attempts) {
    if (!s) continue;
    try {
      const v = parseJson5(s);
      if (是对象(v)) return v;
    } catch { /* try next */ }
  }
  throw Error('AI 返回的整合方案不是有效 JSON 对象，请重试');
}

export function 构建组织整合消息(data: WorldData): ChatMessage[] {
  const orgs = data.组织 ?? {};
  const refs = new Map<string, string[]>();
  for (const ev of [...(data.事件 ?? []), ...(data.已结束 ?? [])]) {
    const k = 文本(ev.组织);
    if (!k) continue;
    const arr = refs.get(k) ?? [];
    if (arr.length < 3) arr.push(ev.标题);
    refs.set(k, arr);
  }
  const summary = {
    世界时间: data.世界?.时间 || '',
    组织总数: Object.keys(orgs).length,
    组织清单: orgs,
    ...(refs.size ? { 事件归属参考: Object.fromEntries(refs) } : {}),
  };
  return [
    { role: 'system', content: 整合系统提示 },
    { role: 'user', content: `请审阅以下组织清单并给出可合并的同阵营下属整合方案：\n${JSON.stringify(summary)}` },
  ];
}

export function 规范化整合方案(raw: unknown, data: WorldData): 组织整合方案 {
  if (!是对象(raw)) throw Error('整合方案顶层必须是对象');
  const orgs = data.组织 ?? {};
  const listRaw = Array.isArray((raw as any).方案) ? (raw as any).方案 : Array.isArray((raw as any).merges) ? (raw as any).merges : [];
  const layer = 取层('组织');
  const used = new Set<string>();
  const targetUsed = new Set<string>();
  const 方案: 组织整合项[] = [];

  for (const item of listRaw) {
    if (!是对象(item)) continue;
    const target = 文本((item as any).目标名 ?? (item as any).target ?? (item as any).名称);
    if (!target || !安全键名(target) || targetUsed.has(target)) continue;
    const srcRaw = Array.isArray((item as any).来源) ? (item as any).来源 : Array.isArray((item as any).sources) ? (item as any).sources : [];
    const srcs: string[] = [];
    for (const s of srcRaw) {
      const name = 文本(s);
      if (name && Object.prototype.hasOwnProperty.call(orgs, name) && !used.has(name) && !srcs.includes(name)) srcs.push(name);
    }
    // 目标名若本就是现存组织但模型漏写进来源，自动纳入来源避免静默覆盖
    if (Object.prototype.hasOwnProperty.call(orgs, target) && !used.has(target) && !srcs.includes(target)) {
      srcs.unshift(target);
    }
    if (srcs.length < 2) continue;

    const mergedRaw = 是对象((item as any).合并后) ? (item as any).合并后 : 是对象((item as any).merged) ? (item as any).merged : {};
    const primaryOld = orgs[target] ?? orgs[srcs[0]];
    const norm = 规范化条目<WorldFaction>(layer, { ...primaryOld, ...mergedRaw });

    // 保底把被合并的下属名与原有别名全部收进目标「别名」，确保绿灯不漏触发
    const aliasPool = new Set<string>([
      ...拆别名(norm.别名),
      ...srcs.filter(n => n !== target),
      ...srcs.flatMap(n => 拆别名(orgs[n]?.别名)),
    ]);
    aliasPool.delete(target);
    const aliasStr = Array.from(aliasPool).join('、');
    if (aliasStr) norm.别名 = aliasStr;
    else delete norm.别名;

    // 全部来源均为保密时强制保密，防止整理过程意外泄露秘密组织
    if (srcs.every(n => orgs[n]?.公开性 === '保密')) norm.公开性 = '保密';

    const reason = 文本((item as any).理由 ?? (item as any).reason) || '同阵营下属机构归并';
    for (const s of srcs) used.add(s);
    targetUsed.add(target);
    方案.push({ 目标名: target, 来源: srcs, 理由: reason, 合并后: norm });
  }

  const 说明 = 文本((raw as any).说明 ?? (raw as any).summary) || (方案.length ? `建议合并 ${方案.length} 组组织` : '当前组织划分清晰，无需整合');
  return { 方案, 说明 };
}

export async function 生成组织整合方案(
  data: WorldData,
  caller: (messages: ChatMessage[], options?: ChatOptions) => Promise<string> = chatCompletion,
  options?: ChatOptions,
): Promise<组织整合方案> {
  if (Object.keys(data.组织 ?? {}).length < 2) throw Error('当前活跃组织不足 2 个，无需整合');
  const rawText = await caller(构建组织整合消息(data), options);
  const parsed = 提取JSON对象(rawText);
  return 规范化整合方案(parsed, data);
}
