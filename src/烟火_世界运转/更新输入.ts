export type 推进消息 = { message_id: number; role: 'system' | 'assistant' | 'user'; message: string; is_hidden?: boolean; swipe_id?: number };

export type 推进输入选项 = {
  anchorFloor: number;
  recentCount: number;
  processedFloor: number;
  clearFloor: number | null;
  initialized: boolean;
  filter: (text: string) => string;
};

export type 回忆编码 = { readonly 码: string; readonly 时差: string };
export type 回忆证据 = { readonly 楼层: number; readonly 角色: string; readonly 编码: readonly 回忆编码[]; readonly 块: readonly string[]; readonly 未闭合: boolean; readonly 来源: '聊天原文' };
export type 输入楼层 = { readonly message_id: number; readonly 角色: string; readonly 原文: string; readonly 正文: string; readonly swipe_id?: number };
export type 推进输入 = { recent: 输入楼层[]; reply: string; latestReply: string; context: string; scanText: string; recall: 回忆证据[]; warnings: string[]; unprocessedIds: number[] };

const 回溯开标签 = /<recall(?:\s[^>]*)?>/gi;
const 回溯闭标签 = /<\/recall>/gi;
const 回溯块 = /<recall(?:\s[^>]*)?>([\s\S]*?)<\/recall>/gi;
const 说明段 = /以上是用户的本轮输入[\s\S]*?(?=<recall(?:\s[^>]*)?>)/gi;
const 本轮输入块 = /(?:以下是用户的本轮输入[：:]?\s*)?<本轮用户输入>([\s\S]*?)<\/本轮用户输入>/i;
const 记忆说明段 = /(?:以下输入的代码为既定事实记忆[\s\S]*?|\[时间约束词\][\s\S]*?)(?=<recall(?:\s[^>]*)?>|$)/gi;

const 像回忆协议 = (s: string) => /AM\d+\s*\|/.test(s) || ['以上是用户的本轮输入', '以下是用户的本轮输入', '以下输入的代码为既定事实记忆', '<记忆回溯>'].some(k => s.includes(k));
const 取文本 = (v: unknown) => (typeof v === 'string' ? v : String(v ?? ''));
const 有无闭合 = (s: string) => (s.match(回溯开标签) ?? []).length !== (s.match(回溯闭标签) ?? []).length;

function 取编码(text: string): 回忆编码[] {
  const out: 回忆编码[] = [], seen = new Set<string>();
  for (const m of text.matchAll(/(AM\d+)\s*\|\s*([^\s|<>]+)/g)) { const k = `${m[1]}|${m[2]}`; if (!seen.has(k)) { seen.add(k); out.push({ 码: m[1], 时差: m[2] }); } }
  return out;
}

function 剥离回忆协议块(s: string): string {
  if (有无闭合(s)) return s;
  const hasCur = 本轮输入块.test(s), hasNote = s.includes('以下输入的代码为既定事实记忆') || s.includes('[时间约束词]'), hasRecall = /<recall(?:\s[^>]*)?>/i.test(s);
  if ((!hasRecall && !hasCur && !hasNote) || (hasRecall && !像回忆协议(s) && !hasCur && !hasNote)) return s;
  let out = hasRecall && 像回忆协议(s) ? s.replace(说明段, '').replace(回溯块, '') : s;
  if (hasCur) { const hit = out.match(本轮输入块); if (hit) out = hit[1]; }
  else if (hasNote) out = out.replace(记忆说明段, '');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function 提取回忆证据(楼层: number, 角色: string, 文本: string): 回忆证据 | null {
  if (!像回忆协议(文本)) return null;
  const 块 = [...文本.matchAll(回溯块)].map(m => m[1]), rest = 文本.replace(回溯块, ''), openIdx = rest.match(/<recall(?:\s[^>]*)?>/i)?.index ?? -1;
  const 编码 = 取编码(`${块.join('\n')}\n${openIdx >= 0 ? rest.slice(0, openIdx) : rest}`), 未闭合 = 有无闭合(文本);
  return !编码.length && !块.length && !未闭合 ? null : Object.freeze({ 楼层, 角色, 编码: Object.freeze(编码), 块: Object.freeze(块), 未闭合, 来源: '聊天原文' as const });
}

const 排序去重楼层 = (list: 推进消息[]): 推进消息[] => {
  const seen = new Set<number>();
  return [...list].sort((a, b) => a.message_id - b.message_id).filter(m => !seen.has(m.message_id) && (seen.add(m.message_id), true));
};

export function 收集推进输入(messages: readonly 推进消息[], options: 推进输入选项): 推进输入 {
  const warnings: string[] = [];
  const empty = (): 推进输入 => ({ recent: [], reply: '', latestReply: '', context: '', scanText: '', recall: [], warnings, unprocessedIds: [] });
  const floors = (Array.isArray(messages) ? messages : [])
    .filter((v): v is 推进消息 => !!v && typeof v === 'object' && Number.isFinite(Number((v as any).message_id)))
    .map(m => ({ ...m, message_id: Number(m.message_id) }));
  const filter = typeof options?.filter === 'function' ? options.filter : (s: string) => s;
  const toBody = (s: string) => 取文本(filter(剥离回忆协议块(s)));

  const anchor = Number(options?.anchorFloor);
  if (!Number.isFinite(anchor) || anchor < 0) {
    warnings.push(`锚点楼层无效(${取文本(options?.anchorFloor)})：本轮不收集输入, 也不发起推进。`);
    return empty();
  }
  const recentCount = Math.max(1, Number.isFinite(Number(options?.recentCount)) ? Math.round(Number(options?.recentCount)) : 1);
  const processedFloor = Number.isFinite(Number(options?.processedFloor)) ? Number(options?.processedFloor) : 0;
  const clearFloor = options?.clearFloor == null || !Number.isFinite(Number(options.clearFloor)) ? null : Number(options.clearFloor);
  const initialized = options?.initialized === true;
  const afterClear = (id: number) => clearFloor === null || id > clearFloor;

  const assistants = 排序去重楼层(floors.filter(m => String(m.role ?? '') === 'assistant' && m.is_hidden !== true && m.message_id <= anchor && afterClear(m.message_id)));
  const hiddenCount = floors.filter(m => String(m.role ?? '') === 'assistant' && m.is_hidden === true && m.message_id <= anchor && afterClear(m.message_id) && m.message_id > processedFloor).length;
  const beforeClear = clearFloor === null ? 0 : floors.filter(m => String(m.role ?? '') === 'assistant' && m.message_id <= clearFloor).length;

  const unprocessed = initialized ? assistants.filter(m => m.message_id > processedFloor) : assistants;
  const ctxPool = initialized ? assistants.filter(m => m.message_id <= processedFloor).slice(-recentCount) : [];
  const picked = 排序去重楼层(initialized ? [...ctxPool, ...unprocessed] : assistants.slice(-recentCount));

  if (!picked.length) {
    warnings.push(`没有可分析的 AI 回复(锚点 #${anchor}、清空截止 ${clearFloor === null ? '无' : `#${clearFloor}`})：本轮不发起推进。`);
    return empty();
  }
  if (!initialized) warnings.push(`首次建立输入：只取最近 ${picked.length} 条完整 assistant 作为起点(更早的旧回复不追补, 也不会被你这次设置的上限之外的重扫偷偷带回)。`);
  else if (unprocessed.length > recentCount) warnings.push(`未处理回复 ${unprocessed.length} 条，超过「读取最近回复数」${recentCount}：已全部补全(不从任意一条中间截断, 也不漏中间跨日)。`);
  else if (picked.length > recentCount) warnings.push(`本轮纳入 ${picked.length} 条 assistant，超过「读取最近回复数」${recentCount}：其中 ${ctxPool.length} 条是上下文、${unprocessed.length} 条未处理; 按"上下文 + 全部未处理"补全, 不截断。`);
  if (initialized && !unprocessed.length) warnings.push(`锚点 #${anchor} 不在未处理区间(已处理到 #${processedFloor})：本轮只重扫最近 ${picked.length} 条作为上下文, 不会重复把旧楼层当新发生。`);
  if (hiddenCount) warnings.push(`未处理区间内有 ${hiddenCount} 条隐藏回复, 已跳过(不为凑数把隐藏楼层拉回来)。`);
  if (beforeClear) warnings.push(`清空截止 #${clearFloor} 之前的 ${beforeClear} 条回复已排除(清空后只读严格大于截止的楼层)。`);

  const recent: 输入楼层[] = picked.map(m => {
    const raw = 取文本(m.message);
    const row = { message_id: m.message_id, 角色: String(m.role ?? ''), 原文: raw, 正文: toBody(raw) };
    return Object.freeze(typeof m.swipe_id === 'number' ? { ...row, swipe_id: m.swipe_id } : row);
  });
  const emptyBody = recent.filter(m => m.正文.trim() === '' && m.原文.trim() !== '');
  if (emptyBody.length) warnings.push(`楼层 ${emptyBody.map(m => `#${m.message_id}`).join('、')} 在剥掉回忆块/标签过滤后没有正文: 原文仍完整保留, 但这一条对模型只剩空壳。`);

  let doneIdx = 0;
  let newIdx = 0;
  const reply = recent.map((m, i) => {
    const tag = initialized && m.message_id <= processedFloor
      ? `已处理上下文 ${++doneIdx}（仅供衔接，勿重复推进）`
      : i === recent.length - 1 ? '本轮最新回复' : `本轮新增回复 ${++newIdx}`;
    return `【${tag}】\n${m.正文}`;
  }).join('\n\n');

  const users = 排序去重楼层(floors.filter(m => String(m.role ?? '') === 'user' && m.is_hidden !== true && m.message_id < anchor && afterClear(m.message_id)));
  const ctxFloor = users.at(-1) ?? null;
  const scanFloors = 排序去重楼层([...(ctxFloor ? [ctxFloor] : []), ...picked]);
  const scanText = scanFloors.map(m => `【楼层 #${m.message_id} · ${String(m.role ?? '')}】\n${取文本(m.message)}`).join('\n\n');

  const recall: 回忆证据[] = [];
  for (const m of scanFloors) {
    const raw = 取文本(m.message);
    const ev = 提取回忆证据(m.message_id, String(m.role ?? ''), raw);
    if (!ev) continue;
    recall.push(ev);
    if (ev.未闭合) warnings.push(`楼层 #${m.message_id} 的 <recall> 未闭合：原文完整保留、不做协议清理，且已跳过该层时钟判定，正常继续推进。`);
    if (/AM\d+\s*\|/.test(raw) && !ev.编码.length) warnings.push(`楼层 #${m.message_id} 的回忆块里有 AM 编码但缺少可解析的相对时差：未采纳(不猜残缺编码)。`);
  }
  const codeCount = recall.reduce((s, r) => s + r.编码.length, 0);
  if (codeCount) warnings.push(`扫描材料里出现 ${codeCount} 条 AM 编码(来自聊天原文)：这只是重扫原料, 不等于主 AI 本次请求最终激活的同一批记忆, 不要显示成"已与主请求对齐"。`);

  return {
    recent, reply, latestReply: recent[recent.length - 1].正文,
    context: ctxFloor ? toBody(取文本(ctxFloor.message)) : '',
    scanText, recall: Object.freeze(recall) as unknown as 回忆证据[], warnings,
    unprocessedIds: (initialized ? unprocessed : picked).map(m => m.message_id),
  };
}
