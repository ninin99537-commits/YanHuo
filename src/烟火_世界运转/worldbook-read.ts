/**
 * 收集当前聊天激活的世界书条目内容, **直接使用酒馆主 AI 的激活机制**(EjsTemplate 环境里的
 * getWorldInfoActivatedData, 与主 AI 完全一致: 蓝灯常驻、绿灯关键词匹配、概率等)——
 * 主 AI 读到什么, 世界引擎就读到什么; 主 AI 匹配不到的条目, 世界引擎也读不到。
 *
 * 默认只读角色卡绑定世界书(主 + 附加)与聊天世界书; 全局世界书由设置开关控制(默认关)。
 * 烟火自己与彼方/剧情导演等插件写入的常驻条目均自动排除（避免自我反馈与重复注入；烟火联动彼方走 彼方联动.ts 的公域切片通道）。
 *
 * 条目内容本身的求值(ACU 模板 <if>、EJS、酒馆宏、助手变量宏、其余语法清理)不在这里 ——
 * 那约 400 行与彼方同源, 已收进 共用/条目求值.ts, 这里只剩**读哪几本世界书、排除谁**这份策略,
 * 以及两份现行实现不一致的那点措辞与"空表头算不算命中"(见 烟火求值环境)。
 *
 * 2026-11-01 (审查 P0 · 来源清楚的完整条目读取):
 *   新增 `getActiveWorldbookBundle()`: 除了拼好的文本, 还交代**每一条从哪来**(书名 + 世界书内 uid +
 *   AM 激活关键词 + 完整正文), 并把"设定(facts)"与"记忆(memory)"分开, 附带 warnings 与"独立重扫"
 *   的诚实标注。旧的 `getActiveWorldbookText()` 保留为**包装接口**(同样的条目、同样的顺序、同样的连接),
 *   供还没迁移的调用方继续用。
 *
 * 三条硬约束(写在这里, 免得后人又去"补全"):
 *   ① 这是**独立重扫**, 不是主 AI 那一次请求的最终激活集合 —— 所以 `sameRequest` 恒为 false,
 *      `mode` 恒为 '独立重扫'。第三方记忆插件把 AM 尾缀加在最终请求里、却没落回聊天正文时,
 *      这里重扫的文本里就没有那批关键词: 那就**如实报缺失**, 不假装"与主请求同批"。
 *   ② `options.expectedAM` 只用来**核对**: 主 AI 这一轮选中的 AM 若没被重扫激活, 记进 warnings 与
 *      `缺失AM`。**不**因此去扫全部旧记忆补数、**不**按标题数字猜映射、**不**为凑 20/40 条硬塞。
 *   ③ 每条正文都是**完整原文**(零截断): 这一层不许出现 slice/省略号/字数上限。
 */

import { useHost } from './host';
import {
    取EJS模板环境,
    组装求值上下文,
    收集表格名,
    求值条目文本,
    条目求值失败,
    type 求值环境,
} from '../共用/条目求值';
// 排除名单的判定与日志措辞: 与彼方/剧情导演同一份(共用/世界书排除.ts)
import { 命中排除, 条目标签, 排除说明, 是别的插件条目 } from '../共用/世界书排除';

/** 自动排除的烟火自身世界书条目特征(名字/内容开头)；其它插件常驻条目由 是别的插件条目(entry, '烟火') 统一排除 */
const SELF_EXCLUDE_MARKS = [
    '【烟火】世界动向',
    '[烟火 · 世界动向]',
    '【烟火】组织·',
    '【烟火】地区·',
    '【烟火】事态·',
    '【烟火】往事·',
    '[烟火 · 组织档案]',
    '[烟火 · 地区档案]',
    '[烟火 · 公开事态]',
    '[烟火 · 往事结局]',
];

/** 宽泛的 ACU 前缀排除词：用户通常用于屏蔽 ACU 表格/指令条，不应借此误杀带 AM 关键词的剧情记忆条 */
const 宽泛ACU前缀式 = /^taverndb[-_\s]?acu$/i;

/** 识别宇宙编号（如 Earth-199999 / Earth-616 / Earth-1610 / MCU / Ultimate），归一化为标准标签 */
function 归一宇宙标(raw: string): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const earth = /earth[-\s_]*(\d{3,6})/i.exec(s);
  if (earth) return `earth-${earth[1]}`;
  if (/\bmcu\b|电影宇宙|199999/i.test(s)) return 'earth-199999';
  if (/\b616\b|主漫画/i.test(s)) return 'earth-616';
  if (/\bultimate\b|终极宇宙|\b1610\b/i.test(s)) return 'earth-1610';
  return null;
}

/** 从扫描正文或变量表中提取明确声明的「当前宇宙」标识（无明确声明返回 null，绝不猜测） */
export function 提取当前宇宙(scanText: string, extraVars?: unknown): string | null {
  if (extraVars && typeof extraVars === 'object') {
    const 队列: unknown[] = [extraVars];
    const 已访 = new Set<unknown>();
    while (队列.length > 0) {
      const 节点 = 队列.shift();
      if (!节点 || typeof 节点 !== 'object' || 已访.has(节点)) continue;
      已访.add(节点);
      for (const [k, v] of Object.entries(节点 as Record<string, unknown>)) {
        if (k === '当前宇宙' && typeof v === 'string') {
          const 标 = 归一宇宙标(v);
          if (标) return 标;
        }
        else if (v && typeof v === 'object') {
          队列.push(v);
        }
      }
    }
  }
  const m = /当前宇宙[：:\s]+([^\n\r,，;；]+)/.exec(String(scanText ?? ''));
  return m ? 归一宇宙标(m[1]) : null;
}

/**
 * 判断一条世界书条目是否属于「错位宇宙分册」：
 * 仅当当前宇宙已明确识别，且条目名/备注/首行标签显式带有「·Earth-XXX」等其它宇宙后缀时返回 true。
 * 通用总览/速查条（不带单一宇宙后缀）与同宇宙分册一律放行。
 */
export function 是错位宇宙条目(entry: any, 当前宇宙: string | null): boolean {
  if (!当前宇宙 || !entry) return false;
  const 标题 = String(entry.comment ?? entry.name ?? '').trim();
  const 首行 = String(entry.content ?? '').trim().split(/\r?\n/, 1)[0] ?? '';
  const 探针 = `${标题}\n${首行}`;
  const 命中 = /[·・/](Earth-\d{3,6}|Ultimate|MCU)\b/i.exec(探针);
  if (!命中) return false;
  const 条目宇宙 = 归一宇宙标(命中[1]);
  return !!条目宇宙 && 条目宇宙 !== 当前宇宙;
}

/** 世界书设定总字符数告警阈值：超过时在诊断备注提醒排查无关绿灯误触 */
const 世界书体量告警字符 = 30000;

/** AM 编码的合法形态: AM + 4 位以上数字(与 剧情导演/记忆检索 同一套契约) */
const AM正则 = /AM\d{4,}/gi;

/** 模板环境初始化瞬态失败时的默认退避等待序列（毫秒）：首次 + 3 次重试，共 4 次尝试 */
const 默认模板重试等待毫秒 = [500, 1000, 1500] as const;

function 抛出取消错误(): never {
    const error = Error('本轮已取消，中止世界书读取');
    error.name = '失效推进';
    throw error;
}

async function 等或取消(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted)
        抛出取消错误();
    if (!(ms > 0))
        return;
    await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            const error = Error('本轮已取消，中止世界书读取');
            error.name = '失效推进';
            reject(error);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
    if (signal?.aborted)
        抛出取消错误();
}

/** 关键词命中（内置激活兜底用）：正则 key 直接 test；字符串 key 按大小写不敏感包含匹配 */
function 关键词命中(text: string, key: unknown): boolean {
    if (key instanceof RegExp) {
        try {
            return key.test(text);
        }
        catch {
            return false;
        }
    }
    const 词 = String(key ?? '').trim();
    if (!词)
        return false;
    return text.toLowerCase().includes(词.toLowerCase());
}

/** 提取条目的全部绿灯关键词（兼容 getWorldbook 的 strategy.keys 与激活数据的 key） */
function 提取关键词列表(entry: any): unknown[] {
    const out: unknown[] = [];
    const 追加 = (value: unknown) => {
        if (value === undefined || value === null)
            return;
        if (Array.isArray(value)) {
            for (const item of value)
                追加(item);
        }
        else {
            out.push(value);
        }
    };
    追加(entry?.strategy?.keys);
    追加(entry?.key);
    return out;
}

/**
 * 内置激活（兜底）：EjsTemplate 未就绪或缺少 getWorldInfoActivatedData 时使用。
 * 收录蓝灯常驻 + 绿灯关键词命中条目，跳过禁用/空内容/向量化条目；
 * 条目求值仍沿用后续严格管线（含 <% %> 且无模板环境时跳过整条，避免泄露未求值模板）。
 */
async function 内置激活(name: string, scanText: string, 全书缓存: Map<string, any[] | null>): Promise<any[]> {
    let entries: any[] | null;
    if (全书缓存.has(name)) {
        entries = 全书缓存.get(name) ?? null;
    }
    else {
        entries = (await useHost().worldbook.entries(name)) || [];
        全书缓存.set(name, entries);
    }
    if (!entries)
        return [];
    return entries.filter((entry) => {
        if (!entry || entry.disable === true || entry.enabled === false || !entry.content)
            return false;
        const 类型 = entry.strategy?.type;
        if (类型 === 'vectorized')
            return false;
        if (类型 === 'constant' || entry.constant === true)
            return true;
        return 提取关键词列表(entry).some(key => 关键词命中(scanText, key));
    });
}

/** 共用求值器要的平台能力与文案: 能力全部从 host 接缝接上(那个 module 自己不碰平台) */
function 烟火求值环境(选项: { 严格模式: boolean; 禁用缓存: boolean; 记初始化失败?: (原因: string) => void }): 求值环境 {
    return {
        文案: {
            名字: '烟火',
            缺表: (缺失, 可用) => `[烟火] 世界书 <if cell:> 引用的表未找到: ${缺失}(可用表: ${可用 || '(无)'})`,
            查值失败: (原因, 表名, 行名, 列名, 表头) => `[烟火] <if cell:> 查值失败(${原因}): ${表名}/${行名}/${列名}\n  该表实际表头: ${表头}`,
            环境初始化失败: error => {
                const 原因 = error instanceof Error ? error.message : String(error);
                选项.记初始化失败?.(原因);
                return `[烟火] EJS 模板环境初始化失败: ${原因}`;
            },
        },
        取ACU表格: () => useHost().acu.tables(),
        准备EJS模板环境: () => useHost().ejs.prepareContext(),
        求值EJS: (text, env) => useHost().ejs.evaluate(text, env),
        EJS语法错误: text => useHost().ejs.syntaxError(text),
        展开酒馆宏: text => useHost().macros.expand(text),
        取助手变量: option => useHost().vars.get(option),
        // 与彼方统一：空表头列不参与模糊匹配，防止 `<if cell:...>` 误命中空表头第 0 列
        空表头也算命中: false,
        // 2026-11-01: 严格(失败关闭)与不跨轮复用缓存。包装接口显式传 false, 行为与以前一致。
        严格模式: 选项.严格模式,
        禁用缓存: 选项.禁用缓存,
    };
}

export interface WorldbookReadOptions {
    excludeNames?: string[];
    includeGlobal?: boolean;
    /**
     * 主 AI **这一轮**实际选中的 AM(完整回溯引用)。只用于核对: 独立重扫没读到就显式报缺失。
     * 不猜映射、不补扫旧记忆、不硬凑条数。
     */
    expectedAM?: string[];
    /**
     * 烟火已建档的世界实体词串（地区/组织/负责人/形势/暗线/活跃事件名），用于反哺绿灯设定扫描：
     * 即使主角长期停留在某一隅、正文未提及远方或高层势力，烟火仍能点亮这些既有实体的世界书设定条目。
     * 严格边界：仅吸收非 AM 的「设定」条目，绝不触发或混入「记忆」条目，不影响 expectedAM 核对。
     */
    extraFactsScanText?: string;
    /** 严格(失败关闭): 条件不可判定/缺表/EJS 不可用或失败 → 跳过整条并记原因。默认 **true**。 */
    严格?: boolean;
    /** 不复用也不写入上轮的 ACU/EJS 缓存。默认 **true**(烟火每轮重新读)。 */
    禁用缓存?: boolean;
    /** 取消信号：用户中断/切聊天/删楼时立刻打断模板环境重试等待 */
    signal?: AbortSignal;
    /** 模板环境瞬态不可用时的重试退避等待序列（毫秒）；默认 `[500, 1000, 1500]` */
    模板重试等待毫秒?: readonly number[];
}

/** 一条被读到的世界书条目: 来源与正文都完整, 便于回溯源 */
export interface 世界书条目来源 {
    /** 条目所在世界书(角色卡主/附加/聊天/全局之一) */
    书名: string;
    /** 世界书**内部**的 uid(WorldbookEntry 的 uid 不跨书唯一); 激活数据没带又无法唯一确认时为 null */
    uid: number | null;
    /**
     * 该条目命中的 AM 激活关键词(只认 `key` / `strategy.keys` 这两个**激活关键词**位置)。
     * 正文里写没写 AM 不参与判断 —— 否则"正文提了一句 AM"就会把真设定误降级成记忆。
     */
    AM关键词: string[];
    /** 有 AM 激活关键词 = 记忆(memory); 没有 = 设定(facts) */
    分类: '设定' | '记忆';
    /** 条目显示名(comment 优先, 退回 key / name), 只用于日志与诊断 */
    条目名: string;
    /** 求值后的**完整**正文, 一个字不砍 */
    text: string;
}

/** 一次世界书读取的结果: 分开的设定/记忆 + 逐条来源 + 诊断 */
export interface 世界书包 {
    /** 设定类条目(无 AM 关键词)拼成的文本, 空行连接; 与旧接口同样的顺序 */
    facts: string;
    /** 记忆类条目(有 AM 激活关键词)拼成的文本, 空行连接 */
    memory: string;
    /** 逐条来源(完整正文 + 书名 + uid + AM), 顺序 = 激活顺序 */
    entries: 世界书条目来源[];
    /** 本轮所有值得记的诊断(缺表、跳过整条的原因、缺失的 AM、重复来源…) */
    warnings: string[];
    /** 恒为 '独立重扫': 这是烟火自己按本轮扫描文本重算的激活, 不是主 AI 那一次请求的激活集合 */
    mode: '独立重扫';
    /** 恒为 false —— 不宣称与主请求同批(未验证第三方记忆插件的末段时点时, 只能诚实降级) */
    sameRequest: false;
    /** expectedAM 里本轮没读到的引用(显式缺失) */
    缺失AM: string[];
    /** 本轮参与扫描的世界书(主 → 附加 → 聊天 → 可选全局, 已去重) */
    扫描书: string[];
}

/** 空结果(没绑世界书 / 模板环境不可用时用) */
function 空包(warnings: string[], 扫描书: string[] = []): 世界书包 {
    return {
        facts: '',
        memory: '',
        entries: [],
        warnings,
        mode: '独立重扫',
        sameRequest: false,
        缺失AM: [],
        扫描书,
    };
}

/** 归一化一个 AM 引用: 去空白 + 大写(AM0001 与 am0001 视为同一引用; 不做位数补齐, 免得猜编码) */
function 归一AM(raw: unknown): string {
    return String(raw ?? '').trim().toUpperCase();
}

/** 从条目的**激活关键词**里取 AM(`key` 是激活数据的绿灯关键词, `strategy.keys` 是 getWorldbook 的形状) */
function 取AM关键词(entry: any): string[] {
    const out: string[] = [];
    const 收集 = (value: any, 深度 = 0) => {
        if (深度 > 3 || value === undefined || value === null)
            return;
        if (Array.isArray(value)) {
            for (const item of value)
                收集(item, 深度 + 1);
            return;
        }
        if (typeof value !== 'string')
            return; // 关键词也可能是正则, 取不出字面 AM, 跳过(不猜)
        for (const hit of value.match(AM正则) ?? []) {
            const ref = 归一AM(hit);
            if (ref && !out.includes(ref))
                out.push(ref);
        }
    };
    收集(entry?.key);
    收集(entry?.strategy?.keys);
    return out;
}

/** 本轮要扫的世界书: 角色主 + 附加 + 群聊成员世界书 + 聊天 + (可选)全局, 按名字去重 */
function 收集书名(includeGlobal: boolean): string[] {
    const names: string[] = [];
    const push = (name: unknown) => {
        const 文本 = String(name ?? '').trim();
        if (文本 && !names.includes(文本))
            names.push(文本);
    };
    try {
        const 绑定 = useHost().worldbook.boundNames();
        push(绑定?.primary);
        for (const name of 绑定?.additional ?? [])
            push(name);
    }
    catch {
        // 未打开角色卡时忽略
    }
    try {
        for (const 成员 of useHost().worldbook.groupMemberNames?.() ?? []) {
            const 成员绑定 = useHost().worldbook.boundNamesOf?.(成员);
            push(成员绑定?.primary);
            for (const name of 成员绑定?.additional ?? [])
                push(name);
        }
    }
    catch {
        // 单聊或群成员不可读时忽略
    }
    try {
        push(useHost().worldbook.chatName());
    }
    catch {
        // 无聊天世界书时忽略
    }
    if (includeGlobal) {
        try {
            for (const name of useHost().worldbook.globalNames())
                push(name);
        }
        catch {
            // 忽略
        }
    }
    return names;
}

/**
 * 取条目的 uid。激活数据一般自带 uid(世界书内部编号), 没带时**只在严格模式**下回查一次该书全部条目
 * (`worldbook.entries`, 声明过的 host 能力)按内容(+标题)唯一匹配; 匹配不唯一就记 null 并说明,
 * **不猜**。宽松模式(旧包装)不做这次回查 —— 保证旧路径的读取次数与日志一个字节都不变。
 */
async function 取uid(
    书名: string,
    entry: any,
    严格: boolean,
    warnings: string[],
    全书缓存: Map<string, any[] | null>,
): Promise<number | null> {
    if (typeof entry?.uid === 'number' && Number.isFinite(entry.uid))
        return entry.uid;
    if (!严格)
        return null;
    let 全部: any[] | null;
    if (全书缓存.has(书名))
        全部 = 全书缓存.get(书名) ?? null;
    else {
        try {
            全部 = (await useHost().worldbook.entries(书名)) ?? [];
        }
        catch (error) {
            全部 = null;
            warnings.push(`无法确认 uid: 读不到「${书名}」的全部条目(${error instanceof Error ? error.message : String(error)})`);
        }
        全书缓存.set(书名, 全部);
    }
    if (!全部)
        return null;
    const 内容 = String(entry?.content ?? '');
    const 标题 = String(entry?.comment ?? entry?.name ?? '').trim();
    const 按内容 = 全部.filter(item => String(item?.content ?? '') === 内容);
    const 按标题 = 标题 ? 按内容.filter(item => [item?.name, item?.comment].some(value => String(value ?? '').trim() === 标题)) : [];
    const 候选 = 按标题.length > 0 ? 按标题 : 按内容;
    if (候选.length === 1 && typeof 候选[0]?.uid === 'number')
        return 候选[0].uid;
    warnings.push(`无法确认 uid: 「${书名}」里按内容+标题匹配到 ${候选.length} 条条目(激活数据没有 uid) → uid 记为 null, 不使用猜测值`);
    return null;
}

/**
 * 读一轮世界书, 返回**来源清楚**的完整条目包。
 *
 * 与旧接口的关系: `getActiveWorldbookText` 就是拿这个包里的 entries 按顺序拼起来。
 * 默认严格 + 不用缓存(烟火 reader 的用法); 想复现旧行为就显式传 `严格: false, 禁用缓存: false`。
 */
export async function getActiveWorldbookBundle(scanText: string, options: WorldbookReadOptions = {}): Promise<世界书包> {
    const 严格 = options.严格 !== false;
    const 禁用缓存 = options.禁用缓存 !== false;
    let 最后错误原因 = '';
    const 环境 = 烟火求值环境({
        严格模式: 严格,
        禁用缓存,
        记初始化失败: 原因 => {
            最后错误原因 = 原因;
        },
    });
    const warnings: string[] = [];
    const entries: 世界书条目来源[] = [];
    // 排除名单: 标题/备注里含这些字就排除(不分大小写, 判定与彼方/导演共用 共用/世界书排除.ts);
    // 名字在激活数据里可能不可靠(可能只在 comment), 故内容开头(如 "[烟火 · 世界动向]")也参与匹配
    const excludes = [...(options.excludeNames ?? []), ...SELF_EXCLUDE_MARKS].map(s => String(s).trim()).filter(Boolean);
    // 带 AM 关键词的记忆条不因宽泛的 "TavernDB-ACU" 前缀被一刀切误杀（若用户显式写了具体 AM 码或其它精确词仍照常排除）
    const amExcludes = excludes.filter(w => !宽泛ACU前缀式.test(w));
    const isExcluded = (entry: any) => Boolean(entry && (
        entry.extra?.yanhuo === true        // 烟火自己写的那条（上一轮的推演结果，不能当设定读回来）
        || 是别的插件条目(entry, '烟火')      // 彼方/导演的常驻条目同理（2026-11-23，三家共用一张身份表）
        || 命中排除(entry, 取AM关键词(entry).length > 0 ? amExcludes : excludes)));
    let 角色变量: unknown = null;
    try { 角色变量 = useHost().vars.get({ type: 'character' }); } catch { /* 忽略 */ }
    const 当前宇宙 = 提取当前宇宙(scanText, 角色变量);
    const 错位宇宙挡掉: string[] = [];
    /** 被排除名单挡掉的条目(静默排除是排查黑洞: 挡没挡住要能看见) */
    const 排除挡掉: string[] = [];
    /** 被用户主动排除的条目里带的 AM 编码: 不再逐条报“缺失”, 末尾合并提示一行 */
    const 被排除AM = new Set<string>();
    const names = 收集书名(!!options.includeGlobal);
    if (names.length === 0) return 空包(warnings);
    // EJS 模板环境提供 getWorldInfoActivatedData(主 AI 的世界书激活逻辑), 同时复用于 EJS 渲染;
    // 首轮自动推进时外部插件可能尚未完成初始化，做短退避重试（可被 signal 立即打断）。
    const 等待序列 = options.模板重试等待毫秒 ?? 默认模板重试等待毫秒;
    let env: any = null;
    for (let attempt = 0; attempt <= 等待序列.length; attempt++) {
        if (options.signal?.aborted)
            抛出取消错误();
        env = await 取EJS模板环境(环境);
        if (env && typeof env.getWorldInfoActivatedData === 'function') {
            if (attempt > 0)
                console.info(`[烟火] 模板环境在第 ${attempt} 次重试后就绪`);
            break;
        }
        if (env && !最后错误原因)
            最后错误原因 = 'EjsTemplate 缺少 getWorldInfoActivatedData（插件版本过旧或未完成初始化）';
        if (attempt < 等待序列.length)
            await 等或取消(等待序列[attempt], options.signal);
    }
    const 主AI可用 = Boolean(env && typeof env.getWorldInfoActivatedData === 'function');
    const 激活环境 = 主AI可用 ? env : null;
    if (!主AI可用) {
        const 原因补充 = 最后错误原因 ? `（原因: ${最后错误原因}）` : '';
        console.warn(`[烟火] 模板环境不可用${原因补充}，已改用内置激活兜底（蓝灯常驻 + 绿灯关键词）`);
        warnings.push(`模板环境不可用${原因补充}：已改用内置激活兜底（蓝灯常驻 + 绿灯关键词，含 EJS 模板的条目在严格模式下将跳过）`);
    }
    // 1. 收集各世界书的激活条目(优先用酒馆主 AI 激活机制，不可用时退回内置激活兜底)
    const 扫描书: string[] = [];
    const 激活: { 书名: string; entry: any; 仅设定?: boolean }[] = [];
    const 全书缓存 = new Map<string, any[] | null>();
    // 过滤掉正文中已出现的实体词：全部已覆盖时跳过第二次整本世界书激活（省 ~150ms 主线程阻塞）
    const 扫描正文小写 = String(scanText ?? '').toLowerCase();
    const 实体扫描文本 = String(options.extraFactsScanText ?? '')
        .split(/\s+/)
        .map(w => w.trim())
        .filter(w => w.length >= 2 && !扫描正文小写.includes(w.toLowerCase()))
        .join(' ');
    for (const name of names) {
        if (扫描书.includes(name))
            continue;
        扫描书.push(name);
        let activated: any[];
        try {
            activated = 主AI可用
                ? ((await env.getWorldInfoActivatedData(name, scanText)) || [])
                : await 内置激活(name, scanText, 全书缓存);
        }
        catch (error) {
            warnings.push(`「${name}」的激活查询失败(${error instanceof Error ? error.message : String(error)}): 这本世界书本轮没有参与`);
            continue;
        }
        for (const entry of activated) {
            if (!entry || entry.disable || entry.enabled === false || !entry.content)
                continue;
            if (isExcluded(entry)) {
                排除挡掉.push(条目标签(entry));
                for (const ref of 取AM关键词(entry))
                    被排除AM.add(ref);
                continue;
            }
            if (是错位宇宙条目(entry, 当前宇宙)) {
                错位宇宙挡掉.push(条目标签(entry));
                continue;
            }
            激活.push({ 书名: name, entry });
        }
        // 世界实体反哺绿灯设定：只吸收非 AM 记忆的纯设定条目，且失败不阻断本轮
        if (实体扫描文本) {
            try {
                const extraActivated = 主AI可用
                    ? ((await env.getWorldInfoActivatedData(name, 实体扫描文本)) || [])
                    : await 内置激活(name, 实体扫描文本, 全书缓存);
                for (const entry of extraActivated) {
                    if (!entry || entry.disable || entry.enabled === false || !entry.content)
                        continue;
                    if (取AM关键词(entry).length > 0)
                        continue;
                    if (isExcluded(entry))
                        continue;
                    if (是错位宇宙条目(entry, 当前宇宙)) {
                        错位宇宙挡掉.push(条目标签(entry));
                        continue;
                    }
                    激活.push({ 书名: name, entry, 仅设定: true });
                }
            }
            catch {
                // 实体补充扫描失败时静默退回正文扫描结果
            }
        }
    }
    if (排除挡掉.length > 0)
        console.info(`[烟火] ${排除说明(排除挡掉)}`);
    // 2. 去重: 同一本书 + 同一 uid + 同一片 AM + 同一份原文 = 同一条(同一个条目被重复返回/重复绑定)。
    //    **同内容不同 AM 不合并** —— 那是两条不同的记忆(AM 才是引用), 合并就等于凭正文猜引用。
    const 去重后: { 书名: string; entry: any; AM: string[] }[] = [];
    const 已见 = new Set<string>();
    for (const item of 激活) {
        const AM = 取AM关键词(item.entry);
        const uid = typeof item.entry?.uid === 'number' ? String(item.entry.uid) : '-';
        const 键 = [item.书名, uid, [...AM].sort().join(','), String(item.entry?.content ?? '')].join('\u0000');
        if (已见.has(键)) {
            if (!item.仅设定)
                warnings.push(`重复来源已合并:「${item.书名}」里的同一条目(uid ${uid === '-' ? '未确认' : uid})被重复返回`);
            continue;
        }
        已见.add(键);
        去重后.push({ ...item, AM });
    }
    // 3. 只查 <if> 用到的表(严格模式也认 `<if cell="表/行/列 …">` 那种写法)
    const ctx = await 组装求值上下文(scanText, 收集表格名(去重后.map(item => String(item.entry.content)), 严格), 环境);
    // 4. 逐条求值并记录来源(顺带提示哪些条目引用了不存在的表)
    const loggedMissingTables = new Set<string>();
    const 跳过AM = new Set<string>();
    for (const { 书名, entry, AM } of 去重后) {
        const label = typeof entry.comment === 'string' && entry.comment
            ? entry.comment
            : typeof entry.name === 'string' && entry.name
                ? entry.name
                : entry.key
                    ? (Array.isArray(entry.key) ? entry.key.join('、') : entry.key)
                    : Array.isArray(entry.strategy?.keys) && entry.strategy.keys.length > 0
                        ? entry.strategy.keys.map((k: unknown) => String(k)).join('、')
                        : '(未命名条目)';
        for (const table of 收集表格名([entry.content], 严格)) {
            if (!ctx.sheets.some(s => s.name === table) && !loggedMissingTables.has(table)) {
                loggedMissingTables.add(table);
                console.warn(`[烟火] 世界书条目「${label}」引用了不存在的表: ${table}, 请在世界书里改成正确的表名`);
                warnings.push(`「${书名}」的条目「${label}」引用了 ACU 里不存在的表: ${table}`);
            }
        }
        const uid = await 取uid(书名, entry, 严格, warnings, 全书缓存);
        const needsEjs = String(entry.content).includes('<%');
        try {
            const text = await 求值条目文本(entry.content, ctx, needsEjs ? 激活环境 : null, label);
            if (!text.trim())
                continue; // 求值后为空(条件不命中/只有空白): 与现行一致, 不占位
            entries.push({
                书名,
                uid,
                AM关键词: AM,
                分类: AM.length > 0 ? '记忆' : '设定',
                条目名: label,
                text,
            });
        }
        catch (error) {
            // 严格模式下这里才会发生(条件不可判定/EJS 不可用或失败/残留模板块):
            // **整条都不注入**(两个分支都不要), 并把原文整篇写进诊断 —— 只删模板代码留下正文,
            // 正是把条件藏住的内容当公开设定。
            const 原因 = error instanceof 条目求值失败
                ? error.message
                : `求值异常: ${error instanceof Error ? error.message : String(error)}`;
            for (const ref of AM)
                跳过AM.add(ref);
            warnings.push(
                `条目「${label}」(书名「${书名}」/ uid ${uid ?? '未确认'}) 求值失败, 已跳过整条(不注入任何分支): ${原因}\n原文(完整, 未裁切): ${entry.content}`,
            );
        }
    }
    // 5. 核对 expectedAM: 只报告, 不补扫、不猜、不凑数
    const 已覆盖 = new Set<string>();
    for (const entry of entries) {
        if (entry.分类 !== '记忆')
            continue;
        for (const ref of entry.AM关键词)
            已覆盖.add(ref);
    }
    const 缺失AM: string[] = [];
    const 排除跳过AM: string[] = [];
    for (const raw of options.expectedAM ?? []) {
        const ref = 归一AM(raw);
        if (!ref || 已覆盖.has(ref) || 缺失AM.includes(ref) || 排除跳过AM.includes(ref))
            continue;
        if (被排除AM.has(ref)) {
            排除跳过AM.push(ref);
            continue;
        }
        缺失AM.push(ref);
        if (跳过AM.has(ref)) {
            warnings.push(`${ref}: 本轮重扫**激活到了**含该 AM 的条目, 但整条求值失败被跳过 —— 这条记忆本轮没有内容(不是没激活)`);
            continue;
        }
        warnings.push(`${ref}: 本轮独立重扫没有读到(扫描文本没有激活含该 AM 的条目)。不补扫旧记忆、不猜映射、不硬凑条数 —— 这条记忆本轮缺失`);
    }
    if (排除跳过AM.length > 0) {
        const 示例 = 排除跳过AM.slice(0, 5).join('、');
        warnings.push(`已按世界书排除名单跳过 ${排除跳过AM.length} 条 AM 记忆(${示例}${排除跳过AM.length > 5 ? '…' : ''})，不计为异常缺失`);
    }
    if (错位宇宙挡掉.length > 0) {
        const 唯一 = [...new Set(错位宇宙挡掉)];
        const 示例 = 唯一.slice(0, 5).join('、');
        warnings.push(`已按当前宇宙（${当前宇宙}）过滤 ${唯一.length} 条错位宇宙分册（${示例}${唯一.length > 5 ? '…' : ''}）`);
    }
    const factsText = entries.filter(entry => entry.分类 === '设定').map(entry => entry.text).join('\n\n');
    const memoryText = entries.filter(entry => entry.分类 === '记忆').map(entry => entry.text).join('\n\n');
    if (factsText.length > 世界书体量告警字符) {
        warnings.push(`世界书设定体量较大（${factsText.length} 字符，${entries.filter(e => e.分类 === '设定').length} 条），建议检查是否存在无关绿灯关键词误触`);
    }
    return {
        facts: factsText,
        memory: memoryText,
        entries,
        warnings,
        mode: '独立重扫',
        sameRequest: false,
        缺失AM,
        扫描书,
    };
}

/**
 * 旧接口(**包装**): 返回同样的激活条目、按同样的顺序用空行连接 —— 迁移期给还没换到 bundle 的调用方用。
 * 内部固定走宽松 + 允许缓存, 所以它的文本、日志、读取次数与改造前一致(已有的行为用例全靠这条).
 */
export async function getActiveWorldbookText(scanText: string, options: WorldbookReadOptions = {}): Promise<string> {
    const 包 = await getActiveWorldbookBundle(scanText, { ...options, 严格: false, 禁用缓存: false });
    return 包.entries.map(entry => entry.text).join('\n\n');
}
