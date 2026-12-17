import { klona } from 'klona';
import type { Settings, WorldData, WorldEvent, WorldSeed } from './schema';
import { 调用决策接口, type 决策答案项 } from '../共用/决策接口';
import { 规范化事件字段 } from './世界字段表';

const 置信门槛 = 0.7;
const 默认拦截阈值 = 0.78;

export interface 决策信号判定 { 是: boolean; 概率: number; 置信度: number; }
export interface 前置决策 {
  时间跨度?: { 档: '无' | '短' | '中' | '长'; 置信度: number };
  主角所在?: string;
  公共外溢?: 决策信号判定;
  曝光信号?: 决策信号判定;
  暗线触发?: Array<{ 标题: string; 概率: number; 置信度: number }>;
  补充工作事件: string[];
  提示文本: string;
}
export interface 前置决策参数 {
  正文: string;
  世界时间: string;
  主角所在?: string;
  地区名: readonly string[];
  非工作集事件: readonly WorldEvent[];
  暗线?: readonly WorldSeed[];
}
export interface 合并指示 {
  新事件id: string;
  新事件标题: string;
  目标类型: '事件' | '暗线';
  目标键: string;
  置信度: number;
}
export interface 质检命中 {
  事件id: string;
  事件标题: string;
  概率: number;
  置信度: number;
  命中维度?: 质检维度[];
}
export type 质检维度 = 'scope' | 'leak' | 'grounding';
const 质检维度表: readonly 质检维度[] = ['scope', 'leak', 'grounding'];
const 质检维度名: Record<质检维度, string> = {
  scope: '私事立项/无公共后果',
  leak: '保密泄露',
  grounding: '无依据编造/越界',
};
export interface 后置决策 {
  合并: 合并指示[];
  命中: 质检命中[];
}
export interface 后置决策参数 {
  旧数据: WorldData;
  新数据: WorldData;
  前置?: 前置决策 | null;
  正文: string;
}

const 文本 = (v: unknown): string => String(v ?? '').trim();
const 事件键 = (e: Pick<WorldEvent, 'id' | '标题'> | null | undefined): string => 文本(e?.id || e?.标题);
const 钳制阈值 = (settings: Settings | null | undefined): number => {
  const raw = Number(settings?.决策?.拦截阈值);
  return Number.isFinite(raw) ? Math.max(0.5, Math.min(0.98, raw)) : 默认拦截阈值;
};
const 百分 = (v: number): string => `${Math.round(v * 100)}%`;
const 合法置信度 = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const 取自有 = <T>(m: Readonly<Record<string, T>>, k: string): T | undefined =>
  (Object.prototype.hasOwnProperty.call(m, k) ? m[k] : undefined);

function 解析Noul(ans: 决策答案项 | undefined, 阈值: number): 决策信号判定 | undefined {
  if (!ans || typeof ans !== 'object') return undefined;
  if (typeof ans.noul !== 'number' || !Number.isFinite(ans.noul)) return undefined;
  if (!合法置信度(ans.confidence)) return undefined;
  return {
    是: ans.noul >= 阈值 && ans.confidence >= 置信门槛,
    概率: ans.noul,
    置信度: ans.confidence,
  };
}

const 跨度映射: Readonly<Record<string, '无' | '短' | '中' | '长'>> = {
  none: '无',
  short: '短',
  medium: '中',
  long: '长',
  无: '无',
  短: '短',
  中: '中',
  长: '长',
};

function 格式化事件全貌(e: WorldEvent): string {
  const lastChange = e.演变?.length ? 文本(e.演变[e.演变.length - 1]?.变化) : '';
  return [
    `描述=${e.描述 || '—'}`,
    `阶段=${e.阶段 || '—'}`,
    `公开性=${e.公开性 || '—'}`,
    `规模=${e.规模 || '—'}`,
    `传播=${e.传播 || '—'}`,
    `组织=${e.组织 || '—'}`,
    `地点=${e.地点 || '—'}`,
    `时间=${e.时间 || '—'}`,
    `代表人物=${e.代表人物 || '—'}`,
    `背景=${e.背景 || '—'}`,
    `结束原因=${e.结束原因 || '—'}`,
    `最近变化=${lastChange || '—'}`,
  ].join('；');
}

function 事件内容签名(e: WorldEvent): string {
  let norm: Record<string, string> | null = null;
  try {
    norm = 规范化事件字段(e as unknown as Record<string, unknown>, '快照');
  } catch {
    norm = null;
  }
  const 字段: Record<string, string> = {};
  if (norm) {
    for (const k of Object.keys(norm).sort()) 字段[k] = norm[k];
  }
  const 附加: Record<string, string> = {};
  for (const k of ['结束原因', '等待条件', '下次判定时间'] as const) {
    const v = 文本((e as unknown as Record<string, unknown>)?.[k]);
    if (v) 附加[k] = v;
  }
  const 演变 = Array.isArray(e?.演变)
    ? e.演变
        .filter(s => s && typeof s === 'object')
        .map(s => ({ 时间: 文本(s.时间), 变化: 文本(s.变化) }))
    : [];
  return JSON.stringify({ id: 文本(e?.id), 字段, 附加, 演变 });
}

export function 决策已配置(settings: Settings): boolean {
  const cfg = settings?.决策;
  return Boolean(cfg && cfg.启用 === true && 文本(cfg.地址) && 文本(cfg.模型));
}

export async function 执行前置决策(
  settings: Settings,
  参数: 前置决策参数,
  signal?: AbortSignal,
): Promise<前置决策 | null> {
  if (!决策已配置(settings)) return null;
  const cfg = settings.决策;
  const 开前置信号 = Boolean(cfg.前置信号);
  const 开工作集补充 = Boolean(cfg.工作集补充);
  if (!开前置信号 && !开工作集补充) return null;

  const 非工作集 = Array.isArray(参数?.非工作集事件) ? 参数.非工作集事件 : [];
  if (!开前置信号 && 非工作集.length === 0) return null;

  const 地区列表 = (Array.isArray(参数?.地区名) ? 参数.地区名 : []).map(文本).filter(Boolean);
  const 阈值 = 钳制阈值(settings);
  const 暗线候选 = 开前置信号
    ? (Array.isArray(参数?.暗线) ? 参数.暗线 : [])
      .filter(s => s && (s.成熟度 === '酝酿' || s.成熟度 === '临近') && 文本(s.触发条件))
      .slice(0, 6)
    : [];

  const inputLines = [
    `【世界当前时间】${文本(参数?.世界时间) || '(未知)'}`,
    `【主角所在】${文本(参数?.主角所在) || '(未知)'}`,
    `【档案地区】${地区列表.length > 0 ? 地区列表.join('、') : '(无)'}`,
    `【本轮正文】\n${String(参数?.正文 ?? '')}`,
  ];
  if (非工作集.length > 0) {
    const candLines = 非工作集.map((ev, i) =>
      [`#${i}`, ev.id || '—', ev.标题 || '—', ev.组织 || '—', ev.地点 || '—', ev.阶段 || '—', ev.描述 || '—'].join('｜'),
    );
    inputLines.push(`【未进工作集的活跃事态（候选）】\n${candLines.join('\n')}`);
  }
  if (暗线候选.length > 0) {
    const 线行 = 暗线候选.map((s, i) =>
      [`#${i}`, s.标题 || '—', s.成熟度 || '—', s.指向 || '—', s.线索 || '—', `触发条件=${s.触发条件 || '—'}`].join('｜'),
    );
    inputLines.push(`【活跃暗线触发候选（酝酿/临近且带触发条件）】\n${线行.join('\n')}`);
  }
  const input = inputLines.join('\n');

  const questions: Record<string, any> = {};
  if (开前置信号) {
    questions.time_span = {
      type: 'choice',
      instructions: '判断【本轮正文】隐含或明示的世界时间推进跨度（相比【世界当前时间】或本轮开头）。',
      criteria: {
        none: '几乎没有时间推进，或无法判断任何时间流逝',
        short: '几分钟到约 2 小时以内（同一场景或相邻短时段）',
        medium: '约 2 小时到 3 天以内（跨时段、睡了一觉、次日或隔天）',
        long: '3 天以上（数日、数周、数月或更长时间跳跃）',
      },
    };
    questions.world_spill = {
      type: 'noul',
      instructions: '判断【本轮正文】是否明确叙述了超出主角个人生活、对组织、行业、地区或公共规则产生实际后果的事实。',
      criteria: {
        true_description: '正文明确叙述了超出主角个人生活、对组织、行业、地区或公共规则产生实际后果的事实',
        false_description: '正文仅涉及主角个人日常、私密互动，或仅有未落地的口头打算，未对公共层面造成实际后果',
      },
    };
    questions.exposure_signal = {
      type: 'noul',
      instructions: '判断【本轮正文】是否明确出现保密信息或隐秘行动被走漏、曝光、见报、事败泄露等可公开信号。',
      criteria: {
        true_description: '正文明确出现保密信息被走漏、曝光、见报、公开揭发或事败泄露等可公开信号',
        false_description: '正文未出现保密信息被走漏、曝光、见报或事败泄露的明确信号',
      },
    };
    if (地区列表.length > 0) {
      const criteria: Record<string, string> = {
        p_none: '正文仅为室内房间或未明确指向以下任何宏观地区',
      };
      地区列表.forEach((name, i) => {
        criteria[`p_${i}`] = `地区「${name}」`;
      });
      questions.scene_place = {
        type: 'choice',
        instructions: '判断【本轮正文】当前场景或主角所在最符合以下哪个宏观地区；若仅为室内房间或未明确交待宏观地区则选 p_none。',
        criteria,
      };
    }
  }
  // 单次请求题数预算 15：先给暗线触发题预留额度，再按剩余名额追加 rel_i 题
  const 预留暗线题 = 开前置信号 ? Math.min(暗线候选.length, 6) : 0;
  const 补充名额 = Math.max(0, 15 - Object.keys(questions).length - 预留暗线题);
  if (开工作集补充) {
    非工作集.forEach((ev, i) => {
      if (i >= 补充名额) return;
      questions[`rel_${i}`] = {
        type: 'noul',
        instructions: `判断【本轮正文】是否直接提及、推进或明确延续了【未进工作集的活跃事态（候选）】中的候选事态 #${i}（${ev.标题 || ev.id || `#${i}`}）。`,
        criteria: {
          true_description: `正文直接提及、推进或明确延续了候选事态 #${i}`,
          false_description: `正文未提及候选事态 #${i}，或无直接推进与延续`,
        },
      };
    });
  }
  // 单次请求题数预算 15：暗线触发题排在既有题之后，剩余题额才用
  const 暗线题额 = Math.min(暗线候选.length, Math.max(0, 15 - Object.keys(questions).length));
  暗线候选.slice(0, 暗线题额).forEach((s, i) => {
    questions[`seed_trig_${i}`] = {
      type: 'noul',
      instructions: `判断【本轮正文】是否无意或有意踩中了活跃暗线 #${i}「${s.标题 || s.线索 || '—'}」的导火索/触发条件（指向：${s.指向 || '—'}；触发条件：${s.触发条件 || '—'}）。`,
      criteria: {
        true_description: `正文明确写出或强烈暗示已触发该暗线的触发条件，事态可能因此转入正式事件`,
        false_description: `正文未踩中该暗线的触发条件，或仅泛泛提及无关内容`,
      },
    };
  });

  if (Object.keys(questions).length === 0) return null;

  try {
    const res = await 调用决策接口({ settings, input, questions, signal });
    if (!res || !res.answers || typeof res.answers !== 'object') return null;

    const answers = res.answers;
    let 时间跨度: 前置决策['时间跨度'];
    let 主角所在: string | undefined;
    let 主角所在置信度 = 0;
    let 公共外溢: 决策信号判定 | undefined;
    let 曝光信号: 决策信号判定 | undefined;
    const 暗线触发: NonNullable<前置决策['暗线触发']> = [];

    if (开前置信号) {
      const aSpan = answers.time_span;
      if (aSpan && typeof aSpan === 'object' && typeof aSpan.choice === 'string' && 合法置信度(aSpan.confidence)) {
        const choice = aSpan.choice.trim();
        const tier = 取自有(跨度映射, choice);
        if (tier) 时间跨度 = { 档: tier, 置信度: aSpan.confidence };
      }
      公共外溢 = 解析Noul(answers.world_spill, 阈值);
      曝光信号 = 解析Noul(answers.exposure_signal, 阈值);
      if (地区列表.length > 0) {
        const aPlace = answers.scene_place;
        if (aPlace && typeof aPlace === 'object' && typeof aPlace.choice === 'string' && 合法置信度(aPlace.confidence) && aPlace.confidence >= 置信门槛) {
          const m = /^p_(\d+)$/.exec(aPlace.choice.trim());
          if (m) {
            const idx = Number(m[1]);
            if (idx >= 0 && idx < 地区列表.length) {
              主角所在 = 地区列表[idx];
              主角所在置信度 = aPlace.confidence;
            }
          }
        }
      }
    }

    const 补充工作事件: string[] = [];
    if (开工作集补充 && 非工作集.length > 0) {
      const seen = new Set<string>();
      非工作集.forEach((ev, i) => {
        const hit = 解析Noul(answers[`rel_${i}`], 阈值);
        if (!hit?.是) return;
        const key = 事件键(ev);
        if (key && !seen.has(key)) {
          seen.add(key);
          补充工作事件.push(key);
        }
      });
    }
    暗线候选.slice(0, 暗线题额).forEach((s, i) => {
      const hit = 解析Noul(answers[`seed_trig_${i}`], 阈值);
      if (!hit?.是) return;
      暗线触发.push({ 标题: 文本(s.标题) || 文本(s.线索) || `#${i}`, 概率: hit.概率, 置信度: hit.置信度 });
    });

    const 提示行: string[] = [];
    if (开前置信号) {
      if (公共外溢?.是) 提示行.push(`- 世界公共外溢：是（概率 ${百分(公共外溢.概率)}，置信度 ${百分(公共外溢.置信度)}）`);
      if (曝光信号?.是) 提示行.push(`- 正文曝光信号：是（概率 ${百分(曝光信号.概率)}，置信度 ${百分(曝光信号.置信度)}）`);
      if (时间跨度 && 时间跨度.档 !== '无') {
        提示行.push(`- 正文语义时间跨度：${时间跨度.档}（置信度 ${百分(时间跨度.置信度)}；仅参考，具体日期以脚本时间约束为准）`);
      }
      if (主角所在) 提示行.push(`- 语义指向主角所在：${主角所在}（置信度 ${百分(主角所在置信度)}）`);
    }
    for (const 项 of 暗线触发) {
      提示行.push(`- 暗线触发信号：暗线「${项.标题}」可能已踩中导火索（概率 ${百分(项.概率)}，置信度 ${百分(项.置信度)}）`);
    }

    return {
      ...(时间跨度 ? { 时间跨度 } : {}),
      ...(主角所在 ? { 主角所在 } : {}),
      ...(公共外溢 ? { 公共外溢 } : {}),
      ...(曝光信号 ? { 曝光信号 } : {}),
      补充工作事件,
      ...(暗线触发.length > 0 ? { 暗线触发 } : {}),
      提示文本: 提示行.join('\n'),
    };
  } catch (err) {
    console.warn('[烟火·决策模型] 前置决策调用异常，已降级跳过:', err);
    return null;
  }
}

export async function 执行后置决策(
  settings: Settings,
  参数: 后置决策参数,
  signal?: AbortSignal,
): Promise<后置决策 | null> {
  if (!决策已配置(settings)) return null;
  const cfg = settings.决策;
  const 开语义去重 = Boolean(cfg.语义去重);
  const 开后置质检 = Boolean(cfg.后置质检);
  if (!开语义去重 && !开后置质检) return null;

  const 旧活跃 = Array.isArray(参数?.旧数据?.事件) ? 参数.旧数据.事件 : [];
  const 旧已结束 = Array.isArray(参数?.旧数据?.已结束) ? 参数.旧数据.已结束 : [];
  const 旧暗线 = Array.isArray(参数?.旧数据?.暗线) ? 参数.旧数据.暗线 : [];
  const 新活跃 = Array.isArray(参数?.新数据?.事件) ? 参数.新数据.事件 : [];
  const 新已结束 = Array.isArray(参数?.新数据?.已结束) ? 参数.新数据.已结束 : [];

  const 旧活跃表 = new Map<string, { ev: WorldEvent; sig: string }>();
  for (const e of 旧活跃) { const k = 事件键(e); if (k) 旧活跃表.set(k, { ev: e, sig: 事件内容签名(e) }); }
  const 旧已结束表 = new Map<string, { ev: WorldEvent; sig: string }>();
  for (const e of 旧已结束) { const k = 事件键(e); if (k) 旧已结束表.set(k, { ev: e, sig: 事件内容签名(e) }); }

  type 变化记录 = { 类型: '新增' | '更新' | '了结'; 新: WorldEvent; 旧?: WorldEvent };
  const 新事件: WorldEvent[] = [];
  const 变化项: 变化记录[] = [];

  for (const ev of 新活跃) {
    const k = 事件键(ev);
    if (!旧活跃表.has(k) && !旧已结束表.has(k)) {
      新事件.push(ev);
      变化项.push({ 类型: '新增', 新: ev });
    } else if (旧活跃表.has(k)) {
      const oldEntry = 旧活跃表.get(k)!;
      if (oldEntry.sig !== 事件内容签名(ev)) {
        变化项.push({ 类型: '更新', 新: ev, 旧: oldEntry.ev });
      }
    }
  }
  for (const ev of 新已结束) {
    const k = 事件键(ev);
    if (!旧已结束表.has(k)) {
      变化项.push({ 类型: '了结', 新: ev, 旧: 旧活跃表.get(k)?.ev });
    } else {
      const oldEntry = 旧已结束表.get(k)!;
      if (oldEntry.sig !== 事件内容签名(ev)) {
        变化项.push({ 类型: '了结', 新: ev, 旧: oldEntry.ev });
      }
    }
  }

  const 可去重 = 开语义去重 && 新事件.length > 0 && (旧活跃.length > 0 || 旧暗线.length > 0);
  const 可质检 = 开后置质检 && 变化项.length > 0;
  if (!可去重 && !可质检) return null;

  const 阈值 = 钳制阈值(settings);
  const inputLines: string[] = [`【本轮正文】\n${String(参数?.正文 ?? '')}`];
  const preHint = 文本(参数?.前置?.提示文本);
  if (preHint) inputLines.push(`【前置语义信号】\n${preHint}`);

  if (变化项.length > 0) {
    const changeLines = 变化项.map((item, j) => {
      const base = `#${j}｜${item.类型}｜${item.新.id || '—'}｜${item.新.标题 || '—'}｜变更后：${格式化事件全貌(item.新)}`;
      return item.旧 ? `${base}｜变更前：${格式化事件全貌(item.旧)}` : base;
    });
    inputLines.push(`【本轮变化项】\n${changeLines.join('\n')}`);
  }

  if (可去重) {
    const oldEvLines = 旧活跃.map((e, j) => [`e_${j}`, e.标题 || '—', e.组织 || '—', e.地点 || '—', e.阶段 || '—', e.描述 || '—'].join('｜'));
    inputLines.push(`【现有活跃事态候选】\n${oldEvLines.length > 0 ? oldEvLines.join('\n') : '(无)'}`);
    const oldSeedLines = 旧暗线.map((s, k) => [`s_${k}`, s.标题 || '—', s.线索 || '—', s.指向 || '—', s.成熟度 || '—'].join('｜'));
    inputLines.push(`【现有活跃暗线候选】\n${oldSeedLines.length > 0 ? oldSeedLines.join('\n') : '(无)'}`);
  }
  const input = inputLines.join('\n\n');

  const 合并题: Record<string, any> = {};
  if (可去重) {
    const baseCriteria: Record<string, string> = {
      none: '与下列旧事件/暗线都不是同一件事或延续',
    };
    旧活跃.forEach((e, j) => {
      baseCriteria[`e_${j}`] = `见【现有活跃事态候选】e_${j}：${e.标题 || '—'}`;
    });
    旧暗线.forEach((s, k) => {
      baseCriteria[`s_${k}`] = `见【现有活跃暗线候选】s_${k}：${s.标题 || '—'}`;
    });
    新事件.forEach((ev, i) => {
      合并题[`merge_${i}`] = {
        type: 'choice',
        instructions: `判断新事件「${ev.标题}」（id=${ev.id || '无'}）是否是下列某条现有活跃事态的同一件事/延续，或是某条现有活跃暗线的兑现；都不是则选 none。`,
        criteria: baseCriteria,
      };
    });
  }

  const 每题上限 = 15;
  const 维度阈值: Record<质检维度, number> = {
    scope: 阈值,
    leak: 阈值,
    // grounding 放宽（更难命中），避免误杀合理的世界自转推演
    grounding: Math.min(0.98, 阈值 + 0.05),
  };
  const 造维度题 = (item: (typeof 变化项)[number], j: number, 维度: 质检维度): Record<string, any> => {
    const 头 = `审查【本轮变化项】#${j}（${item.类型}｜${item.新.标题 || '—'}）`;
    if (维度 === 'scope') {
      return {
        type: 'noul',
        instructions: `${头}：是否命中——把主角个人日常/私人行为/室内在场戏立项为公共事件，或该变化没有改变任何组织/地区/公共处境（无任何公共后果）？`,
        criteria: {
          true_description: '属于主角私事立项，或该变化对组织/地区/公共处境没有任何实际后果',
          false_description: '属于有实际公共后果的世界自转，不是主角私事立项',
        },
      };
    }
    if (维度 === 'leak') {
      return {
        type: 'noul',
        instructions: `${头}：是否命中——把保密事件或保密组织的保密内容写进了公开字段（公开性/公开描述/公开摘要等），造成泄露？`,
        criteria: {
          true_description: '把本应保密的动向/内容写进了会公开或可被公众看到的信息里',
          false_description: '未把保密内容写进公开字段，或该信息本就已公开',
        },
      };
    }
    return {
      type: 'noul',
      instructions: `${头}：是否命中——写入正文与旧档案都无依据的公共事实/人物/组织/数字，或无依据推进阶段、结束或补结束原因？合理推断或旧档已有依据则判否。`,
      criteria: {
        true_description: '存在明显无依据的编造，或无依据地推进阶段/结案/补结束原因',
        false_description: '属于合理推演或旧档、正文已有依据，未命中问题',
      },
    };
  };
  const 造粗筛题 = (item: (typeof 变化项)[number], j: number): Record<string, any> => ({
    type: 'noul',
    instructions: `审查【本轮变化项】#${j}（${item.类型}｜${item.新.标题 || '—'}），判断是否存在越界问题：①把主角个人日常/私人行为/室内在场戏立项为公共事件或无任何公共后果；②把保密事件/保密组织内容写进公开字段；③无依据编造公共事实/人物/组织/数字，或无依据推进阶段/结束。合理推断或旧档已有依据则判否。`,
    criteria: {
      true_description: '存在上述任一越界、无依据编造、保密泄露或主角私事立项问题',
      false_description: '属于合理推演或旧档已有依据，未命中上述问题',
    },
  });

  const 合并: 合并指示[] = [];
  const 命中: 质检命中[] = [];
  const 合并题数 = 可去重 ? 新事件.length : 0;
  const 可单轮拆维 = 可质检 && 合并题数 + 变化项.length * 3 <= 每题上限;
  if (Object.keys(合并题).length === 0 && !可质检) return null;

  const 问 = async (questions: Record<string, any>) => {
    if (Object.keys(questions).length === 0) return null;
    const res = await 调用决策接口({ settings, input, questions, signal });
    if (!res || !res.answers || typeof res.answers !== 'object') return null;
    return res;
  };
  const 解析合并 = (answers: Record<string, any>) => {
    if (!可去重) return;
    新事件.forEach((ev, i) => {
      const ans = answers[`merge_${i}`];
      if (!ans || typeof ans !== 'object' || typeof ans.choice !== 'string') return;
      if (!合法置信度(ans.confidence) || ans.confidence < 置信门槛) return;
      const choice = ans.choice.trim();
      const em = /^e_(\d+)$/.exec(choice);
      if (em) {
        const idx = Number(em[1]);
        const target = 旧活跃[idx];
        const key = target ? 事件键(target) : '';
        if (key) {
          合并.push({
            新事件id: ev.id || '',
            新事件标题: ev.标题,
            目标类型: '事件',
            目标键: key,
            置信度: ans.confidence,
          });
        }
        return;
      }
      const sm = /^s_(\d+)$/.exec(choice);
      if (sm) {
        const idx = Number(sm[1]);
        const seed = 旧暗线[idx];
        const key = seed ? 文本(seed.标题) : '';
        if (key) {
          合并.push({
            新事件id: ev.id || '',
            新事件标题: ev.标题,
            目标类型: '暗线',
            目标键: key,
            置信度: ans.confidence,
          });
        }
      }
    });
  };
  const 发合并题 = async (): Promise<boolean> => {
    const 键们 = Object.keys(合并题);
    if (键们.length === 0) return true;
    for (let 起 = 0; 起 < 键们.length; 起 += 每题上限) {
      const 块题: Record<string, any> = {};
      键们.slice(起, 起 + 每题上限).forEach(k => { 块题[k] = 合并题[k]; });
      const res = await 问(块题);
      if (!res) return false;
      解析合并(res.answers);
    }
    return true;
  };
  const 收集维度 = (item: (typeof 变化项)[number], j: number, answers: Record<string, any>) => {
    const 命中维度: 质检维度[] = [];
    let 最强: 决策信号判定 | undefined;
    质检维度表.forEach(维度 => {
      const hit = 解析Noul(answers[`${维度}_${j}`], 维度阈值[维度]);
      if (!hit?.是) return;
      命中维度.push(维度);
      if (!最强 || hit.概率 > 最强.概率) 最强 = hit;
    });
    if (命中维度.length === 0 || !最强) return;
    命中.push({
      事件id: item.新.id || '',
      事件标题: item.新.标题,
      概率: 最强.概率,
      置信度: 最强.置信度,
      命中维度,
    });
  };

  try {
    if (可单轮拆维) {
      const 题集: Record<string, any> = { ...合并题 };
      变化项.forEach((item, j) => {
        质检维度表.forEach(维度 => { 题集[`${维度}_${j}`] = 造维度题(item, j, 维度); });
      });
      const res = await 问(题集);
      if (!res) return null;
      解析合并(res.answers);
      变化项.forEach((item, j) => 收集维度(item, j, res.answers));
      return { 合并, 命中 };
    }
    if (!可质检) {
      if (!(await 发合并题())) return null;
      return { 合并, 命中 };
    }

    // 题数超出单请求预算：先只发合并题（可去重时），再粗筛，命中项才做维度定位
    if (可去重 && Object.keys(合并题).length > 0) {
      if (!(await 发合并题())) return null;
    }
    const 粗筛命中索引: number[] = [];
    for (let 起 = 0; 起 < 变化项.length; 起 += 每题上限) {
      const 块 = 变化项.slice(起, 起 + 每题上限);
      const 题集: Record<string, any> = {};
      块.forEach((item, k) => { 题集[`bad_${起 + k}`] = 造粗筛题(item, 起 + k); });
      const res = await 问(题集);
      if (!res) continue;
      块.forEach((_, k) => {
        const hit = 解析Noul(res.answers[`bad_${起 + k}`], 阈值);
        if (hit?.是) 粗筛命中索引.push(起 + k);
      });
    }
    for (let 起 = 0; 起 < 粗筛命中索引.length; 起 += 5) {
      const 索引块 = 粗筛命中索引.slice(起, 起 + 5);
      const 题集: Record<string, any> = {};
      索引块.forEach(j => {
        质检维度表.forEach(维度 => { 题集[`${维度}_${j}`] = 造维度题(变化项[j], j, 维度); });
      });
      const res = await 问(题集);
      if (!res) continue;
      索引块.forEach(j => 收集维度(变化项[j], j, res.answers));
    }
    return { 合并, 命中 };
  } catch (err) {
    console.warn('[烟火·决策模型] 后置决策调用异常，已降级跳过:', err);
    return null;
  }
}

const 合并覆盖字段 = [
  '描述', '地点', '时间', '结束时间', '规模', '传播', '渠道', '组织', '参与组织',
  '关联形势', '前因', '后果', '源暗线', '可复发', '阶段', '公开性', '代表人物',
  '背景', '结束原因', '等待条件', '下次判定时间',
] as const;
const 阶段顺序: Readonly<Record<string, number>> = { 酝酿: 0, 进行中: 1, 收尾: 2, 已结束: 3 };
const 传播顺序: Readonly<Record<string, number>> = { 本地: 0, 区域: 1, 全域: 2 };

function 合并新旧事件(当前旧: WorldEvent, 新条: WorldEvent): WorldEvent {
  const 演变 = klona(Array.isArray(当前旧.演变) ? 当前旧.演变 : []);
  for (const step of Array.isArray(新条.演变) ? 新条.演变 : []) {
    if (!step || typeof step !== 'object') continue;
    const dup = 演变.some(s => s.时间 === step.时间 && s.变化 === step.变化);
    if (!dup) 演变.push(klona(step));
  }
  const out: Record<string, any> = { ...klona(当前旧), id: 当前旧.id, 标题: 当前旧.标题, 演变 };
  delete out.判定;
  const startTime = 文本(当前旧.开始时间) || 文本(新条.开始时间);
  if (startTime) out.开始时间 = startTime;
  const pubTime = 文本(当前旧.公开时间) || 文本(新条.公开时间);
  if (pubTime) out.公开时间 = pubTime;
  const srcNew = 新条 as Record<string, any>;
  for (const field of 合并覆盖字段) {
    const nv = srcNew[field];
    if (typeof nv !== 'string' || !nv.trim()) continue;
    // 合并是语义去重兜底，不能让“重复新事件”的默认值把旧事态往回拨或把保密意外翻公开
    if (field === '阶段' && (取自有(阶段顺序, nv) ?? -1) < (取自有(阶段顺序, 文本(当前旧.阶段)) ?? 0)) continue;
    if (field === '公开性' && 当前旧.公开性 === '保密' && nv === '公开' && !文本(srcNew.公开时间)) continue;
    if (field === '规模' && 当前旧.规模 === '重大' && nv === '一般') continue;
    if (field === '传播' && (取自有(传播顺序, nv) ?? -1) < (取自有(传播顺序, 文本(当前旧.传播)) ?? -1)) continue;
    out[field] = nv;
  }
  if (out.阶段 === '已结束') {
    if (!文本(out.结束时间)) {
      const endTime = 文本(新条.结束时间) || 文本(新条.时间) || 文本(当前旧.结束时间) || 文本(当前旧.时间);
      if (endTime) out.结束时间 = endTime;
    }
    if (!文本(out.结束原因)) {
      const endReason = 文本(新条.结束原因) || 文本(当前旧.结束原因);
      if (endReason) out.结束原因 = endReason;
    }
  }
  return out as WorldEvent;
}

export function 应用后置决策(
  旧数据: WorldData,
  新数据: WorldData,
  结果: 后置决策 | null,
  处置: '仅告警' | '回退命中',
): { 数据: WorldData; 备注: string[]; 修改: boolean } {
  if (
    !结果
    || typeof 结果 !== 'object'
    || (!(Array.isArray(结果.合并) && 结果.合并.length) && !(Array.isArray(结果.命中) && 结果.命中.length))
  ) {
    return { 数据: 新数据, 备注: [], 修改: false };
  }
  const 数据 = klona(新数据);
  const 备注: string[] = [];
  let 修改 = false;

  const 事件们: WorldEvent[] = Array.isArray(数据.事件) ? 数据.事件 : [];
  const 已结束们: WorldEvent[] = Array.isArray(数据.已结束) ? 数据.已结束 : [];
  const 暗线们: WorldData['暗线'] = Array.isArray(数据.暗线) ? 数据.暗线 : [];
  const 已失效暗线们: NonNullable<WorldData['已失效暗线']> = Array.isArray(数据.已失效暗线) ? 数据.已失效暗线 : [];

  const 旧活跃 = Array.isArray(旧数据?.事件) ? 旧数据.事件 : [];
  const 旧已结束 = Array.isArray(旧数据?.已结束) ? 旧数据.已结束 : [];
  // 引用完整性：新事件 id → 合并到的旧事件 id；被回退命中拦截且无旧版的新事件 id 直接丢弃
  const 合并映射 = new Map<string, string>();
  const 删除id = new Set<string>();

  // 先处理质检命中（仅告警先记备注；回退命中先还原/拦截，避免被合并吞掉或误将命中新条并入旧事件）
  const 已处理命中 = new Set<string>();
  for (const h of Array.isArray(结果.命中) ? 结果.命中 : []) {
    if (!h || typeof h !== 'object') continue;
    const hid = 文本(h.事件id);
    const h标题 = 文本(h.事件标题);
    const 命中键 = hid || h标题;
    if (!命中键 || 已处理命中.has(命中键)) continue;
    const 匹配 = (e: WorldEvent) => (hid && e.id === hid) || (h标题 && e.标题 === h标题);
    const 当前 = 事件们.find(匹配) ?? 已结束们.find(匹配);
    if (!当前) continue;
    const curKey = 事件键(当前);
    if (curKey && 已处理命中.has(curKey)) continue;
    已处理命中.add(命中键);
    if (curKey) 已处理命中.add(curKey);

    const 标题 = 当前.标题 || h标题 || hid;
    const 概率串 = typeof h.概率 === 'number' && Number.isFinite(h.概率) ? 百分(h.概率) : '—';
    const 置信串 = 合法置信度(h.置信度) ? 百分(h.置信度) : '—';
    const 维度串 = Array.isArray(h.命中维度) && h.命中维度.length > 0
      ? `，维度：${h.命中维度.map(d => 质检维度名[d] ?? d).join('+')}`
      : '';
    备注.push(`语义质检疑似命中「${标题}」（概率${概率串}，置信度${置信串}${维度串}）`);

    if (处置 === '回退命中') {
      const 旧版 = [...旧活跃, ...旧已结束].find(e => (curKey && 事件键(e) === curKey) || 匹配(e));
      const 移除当前 = (e: WorldEvent) => e === 当前 || (curKey !== '' && 事件键(e) === curKey);
      const 删后事件 = 事件们.filter(e => !移除当前(e));
      const 删后已结束 = 已结束们.filter(e => !移除当前(e));
      if (旧版) {
        const 还原 = klona(旧版);
        const 旧键 = 事件键(还原);
        if (还原.阶段 === '已结束') {
          if (!删后已结束.some(e => 事件键(e) === 旧键)) 删后已结束.push(还原);
        } else {
          if (!删后事件.some(e => 事件键(e) === 旧键)) 删后事件.push(还原);
        }
        备注.push(`语义质检回退事件「${标题}」`);
      } else {
        if (curKey) 删除id.add(curKey);
        备注.push(`语义质检拦截新事件「${标题}」`);
      }
      事件们.splice(0, 事件们.length, ...删后事件);
      已结束们.splice(0, 已结束们.length, ...删后已结束);
      修改 = true;
    }
  }

  const 已处理合并 = new Set<string>();
  for (const m of Array.isArray(结果.合并) ? 结果.合并 : []) {
    if (!m || typeof m !== 'object') continue;
    const 新id = 文本(m.新事件id);
    const 新标题 = 文本(m.新事件标题);
    const 目标键 = 文本(m.目标键);
    if (!目标键 || (!新id && !新标题)) continue;
    const 合并键 = `${新id || 新标题}\0${String(m.目标类型 ?? '')}\0${目标键}`;
    if (已处理合并.has(合并键)) continue;
    已处理合并.add(合并键);

    if (m.目标类型 === '事件') {
      const 找新 = (list: WorldEvent[]) =>
        list.find(e => (新id && e.id === 新id) || (!新id && 新标题 && e.标题 === 新标题));
      const 新条 = 找新(事件们) ?? 找新(已结束们);
      if (!新条) continue;

      const 旧源 = [...旧活跃, ...旧已结束].find(e => 事件键(e) === 目标键)
        ?? [...旧活跃, ...旧已结束].find(e => 文本(e.标题) === 目标键);
      const 旧键 = 旧源 ? 事件键(旧源) : 目标键;
      const 找旧 = (list: WorldEvent[]) =>
        list.find(e => e !== 新条 && (事件键(e) === 旧键 || 文本(e.标题) === 目标键));
      const 当前旧 = 找旧(事件们) ?? 找旧(已结束们);
      if (!当前旧) {
        备注.push(`语义去重跳过：找不到旧事件「${旧源?.标题 || 目标键}」`);
        continue;
      }

      const 合体 = 合并新旧事件(当前旧, 新条);
      const 新键 = 事件键(新条);
      const 实旧键 = 事件键(当前旧);
      const 合并到 = 文本(旧源?.id) || 文本(旧源?.标题) || 实旧键;
      if (新键 && 合并到) 合并映射.set(新键, 合并到);
      const 移除旧新 = (e: WorldEvent) =>
        e === 当前旧 || e === 新条 || (实旧键 !== '' && 事件键(e) === 实旧键) || (新键 !== '' && 事件键(e) === 新键);
      const 删后事件 = 事件们.filter(e => !移除旧新(e));
      const 删后已结束 = 已结束们.filter(e => !移除旧新(e));
      if (合体.阶段 === '已结束') {
        删后已结束.push(合体);
      } else {
        删后事件.push(合体);
      }
      事件们.splice(0, 事件们.length, ...删后事件);
      已结束们.splice(0, 已结束们.length, ...删后已结束);
      修改 = true;
      备注.push(`语义去重：新事件「${新条.标题}」并入旧事件「${当前旧.标题}」`);
      if (合体.阶段 === '已结束' && !文本(合体.结束原因)) {
        备注.push(`语义去重合并后的已结束事件「${合体.标题}」仍缺少结束原因`);
      }
    } else if (m.目标类型 === '暗线') {
      const 新条 = 事件们.find(e => (新id && e.id === 新id) || (新标题 && e.标题 === 新标题));
      if (!新条) continue;
      let 改动暗线 = false;
      if (!文本(新条.源暗线)) {
        新条.源暗线 = 目标键;
        改动暗线 = true;
      }
      const seedIdx = 暗线们.findIndex(s => 文本(s.标题) === 目标键);
      if (seedIdx >= 0) {
        const [种子] = 暗线们.splice(seedIdx, 1);
        if (!已失效暗线们.some(s => 文本(s.标题) === 文本(种子.标题))) {
          已失效暗线们.push({
            ...种子,
            成熟度: '已发生',
            结束原因: 文本(种子.结束原因) || `语义判定已兑现为事件「${新条.标题}」`,
          });
        }
        改动暗线 = true;
        备注.push(`语义去重：新事件「${新条.标题}」关联暗线「${目标键}」并归档为已发生`);
      } else if (改动暗线) {
        备注.push(`语义去重：新事件「${新条.标题}」关联源暗线「${目标键}」`);
      }
      if (改动暗线) 修改 = true;
    }
  }

  // 合并/回退后重写引用：前因/后果（事件与已结束事件）、关联事件（暗线含已失效暗线）；
  // 不碰 源暗线（标题不是 id）、关联形势（名称）与自由文本
  if (合并映射.size > 0 || 删除id.size > 0) {
    const 重写引用 = (原: string): string | null => {
      const tokens = 原.split(/[、,，;；\s]+/).filter(Boolean);
      if (tokens.length === 0) return null;
      let 有变 = false;
      const 见过 = new Set<string>();
      const 结果: string[] = [];
      for (const t of tokens) {
        let n = t;
        if (合并映射.has(t)) n = 合并映射.get(t)!;
        else if (删除id.has(t)) { 有变 = true; continue; }
        if (n !== t) 有变 = true;
        if (见过.has(n)) { 有变 = true; continue; }
        见过.add(n);
        结果.push(n);
      }
      return 有变 ? 结果.join('、') : null;
    };
    let 引用清理数 = 0;
    const 清引用字段 = (obj: any, 键: '前因' | '后果' | '关联事件'): void => {
      if (!obj || typeof obj !== 'object') return;
      const 原 = obj[键];
      if (typeof 原 !== 'string' || !原) return;
      const 新 = 重写引用(原);
      if (新 === null) return;
      obj[键] = 新;
      引用清理数++;
    };
    for (const e of 事件们) { 清引用字段(e, '前因'); 清引用字段(e, '后果'); }
    for (const e of 已结束们) { 清引用字段(e, '前因'); 清引用字段(e, '后果'); }
    for (const s of 暗线们) 清引用字段(s, '关联事件');
    for (const s of 已失效暗线们) 清引用字段(s, '关联事件');
    if (引用清理数 > 0) {
      修改 = true;
      备注.push(`引用清理：重写/清理了 ${引用清理数} 处事件引用`);
    }
  }

  if (修改) {
    数据.事件 = 事件们;
    数据.已结束 = 已结束们;
    数据.暗线 = 暗线们;
    数据.已失效暗线 = 已失效暗线们;
  }
  return { 数据, 备注, 修改 };
}
