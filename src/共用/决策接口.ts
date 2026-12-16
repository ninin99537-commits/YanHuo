// 共用 · Gemini Decisions API 决策接口层（多 Key 轮询与冷却故障切换 + 连接测试）

export interface 决策答案项 {
    type?: 'noul' | 'choice' | string;
    noul?: number;
    choice?: string;
    probabilities?: Record<string, number>;
    confidence?: number;
}

export interface 决策调用选项 {
    settings: any;
    input: string;
    questions: Record<string, any>;
    signal?: AbortSignal;
    timeoutMs?: number;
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

let roundRobinIndex = 0;
const keyCooldowns = new Map<string, { until: number; reason: string }>();

export function 重置决策密钥状态(): void {
    roundRobinIndex = 0;
    keyCooldowns.clear();
}

export function 是否Google决策域(url: string): boolean {
    return /generativelanguage\.googleapis\.com/i.test(String(url ?? ''));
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

function 发起带超时请求(
    fetchFn: typeof fetch,
    url: string,
    init: RequestInit,
    timeoutMs: number,
    outerSignal?: AbortSignal,
): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const onOuterAbort = () => controller.abort(outerSignal?.reason ?? new Error('aborted'));
    if (outerSignal) {
        if (outerSignal.aborted) {
            onOuterAbort();
        } else {
            outerSignal.addEventListener('abort', onOuterAbort, { once: true });
        }
    }
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error(`timeout(${timeoutMs}ms)`));
    }, timeoutMs);
    return fetchFn(url, { ...init, signal: controller.signal })
        .catch(err => {
            if (timedOut) throw new Error(`请求超时(${Math.round(timeoutMs / 1000)}s)`);
            throw err;
        })
        .finally(() => {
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

    const now = (opts.nowFn ?? Date.now)();
    const keys = 解析决策密钥池(opts.settings?.决策?.密钥);
    const timeoutMs = 钳制超时毫秒(opts.settings, opts.timeoutMs);
    const body = JSON.stringify({ model, input: opts.input, questions: opts.questions });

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
        const start = ((roundRobinIndex % n) + n) % n;
        let minUntil = Infinity;
        for (let offset = 0; offset < n; offset++) {
            const idx = (start + offset) % n;
            const key = keys[idx];
            const cd = keyCooldowns.get(key);
            if (cd && cd.until > now) {
                if (cd.until < minUntil) minUntil = cd.until;
                continue;
            }
            if (cd && cd.until <= now) keyCooldowns.delete(key);
            candidates.push({ key, index: idx });
        }
        roundRobinIndex = (start + 1) % n;
        if (candidates.length === 0) {
            const waitSec = Math.max(1, Math.ceil((minUntil - now) / 1000));
            console.warn(`[决策接口] 全部 ${n} 个密钥均处于冷却中，最早约 ${waitSec}s 后恢复，本轮降级跳过`);
            return null;
        }
    }

    const totalStart = Date.now();
    for (let i = 0; i < candidates.length; i++) {
        if (opts.signal?.aborted) return null;
        const { key, index } = candidates[i];
        const mask = index >= 0 ? 掩码密钥(key, index) : '(无密钥)';
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (key) headers['x-goog-api-key'] = key;

        try {
            const res = await 发起带超时请求(fetchFn, endpoint, { method: 'POST', headers, body }, timeoutMs, opts.signal);
            if (res.ok) {
                let json: any;
                try {
                    json = await res.json();
                } catch (parseErr) {
                    console.warn(`[决策接口] ${mask} 响应 JSON 解析失败，本轮降级跳过:`, parseErr);
                    return null;
                }
                if (!json || typeof json !== 'object' || !json.answers || typeof json.answers !== 'object') {
                    console.warn(`[决策接口] ${mask} 响应缺少 answers 字段，本轮降级跳过`);
                    return null;
                }
                if (key) keyCooldowns.delete(key);
                if (keys.length > 0 && index >= 0) roundRobinIndex = (index + 1) % keys.length;
                const inputTokens = typeof json.usage?.total_input_tokens === 'number' ? json.usage.total_input_tokens : undefined;
                return {
                    answers: json.answers as Record<string, 决策答案项>,
                    usage: json.usage,
                    使用密钥序号: index >= 0 ? index + 1 : 0,
                    使用密钥掩码: mask,
                    输入token: inputTokens,
                    耗时ms: Math.max(0, Date.now() - totalStart),
                };
            }

            const errText = await res.text().catch(() => '');
            const safeErr = 脱敏错误文本(errText, keys);
            const isRateLimit = res.status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(errText);
            if (isRateLimit) {
                if (key) {
                    const cooldownMs = 解析限流冷却毫秒(res, errText);
                    keyCooldowns.set(key, { until: now + cooldownMs, reason: `HTTP ${res.status}` });
                    console.warn(`[决策接口] ${mask} 触发限流(${res.status})，冷却 ${Math.round(cooldownMs / 1000)}s，切换下一个密钥`);
                } else {
                    console.warn(`[决策接口] ${mask} 触发限流(${res.status}): ${safeErr}`);
                }
                continue;
            }
            if (res.status === 401 || res.status === 403) {
                if (key) {
                    keyCooldowns.set(key, { until: now + 600_000, reason: `HTTP ${res.status}` });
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
        }
    }

    return null;
}

export async function 测试决策接口(
    settings: any,
    opts?: { fetchFn?: typeof fetch; signal?: AbortSignal },
): Promise<决策测试结果> {
    const endpoint = 规范化决策地址(String(settings?.决策?.地址 ?? ''));
    const model = String(settings?.决策?.模型 ?? '').trim();
    const keys = 解析决策密钥池(settings?.决策?.密钥);
    const fetchFn = opts?.fetchFn ?? globalThis.fetch;
    const timeoutMs = 钳制超时毫秒(settings);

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
        const start = Date.now();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (target.key) headers['x-goog-api-key'] = target.key;
        try {
            const res = await 发起带超时请求(fetchFn, endpoint, { method: 'POST', headers, body }, timeoutMs, opts?.signal);
            const elapsed = Math.max(0, Date.now() - start);
            if (!res.ok) {
                const errText = await res.text().catch(() => '');
                明细.push({
                    序号: target.序号,
                    掩码: target.掩码,
                    ok: false,
                    耗时ms: elapsed,
                    错误: `HTTP ${res.status}${errText ? ` ${脱敏错误文本(errText, keys)}` : ''}`,
                });
                continue;
            }
            const json: any = await res.json();
            const ans = json?.answers?.q_ping;
            if (!ans || typeof ans !== 'object') {
                明细.push({ 序号: target.序号, 掩码: target.掩码, ok: false, 耗时ms: elapsed, 错误: '响应缺少 answers.q_ping' });
                continue;
            }
            if (target.key) keyCooldowns.delete(target.key);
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
        }
    }

    const 总数 = 明细.length;
    const 可用数 = 明细.filter(m => m.ok).length;
    const 平均耗时ms = 总数 > 0 ? Math.round(明细.reduce((sum, m) => sum + m.耗时ms, 0) / 总数) : 0;
    return { ok: 可用数 > 0, 总数, 可用数, 平均耗时ms, 明细 };
}
