// 接口调用有两条路, 由设置里的「直连」开关决定(对齐剧情导演 / 彼方):
//   直连(默认): 烟火自己在脚本 iframe 里 fetch `{地址}/chat/completions` ——
//              **完全不经过酒馆的生成管线**: 预设、世界书、其他扩展与酒馆转发流式问题都碰不到请求体(需要接口允许跨域 CORS)。
//   转发: 请求交给酒馆服务器转发(酒馆助手接口的 getModelList / generateRaw / stopGenerationById, 都收在 host.ts 里),
//        浏览器不碰跨域, 但请求要过酒馆那一层。
//
// 直连不通(多半是 CORS)时**自动降级成转发**并只提醒一次: 否则用户会看到每一轮都失败,
// 却不知道只是"这条路走不通"。降级标记只在本次页面有效, 改地址或开关「直连」后会重新尝试直连。
import { useHost } from './host';
import { getSettings } from './settings';
import type { ApiConfig } from './schema';
import { toastWarning } from './toast';

export function normalizeBaseUrl(url: string): string {
  const raw = (url ?? '').trim();
  if (!raw) return '';
  if (raw.endsWith('#')) return raw.slice(0, -1).trim().replace(/\/+$/, '');
  const trimmed = raw.replace(/\/+$/, '');
  if (!trimmed) return '';
  // 路径中已包含版本段（如 /v1、/v2/tokenplan/personal、/v1beta/openai、/api/v3）时不再强行补 /v1
  return /\/v\d+(?:[a-z]+\d*)?(?:\/|$)/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

/** 脱敏接口地址(隐藏地址中可能携带的 token/key 查询参数), 用于错误日志 */
export function maskBaseUrl(url: string): string {
  const value = String(url || '').trim();
  return value.replace(/([?&](?:key|token|api_key|apiKey|apikey)=)[^&]*/gi, '$1***');
}

// ---------------------------------------------------------------------------
// 直连(对齐剧情导演 / 彼方): 浏览器自己发 OpenAI 兼容请求
// ---------------------------------------------------------------------------

/** 直连的默认整体超时(含流式读取): 固定 300 秒, 不按最大输出 Token 缩放 */
export const 直连超时 = 300_000;

/** 本次页面里直连已被判"连不上"(降级成转发后不再每轮重试) */
let 直连降级 = false;

/** 直连是否已降级给转发(面板用它提示"现在走的是酒馆转发") */
export function 直连是否已降级(): boolean {
  return 直连降级;
}

/** 重新给直连一次机会(用户在设置里改地址/切换直连开关时调) */
export function 重置直连降级(): void {
  直连降级 = false;
}

/** 直连的请求头: 有密钥才带 Authorization(部分本地网关不需要密钥) */
function 直连请求头(密钥: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const key = String(密钥 ?? '').trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

/** 把接口的错误体整理成一句可读的话(优先取 error.message) */
function 可读错误(status: number, bodyText: string): string {
  let message = String(bodyText ?? '').slice(0, 300);
  try {
    const data = JSON.parse(bodyText);
    const detail = data?.error?.message ?? data?.message;
    if (detail) message = String(detail).slice(0, 300);
  } catch {
    // 非 JSON 错误体, 用原文
  }
  return `${status}: ${message || '未知错误'}`;
}

/** 从 OpenAI 兼容响应里取正文(兼容 content 为数组/纯文本形态) */
function 取正文(choice: any): string {
  const content = choice?.message?.content;
  if (typeof content === 'string' && content.length > 0) return content;
  if (Array.isArray(content)) {
    const parts = content
      .map((part: any) => (typeof part === 'string' ? part : part?.text ?? part?.content ?? ''))
      .filter((part: string) => part.length > 0)
      .join('');
    if (parts) return parts;
  }
  if (typeof choice?.text === 'string' && choice.text.length > 0) return choice.text;
  if (typeof choice?.message?.text === 'string' && choice.message.text.length > 0) return choice.message.text;
  if (typeof choice?.message?.content_text === 'string' && choice.message.content_text.length > 0) return choice.message.content_text;
  return '';
}

/** 空正文的诊断: 推理模型常把 max_tokens 全花在推理上, 这种情况要单独说清楚 */
function 空正文说明(choice: any, data: any): string {
  const reasoning = choice?.message?.reasoning_content;
  const finish = choice?.finish_reason;
  const count = Array.isArray(data?.choices) ? data.choices.length : 0;
  const 摘要 = JSON.stringify(data)?.slice(0, 300);
  if (reasoning) {
    return `模型只返回了推理内容而没有正文(reasoning_content 非空, finish_reason=${finish})。通常是「最大输出Token」被推理过程占满, 请调大, 或换不带思考的模型。\n响应摘要: ${摘要}`;
  }
  return `choices 数量=${count}, finish_reason=${finish}, content 为空。请检查模型名是否正确。\n响应摘要: ${摘要}`;
}

/** 这次失败算不算"这条路走不通"(网络/跨域), 而不是配置错或上游错 */
function 是连不上(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /Failed to fetch|NetworkError|Load failed|TypeError|无法连接到接口地址|CORS|跨域|ERR_NETWORK/i.test(text);
}

/** 触发一次直连降级(并只提醒一次) */
function 标记直连降级(error: unknown): void {
  if (!直连降级) {
    直连降级 = true;
    toastWarning('直连不通（接口多半不允许浏览器跨域），本次已自动改走酒馆转发。想固定用转发，可在设置里关掉「直连接口」。', '烟火');
  }
  console.warn('[烟火] 直连不通, 自动改走酒馆转发:', error);
}

/** 请求上下文(脱敏), 附加到错误信息方便排查 */
function requestContext(api?: Pick<ApiConfig, '模型' | '最大token' | '流式'>, 方式?: '直连' | '酒馆转发'): string {
  const cfg = api ?? getSettings().接口;
  const 路径 = 方式 ? `, 方式=${方式}` : '';
  return `模型=${cfg.模型 || '(未选)'}, 最大token=${cfg.最大token}, 流式=${cfg.流式 ? '开' : '关'}${路径}`;
}

/** 检测接口/模型的内容政策拦截, 返回友好提示 */
function policyBlockHint(message: string): string {
  return /violat|prohibit|policy|sensitive words|unsupported content|content filter/i.test(message)
    ? '\n(疑似被接口/模型的内容政策拦截——这类服务在请求输入层就会拒绝部分提示词, 可尝试换用其他模型)'
    : '';
}

export async function fetchModelList(apiOverride?: Pick<ApiConfig, '地址' | '密钥' | '直连'>): Promise<string[]> {
  const 源 = apiOverride ?? getSettings().接口;
  const { 地址, 密钥 } = 源;
  const 允许直连 = 源.直连 ?? true;
  const base = normalizeBaseUrl(地址);
  if (!base) throw Error('请先填写接口地址');
  const 走直连 = 允许直连 && !直连降级;
  if (走直连) {
    let response: Response | null = null;
    try {
      response = await fetch(`${base}/models`, { headers: 直连请求头(密钥) });
    } catch (error) {
      if (是连不上(error)) {
        标记直连降级(error);
      } else {
        throw Error('无法连接到接口地址, 请检查地址是否正确、或该接口是否允许浏览器跨域(CORS)', { cause: error });
      }
    }
    if (response) {
      if (!response.ok) throw Error(`获取模型列表失败 (${可读错误(response.status, await response.text())})`);
      const data = await response.json();
      return (data?.data ?? [])
        .map((model: any) => (typeof model === 'string' ? model : model?.id))
        .filter((id: any): id is string => typeof id === 'string' && id.length > 0);
    }
  }
  // 走酒馆服务器转发(绕开浏览器跨域)
  try {
    return await useHost().model.list({ apiurl: base, key: 密钥 });
  } catch (error) {
    throw Error('通过酒馆服务器获取模型列表失败, 请检查地址与密钥', { cause: error });
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** 单次转发请求兜底超时：7 分钟（防止反代或推理上游挂死导致推进锁永久不释放） */
export const 兜底超时毫秒 = 7 * 60 * 1000;

export interface ChatOptions {
  signal?: AbortSignal;
  temperature?: number;
  max_tokens?: number;
  api?: ApiConfig;
  timeoutMs?: number;
}

export async function chatCompletion(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
  const baseCfg = options.api ?? getSettings().接口;
  const 地址 = baseCfg.地址;
  const 密钥 = baseCfg.密钥;
  const 模型 = baseCfg.模型;
  const 温度 = options.temperature ?? baseCfg.温度;
  const 最大token = options.max_tokens ?? baseCfg.最大token;
  const 流式 = baseCfg.流式 ?? false;
  const 允许直连 = baseCfg.直连 ?? true;

  const base = normalizeBaseUrl(地址);
  if (!base) throw Error('请先填写接口地址');
  if (!模型) throw Error('请先选择模型');

  const abortSignal = options.signal;
  if (abortSignal?.aborted) throw Error('用户已中断本次推进');

  // 直连(默认): 浏览器自己 POST {base}/chat/completions —— 预设/世界书/扩展/酒馆转发流式都碰不到请求体。
  // 连不上(多半是 CORS)才自动降级成酒馆转发: 401/400/超时是配置或上游的问题, 换条路也一样, 不偷偷换。
  const 走直连 = 允许直连 && !直连降级;
  if (走直连) {
    try {
      return await 直连请求({
        base,
        密钥,
        模型,
        温度,
        最大token,
        流式,
        messages,
        signal: abortSignal,
        timeoutMs: options.timeoutMs ?? 直连超时,
      });
    } catch (error) {
      if (abortSignal?.aborted || !是连不上(error)) throw error;
      标记直连降级(error);
    }
  }

  // 转发: 最后一条 user 消息作为 user_input 传入, 避免 generateRaw 追加空消息
  let userInput = '';
  const orderedPrompts: NonNullable<GenerateRawConfig['ordered_prompts']> = messages.map(message => ({ role: message.role, content: message.content }));
  const lastMessage = messages[messages.length - 1];
  if (lastMessage && lastMessage.role === 'user') {
    userInput = lastMessage.content;
    orderedPrompts.pop();
    orderedPrompts.push('user_input');
  }
  // generateRaw 不支持 signal: 用 generation_id + stopGenerationById 取消后台请求,
  // 并用 Promise.race 让"取消信号"立即中断等待
  const generationId = `yanhuo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const stopHandler = () => {
    try {
      useHost().model.stop(generationId);
    } catch {
      // 忽略
    }
  };
  let cancelHandler: (() => void) | undefined;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeoutMs = options.timeoutMs ?? 兜底超时毫秒;
  const cancelBlocker = new Promise<never>((_, reject) => {
    if (!abortSignal) return;
    cancelHandler = () => reject(Error('用户已中断本次推进'));
    abortSignal.addEventListener('abort', cancelHandler, { once: true });
  });
  const timeoutBlocker = new Promise<never>((_, reject) => {
    if (!(timeoutMs > 0)) return;
    timeoutId = setTimeout(() => {
      stopHandler();
      const mins = Math.round(timeoutMs / 60000);
      reject(Error(`生成超时(已等待 ${mins >= 1 ? `${mins} 分钟` : `${Math.round(timeoutMs / 1000)} 秒`}无响应，已自动释放请求锁，请检查接口状态后重试)`));
    }, timeoutMs);
  });
  if (abortSignal) abortSignal.addEventListener('abort', stopHandler, { once: true });
  try {
    const result = await Promise.race([
      useHost().model.raw({
        generation_id: generationId,
        user_input: userInput,
        should_silence: true,
        should_stream: 流式,
        max_chat_history: 0,
        custom_api: {
          apiurl: base,
          key: 密钥.trim(),
          model: 模型,
          // 历史残留的开关已删除: 请求固定按 OpenAI 兼容格式发出, 不再切换 source、不再附自定义请求体
          // (老设置里残留的字段由 schema 忽略, 不会报错)
          source: 'openai',
          temperature: 温度,
          max_tokens: 最大token,
        },
        ordered_prompts: orderedPrompts,
      }),
      cancelBlocker,
      timeoutBlocker,
    ]);
    const content = typeof result === 'string' ? result : (result as { content?: string })?.content ?? '';
    if (!content) {
      throw Error(`响应中没有找到有效的正文内容(${requestContext({ 模型, 最大token, 流式 }, '酒馆转发')})。可能是推理模型把最大输出Token用尽(无正文), 或模型不支持当前参数。请调大「最大输出Token」或更换模型后重试。`);
    }
    return content;
  } catch (error) {
    if (abortSignal?.aborted) throw Error('用户已中断本次推进', { cause: error });
    if (error instanceof Error && /无法连接到|接口返回错误|响应中|获取模型|已自动释放请求锁|直连/.test(error.message)) throw error;
    if (error instanceof Error && /Gateway|timeout|time-out|超时/i.test(error.message)) {
      throw Error(`生成超时(可能是模型思维链/推理过长或接口负载高)。调小「最大输出Token」后重试。原始错误: ${error.message}`, { cause: error });
    }
    const errText = error instanceof Error ? error.message : String(error);
    throw Error(`通过酒馆服务器请求失败(${requestContext({ 模型, 最大token, 流式 }, '酒馆转发')}): ${errText}${policyBlockHint(errText)}`, { cause: error });
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    if (abortSignal) abortSignal.removeEventListener('abort', stopHandler);
    if (abortSignal && cancelHandler) abortSignal.removeEventListener('abort', cancelHandler);
  }
}

/**
 * 直连请求: 烟火自己 POST `${base}/chat/completions`(对齐剧情导演 / 彼方)。
 *
 * 与转发那条路的差别只有"谁来发": 消息数组原样发出去(不再拆 user_input),
 * 没有酒馆的预设/世界书/扩展钩子与转发流式参与, 请求体就是我们拼出来的那份。
 * 流式按 SSE 事件块解析(允许 data: 跨网络分片、同一事件多行 data)。
 */
async function 直连请求(p: {
  base: string;
  密钥: string;
  模型: string;
  温度: number;
  最大token: number;
  流式: boolean;
  messages: ChatMessage[];
  signal?: AbortSignal;
  timeoutMs: number;
}): Promise<string> {
  const body: Record<string, unknown> = {
    model: p.模型,
    messages: p.messages.map(条 => ({ role: 条.role, content: 条.content })),
    stream: p.流式,
    temperature: p.温度,
    max_tokens: p.最大token,
  };
  const 外部 = p.signal;
  if (外部?.aborted) throw Error('用户已中断本次推进');
  const controller = new AbortController();
  const timeoutMs = p.timeoutMs > 0 ? p.timeoutMs : 直连超时;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  外部?.addEventListener('abort', onAbort, { once: true });
  const 翻译中断 = (error: unknown): never => {
    if (外部?.aborted) throw Error('用户已中断本次推进', { cause: error });
    if (error instanceof Error && error.name === 'AbortError') {
      const secs = Math.round(timeoutMs / 1000);
      throw Error(`直连请求超时(${secs} 秒)`, { cause: error });
    }
    throw error;
  };
  try {
    let response: Response;
    try {
      response = await fetch(`${p.base}/chat/completions`, {
        method: 'POST',
        headers: 直连请求头(p.密钥),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (外部?.aborted || (error instanceof Error && error.name === 'AbortError')) return 翻译中断(error);
      throw Error(`无法连接到接口地址(${requestContext({ 模型: p.模型, 最大token: p.最大token, 流式: p.流式 }, '直连')}), 请检查地址是否正确、或该接口是否允许浏览器跨域(CORS)`, { cause: error });
    }
    if (!response.ok) {
      const errText = 可读错误(response.status, await response.text());
      throw Error(`接口返回错误 (${errText})${policyBlockHint(errText)}`);
    }
    if (p.流式) {
      if (!response.body) throw Error('接口不支持流式响应(body 为空), 请关闭「流式输出」后重试');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let content = '';
      let reasoning = '';
      let buffer = '';
      const 处理事件 = (事件文本: string) => {
        const 载荷 = 事件文本
          .split(/\r?\n/)
          .filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).replace(/^ /, ''))
          .join('\n')
          .trim();
        if (!载荷 || 载荷 === '[DONE]') return;
        try {
          const chunk = JSON.parse(载荷);
          const delta = chunk?.choices?.[0]?.delta ?? {};
          if (typeof delta.content === 'string') content += delta.content;
          if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
        } catch {
          // 单个事件坏掉不影响后续读取; 最终没正文时下面统一报错
        }
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let 边界 = buffer.search(/\r?\n\r?\n/);
          while (边界 >= 0) {
            const 事件文本 = buffer.slice(0, 边界);
            buffer = buffer.slice(边界).replace(/^\r?\n\r?\n/, '');
            处理事件(事件文本);
            边界 = buffer.search(/\r?\n\r?\n/);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) 处理事件(buffer);
      } catch (error) {
        return 翻译中断(error);
      }
      if (!content) {
        throw Error(
          reasoning.length > 0
            ? `响应中没有找到有效的正文内容。模型只返回了推理内容(${reasoning.length} 字)而没有正文, 通常是「最大输出Token」被推理占满, 请调大。`
            : `响应中没有找到有效的正文内容(${requestContext({ 模型: p.模型, 最大token: p.最大token, 流式: p.流式 }, '直连')})。请检查模型名是否正确、是否支持当前参数。`,
        );
      }
      return content;
    }
    const data = await response.json();
    if (data?.error) {
      const message = typeof data.error === 'string' ? data.error : data.error?.message ?? JSON.stringify(data.error);
      throw Error(`接口返回错误: ${String(message).slice(0, 300)}${policyBlockHint(String(message))}`);
    }
    const content = 取正文(data?.choices?.[0]);
    if (!content) throw Error(`响应中没有找到有效的正文内容。${空正文说明(data?.choices?.[0], data)}`);
    return content;
  } finally {
    clearTimeout(timer);
    外部?.removeEventListener('abort', onAbort);
  }
}

/** 测试连接第一步的小预算：足以让普通模型秒回，也足以暴露“推理模型吃满小预算 → 正文空” */
export const 短探测预算 = 512;
/** 测试连接小预算探测超时（60 秒，避免测试按钮也跟着推进锁干等 7 分钟） */
export const 测试探测超时毫秒 = 60 * 1000;
/** 测试连接满预算复测超时（120 秒，给推理模型留足思考时间） */
export const 测试满预算超时毫秒 = 120 * 1000;

export interface 测试连接结果 {
  可用: boolean;
  回复?: string;
  提示: string;
  耗时毫秒: number;
  探测: string[];
}

function 格式化秒(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * 「测试连接」两步探测：
 *  1) 先用小预算(512) + 60s 超时快测；普通模型秒回，鉴权/404/参数错也会立刻暴露；
 *  2) 若小预算返回“正文空”且用户配置了更大的「最大输出Token」，再用用户真实最大Token + 120s 复测一次，
 *     兼容默认开启深度思考的推理模型（此前写死 max_tokens: 16 会被思维链吃空而误报失败）。
 */
export async function 测试连接(
  apiOverride?: ApiConfig,
  options: { 短超时毫秒?: number; 满超时毫秒?: number } = {},
): Promise<测试连接结果> {
  const startedAt = Date.now();
  const cfg = apiOverride ?? getSettings().接口;
  const base = normalizeBaseUrl(cfg.地址);
  if (!base) {
    return { 可用: false, 提示: '请先填写接口地址', 耗时毫秒: 0, 探测: ['配置校验：缺少接口地址'] };
  }
  if (!cfg.模型) {
    return { 可用: false, 提示: '请先选择模型', 耗时毫秒: 0, 探测: ['配置校验：尚未选择模型'] };
  }
  const 流式 = cfg.流式 ?? false;
  const 最大token = cfg.最大token;
  const 允许直连 = cfg.直连 ?? true;
  const 短预算 = Math.min(短探测预算, Math.max(16, 最大token));
  const 短超时 = options.短超时毫秒 ?? 测试探测超时毫秒;
  const 满超时 = options.满超时毫秒 ?? 测试满预算超时毫秒;
  const 实际方式 = () => (允许直连 ? (直连降级 ? '酒馆转发（直连已降级）' : '直连') : '酒馆转发');
  const 探测: string[] = [
    `目标：${maskBaseUrl(base)} · 模型=${cfg.模型} · 方式=${实际方式()} · 流式=${流式 ? '开' : '关'} · 最大token=${最大token}`,
  ];

  const 试探 = async (预算: number, 超时: number): Promise<{ 正文: string; 错: string; 耗时: number }> => {
    const t0 = Date.now();
    try {
      const 正文 = await chatCompletion([{ role: 'user', content: '收到请只回复两个字: 成功' }], {
        api: cfg,
        max_tokens: 预算,
        timeoutMs: 超时,
      });
      return { 正文, 错: '', 耗时: Date.now() - t0 };
    } catch (error) {
      return { 正文: '', 错: error instanceof Error ? error.message : String(error), 耗时: Date.now() - t0 };
    }
  };

  const 第一步 = await 试探(短预算, 短超时);
  if (第一步.正文) {
    const 预览 = 第一步.正文.trim().slice(0, 40);
    探测.push(`小预算探测(max_tokens=${短预算}, ${实际方式()}, ${格式化秒(第一步.耗时)})：成功 →「${预览}」`);
    return {
      可用: true,
      回复: 第一步.正文,
      提示: `连接成功（${实际方式()}，${格式化秒(第一步.耗时)}）：${预览}`,
      耗时毫秒: Date.now() - startedAt,
      探测,
    };
  }

  探测.push(`小预算探测(max_tokens=${短预算}, ${实际方式()}, ${格式化秒(第一步.耗时)})：失败 → ${第一步.错}`);
  const 是正文空 = /没有找到有效的正文|正文内容|正文为空/i.test(第一步.错);

  if (是正文空 && 最大token > 短预算) {
    const 第二步 = await 试探(最大token, 满超时);
    if (第二步.正文) {
      const 预览 = 第二步.正文.trim().slice(0, 40);
      探测.push(`满预算复测(max_tokens=${最大token}, ${实际方式()}, ${格式化秒(第二步.耗时)})：成功 →「${预览}」`);
      return {
        可用: true,
        回复: 第二步.正文,
        提示: `连接成功（推理模型，${实际方式()}：小预算 ${短预算} 被思维链占满，当前最大输出Token ${最大token} 已验证通过，耗时 ${格式化秒(第二步.耗时)}）：${预览}`,
        耗时毫秒: Date.now() - startedAt,
        探测,
      };
    }
    探测.push(`满预算复测(max_tokens=${最大token}, ${实际方式()}, ${格式化秒(第二步.耗时)})：失败 → ${第二步.错}`);
    const 补充 = 流式 && /超时|无响应/i.test(第二步.错) ? '（当前开启了「流式输出」，建议先关闭流式再测一次）' : '';
    return {
      可用: false,
      提示: `测试失败（${格式化秒(Date.now() - startedAt)}）：${第二步.错}${补充}`,
      耗时毫秒: Date.now() - startedAt,
      探测,
    };
  }

  const 补充 = 流式 && /超时|无响应/i.test(第一步.错) ? '（当前开启了「流式输出」，建议先关闭流式再测一次）' : '';
  return {
    可用: false,
    提示: `测试失败（${格式化秒(Date.now() - startedAt)}）：${第一步.错}${补充}`,
    耗时毫秒: Date.now() - startedAt,
    探测,
  };
}
