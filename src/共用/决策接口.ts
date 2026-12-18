// 共用 · Gemini Decisions API 决策接口层（多 Key 轮询与冷却故障切换 + 连接测试）

export interface 决策答案项 {
    type?: 'noul' | 'choice' | 'score' | string;
    noul?: number;
    choice?: string;
    score?: number;
    probabilities?: Record<string, number>;
    confidence?: number;
    error?: unknown;
    refusal?: unknown;
}

export function 解析分数答案(
    ans: 决策答案项 | undefined,
    最大分 = 3,
): { score: number; confidence: number } | null {
    if (!ans || typeof ans !== 'object') return null;
    if (ans.error || ans.refusal) return null;
    if (ans.type !== undefined && ans.type !== 'score') return null;
    if (
        ans.score === undefined ||
        ans.score === null ||
        typeof ans.score === 'boolean' ||
        (typeof ans.score === 'string' && String(ans.score).trim() === '')
    ) {
        return null;
    }
    const score = Number(ans.score);
    if (!Number.isFinite(score) || score < 0 || score > 最大分) return null;
    const conf = Number(ans.confidence);
    const confidence = Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0;
    return { score, confidence };
}

export interface 决策调用选项 {
    settings: any;
    input: string;
    questions: Record<string, any>;
    signal?: AbortSignal;
    timeoutMs?: number;
    /** 单次调用的总时间预算（毫秒）；缺省/非法时用 默认决策总预算毫秒 */
    总超时毫秒?: number;
    fetchFn?: typeof fetch;
    nowFn?: () => number;
}

export interface 决策调用结果 {
    answers: Record<string, 决策答案项>;
    usage?: { total_input_tokens?: number; total_output_tokens?: number };
    使用密钥序号: number;
    使用密钥掩码: string;
    输入token?: number;
    耗时ms: number;
}

export interface 决策测试明细 {
    序号: number;
    掩码: string;
    ok: boolean;
    耗时ms: number;
    概率?: number;
    置信度?: number;
    错误?: string;
}

export interface 决策测试结果 {
    ok: boolean;
    总数: number;
    可用数: number;
    平均耗时ms: number;
    明细: 决策测试明细[];
}

// 跨 iframe 共享的轮询游标 / 冷却 / 在途租约。
// 三家脚本各自打一份 bundle，模块级变量互不可见；若共用同一批 Key，会同时撞同一个 429。
// 挂在同源顶层窗口的固定槽位上（与 世界书锁.ts 同思路，普通对象规避跨 realm Map 问题）。
const 共享决策槽位 = '__tavernDecisionSharedState_v1__';

interface 共享决策状态 {
    roundRobinIndex: Record<string, number>;
    cooldowns: Record<string, { until: number; reason: string }>;
    leases: Record<string, { until: number; owner: string }>;
}

function 取共享根(): Record<string, unknown> {
    let 根: Record<string, unknown> = globalThis as unknown as Record<string, unknown>;
    try {
        const win = (globalThis as unknown as { window?: any }).window;
        if (win) {
            const 候选 = win.top || win.parent || win;
            void 候选[共享决策槽位];
            根 = 候选;
        }
    } catch {
        根 = globalThis as unknown as Record<string, unknown>;
    }
    return 根;
}

function 取共享决策状态(): 共享决策状态 {
    const 根 = 取共享根();
    let 状态 = 根[共享决策槽位] as 共享决策状态 | undefined;
    if (!状态 || typeof 状态 !== 'object') {
        状态 = { roundRobinIndex: Object.create(null), cooldowns: Object.create(null), leases: Object.create(null) };
        根[共享决策槽位] = 状态;
    } else {
        if (!状态.roundRobinIndex || typeof 状态.roundRobinIndex !== 'object') 状态.roundRobinIndex = Object.create(null);
        if (!状态.cooldowns || typeof 状态.cooldowns !== 'object') 状态.cooldowns = Object.create(null);
        if (!状态.leases || typeof 状态.leases !== 'object') 状态.leases = Object.create(null);
    }
    return 状态;
}

/** 密钥 / 端点不进共享槽明文，统一做短哈希后当键 */
function 决策哈希(text: string): string {
    let h1 = 0x811c9dc5, h2 = 0x01000193, h3 = 0x9e3779b1, h4 = 0x85ebca6b;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 + c + i, 0x85ebca6b) >>> 0;
        h3 = Math.imul(h3 ^ (c + i * 31), 0xc2b2ae35) >>> 0;
        h4 = Math.imul(h4 + c * 0x9e3779b1, 0x27d4eb2f) >>> 0;
    }
    return [h1, h2, h3, h4].map(x => x.toString(16).padStart(8, '0')).join('');
}

function 密钥键(key: string): string {
    return key ? `k:${决策哈希(key)}` : '';
}

function 池游标键(endpoint: string, model: string, keys: readonly string[]): string {
    return `p:${决策哈希(endpoint)}:${决策哈希(model)}:${决策哈希(keys.join('\u0000'))}`;
}

export function 重置决策密钥状态(): void {
    try {
        const 根 = 取共享根();
        const 状态 = 根[共享决策槽位] as 共享决策状态 | undefined;
        if (状态 && typeof 状态 === 'object') {
            状态.roundRobinIndex = Object.create(null);
            状态.cooldowns = Object.create(null);
            状态.leases = Object.create(null);
        }
        delete 根[共享决策槽位];
    } catch { /* 忽略 */ }
}

export function 是否Google决策域(url: string): boolean {
    return /generativelanguage\.googleapis\.com/i.test(String(url ?? ''));
}

const 最大决策密钥数 = 32;
/** 单次决策调用的总时间预算：N 个 Key × 单 Key 超时不该让一轮卡到几分钟 */
const 默认决策总预算毫秒 = 60_000;

/** 总预算：合法的 opts.总超时毫秒，否则默认 60s；非法值（NaN/负/非数）一律回默认 */
function 取总预算毫秒(v: unknown): number {
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 默认决策总预算毫秒;
}

export function 解析决策密钥池(raw: unknown): string[] {
    const text = String(raw ?? '');
    if (!text.trim()) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const line of text.split(/\r?\n/)) {
        const trimmedLine = line.trim();
        if (!trimmedLine || trimmedLine.startsWith('#')) continue;
        for (const seg of trimmedLine.split(/[,，;；]/)) {
            const key = seg.trim();
            if (!key || key.startsWith('#') || seen.has(key)) continue;
            seen.add(key);
            result.push(key);
            if (result.length >= 最大决策密钥数) return result;
        }
    }
    return result;
}

export function 掩码密钥(key: string, index?: number): string {
    const k = String(key ?? '').trim();
    const prefix = typeof index === 'number' && Number.isFinite(index) ? `Key#${index + 1}` : 'Key';
    if (!k) return `${prefix}(无)`;
    if (k.length <= 4) return `${prefix}(****)`;
    if (k.length <= 10) return `${prefix}(${k.slice(0, 2)}****${k.slice(-2)})`;
    return `${prefix}(${k.slice(0, 4)}…${k.slice(-4)})`;
}

export function 规范化决策地址(url: string): string {
    const trimmed = String(url ?? '').trim();
    if (!trimmed) return '';
    if (trimmed.endsWith('#')) return trimmed.slice(0, -1).trim();
    const clean = trimmed.replace(/\/+$/, '');
    if (/\/decisions$/i.test(clean)) return clean;
    if (/\/v1(?:beta)?$/i.test(clean)) return `${clean}/decisions`;
    return `${clean}/v1beta/decisions`;
}

/**
 * 报错预览：脱敏后给前 240 字，**并标明总字数**。
 *
 * ⚠ 零截断纪律：预览必须带字数标注 —— 不带就是"看起来完整其实被砍过"的假象。
 *   整份错误体另有落点（控制台 warn / 日志页），预览只负责"一眼看出错在哪"。
 */
function 脱敏错误文本(text: string, keys: readonly string[]): string {
    let out = String(text ?? '').trim();
    for (const k of keys) {
        if (k && out.includes(k)) out = out.split(k).join('***');
    }
    return out.length > 240 ? `${out.slice(0, 240)}…（预览，共 ${out.length} 字）` : out;
}

function 解析限流冷却毫秒(res: Response, bodyText: string): number {
    const retryAfter = res.headers?.get?.('Retry-After') ?? res.headers?.get?.('retry-after');
    if (retryAfter) {
        const sec = Number(retryAfter.trim());
        if (Number.isFinite(sec) && sec > 0) return Math.max(1000, Math.ceil(sec * 1000));
    }
    const bodySecMatch =
        bodyText.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i)
        ?? bodyText.match(/retry.?after["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)/i)
        ?? bodyText.match(/try again in\s+(\d+(?:\.\d+)?)\s*s/i);
    if (bodySecMatch) {
        const sec = Number(bodySecMatch[1]);
        if (Number.isFinite(sec) && sec > 0) return Math.max(1000, Math.ceil(sec * 1000));
    }
    if (/daily|\bRPD\b|per\s*day/i.test(bodyText)) return 600_000;
    return 60_000;
}

function 钳制超时毫秒(settings: any, overrideMs?: number): number {
    if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
        return Math.max(500, Math.min(120_000, Math.round(overrideMs)));
    }
    const sec = Number(settings?.决策?.超时秒数 ?? 15);
    const clampedSec = Math.max(3, Math.min(60, Number.isFinite(sec) ? Math.round(sec) : 15));
    return clampedSec * 1000;
}

function 发起带超时请求<T>(
    fetchFn: typeof fetch,
    url: string,
    init: RequestInit,
    timeoutMs: number,
    outerSignal: AbortSignal | undefined,
    consume: (res: Response, signal: AbortSignal) => Promise<T>,
): Promise<T> {
    const makeAbortError = () => {
        const reason = outerSignal?.reason;
        return reason instanceof Error ? reason : new Error(typeof reason === 'string' && reason ? reason : 'aborted');
    };
    if (outerSignal?.aborted) {
        return Promise.reject(makeAbortError());
    }

    const controller = new AbortController();
    let timedOut = false;
    let settled = false;
    let rejectRace: ((err: unknown) => void) | null = null;
    const makeTimeoutError = () => new Error(`请求超时(${Math.round(timeoutMs / 1000)}s)`);

    const racePromise = new Promise<never>((_resolve, reject) => {
        rejectRace = reject;
    });

    const onOuterAbort = () => {
        if (!settled && rejectRace) {
            settled = true;
            rejectRace(makeAbortError());
        }
        controller.abort(outerSignal?.reason ?? new Error('aborted'));
    };
    outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

    const timer = setTimeout(() => {
        timedOut = true;
        if (!settled && rejectRace) {
            settled = true;
            rejectRace(makeTimeoutError());
        }
        controller.abort(new Error(`timeout(${timeoutMs}ms)`));
    }, timeoutMs);

    const workPromise = (async () => {
        const res = await fetchFn(url, { ...init, signal: controller.signal });
        const out = await consume(res, controller.signal);
        if (timedOut) throw makeTimeoutError();
        if (outerSignal?.aborted) throw makeAbortError();
        return out;
    })();
    workPromise.catch(() => undefined);

    return Promise.race([workPromise, racePromise])
        .catch(err => {
            if (timedOut) throw makeTimeoutError();
            throw err;
        })
        .finally(() => {
            settled = true;
            clearTimeout(timer);
            outerSignal?.removeEventListener('abort', onOuterAbort);
        });
}

export async function 调用决策接口(opts: 决策调用选项): Promise<决策调用结果 | null> {
    if (opts.signal?.aborted) return null;
    const endpoint = 规范化决策地址(String(opts.settings?.决策?.地址 ?? ''));
    const model = String(opts.settings?.决策?.模型 ?? '').trim();
    if (!endpoint || !model) return null;

    const fetchFn = opts.fetchFn ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
        console.warn('[决策接口] 当前环境缺少 fetch，本轮降级跳过');
        return null;
    }

    const nowFn = opts.nowFn ?? Date.now;
    const now = nowFn();
    const keys = 解析决策密钥池(opts.settings?.决策?.密钥);
    const timeoutMs = 钳制超时毫秒(opts.settings, opts.timeoutMs);
    const body = JSON.stringify({ model, input: opts.input, questions: opts.questions });
    const 共享 = 取共享决策状态();
    const 游标桶 = 池游标键(endpoint, model, keys);
    const 调用标识 = `${决策哈希(String(Math.random()))}${决策哈希(String(now))}`;

    type 候选项 = { key: string; index: number };
    const candidates: 候选项[] = [];

    if (keys.length === 0) {
        if (是否Google决策域(endpoint)) {
            console.warn('[决策接口] Google Decisions API 未配置密钥，本轮降级跳过');
            return null;
        }
        candidates.push({ key: '', index: -1 });
    } else {
        const n = keys.length;
        const 上次游标 = Number(共享.roundRobinIndex[游标桶]);
        const start = (((Number.isFinite(上次游标) ? 上次游标 : 0) % n) + n) % n;
        let minUntil = Infinity;
        for (let offset = 0; offset < n; offset++) {
            const idx = (start + offset) % n;
            const key = keys[idx];
            const kk = 密钥键(key);
            const cd = 共享.cooldowns[kk];
            if (cd && cd.until > now) {
                if (cd.until < minUntil) minUntil = cd.until;
                continue;
            }
            if (cd && cd.until <= now) delete 共享.cooldowns[kk];
            candidates.push({ key, index: idx });
        }
        共享.roundRobinIndex[游标桶] = (start + 1) % n;
        if (candidates.length === 0) {
            const waitSec = Math.max(1, Math.ceil((minUntil - now) / 1000));
            console.warn(`[决策接口] 全部 ${n} 个密钥均处于冷却中，最早约 ${waitSec}s 后恢复，本轮降级跳过`);
            return null;
        }
    }

    const totalStart = nowFn();
    const 总预算 = 取总预算毫秒(opts.总超时毫秒);
    const deadline = totalStart + 总预算;
    const 被他人租用 = (key: string): boolean => {
        const kk = 密钥键(key);
        const 租约 = kk ? 共享.leases[kk] : undefined;
        return !!(kk && 租约 && 租约.owner !== 调用标识 && 租约.until > now);
    };
    const 全部在途 = candidates.length > 1 && candidates.every(({ key }) => 被他人租用(key));
    const 被跳过在途: 候选项[] = [];
    const 尝试批次们: Array<{ 列表: 候选项[]; 允许跳过在途: boolean }> = [
        { 列表: candidates, 允许跳过在途: candidates.length > 1 && !全部在途 },
        { 列表: 被跳过在途, 允许跳过在途: false },
    ];
    for (const { 列表, 允许跳过在途 } of 尝试批次们) {
        for (const { key, index } of 列表) {
            if (opts.signal?.aborted) return null;
            // 进入每个 Key 前检查剩余预算：超支就不再试下一个（总耗时不会超过 N×timeout）
            const 剩余预算 = deadline - nowFn();
            if (剩余预算 <= 0) {
                console.warn(`[决策接口] 本次总时间预算 ${Math.round(总预算 / 1000)}s 已用尽，停止尝试剩余密钥`);
                return null;
            }
            const mask = index >= 0 ? 掩码密钥(key, index) : '(无密钥)';
            const 此刻 = nowFn();
            const kk = 密钥键(key);
            if (允许跳过在途) {
                const 在途 = kk ? 共享.leases[kk] : undefined;
                // 多 Key 时优先避开别的 iframe 正在用的 Key；单 Key 不能因此静默跳过（否则并发直接失能）
                if (kk && 在途 && 在途.owner !== 调用标识 && 在途.until > 此刻) {
                    被跳过在途.push({ key, index });
                    continue;
                }
            } else if (kk && 共享.cooldowns[kk] && 共享.cooldowns[kk].until > 此刻) {
                continue;
            }
            if (kk) 共享.leases[kk] = { until: 此刻 + Math.min(60_000, timeoutMs) + 2_000, owner: 调用标识 };
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (key) headers['x-goog-api-key'] = key;

            try {
                const outcome = await 发起带超时请求(
                    fetchFn,
                    endpoint,
                    { method: 'POST', headers, body },
                    Math.min(timeoutMs, 剩余预算),
                    opts.signal,
                    async (res, signal) => {
                        if (res.ok) {
                            try {
                                const json: any = await res.json();
                                return { ok: true as const, parseFailed: false as const, json };
                            } catch (parseErr) {
                                if (signal.aborted) throw parseErr;
                                return { ok: true as const, parseFailed: true as const, parseErr };
                            }
                        }
                        let errText: string;
                        try {
                            errText = await res.text();
                        } catch (readErr) {
                            if (signal.aborted) throw readErr;
                            errText = '';
                        }
                        return { ok: false as const, res, errText };
                    },
                );
                if (outcome.ok) {
                    if (outcome.parseFailed) {
                        console.warn(`[决策接口] ${mask} 响应 JSON 解析失败，本轮降级跳过:`, outcome.parseErr);
                        continue;
                    }
                    const json = outcome.json;
                    if (!json || typeof json !== 'object' || !json.answers || typeof json.answers !== 'object') {
                        console.warn(`[决策接口] ${mask} 响应缺少 answers 字段，本轮降级跳过`);
                        continue;
                    }
                    if (kk) delete 共享.cooldowns[kk];
                    if (keys.length > 0 && index >= 0) 共享.roundRobinIndex[游标桶] = (index + 1) % keys.length;
                    const inputTokens = typeof json.usage?.total_input_tokens === 'number' ? json.usage.total_input_tokens : undefined;
                    return {
                        answers: json.answers as Record<string, 决策答案项>,
                        usage: json.usage,
                        使用密钥序号: index >= 0 ? index + 1 : 0,
                        使用密钥掩码: mask,
                        输入token: inputTokens,
                        耗时ms: Math.max(0, nowFn() - totalStart),
                    };
                }

                const { res, errText } = outcome;
                const safeErr = 脱敏错误文本(errText, keys);
                const isRateLimit = res.status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(errText);
                if (isRateLimit) {
                    if (key) {
                        const cooldownMs = 解析限流冷却毫秒(res, errText);
                        共享.cooldowns[kk] = { until: nowFn() + cooldownMs, reason: `HTTP ${res.status}` };
                        console.warn(`[决策接口] ${mask} 触发限流(${res.status})，冷却 ${Math.round(cooldownMs / 1000)}s，切换下一个密钥`);
                    } else {
                        console.warn(`[决策接口] ${mask} 触发限流(${res.status}): ${safeErr}`);
                    }
                    continue;
                }
                if (res.status === 401 || res.status === 403) {
                    if (key) {
                        共享.cooldowns[kk] = { until: nowFn() + 600_000, reason: `HTTP ${res.status}` };
                        console.warn(`[决策接口] ${mask} 鉴权失败(${res.status})，冷却 600s，切换下一个密钥`);
                    } else {
                        console.warn(`[决策接口] ${mask} 鉴权失败(${res.status}): ${safeErr}`);
                    }
                    continue;
                }
                if (res.status >= 500) {
                    console.warn(`[决策接口] ${mask} 服务端异常(HTTP ${res.status}): ${safeErr}`);
                    continue;
                }
                console.warn(`[决策接口] ${mask} 请求被拒绝(HTTP ${res.status}): ${safeErr}`);
                return null;
            } catch (error) {
                if (opts.signal?.aborted) return null;
                const msg = 脱敏错误文本(error instanceof Error ? error.message : String(error), keys);
                console.warn(`[决策接口] ${mask} 网络或超时异常(${msg})`);
                continue;
            } finally {
                if (kk && 共享.leases[kk]?.owner === 调用标识) delete 共享.leases[kk];
            }
        }
    }

    return null;
}

export async function 测试决策接口(
    settings: any,
    opts?: { fetchFn?: typeof fetch; signal?: AbortSignal; timeoutMs?: number },
): Promise<决策测试结果> {
    const endpoint = 规范化决策地址(String(settings?.决策?.地址 ?? ''));
    const model = String(settings?.决策?.模型 ?? '').trim();
    const keys = 解析决策密钥池(settings?.决策?.密钥);
    const fetchFn = opts?.fetchFn ?? globalThis.fetch;
    const timeoutMs = 钳制超时毫秒(settings, opts?.timeoutMs);

    if (!endpoint || !model) {
        return {
            ok: false,
            总数: 0,
            可用数: 0,
            平均耗时ms: 0,
            明细: [{ 序号: 0, 掩码: '(配置不全)', ok: false, 耗时ms: 0, 错误: '请先填写决策接口地址与模型名' }],
        };
    }
    if (typeof fetchFn !== 'function') {
        return {
            ok: false,
            总数: 0,
            可用数: 0,
            平均耗时ms: 0,
            明细: [{ 序号: 0, 掩码: '(环境受限)', ok: false, 耗时ms: 0, 错误: '当前环境不支持 fetch' }],
        };
    }
    if (keys.length === 0 && 是否Google决策域(endpoint)) {
        return {
            ok: false,
            总数: 0,
            可用数: 0,
            平均耗时ms: 0,
            明细: [{ 序号: 0, 掩码: '(未配置密钥)', ok: false, 耗时ms: 0, 错误: 'Google 官方接口需要至少配置 1 个 API 密钥' }],
        };
    }

    const targets = keys.length > 0
        ? keys.map((key, idx) => ({ key, 序号: idx + 1, 掩码: 掩码密钥(key, idx) }))
        : [{ key: '', 序号: 1, 掩码: '(无密钥反代)' }];

    const body = JSON.stringify({
        model,
        input: '今天晴空万里，阳光明媚，微风拂过街道。',
        questions: {
            q_ping: {
                type: 'noul',
                instructions: '判断这段文本是否描述了晴朗天气。',
                criteria: {
                    true_description: '文本明确描写了晴朗或阳光明媚的天气',
                    false_description: '文本没有描写晴朗天气，或描写了阴雨天气',
                },
            },
        },
    });

    const 明细: 决策测试明细[] = [];
    for (const target of targets) {
        if (opts?.signal?.aborted) break;
        const start = Date.now();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (target.key) headers['x-goog-api-key'] = target.key;
        try {
            const outcome = await 发起带超时请求(
                fetchFn,
                endpoint,
                { method: 'POST', headers, body },
                timeoutMs,
                opts?.signal,
                async (res, signal) => {
                    if (!res.ok) {
                        let errText: string;
                        try {
                            errText = await res.text();
                        } catch (readErr) {
                            if (signal.aborted) throw readErr;
                            errText = '';
                        }
                        return { ok: false as const, status: res.status, errText };
                    }
                    const json: any = await res.json();
                    return { ok: true as const, json };
                },
            );
            const elapsed = Math.max(0, Date.now() - start);
            if (!outcome.ok) {
                明细.push({
                    序号: target.序号,
                    掩码: target.掩码,
                    ok: false,
                    耗时ms: elapsed,
                    错误: `HTTP ${outcome.status}${outcome.errText ? ` ${脱敏错误文本(outcome.errText, keys)}` : ''}`,
                });
                continue;
            }
            const ans = outcome.json?.answers?.q_ping;
            if (!ans || typeof ans !== 'object') {
                明细.push({ 序号: target.序号, 掩码: target.掩码, ok: false, 耗时ms: elapsed, 错误: '响应缺少 answers.q_ping' });
                continue;
            }
            if (target.key) delete 取共享决策状态().cooldowns[密钥键(target.key)];
            明细.push({
                序号: target.序号,
                掩码: target.掩码,
                ok: true,
                耗时ms: elapsed,
                概率: typeof ans.noul === 'number' ? ans.noul : undefined,
                置信度: typeof ans.confidence === 'number' ? ans.confidence : undefined,
            });
        } catch (error) {
            明细.push({
                序号: target.序号,
                掩码: target.掩码,
                ok: false,
                耗时ms: Math.max(0, Date.now() - start),
                错误: 脱敏错误文本(error instanceof Error ? error.message : String(error), keys),
            });
            if (opts?.signal?.aborted) break;
        }
    }

    const 总数 = 明细.length;
    const 可用数 = 明细.filter(m => m.ok).length;
    const 平均耗时ms = 总数 > 0 ? Math.round(明细.reduce((sum, m) => sum + m.耗时ms, 0) / 总数) : 0;
    return { ok: 可用数 > 0, 总数, 可用数, 平均耗时ms, 明细 };
}
