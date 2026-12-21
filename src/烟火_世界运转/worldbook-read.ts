import { useHost } from './host';
import { 取EJS模板环境, 组装求值上下文, 收集表格名, 求值条目文本, 条目求值失败, type 求值环境 } from '../共用/条目求值';
import { 命中排除, 条目标签, 排除说明, 是别的插件条目 } from '../共用/世界书排除';
import { 关键词命中, 含正则键, 提取主键, 提取次级键, 次级键通过, 解析正则字面量 } from '../共用/世界书匹配';

const SELF_EXCLUDE_MARKS = [
  '【烟火】世界动向', '[烟火 · 世界动向]', '【烟火】组织·', '【烟火】地区·', '【烟火】事态·', '【烟火】往事·',
  '[烟火 · 组织档案]', '[烟火 · 地区档案]', '[烟火 · 公开事态]', '[烟火 · 往事结局]',
];
const 宽泛ACU前缀式 = /^taverndb[-_\s]?acu$/i;
const 世界书体量告警字符 = 30000;
const AM正则 = /AM\d{4,}/gi;
const 默认模板重试等待毫秒 = [500, 1000, 1500] as const;

const 取消错误 = () => Object.assign(Error('本轮已取消，中止世界书读取'), { name: '失效推进' });
async function 等或取消(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw 取消错误();
  if (!(ms > 0)) return;
  await new Promise<void>((res, rej) => {
    const onA = () => { clearTimeout(t); rej(取消错误()); };
    const t = setTimeout(() => { signal?.removeEventListener('abort', onA); res(); }, ms);
    signal?.addEventListener('abort', onA, { once: true });
  });
  if (signal?.aborted) throw 取消错误();
}

async function 取书条目(name: string, cache: Map<string, any[] | null>): Promise<any[]> {
  if (cache.has(name)) return cache.get(name) ?? [];
  try { const list = (await useHost().worldbook.entries(name)) || []; cache.set(name, list); return list; }
  catch { cache.set(name, null); return []; }
}

async function 内置激活(name: string, scanText: string, cache: Map<string, any[] | null>, secText = scanText): Promise<any[]> {
  const entries = await 取书条目(name, cache);
  return entries.filter(e => {
    if (!e || e.disable === true || e.enabled === false || !e.content || e.strategy?.type === 'vectorized') return false;
    if (e.strategy?.type === 'constant' || e.constant === true) return true;
    return 提取主键(e).some(k => 关键词命中(scanText, k)) && 次级键通过(e, secText);
  });
}

async function 补扫正则条目(name: string, scanText: string, extraScan: string, cache: Map<string, any[] | null>): Promise<{ 主命中: any[]; 附命中: any[] }> {
  const entries = await 取书条目(name, cache);
  const 主命中: any[] = [], 附命中: any[] = [];
  for (const e of entries) {
    if (!e || e.disable === true || e.enabled === false || !e.content || e.strategy?.type === 'vectorized' || e.strategy?.type === 'constant' || e.constant === true) continue;
    if (!含正则键(e) || !次级键通过(e, scanText)) continue;
    const keys = 提取主键(e);
    if (keys.some(k => 关键词命中(scanText, k))) 主命中.push(e);
    else if (extraScan && keys.some(k => 关键词命中(extraScan, k))) 附命中.push(e);
  }
  return { 主命中, 附命中 };
}

const 烟火求值环境 = (opt: { 严格模式: boolean; 禁用缓存: boolean; 记初始化失败?: (r: string) => void }): 求值环境 => ({
  文案: {
    名字: '烟火',
    缺表: (m, a) => `[烟火] 世界书 <if cell:> 引用的表未找到: ${m}(可用表: ${a || '(无)'})`,
    查值失败: (r, t, row, col, head) => `[烟火] <if cell:> 查值失败(${r}): ${t}/${row}/${col}\n  该表实际表头: ${head}`,
    环境初始化失败: e => { const msg = e instanceof Error ? e.message : String(e); opt.记初始化失败?.(msg); return `[烟火] EJS 模板环境初始化失败: ${msg}`; },
  },
  取ACU表格: () => useHost().acu.tables(), 准备EJS模板环境: () => useHost().ejs.prepareContext(),
  求值EJS: (t, env) => useHost().ejs.evaluate(t, env), EJS语法错误: t => useHost().ejs.syntaxError(t),
  展开酒馆宏: t => useHost().macros.expand(t), 取助手变量: o => useHost().vars.get(o),
  空表头也算命中: false, 严格模式: opt.严格模式, 禁用缓存: opt.禁用缓存,
});

export interface WorldbookReadOptions {
  excludeNames?: string[]; includeGlobal?: boolean; expectedAM?: string[]; extraFactsScanText?: string;
  严格?: boolean; 禁用缓存?: boolean; signal?: AbortSignal; 模板重试等待毫秒?: readonly number[];
}
export interface 世界书条目来源 { 书名: string; uid: number | null; AM关键词: string[]; 分类: '设定' | '记忆'; 条目名: string; text: string; 常驻?: boolean; }
export interface 世界书包 { facts: string; memory: string; entries: 世界书条目来源[]; warnings: string[]; mode: '独立重扫'; sameRequest: false; 缺失AM: string[]; 扫描书: string[]; }

const 空包 = (warnings: string[], 扫描书: string[] = []): 世界书包 => ({ facts: '', memory: '', entries: [], warnings, mode: '独立重扫', sameRequest: false, 缺失AM: [], 扫描书 });
const 归一AM = (raw: unknown) => String(raw ?? '').trim().toUpperCase();

function 取AM关键词(entry: any): string[] {
  const out: string[] = [];
  const collect = (v: any, d = 0) => {
    if (d > 3 || v == null) return;
    if (Array.isArray(v)) { v.forEach(x => collect(x, d + 1)); return; }
    if (typeof v === 'string') for (const hit of v.match(AM正则) ?? []) { const r = 归一AM(hit); if (r && !out.includes(r)) out.push(r); }
  };
  collect(entry?.key); collect(entry?.strategy?.keys);
  return out;
}

function 收集书名(includeGlobal: boolean): string[] {
  const names: string[] = [], wb = useHost().worldbook;
  const push = (n: unknown) => { const s = String(n ?? '').trim(); if (s && !names.includes(s)) names.push(s); };
  const pushB = (b?: { primary?: unknown; additional?: unknown[] } | null) => { push(b?.primary); (b?.additional ?? []).forEach(push); };
  try { pushB(wb.boundNames()); } catch { /* ignore */ }
  try { for (const m of wb.groupMemberNames?.() ?? []) pushB(wb.boundNamesOf?.(m)); } catch { /* ignore */ }
  try { push(wb.chatName()); } catch { /* ignore */ }
  if (includeGlobal) try { wb.globalNames().forEach(push); } catch { /* ignore */ }
  return names;
}

async function 取uid(书名: string, entry: any, 严格: boolean, warnings: string[], cache: Map<string, any[] | null>): Promise<number | null> {
  if (typeof entry?.uid === 'number' && Number.isFinite(entry.uid)) return entry.uid;
  if (!严格) return null;
  let all: any[] | null = cache.has(书名) ? cache.get(书名) ?? null : null;
  if (!cache.has(书名)) {
    try { all = (await useHost().worldbook.entries(书名)) ?? []; }
    catch (e) { warnings.push(`无法确认 uid: 读不到「${书名}」的全部条目(${e instanceof Error ? e.message : String(e)})`); }
    cache.set(书名, all);
  }
  if (!all) return null;
  const content = String(entry?.content ?? ''), title = String(entry?.comment ?? entry?.name ?? '').trim();
  const byC = all.filter(i => String(i?.content ?? '') === content);
  const byT = title ? byC.filter(i => [i?.name, i?.comment].some(v => String(v ?? '').trim() === title)) : [];
  const cands = byT.length ? byT : byC;
  if (cands.length === 1 && typeof cands[0]?.uid === 'number') return cands[0].uid;
  warnings.push(`无法确认 uid: 「${书名}」里按内容+标题匹配到 ${cands.length} 条条目(激活数据没有 uid) → uid 记为 null, 不使用猜测值`);
  return null;
}

const 取条目标签 = (e: any): string =>
  (typeof e.comment === 'string' && e.comment) || (typeof e.name === 'string' && e.name)
  || (e.key ? (Array.isArray(e.key) ? e.key.join('、') : e.key) : '')
  || (Array.isArray(e.strategy?.keys) && e.strategy.keys.length ? e.strategy.keys.map(String).join('、') : '(未命名条目)');

export async function getActiveWorldbookBundle(scanText: string, options: WorldbookReadOptions = {}): Promise<世界书包> {
  const 严格 = options.严格 !== false, 禁用缓存 = options.禁用缓存 !== false;
  let lastErr = '';
  const evalEnv = 烟火求值环境({ 严格模式: 严格, 禁用缓存, 记初始化失败: r => { lastErr = r; } });
  const warnings: string[] = [], entries: 世界书条目来源[] = [];
  const excludes = [...(options.excludeNames ?? []), ...SELF_EXCLUDE_MARKS].map(s => String(s).trim()).filter(Boolean);
  const amExcludes = excludes.filter(w => !宽泛ACU前缀式.test(w));
  const isExcluded = (entry: any) => Boolean(entry && (entry.extra?.yanhuo === true || 是别的插件条目(entry, '烟火') || 命中排除(entry, 取AM关键词(entry).length > 0 ? amExcludes : excludes)));

  const exclLabels: string[] = [], exclAM = new Set<string>();
  const names = 收集书名(!!options.includeGlobal);
  if (!names.length) return 空包(warnings);

  const waits = options.模板重试等待毫秒 ?? 默认模板重试等待毫秒;
  let env: any = null;
  for (let i = 0; i <= waits.length; i++) {
    if (options.signal?.aborted) throw 取消错误();
    env = await 取EJS模板环境(evalEnv);
    if (env && typeof env.getWorldInfoActivatedData === 'function') { if (i > 0) console.info(`[烟火] 模板环境在第 ${i} 次重试后就绪`); break; }
    if (env && !lastErr) lastErr = 'EjsTemplate 缺少 getWorldInfoActivatedData（插件版本过旧或未完成初始化）';
    if (i < waits.length) await 等或取消(waits[i], options.signal);
  }
  const hasHostAct = Boolean(env && typeof env.getWorldInfoActivatedData === 'function'), actEnv = hasHostAct ? env : null;
  if (!hasHostAct) {
    const why = lastErr ? `（原因: ${lastErr}）` : '';
    console.warn(`[烟火] 模板环境不可用${why}，已改用内置激活兜底（蓝灯常驻 + 绿灯关键词）`);
    warnings.push(`模板环境不可用${why}：已改用内置激活兜底（蓝灯常驻 + 绿灯关键词，含 EJS 模板的条目在严格模式下将跳过）`);
  }

  const 扫描书: string[] = [], activatedAll: { 书名: string; entry: any; 仅设定?: boolean; 静默去重?: boolean }[] = [], bookCache = new Map<string, any[] | null>();
  const scanLower = String(scanText ?? '').toLowerCase();
  const extraScan = String(options.extraFactsScanText ?? '').split(/\s+/).map(w => w.trim()).filter(w => w.length >= 2 && !scanLower.includes(w.toLowerCase())).join(' ');
  const runAct = (name: string, text: string, secText = scanText) => hasHostAct ? ((env.getWorldInfoActivatedData(name, text) as Promise<any[]>) || Promise.resolve([])) : 内置激活(name, text, bookCache, secText);
  const collect = (name: string, list: any[], factsOnly: boolean, silentDup = factsOnly) => {
    for (const entry of list) {
      if (!entry || entry.disable || entry.enabled === false || !entry.content || (factsOnly && 取AM关键词(entry).length > 0)) continue;
      if (isExcluded(entry)) { if (!factsOnly) { exclLabels.push(条目标签(entry)); 取AM关键词(entry).forEach(r => exclAM.add(r)); } continue; }
      activatedAll.push({ 书名: name, entry, ...(factsOnly ? { 仅设定: true } : {}), ...(silentDup ? { 静默去重: true } : {}) });
    }
  };
  for (const name of names) {
    if (扫描书.includes(name)) continue;
    扫描书.push(name);
    try { collect(name, (await runAct(name, scanText, scanText)) || [], false); }
    catch (e) { warnings.push(`「${name}」的激活查询失败(${e instanceof Error ? e.message : String(e)}): 这本世界书本轮没有参与`); continue; }
    if (extraScan) try { collect(name, (await runAct(name, extraScan, scanText)) || [], true); } catch { /* ignore */ }
    if (hasHostAct && 严格) {
      try {
        const reg = await 补扫正则条目(name, scanText, extraScan, bookCache);
        if (reg.主命中.length) collect(name, reg.主命中, false, true);
        if (reg.附命中.length) collect(name, reg.附命中, true, true);
      } catch { /* ignore */ }
    }
  }
  if (exclLabels.length) console.info(`[烟火] ${排除说明(exclLabels)}`);

  const deduped: { 书名: string; entry: any; AM: string[] }[] = [], seenKey = new Set<string>();
  for (const item of activatedAll) {
    const AM = 取AM关键词(item.entry), uid = typeof item.entry?.uid === 'number' ? String(item.entry.uid) : '-';
    const key = [item.书名, uid, [...AM].sort().join(','), String(item.entry?.content ?? '')].join('\u0000');
    if (seenKey.has(key)) { if (!item.静默去重) warnings.push(`重复来源已合并:「${item.书名}」里的同一条目(uid ${uid === '-' ? '未确认' : uid})被重复返回`); continue; }
    seenKey.add(key); deduped.push({ ...item, AM });
  }

  const ctx = await 组装求值上下文(scanText, 收集表格名(deduped.map(i => String(i.entry.content)), 严格), evalEnv);
  const loggedMissing = new Set<string>(), skippedAM = new Set<string>();
  for (const { 书名, entry, AM } of deduped) {
    const label = 取条目标签(entry);
    for (const table of 收集表格名([entry.content], 严格)) {
      if (!ctx.sheets.some(s => s.name === table) && !loggedMissing.has(table)) {
        loggedMissing.add(table);
        console.warn(`[烟火] 世界书条目「${label}」引用了不存在的表: ${table}, 请在世界书里改成正确的表名`);
        warnings.push(`「${书名}」的条目「${label}」引用了 ACU 里不存在的表: ${table}`);
      }
    }
    const uid = await 取uid(书名, entry, 严格, warnings, bookCache);
    try {
      const text = await 求值条目文本(entry.content, ctx, String(entry.content).includes('<%') ? actEnv : null, label);
      const isConst = entry.strategy?.type === 'constant' || entry.constant === true;
      if (text.trim()) entries.push({ 书名, uid, AM关键词: AM, 分类: AM.length > 0 ? '记忆' : '设定', 条目名: label, text, ...(isConst ? { 常驻: true } : {}) });
    } catch (e) {
      const reason = e instanceof 条目求值失败 ? e.message : `求值异常: ${e instanceof Error ? e.message : String(e)}`;
      AM.forEach(r => skippedAM.add(r));
      warnings.push(`条目「${label}」(书名「${书名}」/ uid ${uid ?? '未确认'}) 求值失败, 已跳过整条(不注入任何分支): ${reason}\n原文(完整, 未裁切): ${entry.content}`);
    }
  }

  const covered = new Set(entries.filter(e => e.分类 === '记忆').flatMap(e => e.AM关键词)), 缺失AM: string[] = [], exclSkipAM: string[] = [];
  for (const raw of options.expectedAM ?? []) {
    const ref = 归一AM(raw);
    if (!ref || covered.has(ref) || 缺失AM.includes(ref) || exclSkipAM.includes(ref)) continue;
    if (exclAM.has(ref)) { exclSkipAM.push(ref); continue; }
    缺失AM.push(ref);
    warnings.push(skippedAM.has(ref)
      ? `${ref}: 本轮重扫**激活到了**含该 AM 的条目, 但整条求值失败被跳过 —— 这条记忆本轮没有内容(不是没激活)`
      : `${ref}: 本轮独立重扫没有读到(扫描文本没有激活含该 AM 的条目)。不补扫旧记忆、不猜映射、不硬凑条数 —— 这条记忆本轮缺失`);
  }
  if (exclSkipAM.length) warnings.push(`已按世界书排除名单跳过 ${exclSkipAM.length} 条 AM 记忆(${exclSkipAM.slice(0, 5).join('、')}${exclSkipAM.length > 5 ? '…' : ''})，不计为异常缺失`);
  const factEntries = entries.filter(e => e.分类 === '设定'), facts = factEntries.map(e => e.text).join('\n\n'), memory = entries.filter(e => e.分类 === '记忆').map(e => e.text).join('\n\n');
  if (facts.length > 世界书体量告警字符) warnings.push(`世界书设定体量较大（${facts.length} 字符，${factEntries.length} 条），建议检查是否存在无关绿灯关键词误触`);
  return { facts, memory, entries, warnings, mode: '独立重扫', sameRequest: false, 缺失AM, 扫描书 };
}

export async function getActiveWorldbookText(scanText: string, options: WorldbookReadOptions = {}): Promise<string> {
  return (await getActiveWorldbookBundle(scanText, { ...options, 严格: false, 禁用缓存: false })).entries.map(e => e.text).join('\n\n');
}

export interface 未激活绿灯候选 {
  id: string; 书名: string; uid: number | null; 条目名: string; 关键词: string[];
  字数: number; 预览: string; 蓝灯提及: boolean; entry: any;
}

function 提首句预览(content: string): string {
  const line = String(content ?? '').replace(/\r/g, '').split('\n').map(l => l.trim()).find(l => l && !l.startsWith('<%') && !l.startsWith('<!--') && !l.startsWith('<if')) ?? '';
  if (!line) return '';
  const clean = line.replace(/^#+\s*/, '').replace(/^[-*>\s]+/, '').trim();
  const sent = clean.match(/^.{1,72}?[。！？!?]/)?.[0];
  return sent || (clean.length <= 68 ? clean : `${clean.slice(0, 68)}…`);
}

/** 收集角色书/聊天书中启用、未激活、过机械过滤（含次级键时代校验）的绿灯设定候选 */
export async function 列出未激活绿灯候选(options: {
  scanText: string; excludeNames?: string[]; 已激活?: readonly 世界书条目来源[]; 蓝灯文本?: string;
}): Promise<未激活绿灯候选[]> {
  const names = 收集书名(false);
  if (!names.length) return [];
  const excludes = [...(options.excludeNames ?? []), ...SELF_EXCLUDE_MARKS].map(s => String(s).trim()).filter(Boolean);
  const isExcluded = (entry: any) => Boolean(entry && (entry.extra?.yanhuo === true || 是别的插件条目(entry, '烟火') || 命中排除(entry, excludes)));
  const activeUids = new Set((options.已激活 ?? []).filter(e => e.uid != null).map(e => `${e.书名}\0${e.uid}`));
  const activeNames = new Set((options.已激活 ?? []).filter(e => e.uid == null).map(e => `${e.书名}\0${e.条目名}`));
  const scanText = String(options.scanText ?? '');
  const blueLower = String(options.蓝灯文本 ?? '').toLowerCase();
  const out: 未激活绿灯候选[] = [];
  let seq = 0;

  for (const name of names) {
    let entries: any[];
    try { entries = (await useHost().worldbook.entries(name)) || []; } catch { continue; }
    for (const e of entries) {
      if (!e || e.disable === true || e.enabled === false || !String(e.content ?? '').trim()) continue;
      const type = e.strategy?.type;
      if (type === 'constant' || type === 'vectorized' || e.constant === true) continue;
      if (取AM关键词(e).length > 0 || isExcluded(e)) continue;
      const uid = typeof e.uid === 'number' && Number.isFinite(e.uid) ? e.uid : null;
      const 条目名 = 取条目标签(e);
      if (uid != null ? activeUids.has(`${name}\0${uid}`) : activeNames.has(`${name}\0${条目名}`)) continue;
      if (scanText.trim() && 提取次级键(e).keys.length > 0 && !次级键通过(e, scanText)) continue;
      const plainKeys = 提取主键(e).filter((k): k is string => typeof k === 'string' && !解析正则字面量(k.trim())).map(k => k.trim()).filter(Boolean);
      const 蓝灯提及 = Boolean(blueLower && plainKeys.some(k => k.length >= 2 && blueLower.includes(k.toLowerCase())));
      out.push({
        id: `${name}::${uid ?? `i${++seq}`}`, 书名: name, uid, 条目名, 关键词: plainKeys.slice(0, 6),
        字数: String(e.content).length, 预览: 提首句预览(e.content), 蓝灯提及, entry: e,
      });
    }
  }
  return out.sort((a, b) => Number(b.蓝灯提及) - Number(a.蓝灯提及));
}

/** 对首次建档补扫选中的绿灯条目执行统一求值（求值失败单条跳过、不阻断建档） */
export async function 求值补充绿灯条目(
  picked: ReadonlyArray<{ 书名: string; entry: any }>,
  scanText: string,
  options: { 严格?: boolean; 禁用缓存?: boolean } = {},
): Promise<{ entries: 世界书条目来源[]; text: string; warnings: string[] }> {
  if (!picked.length) return { entries: [], text: '', warnings: [] };
  const 严格 = options.严格 !== false, 禁用缓存 = options.禁用缓存 !== false;
  const evalEnv = 烟火求值环境({ 严格模式: 严格, 禁用缓存 });
  const env = await 取EJS模板环境(evalEnv);
  const actEnv = env && typeof (env as any).evalTemplate === 'function' ? env : env;
  const ctx = await 组装求值上下文(scanText, 收集表格名(picked.map(i => String(i.entry?.content ?? '')), 严格), evalEnv);
  const entries: 世界书条目来源[] = [], warnings: string[] = [];
  for (const { 书名, entry } of picked) {
    if (!entry?.content) continue;
    const label = 取条目标签(entry);
    const uid = typeof entry.uid === 'number' && Number.isFinite(entry.uid) ? entry.uid : null;
    try {
      const text = await 求值条目文本(entry.content, ctx, String(entry.content).includes('<%') ? actEnv : null, label);
      if (text.trim()) entries.push({ 书名, uid, AM关键词: [], 分类: '设定', 条目名: label, text });
    } catch (e) {
      warnings.push(`首次补扫条目「${label}」求值未通过，已跳过：${e instanceof 条目求值失败 ? e.message : (e instanceof Error ? e.message : String(e))}`);
    }
  }
  return { entries, text: entries.map(e => e.text).join('\n\n'), warnings };
}
