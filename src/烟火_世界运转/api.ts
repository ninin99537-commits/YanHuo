import { useHost } from './host';
import { getSettings } from './settings';
import type { ApiConfig } from './schema';
import { toastWarning } from './toast';

export const 直连超时 = 300_000;
export const 兜底超时毫秒 = 7 * 60 * 1000;
export const 短探测预算 = 512;
export const 测试探测超时毫秒 = 60 * 1000;
export const 测试满预算超时毫秒 = 120 * 1000;

let 直连降级 = false;
export const 直连是否已降级 = (): boolean => 直连降级;
export const 重置直连降级 = (): void => { 直连降级 = false; };

export function normalizeBaseUrl(url: string): string {
  const raw = (url ?? '').trim();
  if (!raw) return '';
  if (raw.endsWith('#')) return raw.slice(0, -1).trim().replace(/\/+$/, '');
  const trimmed = raw.replace(/\/+$/, '');
  return !trimmed ? '' : /\/v\d+(?:[a-z]+\d*)?(?:\/|$)/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

export function maskBaseUrl(url: string): string {
  return String(url || '').trim().replace(/([?&](?:key|token|api_key|apiKey|apikey)=)[^&]*/gi, '$1***');
}

const 直连请求头 = (k: string): Record<string, string> => { const key = String(k ?? '').trim(); return key ? { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` } : { 'Content-Type': 'application/json' }; };
const 可读错误 = (status: number, body: string): string => {
  let msg = String(body ?? '').slice(0, 300);
  try { const d = JSON.parse(body); if (d?.error?.message ?? d?.message) msg = String(d?.error?.message ?? d?.message).slice(0, 300); } catch { /* ignore */ }
  return `${status}: ${msg || '未知错误'}`;
};
const 取正文 = (ch: any): string => {
  const c = ch?.message?.content;
  if (typeof c === 'string' && c) return c;
  if (Array.isArray(c)) { const p = c.map((x: any) => (typeof x === 'string' ? x : x?.text ?? x?.content ?? '')).filter(Boolean).join(''); if (p) return p; }
  return [ch?.text, ch?.message?.text, ch?.message?.content_text].find(v => typeof v === 'string' && v) ?? '';
};
const 空正文说明 = (ch: any, data: any) => {
  const f = ch?.finish_reason, sum = JSON.stringify(data)?.slice(0, 300);
  return ch?.message?.reasoning_content
    ? `模型只返回了推理内容而没有正文(reasoning_content 非空, finish_reason=${f})。通常是「最大输出Token」被推理过程占满, 请调大, 或换不带思考的模型。\n响应摘要: ${sum}`
    : `choices 数量=${Array.isArray(data?.choices) ? data.choices.length : 0}, finish_reason=${f}, content 为空。请检查模型名是否正确。\n响应摘要: ${sum}`;
};
const 是连不上 = (e: unknown) => /Failed to fetch|NetworkError|Load failed|TypeError|无法连接到接口地址|CORS|跨域|ERR_NETWORK/i.test(e instanceof Error ? `${e.name} ${e.message}` : String(e));
function 标记直连降级(e: unknown): void {
  if (!直连降级) { 直连降级 = true; toastWarning('直连不通（接口多半不允许浏览器跨域），本次已自动改走酒馆转发。想固定用转发，可在设置里关掉「直连接口」。', '烟火'); }
  console.warn('[烟火] 直连不通, 自动改走酒馆转发:', e);
}
const reqCtx = (api?: Pick<ApiConfig, '模型' | '最大token' | '流式'>, way?: '直连' | '酒馆转发') => {
  const c = api ?? getSettings().接口;
  return `模型=${c.模型 || '(未选)'}, 最大token=${c.最大token}, 流式=${c.流式 ? '开' : '关'}${way ? `, 方式=${way}` : ''}`;
};
const policyHint = (m: string) => /violat|prohibit|policy|sensitive words|unsupported content|content filter/i.test(m)
  ? '\n(疑似被接口/模型的内容政策拦截——这类服务在请求输入层就会拒绝部分提示词, 可尝试换用其他模型)' : '';

export async function fetchModelList(apiOverride?: Pick<ApiConfig, '地址' | '密钥' | '直连'>): Promise<string[]> {
  const src = apiOverride ?? getSettings().接口, base = normalizeBaseUrl(src.地址);
  if (!base) throw Error('请先填写接口地址');
  if ((src.直连 ?? true) && !直连降级) {
    let res: Response | null = null;
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 30_000);
    try { res = await fetch(`${base}/models`, { headers: 直连请求头(src.密钥), signal: ctrl.signal }); }
    catch (e) {
      if (e instanceof Error && e.name === 'AbortError') throw Error('获取模型列表超时(30 秒)，请检查接口地址或网络状态', { cause: e });
      if (是连不上(e)) 标记直连降级(e);
      else throw Error('无法连接到接口地址, 请检查地址是否正确、或该接口是否允许浏览器跨域(CORS)', { cause: e });
    } finally { clearTimeout(timer); }
    if (res) {
      if (!res.ok) throw Error(`获取模型列表失败 (${可读错误(res.status, await res.text())})`);
      return ((await res.json())?.data ?? []).map((m: any) => (typeof m === 'string' ? m : m?.id)).filter((id: any): id is string => typeof id === 'string' && id.length > 0);
    }
  }
  try { return await useHost().model.list({ apiurl: base, key: src.密钥 }); }
  catch (e) { throw Error('通过酒馆服务器获取模型列表失败, 请检查地址与密钥', { cause: e }); }
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string; }
export interface ChatOptions { signal?: AbortSignal; temperature?: number; max_tokens?: number; api?: ApiConfig; timeoutMs?: number; }

export async function chatCompletion(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
  const cfg = options.api ?? getSettings().接口, { 地址, 密钥, 模型 } = cfg;
  const 温度 = options.temperature ?? cfg.温度, 最大token = options.max_tokens ?? cfg.最大token, 流式 = cfg.流式 ?? false;
  const base = normalizeBaseUrl(地址), sig = options.signal;
  if (!base) throw Error('请先填写接口地址');
  if (!模型) throw Error('请先选择模型');
  if (sig?.aborted) throw Error('用户已中断本次推进');

  if ((cfg.直连 ?? true) && !直连降级) {
    try { return await 直连请求({ base, 密钥, 模型, 温度, 最大token, 流式, messages, signal: sig, timeoutMs: options.timeoutMs ?? 直连超时 }); }
    catch (e) { if (sig?.aborted || !是连不上(e)) throw e; 标记直连降级(e); }
  }

  let userInput = '';
  const orderedPrompts: NonNullable<GenerateRawConfig['ordered_prompts']> = messages.map(m => ({ role: m.role, content: m.content }));
  if (messages.at(-1)?.role === 'user') { userInput = messages.at(-1)!.content; orderedPrompts.pop(); orderedPrompts.push('user_input'); }
  const genId = `yanhuo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const stop = () => { try { useHost().model.stop(genId); } catch { /* ignore */ } };
  let onCancel: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutMs = options.timeoutMs ?? 兜底超时毫秒;
  const cancelP = new Promise<never>((_, rej) => { if (sig) { onCancel = () => rej(Error('用户已中断本次推进')); sig.addEventListener('abort', onCancel, { once: true }); } });
  const timeoutP = new Promise<never>((_, rej) => {
    if (timeoutMs > 0) timer = setTimeout(() => { stop(); const m = Math.round(timeoutMs / 60000); rej(Error(`生成超时(已等待 ${m >= 1 ? `${m} 分钟` : `${Math.round(timeoutMs / 1000)} 秒`}无响应，已自动释放请求锁，请检查接口状态后重试)`)); }, timeoutMs);
  });
  sig?.addEventListener('abort', stop, { once: true });
  try {
    const res = await Promise.race([
      useHost().model.raw({ generation_id: genId, user_input: userInput, should_silence: true, should_stream: 流式, max_chat_history: 0, custom_api: { apiurl: base, key: 密钥.trim(), model: 模型, source: 'openai', temperature: 温度, max_tokens: 最大token }, ordered_prompts: orderedPrompts }),
      cancelP, timeoutP,
    ]);
    const content = typeof res === 'string' ? res : (res as { content?: string })?.content ?? '';
    if (!content) throw Error(`响应中没有找到有效的正文内容(${reqCtx({ 模型, 最大token, 流式 }, '酒馆转发')})。可能是推理模型把最大输出Token用尽(无正文), 或模型不支持当前参数。请调大「最大输出Token」或更换模型后重试。`);
    return content;
  } catch (e) {
    if (sig?.aborted) throw Error('用户已中断本次推进', { cause: e });
    if (e instanceof Error && /无法连接到|接口返回错误|响应中|获取模型|已自动释放请求锁|直连/.test(e.message)) throw e;
    if (e instanceof Error && /Gateway|timeout|time-out|超时/i.test(e.message)) throw Error(`生成超时(可能是模型思维链/推理过长或接口负载高)。调小「最大输出Token」后重试。原始错误: ${e.message}`, { cause: e });
    const msg = e instanceof Error ? e.message : String(e);
    throw Error(`通过酒馆服务器请求失败(${reqCtx({ 模型, 最大token, 流式 }, '酒馆转发')}): ${msg}${policyHint(msg)}`, { cause: e });
  } finally {
    if (timer !== null) clearTimeout(timer);
    sig?.removeEventListener('abort', stop);
    if (sig && onCancel) sig.removeEventListener('abort', onCancel);
  }
}

async function 直连请求(p: { base: string; 密钥: string; 模型: string; 温度: number; 最大token: number; 流式: boolean; messages: ChatMessage[]; signal?: AbortSignal; timeoutMs: number }): Promise<string> {
  const ext = p.signal, ctrl = new AbortController(), timeoutMs = p.timeoutMs > 0 ? p.timeoutMs : 直连超时;
  if (ext?.aborted) throw Error('用户已中断本次推进');
  const timer = setTimeout(() => ctrl.abort(), timeoutMs), onAbort = () => ctrl.abort();
  ext?.addEventListener('abort', onAbort, { once: true });
  const failAbort = (e: unknown): never => {
    if (ext?.aborted) throw Error('用户已中断本次推进', { cause: e });
    if (e instanceof Error && e.name === 'AbortError') throw Error(`直连请求超时(${Math.round(timeoutMs / 1000)} 秒)`, { cause: e });
    throw e;
  };
  try {
    let res: Response;
    try {
      res = await fetch(`${p.base}/chat/completions`, {
        method: 'POST', headers: 直连请求头(p.密钥), signal: ctrl.signal,
        body: JSON.stringify({ model: p.模型, messages: p.messages.map(m => ({ role: m.role, content: m.content })), stream: p.流式, temperature: p.温度, max_tokens: p.最大token }),
      });
    } catch (e) {
      if (ext?.aborted || (e instanceof Error && e.name === 'AbortError')) return failAbort(e);
      throw Error(`无法连接到接口地址(${reqCtx({ 模型: p.模型, 最大token: p.最大token, 流式: p.流式 }, '直连')}), 请检查地址是否正确、或该接口是否允许浏览器跨域(CORS)`, { cause: e });
    }
    if (!res.ok) { const err = 可读错误(res.status, await res.text()); throw Error(`接口返回错误 (${err})${policyHint(err)}`); }
    if (p.流式) {
      if (!res.body) throw Error('接口不支持流式响应(body 为空), 请关闭「流式输出」后重试');
      const reader = res.body.getReader(), dec = new TextDecoder();
      let content = '', reasoning = '', buf = '', streamErr = '';
      const parseEvent = (raw: string) => {
        const d = raw.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, '')).join('\n').trim();
        if (!d || d === '[DONE]') return;
        let obj: any;
        try { obj = JSON.parse(d); } catch { return; }
        if (obj?.error) {
          const m = String(typeof obj.error === 'string' ? obj.error : obj.error?.message ?? JSON.stringify(obj.error));
          streamErr = `接口返回错误: ${m.slice(0, 300)}${policyHint(m)}`;
          return;
        }
        const delta = obj?.choices?.[0]?.delta ?? {};
        if (typeof delta.content === 'string') content += delta.content;
        const r = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : '';
        if (r) reasoning += r;
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          for (let i = buf.search(/\r?\n\r?\n/); i >= 0; i = buf.search(/\r?\n\r?\n/)) { parseEvent(buf.slice(0, i)); buf = buf.slice(i).replace(/^\r?\n\r?\n/, ''); }
        }
        buf += dec.decode();
        if (buf.trim()) parseEvent(buf);
      } catch (e) { return failAbort(e); }
      if (streamErr) throw Error(streamErr);
      if (!content) throw Error(reasoning.length ? `响应中没有找到有效的正文内容。模型只返回了推理内容(${reasoning.length} 字)而没有正文, 通常是「最大输出Token」被推理占满, 请调大。` : `响应中没有找到有效的正文内容(${reqCtx({ 模型: p.模型, 最大token: p.最大token, 流式: p.流式 }, '直连')})。请检查模型名是否正确、是否支持当前参数。`);
      return content;
    }
    const rawBody = await res.text();
    let data: any;
    try { data = JSON.parse(rawBody); }
    catch (e) { throw Error(`接口返回了非 JSON 响应 (HTTP ${res.status}): ${rawBody.slice(0, 200) || '(空)'}`, { cause: e }); }
    if (data?.error) { const m = String(typeof data.error === 'string' ? data.error : data.error?.message ?? JSON.stringify(data.error)); throw Error(`接口返回错误: ${m.slice(0, 300)}${policyHint(m)}`); }
    const content = 取正文(data?.choices?.[0]);
    if (!content) throw Error(`响应中没有找到有效的正文内容。${空正文说明(data?.choices?.[0], data)}`);
    return content;
  } finally { clearTimeout(timer); ext?.removeEventListener('abort', onAbort); }
}

export interface 测试连接结果 { 可用: boolean; 回复?: string; 提示: string; 耗时毫秒: number; 探测: string[]; }
const fmtSec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

export async function 测试连接(apiOverride?: ApiConfig, options: { 短超时毫秒?: number; 满超时毫秒?: number } = {}): Promise<测试连接结果> {
  const tStart = Date.now(), cfg = apiOverride ?? getSettings().接口, base = normalizeBaseUrl(cfg.地址);
  if (!base) return { 可用: false, 提示: '请先填写接口地址', 耗时毫秒: 0, 探测: ['配置校验：缺少接口地址'] };
  if (!cfg.模型) return { 可用: false, 提示: '请先选择模型', 耗时毫秒: 0, 探测: ['配置校验：尚未选择模型'] };
  const 流式 = cfg.流式 ?? false, 最大token = cfg.最大token, 短预算 = Math.min(短探测预算, Math.max(16, 最大token));
  const 方式 = () => ((cfg.直连 ?? true) ? (直连降级 ? '酒馆转发（直连已降级）' : '直连') : '酒馆转发');
  const 探测 = [`目标：${maskBaseUrl(base)} · 模型=${cfg.模型} · 方式=${方式()} · 流式=${流式 ? '开' : '关'} · 最大token=${最大token}`];
  const probe = async (budget: number, timeout: number) => {
    const t0 = Date.now();
    try { return { text: await chatCompletion([{ role: 'user', content: '收到请只回复两个字: 成功' }], { api: cfg, max_tokens: budget, timeoutMs: timeout }), err: '', ms: Date.now() - t0 }; }
    catch (e) { return { text: '', err: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 }; }
  };
  const failRes = (err: string): 测试连接结果 => ({
    可用: false, 耗时毫秒: Date.now() - tStart, 探测,
    提示: `测试失败（${fmtSec(Date.now() - tStart)}）：${err}${流式 && /超时|无响应/i.test(err) ? '（当前开启了「流式输出」，建议先关闭流式再测一次）' : ''}`,
  });

  const r1 = await probe(短预算, options.短超时毫秒 ?? 测试探测超时毫秒);
  if (r1.text) {
    const pre = r1.text.trim().slice(0, 40);
    探测.push(`小预算探测(max_tokens=${短预算}, ${方式()}, ${fmtSec(r1.ms)})：成功 →「${pre}」`);
    return { 可用: true, 回复: r1.text, 提示: `连接成功（${方式()}，${fmtSec(r1.ms)}）：${pre}`, 耗时毫秒: Date.now() - tStart, 探测 };
  }
  探测.push(`小预算探测(max_tokens=${短预算}, ${方式()}, ${fmtSec(r1.ms)})：失败 → ${r1.err}`);
  if (/没有找到有效的正文|正文内容|正文为空/i.test(r1.err) && 最大token > 短预算) {
    const r2 = await probe(最大token, options.满超时毫秒 ?? 测试满预算超时毫秒);
    if (r2.text) {
      const pre = r2.text.trim().slice(0, 40);
      探测.push(`满预算复测(max_tokens=${最大token}, ${方式()}, ${fmtSec(r2.ms)})：成功 →「${pre}」`);
      return { 可用: true, 回复: r2.text, 提示: `连接成功（推理模型，${方式()}：小预算 ${短预算} 被思维链占满，当前最大输出Token ${最大token} 已验证通过，耗时 ${fmtSec(r2.ms)}）：${pre}`, 耗时毫秒: Date.now() - tStart, 探测 };
    }
    探测.push(`满预算复测(max_tokens=${最大token}, ${方式()}, ${fmtSec(r2.ms)})：失败 → ${r2.err}`);
    return failRes(r2.err);
  }
  return failRes(r1.err);
}
