// 烟火 · 平台边界(host)：SillyTavern 原生扩展版本（不依赖酒馆助手）
// 这是唯一直接调用酒馆上下文/后端接口的地方。数据仍落在酒馆原生的
// extension_settings.variables.global / chat_metadata.variables / message.variables，
// 所以从酒馆助手脚本版切过来时，已有设置与聊天数据可继续读取。
import _ from 'lodash';
import { klona } from 'klona';

interface HostVars {
  get(option: VariableOption): Record<string, any>;
  update(updater: (vars: Record<string, any>) => Record<string, any>, option: VariableOption): Record<string, any>;
  del(path: string, option: VariableOption): { variables: Record<string, any>; delete_occurred: boolean };
  insertOrAssign(variables: Record<string, any>, option: VariableOption): Record<string, any>;
  scriptId(): string;
}

interface HostChat {
  messages(range: number | string, options?: Omit<GetChatMessagesOption, 'include_swipes'> & { include_swipes?: false }): ChatMessage[];
  lastMessageId(): number;
  currentChatId(): string | null;
  currentSwipe(messageId: number): number;
}

interface HostEvents {
  onMessageReceived(listener: (messageId: number) => void): EventOnReturn;
  onMessageDeleted(listener: () => void): EventOnReturn;
  onMessageSwiped(listener: (messageId?: number) => void): EventOnReturn;
  onChatChanged(listener: (chatId: string) => void): EventOnReturn;
  emit?(eventName: string, payload?: unknown): void;
}

interface HostPersona {
  name(): string | null;
  description(): string;
}

interface HostModel {
  list(api: { apiurl: string; key?: string }): Promise<string[]>;
  raw(config: GenerateRawConfig): Promise<string | GenerateDetailedResult>;
  stop(generationId: string): boolean;
}

interface HostMacros { expand(text: string): string; }

interface HostEjs {
  prepareContext(): Promise<Record<string, any>>;
  evaluate(text: string, env: Record<string, any>): Promise<string | null>;
  syntaxError(text: string): Promise<string>;
}

interface HostWorldbook {
  boundNames(): { primary: string | null; additional: string[] };
  boundNamesOf?(name: string): { primary: string | null; additional: string[] };
  groupMemberNames?(): string[];
  chatName(): string | null;
  getOrCreateChat?(): Promise<string>;
  globalNames(): string[];
  entries(name: string): Promise<WorldbookEntry[]>;
  update(name: string, updater: (entries: WorldbookEntry[]) => TypeFest.PartialDeep<WorldbookEntry>[]): Promise<void>;
  create(name: string, entries: TypeFest.PartialDeep<WorldbookEntry>[]): Promise<void>;
  remove(name: string, predicate: (entry: WorldbookEntry) => boolean): Promise<void>;
}

interface HostAcu { tables(): any; }

interface Host {
  vars: HostVars;
  chat: HostChat;
  events: HostEvents;
  worldbook: HostWorldbook;
  persona: HostPersona;
  model: HostModel;
  macros: HostMacros;
  ejs: HostEjs;
  acu: HostAcu;
}

/** SillyTavern.getContext() 的返回值。按实际用到的字段声明，避免把酒馆内部类型绑死。 */
interface 酒馆上下文 {
  chat: any[];
  chatMetadata: Record<string, any>;
  extensionSettings: Record<string, any>;
  eventSource: any;
  eventTypes: Record<string, string>;
  powerUserSettings: Record<string, any>;
  characters: any[];
  characterId: number | null;
  groups: any[];
  groupId: any;
  name1?: string;
  name2?: string;
  getWorldInfoNames(): string[];
  loadWorldInfo(name: string): Promise<any>;
  saveWorldInfo(name: string, data: any, immediately?: boolean): Promise<void> | void;
  updateWorldInfoList?(): Promise<void> | void;
  saveSettingsDebounced(): void;
  saveMetadata?(): Promise<void> | void;
  saveMetadataDebounced?(): void;
  saveChat?(): Promise<void>;
  substituteParams(text: string): string;
  getCurrentChatId(): string | null;
  getRequestHeaders(): Record<string, string>;
}

const 扩展标识 = 'yanhuo-extension';

function 取上下文(): 酒馆上下文 {
  const 根 = globalThis as any;
  const 上下文 = 根.SillyTavern?.getContext?.();
  if (!上下文) throw Error('SillyTavern 上下文尚未就绪');
  return 上下文 as 酒馆上下文;
}

const 拷贝 = <T>(值: T): T => (值 === undefined || 值 === null ? 值 : klona(值));
const 是对象 = (值: unknown): 值 is Record<string, any> => Boolean(值 && typeof 值 === 'object' && !Array.isArray(值));

// ---------------------------------------------------------------------------
// 变量：global / chat / message 沿用酒馆助手的存储位置；character 只读兼容 EJS 环境。
// ---------------------------------------------------------------------------

function 全局变量容器(): Record<string, any> {
  const ctx = 取上下文();
  if (!是对象(ctx.extensionSettings)) ctx.extensionSettings = {};
  const 设置 = ctx.extensionSettings;
  if (!是对象(设置.variables)) 设置.variables = {};
  if (!是对象(设置.variables.global)) 设置.variables.global = {};
  return 设置.variables.global;
}

function 角色变量(ctx: 酒馆上下文): Record<string, any> {
  const 角色 = ctx.characterId !== null && ctx.characterId !== undefined ? ctx.characters?.[ctx.characterId] : null;
  let 数据 = 角色?.data?.extensions?.tavern_helper;
  if (Array.isArray(数据)) {
    try { 数据 = Object.fromEntries(数据); } catch { 数据 = null; }
  }
  const 变量表 = 是对象(数据) ? 数据.variables : undefined;
  return 是对象(变量表) ? 变量表 : {};
}

let 聊天保存定时器: ReturnType<typeof setTimeout> | null = null;
function 排程保存聊天(): void {
  if (聊天保存定时器 !== null) clearTimeout(聊天保存定时器);
  聊天保存定时器 = setTimeout(() => {
    聊天保存定时器 = null;
    try { void Promise.resolve(取上下文().saveChat?.()).catch(() => {}); } catch { /* 忽略保存异常 */ }
  }, 400);
}
function 立即保存聊天(): void {
  if (聊天保存定时器 !== null) { clearTimeout(聊天保存定时器); 聊天保存定时器 = null; }
  try { void Promise.resolve(取上下文().saveChat?.()).catch(() => {}); } catch { /* 忽略保存异常 */ }
}
function 保存元数据(): void {
  const ctx = 取上下文();
  try {
    if (typeof ctx.saveMetadataDebounced === 'function') ctx.saveMetadataDebounced();
    else void Promise.resolve(ctx.saveMetadata?.()).catch(() => {});
  } catch { /* 忽略元数据保存异常 */ }
}
function 保存设置(): void {
  try { 取上下文().saveSettingsDebounced(); } catch { /* 忽略设置保存异常 */ }
}

function 取消息对象(ctx: 酒馆上下文, option: VariableOptionMessage): any {
  const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
  if (option.message_id === undefined || option.message_id === 'latest') {
    const 可见 = chat.filter((m: any) => !m?.is_system);
    return 可见[可见.length - 1];
  }
  const id = Number(option.message_id);
  if (!Number.isFinite(id) || id < -chat.length || id >= chat.length) {
    throw Error(`提供的消息楼层号 '${option.message_id}' 超出了范围 [${-chat.length}, ${chat.length})`);
  }
  return chat[id < 0 ? chat.length + id : id];
}

function 读消息变量(msg: any): Record<string, any> {
  if (!msg) return {};
  const 槽 = msg.variables?.[msg.swipe_id ?? 0];
  return 是对象(槽) ? 槽 : {};
}

function 准备消息变量槽(msg: any): Record<string, any>[] {
  const 条数 = Math.max(1, Array.isArray(msg.swipes) ? msg.swipes.length : 1);
  if (Array.isArray(msg.variables)) {
    while (msg.variables.length < 条数) msg.variables.push({});
  } else if (是对象(msg.variables)) {
    const 旧 = msg.variables;
    msg.variables = Array.from({ length: 条数 }, (_v, i) => (是对象(旧[i]) ? 旧[i] : {}));
  } else {
    msg.variables = Array.from({ length: 条数 }, () => ({}));
  }
  return msg.variables;
}

function 读取变量(option: VariableOption): Record<string, any> {
  const ctx = 取上下文();
  switch (option.type) {
    case 'global': return 全局变量容器();
    case 'chat': return ctx.chatMetadata?.variables ?? {};
    case 'message': return 读消息变量(取消息对象(ctx, option));
    case 'character': return 角色变量(ctx);
    default: return {};
  }
}

function 写入变量(option: VariableOption, 值: Record<string, any>): Record<string, any> {
  switch (option.type) {
    case 'global': {
      全局变量容器();
      取上下文().extensionSettings.variables.global = 值;
      保存设置();
      return 值;
    }
    case 'chat': {
      const ctx = 取上下文();
      if (!是对象(ctx.chatMetadata)) throw Error('当前没有打开的聊天');
      ctx.chatMetadata.variables = 值;
      保存元数据();
      return 值;
    }
    case 'message': {
      const ctx = 取上下文();
      const msg = 取消息对象(ctx, option);
      if (!msg) throw Error('当前没有可写入的消息楼层');
      const 槽们 = 准备消息变量槽(msg);
      const 下标 = Math.min(Math.max(0, Number(msg.swipe_id ?? 0) || 0), 槽们.length - 1);
      槽们[下标] = 值;
      排程保存聊天();
      return 值;
    }
    default: return {};
  }
}

function 更改变量(option: VariableOption, updater: (当前: Record<string, any>) => Record<string, any>): Record<string, any> {
  const 当前 = 读取变量(option);
  const 副本 = 拷贝(当前) ?? {};
  const 结果 = updater(是对象(副本) ? 副本 : {});
  const 下一 = 是对象(结果) ? 结果 : 副本;
  if (option.type === 'global' || option.type === 'chat' || option.type === 'message') return 写入变量(option, 下一);
  return 下一;
}

const 变量: HostVars = {
  get: option => 拷贝(读取变量(option)) ?? {},
  update: (updater, option) => 更改变量(option, updater),
  del: (path, option) => {
    let 删除发生 = false;
    const 结果 = 更改变量(option, 当前 => {
      删除发生 = _.unset(当前, path);
      return 当前;
    });
    return { variables: 结果, delete_occurred: 删除发生 };
  },
  insertOrAssign: (变量们, option) => 更改变量(option, 当前 =>
    _.mergeWith(当前, 变量们, (_目标, 来源) => (Array.isArray(来源) ? 来源 : undefined)),
  ),
  scriptId: () => 扩展标识,
};

// ---------------------------------------------------------------------------
// 聊天：把酒馆原生 chat 条目转换成烟火使用的 ChatMessage 形状。
// ---------------------------------------------------------------------------

function 解析区间(输入: number | string, 最小: number, 最大: number): { start: number; end: number } | null {
  const 归一 = (n: number) => Math.min(最大, Math.max(最小, n < 0 ? 最大 + n + 1 : n));
  if (typeof 输入 === 'number') {
    if (!Number.isFinite(输入)) return null;
    const v = 归一(Math.trunc(输入));
    return { start: v, end: v };
  }
  const 文本 = String(输入 ?? '').trim();
  if (/^-?\d+$/.test(文本)) {
    const v = 归一(Number(文本));
    return { start: v, end: v };
  }
  const 匹配 = 文本.match(/^(-?\d+)-(-?\d+)$/);
  if (!匹配) return null;
  const a = 归一(Number(匹配[1])), b = 归一(Number(匹配[2]));
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

function 消息角色(msg: any): 'user' | 'assistant' | 'system' {
  if (msg?.extra?.type === 'narrator') return 'system';
  return msg?.is_user ? 'user' : 'assistant';
}

function 楼层下标(ctx: 酒馆上下文, messageId: number): number | null {
  const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
  if (!Number.isFinite(messageId)) return null;
  const id = Math.trunc(messageId);
  const index = id < 0 ? chat.length + id : id;
  return index >= 0 && index < chat.length ? index : null;
}

function 转换消息(msg: any, 楼层: number, 选项: GetChatMessagesOption): ChatMessage | null {
  if (!msg) return null;
  const 角色 = 消息角色(msg);
  if (选项.role && 选项.role !== 'all' && 选项.role !== 角色) return null;
  const 隐藏 = Boolean(msg.is_system);
  if (选项.hide_state === 'hidden' && !隐藏) return null;
  if (选项.hide_state === 'unhidden' && 隐藏) return null;
  const swipeId = Number.isFinite(Number(msg.swipe_id)) ? Number(msg.swipe_id) : 0;
  const swipes: string[] = Array.isArray(msg.swipes) && msg.swipes.length > 0 ? msg.swipes.map(String) : [String(msg.mes ?? '')];
  const variables = Array.isArray(msg.variables) ? msg.variables : [];
  const swipesData = swipes.map((_v, i) => (是对象(variables[i]) ? variables[i] : {}));
  const swipesInfo = swipes.map((_v, i) => (是对象(msg.swipe_info?.[i]) ? msg.swipe_info[i] : (i === swipeId ? msg.extra ?? {} : {})));
  const extra = swipesInfo[swipeId] ?? msg.extra ?? {};
  const data = swipesData[swipeId] ?? {};
  return {
    message_id: 楼层,
    name: String(msg.name ?? ''),
    role: 角色,
    is_hidden: 隐藏,
    message: String(msg.mes ?? ''),
    data,
    extra,
    swipe_id: swipeId,
    swipes,
    swipes_data: swipesData,
    swipes_info: swipesInfo,
  } as any;
}

const 聊天: HostChat = {
  messages: (range, options = {}) => {
    const ctx = 取上下文();
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    if (chat.length === 0) return [];
    const 区间 = 解析区间(range, 0, chat.length - 1);
    if (!区间) return [];
    const 完整选项: GetChatMessagesOption = { role: options.role ?? 'all', hide_state: options.hide_state ?? 'all', include_swipes: options.include_swipes ?? false };
    const 结果: ChatMessage[] = [];
    for (let i = 区间.start; i <= 区间.end; i++) {
      const 项 = 转换消息(chat[i], i, 完整选项);
      if (项) 结果.push(拷贝(项)!);
    }
    return 结果;
  },
  lastMessageId: () => {
    const chat = 取上下文().chat;
    return Array.isArray(chat) ? chat.length - 1 : -1;
  },
  currentChatId: () => {
    try { return 取上下文().getCurrentChatId() ?? null; } catch { return null; }
  },
  currentSwipe: messageId => {
    const ctx = 取上下文();
    const index = 楼层下标(ctx, messageId);
    const msg = index === null ? undefined : ctx.chat?.[index];
    if (!msg) throw Error(`楼层 #${messageId} 无法读取当前分支`);
    const id = Number(msg.swipe_id);
    return Number.isFinite(id) ? id : 0;
  },
};

// ---------------------------------------------------------------------------
// 事件：直接挂在酒馆的 eventSource 上。
// ---------------------------------------------------------------------------

function 监听事件(事件名: string, listener: (...args: any[]) => void): EventOnReturn {
  const 事件源 = 取上下文().eventSource;
  if (!事件源 || typeof 事件源.on !== 'function') throw Error('酒馆事件源不可用');
  const 包装 = (...args: any[]) => {
    try { listener(...args); } catch (error) { console.error(`[烟火] 事件 ${事件名} 处理失败:`, error); }
  };
  事件源.on(事件名, 包装);
  return {
    stop: () => {
      try {
        if (typeof 事件源.removeListener === 'function') 事件源.removeListener(事件名, 包装);
        else if (typeof 事件源.off === 'function') 事件源.off(事件名, 包装);
      } catch { /* 忽略解绑异常 */ }
    },
  } as EventOnReturn;
}

const 事件: HostEvents = {
  onMessageReceived: listener => 监听事件(取上下文().eventTypes.MESSAGE_RECEIVED ?? 'message_received', listener),
  onMessageDeleted: listener => 监听事件(取上下文().eventTypes.MESSAGE_DELETED ?? 'message_deleted', listener),
  onMessageSwiped: listener => 监听事件(取上下文().eventTypes.MESSAGE_SWIPED ?? 'message_swiped', listener),
  onChatChanged: listener => 监听事件(取上下文().eventTypes.CHAT_CHANGED ?? 'chat_changed', listener),
  emit: (eventName, payload) => {
    try { void 取上下文().eventSource?.emit?.(eventName, payload); } catch { /* 忽略派发异常 */ }
  },
};

// ---------------------------------------------------------------------------
// persona：原生上下文不暴露 user_avatar；直接读酒馆 personas.js 的导出，取不到时退回同名头像推断。
// ---------------------------------------------------------------------------

let 头像模块: any = null;
let 头像模块请求: Promise<any> | null = null;
function 触发头像模块加载(): any {
  if (头像模块 || 头像模块请求) return 头像模块;
  try {
    const 路径 = '/scripts/personas.js';
    // @ts-ignore 运行时原生动态导入，webpack 保持原样
    头像模块请求 = import(/* webpackIgnore: true */ 路径)
      .then((m: any) => { 头像模块 = m; return m; })
      .catch(() => null);
  } catch { /* 忽略 */ }
  return 头像模块;
}

function 当前头像(ctx: 酒馆上下文): string | null {
  const 模块 = 触发头像模块加载();
  const 实时 = typeof 模块?.user_avatar === 'string' ? 模块.user_avatar : '';
  if (实时) return 实时;
  const 设置 = ctx.powerUserSettings ?? {};
  const 锁定 = ctx.chatMetadata?.persona;
  if (typeof 锁定 === 'string' && 锁定 && 设置.personas && 设置.personas[锁定] !== undefined) return 锁定;
  const 名 = ctx.name1;
  const 头像们 = Object.keys(设置.personas ?? {});
  const 同名 = 头像们.filter(头像 => 设置.personas[头像] === 名);
  if (同名.length === 1) return 同名[0];
  if (设置.default_persona && 设置.personas?.[设置.default_persona] === 名) return 设置.default_persona;
  return 同名[0] ?? null;
}

const 玩家: HostPersona = {
  name: () => {
    const ctx = 取上下文();
    const 头像 = 当前头像(ctx);
    const 设置 = ctx.powerUserSettings ?? {};
    const 名 = 头像 ? 设置.personas?.[头像] : undefined;
    return 名 !== undefined ? String(名) : (ctx.name1 ?? null);
  },
  description: () => {
    const ctx = 取上下文();
    const 头像 = 当前头像(ctx);
    return String(头像 ? ctx.powerUserSettings?.persona_descriptions?.[头像]?.description ?? '' : '');
  },
};

// ---------------------------------------------------------------------------
// 模型：走酒馆原生的转发端点（与酒馆助手同一后端），直连仍由 api.ts 自己 fetch。
// ---------------------------------------------------------------------------

const 在途生成 = new Map<string, AbortController>();

const 截断错误文案 = '输出被截断(finish_reason=length): 已达「最大输出Token」上限，请调大最大输出Token或精简追踪名单；本轮不自动重试';

function 提取正文(data: any): string {
  const choice = data?.choices?.[0];
  const c = choice?.message?.content ?? choice?.text ?? choice?.message?.content_text;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x: any) => (typeof x === 'string' ? x : x?.text ?? x?.content ?? '')).join('');
  return '';
}

function 解析流式文本(全文: string): { 正文: string; 结束原因: string; 错误?: string } {
  let 正文 = '', 思考 = '', 结束原因 = '';
  const 处理 = (载荷: string) => {
    if (!载荷 || 载荷 === '[DONE]') return;
    let 数据: any;
    try { 数据 = JSON.parse(载荷); } catch { return; }
    if (数据?.error) {
      const 消息 = typeof 数据.error === 'string' ? 数据.error : (数据.error?.message ?? JSON.stringify(数据.error));
      throw Error(消息);
    }
    const choice = 数据?.choices?.[0];
    if (typeof choice?.finish_reason === 'string' && choice.finish_reason) 结束原因 = choice.finish_reason;
    const 增量 = choice?.delta ?? choice?.message ?? {};
    if (typeof 增量.content === 'string') 正文 += 增量.content;
    else if (Array.isArray(增量.content)) 正文 += 增量.content.map((x: any) => (typeof x === 'string' ? x : x?.text ?? '')).join('');
    if (typeof 增量.reasoning_content === 'string') 思考 += 增量.reasoning_content;
    if (typeof choice?.text === 'string') 正文 += choice.text;
  };
  if (/(^|\n)data:/i.test(全文)) {
    for (const 块 of 全文.split(/\r?\n\r?\n/)) {
      const 载荷 = 块.split(/\r?\n/).filter(行 => 行.startsWith('data:')).map(行 => 行.slice(5).replace(/^ /, '')).join('\n').trim();
      处理(载荷);
    }
  } else {
    try {
      const 数据 = JSON.parse(全文);
      if (数据?.error) throw Error(typeof 数据.error === 'string' ? 数据.error : (数据.error?.message ?? JSON.stringify(数据.error)));
      const choice = 数据?.choices?.[0];
      if (typeof choice?.finish_reason === 'string') 结束原因 = choice.finish_reason;
      正文 = 提取正文(数据);
    } catch (error) {
      if (error instanceof Error && !/JSON/.test(error.message)) throw error;
      throw Error(`无法解析接口响应: ${全文.slice(0, 300)}`);
    }
  }
  return { 正文, 结束原因, 错误: 正文 ? undefined : (思考 ? `模型只返回了推理内容(${思考.length}字)而没有正文, 通常是「最大输出Token」被推理占满, 请调大最大输出Token。` : undefined) };
}

function 组成消息(config: GenerateRawConfig): Array<{ role: string; content: string }> {
  const 消息们: Array<{ role: string; content: string }> = [];
  let 用户输入已放 = false;
  for (const 项 of (config.ordered_prompts ?? []) as any[]) {
    if (项 === 'user_input') {
      if (config.user_input) 消息们.push({ role: 'user', content: String(config.user_input) });
      用户输入已放 = true;
      continue;
    }
    if (项 && typeof 项 === 'object' && typeof 项.content === 'string' && 项.role) {
      消息们.push({ role: String(项.role), content: 项.content });
    }
  }
  if (!用户输入已放 && config.user_input) 消息们.push({ role: 'user', content: String(config.user_input) });
  return 消息们;
}

const 模型: HostModel = {
  list: async (api) => {
    const ctx = 取上下文();
    const 响应 = await fetch('/api/backends/chat-completions/status', {
      method: 'POST',
      headers: ctx.getRequestHeaders(),
      cache: 'no-cache',
      body: JSON.stringify({
        reverse_proxy: String(api.apiurl ?? '').trim(),
        proxy_password: String(api.key ?? '').trim(),
        chat_completion_source: 'openai',
      }),
    });
    const 文本 = await 响应.text();
    if (!响应.ok) throw Error(`酒馆服务器获取模型列表失败 (${响应.status}): ${文本.slice(0, 300)}`);
    let 数据: any;
    try { 数据 = JSON.parse(文本); } catch { throw Error(`模型列表返回的不是 JSON: ${文本.slice(0, 200)}`); }
    if (数据?.error) throw Error(typeof 数据.error === 'string' ? 数据.error : (数据.error?.message ?? JSON.stringify(数据.error)));
    const 名单: string[] = (Array.isArray(数据?.data) ? 数据.data : [])
      .map((m: any) => String(m?.id ?? m?.name ?? '').trim())
      .filter((id: string) => id.length > 0);
    return [...new Set(名单)].sort();
  },
  raw: async (config) => {
    const ctx = 取上下文();
    const 接口 = (config.custom_api ?? {}) as any;
    const 地址 = String(接口.apiurl ?? '').trim().replace(/\/+$/, '');
    const 模型名 = String(接口.model ?? '').trim();
    if (!地址) throw Error('请先填写接口地址');
    if (!模型名) throw Error('请先选择模型');
    const 消息们 = 组成消息(config);
    if (消息们.length === 0) throw Error('没有可发送的提示词');
    const 控制器 = new AbortController();
    const 生成号 = String(config.generation_id ?? `yanhuo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    在途生成.set(生成号, 控制器);
    try {
      const 响应 = await fetch('/api/backends/chat-completions/generate', {
        method: 'POST',
        headers: ctx.getRequestHeaders(),
        signal: 控制器.signal,
        body: JSON.stringify({
          chat_completion_source: 'openai',
          reverse_proxy: 地址,
          proxy_password: String(接口.key ?? '').trim(),
          model: 模型名,
          messages: 消息们,
          stream: Boolean(config.should_stream),
          temperature: 接口.temperature,
          max_tokens: 接口.max_tokens,
        }),
      });
      const 全文 = await 响应.text();
      if (!响应.ok) throw Error(`酒馆转发请求失败 (${响应.status}): ${全文.slice(0, 400)}`);
      if (config.should_stream) {
        const 结果 = 解析流式文本(全文);
        if (结果.结束原因 === 'length') throw Error(截断错误文案);
        if (结果.错误) throw Error(结果.错误);
        if (!结果.正文) throw Error(`响应中没有找到有效的正文内容。请检查模型名是否正确、是否支持当前参数。响应摘要: ${全文.slice(0, 200)}`);
        return 结果.正文;
      }
      let 数据: any;
      try { 数据 = JSON.parse(全文); } catch { throw Error(`接口返回的不是 JSON: ${全文.slice(0, 200)}`); }
      if (数据?.error) {
        const 消息 = typeof 数据.error === 'string' ? 数据.error : (数据.error?.message ?? JSON.stringify(数据.error));
        throw Error(`接口返回错误: ${消息}`);
      }
      if (数据?.choices?.[0]?.finish_reason === 'length') throw Error(截断错误文案);
      const 正文 = 提取正文(数据);
      if (!正文) throw Error(`响应中没有找到有效的正文内容。finish_reason=${数据?.choices?.[0]?.finish_reason}, 响应摘要: ${全文.slice(0, 200)}`);
      return 正文;
    } finally {
      在途生成.delete(生成号);
    }
  },
  stop: (generationId) => {
    const 控制器 = 在途生成.get(generationId);
    if (!控制器) return false;
    在途生成.delete(generationId);
    控制器.abort();
    return true;
  },
};

// ---------------------------------------------------------------------------
// 世界书：原生 loadWorldInfo / saveWorldInfo；条目保持酒馆助手的高层结构。
// ---------------------------------------------------------------------------

function 解析正则键(输入: string): RegExp | string {
  const 匹配 = String(输入 ?? '').match(/^\/([\w\W]+?)\/([gimsuy]*)$/);
  if (!匹配) return 输入;
  const [, 模式, 标志] = 匹配;
  if (/(^|[^\\])\//.test(模式)) return 输入;
  try { return new RegExp(模式.replace('\\/', '/'), 标志); } catch { return 输入; }
}

const 位置出表: Record<number, string> = { 0: 'before_character_definition', 1: 'after_character_definition', 5: 'before_example_messages', 6: 'after_example_messages', 2: 'before_author_note', 3: 'after_author_note', 4: 'at_depth', 7: 'outlet' };
const 位置入表: Record<string, number> = { before_character_definition: 0, after_character_definition: 1, before_example_messages: 5, after_example_messages: 6, before_author_note: 2, after_author_note: 3, at_depth: 4, outlet: 7 };
const 逻辑出表: Record<number, string> = { 0: 'and_any', 1: 'not_all', 2: 'not_any', 3: 'and_all' };
const 逻辑入表: Record<string, number> = { and_any: 0, not_all: 1, not_any: 2, and_all: 3 };
const 角色出表: Record<number, string> = { 0: 'system', 1: 'user', 2: 'assistant' };
const 角色入表: Record<string, number> = { system: 0, user: 1, assistant: 2 };
const 默认隐式键: Record<string, any> = {
  addMemo: true,
  matchPersonaDescription: false,
  matchCharacterDescription: false,
  matchCharacterPersonality: false,
  matchCharacterDepthPrompt: false,
  matchScenario: false,
  matchCreatorNotes: false,
  group: '',
  groupOverride: false,
  groupWeight: 100,
  caseSensitive: null,
  matchWholeWords: null,
  useGroupScoring: null,
  automationId: '',
  ignoreBudget: false,
  outletName: '',
  triggers: [],
  characterFilter: { isExclude: false, names: [], tags: [] },
};

function 转出条目(raw: any): WorldbookEntry {
  const 结果: any = {
    uid: raw.uid,
    name: raw.comment ?? '',
    enabled: !raw.disable,
    strategy: {
      type: raw.constant ? 'constant' : raw.vectorized ? 'vectorized' : 'selective',
      keys: (Array.isArray(raw.key) ? raw.key : []).map((值: any) => 解析正则键(String(值))),
      keys_secondary: {
        logic: 逻辑出表[raw.selectiveLogic] ?? 'and_any',
        keys: (Array.isArray(raw.keysecondary) ? raw.keysecondary : []).map((值: any) => 解析正则键(String(值))),
      },
      scan_depth: raw.scanDepth ?? 'same_as_global',
    },
    position: {
      type: 位置出表[raw.position] ?? 'at_depth',
      role: 角色出表[raw.role ?? 0] ?? 'system',
      depth: raw.depth,
      order: raw.order,
    },
    content: raw.content ?? '',
    probability: raw.useProbability ? raw.probability : 100,
    recursion: {
      prevent_incoming: Boolean(raw.excludeRecursion),
      prevent_outgoing: Boolean(raw.preventRecursion),
      delay_until: typeof raw.delayUntilRecursion === 'number' && raw.delayUntilRecursion > 0 ? raw.delayUntilRecursion : null,
    },
    effect: {
      sticky: typeof raw.sticky === 'number' && raw.sticky > 0 ? raw.sticky : null,
      cooldown: typeof raw.cooldown === 'number' && raw.cooldown > 0 ? raw.cooldown : null,
      delay: typeof raw.delay === 'number' && raw.delay > 0 ? raw.delay : null,
    },
  };
  if (raw.extra) 结果.extra = raw.extra;
  for (const 键 of Object.keys(默认隐式键)) if (键 in raw) 结果[键] = raw[键];
  return 结果 as WorldbookEntry;
}

function 转入条目(entry: any, 显示序号: number): Record<string, any> {
  const 结果: any = _.merge({}, 默认隐式键, _.pick(entry, Object.keys(默认隐式键)));
  Object.assign(结果, {
    uid: entry.uid,
    displayIndex: 显示序号,
    comment: entry.name ?? '',
    disable: !(entry.enabled ?? true),
    constant: entry.strategy?.type ? entry.strategy.type === 'constant' : true,
    selective: entry.strategy?.type === 'selective',
    key: (entry.strategy?.keys ?? []).map((值: any) => String(值)),
    selectiveLogic: 逻辑入表[entry.strategy?.keys_secondary?.logic ?? 'and_any'] ?? 0,
    keysecondary: (entry.strategy?.keys_secondary?.keys ?? []).map((值: any) => String(值)),
    scanDepth: entry.strategy?.scan_depth === 'same_as_global' ? null : (entry.strategy?.scan_depth ?? null),
    vectorized: entry.strategy?.type === 'vectorized',
    position: 位置入表[entry.position?.type ?? 'at_depth'] ?? 4,
    role: 角色入表[entry.position?.role ?? 'system'] ?? 0,
    depth: entry.position?.depth ?? 4,
    order: entry.position?.order ?? 100,
    content: entry.content ?? '',
    useProbability: true,
    probability: entry.probability ?? 100,
    excludeRecursion: entry.recursion?.prevent_incoming ?? false,
    preventRecursion: entry.recursion?.prevent_outgoing ?? false,
    delayUntilRecursion: entry.recursion?.delay_until ?? false,
    sticky: entry.effect?.sticky ?? null,
    cooldown: entry.effect?.cooldown ?? null,
    delay: entry.effect?.delay ?? null,
  });
  if (entry.extra) 结果.extra = entry.extra;
  return 结果;
}

function 分配UID(条目们: any[]): any[] {
  const 已用 = new Set<number>();
  const 最大 = 1_000_000;
  return 条目们.map(项 => {
    let uid = typeof 项?.uid === 'number' && Number.isFinite(项.uid) ? Math.trunc(项.uid) : Math.floor(Math.random() * 最大);
    let i = 1;
    while (已用.has(uid)) { uid = (uid + i * i) % 最大; i++; }
    已用.add(uid);
    return { ...项, uid };
  });
}

function 生成条目映射(条目们: any[]): Record<string, any> {
  const 带号 = 分配UID(条目们);
  const 映射: Record<string, any> = {};
  带号.forEach((项, 序) => { 映射[String(项.uid)] = 转入条目(项, 序); });
  return 映射;
}

function 读取高层条目(raw: any): WorldbookEntry[] {
  const 列表 = Object.values(raw?.entries ?? {}) as any[];
  return 列表
    .slice()
    .sort((a, b) => (Number(a?.displayIndex) || 0) - (Number(b?.displayIndex) || 0))
    .map(项 => 拷贝(转出条目(项))!);
}

async function 取原始世界书(name: string): Promise<any> {
  const ctx = 取上下文();
  if (!ctx.getWorldInfoNames().includes(name)) throw Error(`未能找到世界书 '${name}'`);
  const 原始 = await ctx.loadWorldInfo(name);
  if (!原始) throw Error(`未能找到世界书 '${name}'`);
  return 原始;
}

async function 保存世界书(name: string, 原始: any, 条目们: any[]): Promise<void> {
  await 取上下文().saveWorldInfo(name, { ...原始, entries: 生成条目映射(条目们) }, true);
}

function 卡绑定(ctx: 酒馆上下文, 是谁: string): { primary: string | null; additional: string[] } {
  let 角色: any = null;
  if (是谁 === 'current') {
    if (ctx.characterId !== null && ctx.characterId !== undefined) 角色 = ctx.characters?.[ctx.characterId] ?? null;
  } else {
    角色 = (ctx.characters ?? []).find((c: any) => c?.name === 是谁) ?? null;
  }
  if (!角色) return { primary: null, additional: [] };
  const 主 = 角色.data?.extensions?.world || null;
  const 文件名 = String(角色.avatar ?? '').replace(/\.[^/.]+$/, '');
  const 额外表 = ctx.powerUserSettings?.world_info?.charLore;
  const 项 = Array.isArray(额外表) ? 额外表.find((e: any) => e?.name === 文件名) : null;
  return {
    primary: 主 ? String(主) : null,
    additional: Array.isArray(项?.extraBooks) ? [...项.extraBooks] : [],
  };
}

/** 原生设置里全局启用的世界书不在 ctx 上；从设置面板的 #world_info 多选读取名称。 */
function 全局启用世界书(ctx: 酒馆上下文): string[] {
  const 名称表 = ctx.getWorldInfoNames();
  const 从设置 = ctx.powerUserSettings?.world_info?.globalSelect;
  if (Array.isArray(从设置)) return 从设置.filter((名: any): 名 is string => typeof 名 === 'string' && 名.length > 0);
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return [];
  const 结果: string[] = [];
  for (const 元素 of document.querySelectorAll('#world_info option:checked')) {
    const 值 = String((元素 as HTMLOptionElement).value ?? '').trim();
    const 名 = /^-?\d+$/.test(值) ? 名称表[Number(值)] : (元素.textContent ?? '').trim();
    if (名 && !结果.includes(名)) 结果.push(名);
  }
  return 结果;
}

const 世界书: HostWorldbook = {
  boundNames: () => 卡绑定(取上下文(), 'current'),
  boundNamesOf: name => 卡绑定(取上下文(), name),
  groupMemberNames: () => {
    const ctx = 取上下文();
    if (!ctx.groupId) return [];
    const 群 = (ctx.groups ?? []).find((g: any) => String(g?.id) === String(ctx.groupId));
    return Array.isArray(群?.members) ? [...群.members] : [];
  },
  chatName: () => {
    const ctx = 取上下文();
    const 名 = ctx.chatMetadata?.world_info;
    if (typeof 名 === 'string' && 名 && ctx.getWorldInfoNames().includes(名)) return 名;
    if (名 !== undefined && ctx.chatMetadata) {
      try { delete ctx.chatMetadata.world_info; 保存元数据(); } catch { /* 忽略 */ }
    }
    return null;
  },
  getOrCreateChat: async () => {
    const ctx = 取上下文();
    const 现有 = ctx.chatMetadata?.world_info;
    if (typeof 现有 === 'string' && 现有 && ctx.getWorldInfoNames().includes(现有)) return 现有;
    const chatId = ctx.getCurrentChatId();
    if (!chatId) throw Error('未打开任何聊天，不可获取聊天世界书');
    const 名 = `Chat Book ${chatId}`.replace(/[^a-z0-9]/gi, '_').replace(/_{2,}/g, '_').substring(0, 64);
    if (!ctx.getWorldInfoNames().includes(名)) {
      await ctx.saveWorldInfo(名, { entries: {} }, true);
      await Promise.resolve(ctx.updateWorldInfoList?.());
    }
    ctx.chatMetadata.world_info = 名;
    try {
      if (typeof ctx.saveMetadata === 'function') await ctx.saveMetadata();
      else ctx.saveMetadataDebounced?.();
    } catch { /* 忽略 */ }
    return 名;
  },
  globalNames: () => 全局启用世界书(取上下文()),
  entries: async name => 读取高层条目(await 取原始世界书(name)),
  update: async (name, updater) => {
    const 原始 = await 取原始世界书(name);
    const 旧条目 = 读取高层条目(原始);
    const 新条目 = await Promise.resolve(updater(旧条目));
    await 保存世界书(name, 原始, Array.isArray(新条目) ? 新条目 : 旧条目);
  },
  create: async (name, entries) => {
    const ctx = 取上下文();
    let 原始 = await ctx.loadWorldInfo(name);
    if (!原始) {
      await ctx.saveWorldInfo(name, { entries: {} }, true);
      await Promise.resolve(ctx.updateWorldInfoList?.());
      原始 = await ctx.loadWorldInfo(name) ?? { entries: {} };
    }
    const 旧条目 = 读取高层条目(原始);
    await 保存世界书(name, 原始, [...旧条目, ...entries]);
  },
  remove: async (name, predicate) => {
    const 原始 = await 取原始世界书(name);
    const 旧条目 = 读取高层条目(原始);
    const 保留 = 旧条目.filter(项 => !predicate(项));
    if (保留.length === 旧条目.length) return;
    await 保存世界书(name, 原始, 保留);
  },
};

// ---------------------------------------------------------------------------
// 宏 / EJS / ACU
// ---------------------------------------------------------------------------

const 宏: HostMacros = {
  expand: text => {
    try { return String(取上下文().substituteParams(String(text ?? ''))); } catch { return String(text ?? ''); }
  },
};

const EJS: HostEjs = {
  prepareContext: async () => {
    const 插件 = (globalThis as any).EjsTemplate;
    if (typeof 插件 === 'undefined' || typeof 插件.prepareContext !== 'function') throw Error('EjsTemplate 尚未就绪或未安装');
    return await 插件.prepareContext();
  },
  evaluate: async (text, env) => {
    const 插件 = (globalThis as any).EjsTemplate;
    if (typeof 插件 === 'undefined') return null;
    const 求值 = typeof 插件?.evalTemplate === 'function' ? 插件.evalTemplate
      : typeof 插件?.evaltemplate === 'function' ? 插件.evaltemplate : null;
    return 求值 ? await 求值.call(插件, text, env) : null;
  },
  syntaxError: async text => {
    const 插件 = (globalThis as any).EjsTemplate;
    return typeof 插件?.getSyntaxErrorInfo === 'function' ? await 插件.getSyntaxErrorInfo(text) : '';
  },
};

const ACU: HostAcu = {
  tables: () => {
    try {
      const 根 = globalThis as any;
      return (根.AutoCardUpdaterAPI ?? 根.parent?.AutoCardUpdaterAPI)?.exportTableAsJson?.();
    } catch { return undefined; }
  },
};

// ---------------------------------------------------------------------------
// 组装并导出
// ---------------------------------------------------------------------------

function createTavernHost(): Host {
  try { window.addEventListener('pagehide', () => { 立即保存聊天(); }); } catch { /* 忽略 */ }
  return {
    vars: 变量,
    chat: 聊天,
    events: 事件,
    worldbook: 世界书,
    persona: 玩家,
    model: 模型,
    macros: 宏,
    ejs: EJS,
    acu: ACU,
  };
}

let current: Host = createTavernHost();
const useHost = (): Host => current;
const injectHostForTest = (next: Partial<Host>) => { current = { ...current, ...next }; };

export { createTavernHost, injectHostForTest, useHost };
export type { Host, HostAcu, HostChat, HostEjs, HostEvents, HostMacros, HostModel, HostPersona, HostVars, HostWorldbook };
