import type { Settings, WorldData, WorldEvent, 传讯速度 } from './schema';
import { 取运转策略 } from './运转策略';
import { 已达时刻, 已过时刻, 清洗24点, 解析日期 } from './时间校验';
import { 事件层, 取层, 该注入 } from './世界字段表';
import { 属于本地, 判传播, 推算所闻, type 所闻 } from './传播';

export { 属于本地 } from './传播';
export const 了结注入窗口天数 = 30;
export const 日程注入窗口天数 = 7;
export const 日程注入条数 = 3;
export const 指标注入条数 = 3;
export const 往事绿灯上限 = 8;

const 注入标签: Readonly<Record<string, string>> = { 描述: '当前', 组织: '归属' };
const 一日毫秒 = 86400000;
const 一次性周期式 = /^(?:一次性|单次|一次|仅一次|仅此一次|非周期|不重复|无)?$/;
const 关键词占位词 = new Set(['未知', '不详', '不明', '无', '暂无', '待定', '无名', '佚名']);
const 群体泛称式 = /(?:举子|士子|书生|百姓|民众|群众|商客|客商|商贩|市民|居民|村民|工人|学生|员工|巡卒|捕快|差役|衙役|士兵|守军|卫兵|路人|众人|群臣)$/;

const 事件键 = (e: WorldEvent) => e.id || e.标题;
const 距今天数 = (t: string | undefined, now: number | undefined): number | null => { const d = 解析日期(t)?.天; return now == null || d == null ? null : Math.round((now - d) / 一日毫秒); };
const 渠道标注词 = (w: 所闻): '公告' | '业内' | '传言' => (w.渠道性质 === '公告' ? '公告' : w.渠道性质 === '业内' ? '业内' : '传言');
const 来路标注 = (w: 所闻) => ` · ${w.关系 === '本地' ? '本地见闻' : '外地传来'} · ${渠道标注词(w)}`;
const 字段行 = (cols: readonly string[] | null, item: Record<string, unknown>) => (cols ?? []).filter(k => !!item[k]).map(k => `${k}：${String(item[k])}`).join('\n');

export function 选工作事件(data: WorldData, settings: Settings, evidence: string, 强制: ReadonlySet<string> = new Set()): WorldEvent[] {
  const policy = 取运转策略(settings.运转), len = Math.max(1, data.事件.length), start = (data.统计.推进次数 ?? 0) % len;
  const followed = new Set(data.关注 ?? []);
  return data.事件.map((event, i) => {
    const pos = (i - start + data.事件.length) % len, due = 已达时刻(data.世界.时间, event.下次判定时间);
    // 正文提及：单字/短名（<2 字）不参与 includes，避免「城」「府」这类短后缀永久高优（与 传播.属于本地 对齐）
    const mentioned = [event.标题, event.组织, event.地点].some(k => { const t = String(k ?? '').trim(); return t.length >= 2 && evidence.includes(t); });
    const waiting = !!event.等待条件 && !mentioned && !due;
    const key = 事件键(event);
    // 等待条件事件不再被 -10 压底：与进行中同档（10），靠轮换 pos 保证它们也能被复审；玩家关注事件提权至 25
    const priority = 强制.has(key) ? 40 : mentioned ? 30 : followed.has(key) ? 25 : due ? 20 : waiting || event.阶段 === '进行中' ? 10 : 0;
    return { event, priority, pos };
  }).sort((a, b) => b.priority - a.priority || a.pos - b.pos).slice(0, policy.重点跟进).map(r => r.event);
}

export interface 在途事件 { 标题: string; 地点: string; 传播: string; 原因: '在途' | '传不到'; 预计剩余天数: number | null; }
export interface 公开摘要结果 { text: string; selectedIds: string[]; omittedIds: string[]; 了结Ids: string[]; characters: number; targetCharacters: number; overTarget: boolean; 传播: { 生效: boolean; 说明: string }; 在途: 在途事件[]; }
export interface 公开摘要选项 { 主角所在?: string; 传讯速度?: 传讯速度; }
export interface 注入评分上下文 { 今?: number; 主角所在: string; 上次: ReadonlySet<string>; 关注?: ReadonlySet<string>; }

export function 事件注入分(e: WorldEvent, ctx: 注入评分上下文): number {
  const d = 距今天数(e.时间, ctx.今);
  const key = 事件键(e);
  return (属于本地(e, ctx.主角所在) ? 30 : 0) + (e.规模 === '重大' ? 15 : 0)
    + (e.传播 === '全域' ? 10 : e.传播 === '区域' ? 5 : 0) + (e.阶段 === '进行中' ? 5 : e.阶段 === '收尾' ? -5 : 0)
    + (d != null && d >= 0 ? (d <= 3 ? 10 : d <= 10 ? 5 : 0) : 0) + (ctx.上次.has(key) ? 8 : 0)
    + (ctx.关注?.has(key) ? 18 : 0);
}

export const 选注入事件 = (候选: readonly WorldEvent[], 条数: number, ctx: 注入评分上下文): WorldEvent[] =>
  候选.map(event => ({ event, score: 事件注入分(event, ctx), day: 解析日期(event.时间)?.天 ?? -Infinity, key: 事件键(event) }))
    .sort((a, b) => b.score - a.score || b.day - a.day || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, Math.max(0, 条数)).map(r => r.event);

function 事件文本(e: WorldEvent, 带背景: boolean, 标注 = ''): string {
  const lines: string[] = [], last = e.演变?.at(-1), ch = String(last?.变化 ?? '').trim(), t = last ? 清洗24点(String(last.时间 ?? '').trim()) : '';
  const prog = last && ch && !String(e.描述 ?? '').trim().includes(ch) ? (t ? `最新进展（${t}）：${ch}` : `最新进展：${ch}`) : '';
  let inserted = false;
  for (const k of 事件层.注入列 ?? []) {
    if ((!带背景 && k === '背景') || (标注 && k === '渠道')) continue;
    const tag = 注入标签[k] ?? k, val = (e as unknown as Record<string, unknown>)[k];
    if (val) lines.push(`${tag}：${tag === '时间' ? 清洗24点(String(val)) : String(val)}`);
    if (k === '描述' && prog) { lines.push(prog); inserted = true; }
  }
  if (prog && !inserted) lines.push(prog);
  return `${e.标题}（${e.阶段}${标注}）\n${lines.join('\n')}`;
}

const 传闻文本 = (e: WorldEvent, w: 所闻) => `${e.标题}（外地传来 · 约${w.距今天数}天前的消息 · ${渠道标注词(w)}）\n` +
  ([['时间', w.听到时间], ['地点', e.地点], ['当地所闻', w.听到变化], ['归属', e.组织], ['代表人物', e.代表人物]] as const)
    .filter(([, v]) => !!v).map(([tag, v]) => `${tag}：${tag === '时间' ? 清洗24点(String(v)) : String(v)}`).join('\n');

export const 相对日 = (差: number): string => (差 === 0 ? '今天' : 差 === 1 ? '明天' : `${差}天后`);
const 范围对得上 = (scope: string | undefined, loc: string) => { const s = String(scope ?? '').trim(); return !s || !loc || 属于本地({ 地点: s }, loc); };
const 范围标注 = (scope: string | undefined, loc: string) => { const s = String(scope ?? '').trim(); return s && !loc ? `，${s}` : ''; };

function 所在地段(data: WorldData, loc: string): string | null {
  const layer = 取层('地区'), r = loc ? data.地区?.[loc] : undefined;
  if (!r || !该注入(layer, r as unknown as Record<string, unknown>)) return null;
  const adj = String(r.邻近地区 ?? '').trim();
  return `【所在地】\n${loc}\n${字段行(layer.注入列, r as unknown as Record<string, unknown>)}${adj ? `\n邻近地区：${adj}` : ''}`;
}

export function 取近期日程(data: WorldData, settings: Settings, 今: number | undefined, 主角所在: string): { 日程: WorldData['日程'][number]; 差: number }[] {
  const wd = 今 == null && typeof data.世界?.世界日 === 'number' && Number.isFinite(data.世界.世界日) ? Math.floor(data.世界.世界日) : null;
  if (settings.运转.世界日程 === false || (今 == null && wd == null)) return [];
  const near: { 日程: WorldData['日程'][number]; 差: number }[] = [];
  for (const item of data.日程 ?? []) {
    const cycle = String(item.周期 ?? '').trim();
    if (/每天|每日/.test(cycle) || !范围对得上(item.范围, 主角所在) || (今 != null && 一次性周期式.test(cycle) && 已过时刻(data.世界?.时间, item.时间))) continue;
    let diff: number | null = null;
    if (今 != null) {
      const t = 解析日期(item.时间)?.天;
      if (t != null) diff = Math.round((t - 今) / 一日毫秒);
    } else if (wd != null && typeof item.目标世界日 === 'number' && Number.isFinite(item.目标世界日)) {
      diff = Math.floor(item.目标世界日) - wd;
    }
    if (diff != null && diff >= 0 && diff <= 日程注入窗口天数) near.push({ 日程: item.时间?.includes('24:00') ? { ...item, 时间: 清洗24点(item.时间) } : item, 差: diff });
  }
  return near.sort((a, b) => a.差 - b.差).slice(0, 日程注入条数);
}

export function 取数据变化(data: WorldData, settings: Settings, 主角所在: string): [string, WorldData['指标'][string]][] {
  if (settings.运转.世界指标 === false) return [];
  const layer = 取层('指标');
  const rank = (sc?: string) => { const s = String(sc ?? '').trim(); return !主角所在 ? (s ? 1 : 0) : s === 主角所在 || (s && (s.includes(主角所在) || 主角所在.includes(s))) ? 0 : s ? 2 : 1; };
  return Object.entries(data.指标 ?? {})
    .filter(([, m]) => m.趋势 !== '平稳' && 该注入(layer, m as unknown as Record<string, unknown>) && 范围对得上(m.范围, 主角所在))
    .map((item, idx) => ({ item, rank: rank(item[1].范围), idx }))
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx).slice(0, 指标注入条数).map(r => r.item);
}

function 时代风向段(data: WorldData, settings: Settings): string | null {
  if (settings.运转.世界形势 === false) return null;
  const list = Object.entries(data.形势 ?? {})
    .filter(([, v]) => v?.公开性 !== '保密')
    .map(([k, v], idx) => { const name = k.trim(), p = String(v?.进展 ?? '').trim(), text = p || String(v?.概况 ?? '').trim(); return name && text ? { name, text, hasProg: !!p, idx } : null; })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => Number(b.hasProg) - Number(a.hasProg) || a.idx - b.idx).slice(0, 3);
  return list.length ? '【时代风向】\n' + list.map(i => `- ${i.name}：${i.text}`).join('\n') : null;
}

function 本地异象段(data: WorldData, settings: Settings, loc: string): string | null {
  if (settings.运转.注入保密事件 || !loc) return null;
  const signs = (data.事件 ?? [])
    .filter(e => e.公开性 === '保密' && e.阶段 !== '已结束' && Boolean(e.外在征兆?.trim()) && 属于本地(e, loc))
    .map(e => String(e.外在征兆 ?? '').trim())
    .slice(0, 2);
  return signs.length ? '【本地异象（仅表象，内情未明）】\n' + signs.map(s => `- ${s}`).join('\n') : null;
}

export function 构建公开摘要(data: WorldData, settings: Settings, 选项: 公开摘要选项 = {}): 公开摘要结果 {
  const policy = 取运转策略(settings.运转), loc = String(选项.主角所在 ?? data.世界.主角所在 ?? '').trim(), 今 = 解析日期(data.世界.时间)?.天;
  const ctx: 注入评分上下文 = { 今, 主角所在: loc, 上次: new Set(data.上次注入 ?? []), 关注: new Set(data.关注 ?? []) };
  const 判定 = 判传播(settings.运转.传播时滞 !== false, 选项.传讯速度 ?? data.传讯速度, loc, 今, data);
  const heardMap = new Map<WorldEvent, 所闻>();
  const 闻 = (e: WorldEvent) => { let w = heardMap.get(e); if (!w) { w = 推算所闻(e, 判定.上下文!); heardMap.set(e, w); } return w; };
  const visible = (e: WorldEvent) => (e.公开性 === '公开' ? (!判定.生效 || 闻(e).到达) : settings.运转.注入保密事件);
  const 在途: 在途事件[] = 判定.生效
    ? data.事件.filter(e => e.公开性 === '公开' && !闻(e).到达).map(e => { const w = 闻(e); return { 标题: e.标题, 地点: e.地点 || '未知地点', 传播: e.传播, 原因: w.原因 ?? '传不到', 预计剩余天数: w.原因 === '在途' ? (w.预计剩余天数 ?? null) : null }; })
    : [];
  const candidates = [...data.事件.filter(visible), ...(判定.生效 ? (data.已结束 ?? []).filter(e => e.公开性 === '公开' && 闻(e).到达 && !闻(e).最新) : [])];
  const selected = 选注入事件(candidates, policy.公开摘要, ctx), selectedIds = selected.map(事件键), selectedSet = new Set(selectedIds);
  const omittedIds = candidates.filter(e => !selectedSet.has(事件键(e))).map(事件键);
  const 最近了结 = (data.已结束 ?? []).filter(e => e.公开性 === '公开' && e.结束原因 && (!判定.生效 || (闻(e).到达 && 闻(e).最新)) && ((距今天数(e.结束时间 ?? e.时间, 今) ?? 0) <= 了结注入窗口天数)).slice(-Math.min(2, Math.max(1, policy.公开摘要)));
  const 了结Ids = 最近了结.map(事件键);

  const 天时标签 = String(data.世界.天时 ?? '').trim() || 取天时氛围(data.世界.时间 || '')?.标签 || '', 氛围 = String(data.世界.氛围 ?? '').trim();
  const near = 取近期日程(data, settings, 今, loc), metrics = 取数据变化(data, settings, loc);
  const lines = [
    '[烟火 · 世界动向]',
    '以下为世界公共气候与动态。所在地局势、异常指标与本地事件构成当前场景的真实环境制约（物价、通行、戒备与舆论氛围等），叙事须尊重这些现实阻力而非视若无睹；请将天时、时代风向与周边动态自然渗入环境描写、街谈巷议或手机/报刊/告示碎片，角色只能通过合理渠道得知，不可凭空全知，也不要生硬地大段播报。',
    ...(判定.生效 ? ['标"传言"的说法可能走样；标"约N天前的消息"的是所在地最近听到的，远方此刻可能已经变了。'] : []),
    [`世界时间：${data.世界.时间 || '未知'}${loc ? ` ｜ 主角所在：${loc}` : ''}${天时标签 ? ` ｜ ${天时标签}` : ''}`, ...(氛围 ? [`世界氛围：${氛围}`] : [])].join('\n'),
    ...[
      所在地段(data, loc),
      本地异象段(data, settings, loc),
      时代风向段(data, settings),
      near.length ? '【近期日程】\n' + near.map(({ 日程, 差 }) => `${清洗24点(日程.名称)}（${相对日(差)}${日程.周期 ? `，${日程.周期}` : ''}${范围标注(日程.范围, loc)}）${日程.概况 ? `：${清洗24点(日程.概况)}` : ''}`).join('\n') : null,
      metrics.length ? '【数据变化】\n' + metrics.map(([n, m]) => { const seg = [m.值, m.趋势, 范围标注(m.范围, loc).slice(1)].filter(Boolean).join('，'); return `${n}：${seg}${m.说明 ? `${seg ? '。' : ''}${m.说明}` : ''}`; }).join('\n') : null,
    ].filter((s): s is string => !!s),
  ];

  const otherRegions = Object.entries(data.地区 ?? {}).filter(([k]) => k.trim().length > 0 && k.trim() !== loc);
  if (otherRegions.length) {
    lines.push('【已知地区】\n' + otherRegions.map(([n, r]) => `- ${n}${String(r?.主事方 ?? '').trim() ? `（${String(r?.主事方 ?? '').trim()}）` : ''}${String(r?.概况 ?? '').trim() ? `：${String(r?.概况 ?? '').trim()}` : ''}`).join('\n'));
  }
  const allFactions = Object.entries(data.组织 ?? {}).filter(([k]) => k.trim().length > 0);
  const fmtFac = ([n, f]: [string, WorldData['组织'][string]]) => {
    const rl = String(f?.负责人 ?? '').trim();
    const extra = [rl && !是泛称人物(rl) && !是重复职衔(n, rl) ? rl : '', String(f?.覆盖范围 ?? '').trim()].filter(Boolean).join('｜');
    return extra ? `- ${n}（${extra}）` : `- ${n}`;
  };
  const pubF = allFactions.filter(([, f]) => f?.公开性 !== '保密'), secF = allFactions.filter(([, f]) => f?.公开性 === '保密');
  if (pubF.length) lines.push('【已知组织】\n' + pubF.map(fmtFac).join('\n'));
  if (settings.运转.注入保密事件 && secF.length) lines.push('【保密组织（主角不得无依据知晓）】\n' + secF.map(fmtFac).join('\n'));

  if (selected.length || 最近了结.length) lines.push('【动态】');
  for (const e of selected) {
    if (判定.生效 && e.公开性 === '公开') { const w = 闻(e); lines.push(w.最新 ? 事件文本(e, w.关系 === '本地', 来路标注(w)) : 传闻文本(e, w)); continue; }
    const text = 事件文本(e, !loc || 属于本地(e, loc));
    lines.push(e.公开性 === '保密' ? `保密背景（主角不得无依据知晓）：\n${text}` : text);
  }
  for (const e of 最近了结) lines.push(`已结束事态「${e.标题}」的公开结果${判定.生效 ? `（${来路标注(闻(e)).slice(3)}）` : ''}：\n${e.结束原因}`);

  const text = lines.join('\n\n');
  return { text, selectedIds, omittedIds, 了结Ids, characters: text.length, targetCharacters: policy.摘要目标字符, overTarget: text.length > policy.摘要目标字符, 传播: { 生效: 判定.生效, 说明: 判定.说明 }, 在途 };
}

export interface 绿灯条目 { 角色: '组织' | '地区' | '事态' | '往事'; 键: string; 显示名: string; 关键词: string[]; 内容: string; }
const 去重词 = (ws: readonly string[]) => Array.from(new Set(ws.filter(w => w.length >= 2 && !关键词占位词.has(w))));
const 拆别名词 = (a?: string) => 去重词(String(a ?? '').split(/[、,，；;·・/／\r\n]+/).map(w => w.trim()));
const 是泛称人物 = (v: string) => { const s = String(v ?? '').trim(); return !s || 关键词占位词.has(s) || (!/[·・:：]/.test(s) && 群体泛称式.test(s)); };
function 是重复职衔(org: string, lead: string): boolean {
  const t = lead.trim();
  if (!t || /[·・:：]/.test(t)) return false;
  const stem = t.replace(/(?:县令|府尹|刺史|侍郎|尚书|节度使|都督|局长|署长|会长|帮主|宗主|掌门|负责人|主管|令)$/, '');
  return stem !== t && stem.length >= 2 && org.includes(stem);
}

function 提取负责人关键词(lead: string): string[] {
  const out: string[] = [];
  const add = (r: string) => { const w = r.trim(); if (w.length >= 2 && !关键词占位词.has(w) && !是泛称人物(w)) out.push(w); };
  const addT = (s: string) => { add(s); const t = s.split(/[·・:：]/).pop()?.trim() ?? ''; if (t && t !== s) add(t); };
  for (const seg of String(lead ?? '').split(/[、,，/；;]+/)) {
    const s = seg.trim();
    if (!s || 是泛称人物(s)) continue;
    const stripped = s.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (stripped && stripped !== s) { addT(stripped); for (const m of s.matchAll(/[（(]([^）)]+)[）)]/g)) add(m[1]); }
    else addT(s);
  }
  return Array.from(new Set(out));
}

export function 提取组织关键词(组织名: string, 负责人 = '', 别名 = ''): string[] {
  const s = String(组织名 ?? '').trim();
  return s ? Array.from(new Set([s, ...去重词(s.split(/[/／·・]+/).map(x => x.trim())), ...提取负责人关键词(负责人), ...拆别名词(别名)])) : [];
}

export function 提取地区关键词(地区名: string, 全部地区名: readonly string[] = [], 别名 = ''): string[] {
  const s = String(地区名 ?? '').trim();
  if (!s) return [];
  const split = (x: string) => 去重词(x.split(/[/／·・]+/).map(p => p.trim())), segs = split(s), words: string[] = [s];
  if (segs.length > 1) {
    const shared = 全部地区名.filter(n => { const o = split(String(n ?? '').trim()); return o.length > 1 && o[0] === segs[0]; }).length > 1;
    segs.forEach((seg, i) => {
      if (i === 0 && shared) return;
      words.push(seg);
      const cap = /^(?:东都|西都|南都|北都|中都|东京|西京|南京|北京|上京|中京)([\u4e00-\u9fa5]{2,})$/.exec(seg);
      if (cap?.[1]) words.push(cap[1]);
    });
  }
  return Array.from(new Set([...words, ...拆别名词(别名)]));
}

export function 构建绿灯条目(data: WorldData, settings: Settings, 主角所在?: string, 落选事件键?: readonly string[], 蓝灯了结键?: readonly string[]): 绿灯条目[] {
  if (settings.运转?.拆分绿灯条目 === false) return [];
  const loc = String(主角所在 ?? data.世界?.主角所在 ?? '').trim(), out: 绿灯条目[] = [];
  for (const [name, f] of Object.entries(data.组织 ?? {})) {
    const k = name.trim();
    if (!k || !f || f.公开性 === '保密') continue;
    const body = 字段行(['目标', '现状', '实力', '动向', '负责人', '所在地区', '覆盖范围', '外部关系'], f as unknown as Record<string, unknown>);
    if (body) out.push({ 角色: '组织', 键: k, 显示名: k, 关键词: 提取组织关键词(k, f.负责人 ?? '', f.别名 ?? ''), 内容: `[烟火 · 组织档案]\n组织：${k}\n${body}` });
  }
  const rCols = [...(取层('地区').注入列 ?? []), '邻近地区'], allRegions = Object.keys(data.地区 ?? {}).map(k => k.trim()).filter(Boolean);
  for (const [name, r] of Object.entries(data.地区 ?? {})) {
    const k = name.trim();
    if (!k || !r || k === loc) continue;
    const body = 字段行(rCols, r as unknown as Record<string, unknown>);
    if (body) out.push({ 角色: '地区', 键: k, 显示名: k, 关键词: 提取地区关键词(k, allRegions, r.别名 ?? ''), 内容: `[烟火 · 地区档案]\n地区：${k}\n${body}` });
  }
  const 今 = 解析日期(data.世界?.时间 ?? '')?.天, 判定 = 判传播(settings.运转?.传播时滞 !== false, data.传讯速度, loc, 今, data);
  const cache = 落选事件键 && 蓝灯了结键 ? null : 构建公开摘要(data, settings, { 主角所在: loc });
  const omitted = new Set(落选事件键 ?? cache!.omittedIds), blueEnded = new Set(蓝灯了结键 ?? cache!.了结Ids);

  if (omitted.size) {
    const pool = [...(data.事件 ?? []), ...(判定.生效 ? (data.已结束 ?? []).filter(e => e.公开性 === '公开' && (() => { const w = 推算所闻(e, 判定.上下文!); return w.到达 && !w.最新; })()) : [])];
    for (const e of pool) {
      const title = String(e.标题 ?? '').trim();
      if (e.公开性 !== '公开' || !omitted.has(事件键(e)) || !title) continue;
      let body: string;
      if (判定.生效) { const w = 推算所闻(e, 判定.上下文!); if (!w.到达) continue; body = w.最新 ? 事件文本(e, w.关系 === '本地', 来路标注(w)) : 传闻文本(e, w); }
      else body = 事件文本(e, !loc || 属于本地(e, loc));
      const kw = 去重词([title, ...提取负责人关键词(e.代表人物 ?? '')]);
      out.push({ 角色: '事态', 键: 事件键(e), 显示名: title, 关键词: kw.length ? kw : [title], 内容: `[烟火 · 公开事态]\n${body}` });
    }
  }
  const pastCands: Array<{ e: WorldEvent; idx: number; day: number }> = [];
  (data.已结束 ?? []).forEach((e, idx) => {
    const k = 事件键(e), title = String(e.标题 ?? '').trim(), days = 距今天数(e.结束时间 ?? e.时间, 今);
    if (e.公开性 !== '公开' || !e.结束原因 || blueEnded.has(k) || !title || (days != null && days > 了结注入窗口天数)) return;
    if (判定.生效) { const w = 推算所闻(e, 判定.上下文!); if (!w.到达 || !w.最新) return; }
    const day = 解析日期(e.结束时间 ?? e.时间)?.天 ?? (typeof e.世界日 === 'number' ? e.世界日 * 一日毫秒 : -Infinity);
    pastCands.push({ e, idx, day });
  });
  pastCands
    .sort((a, b) => Number(b.e.规模 === '重大') - Number(a.e.规模 === '重大') || b.day - a.day || b.idx - a.idx)
    .slice(0, 往事绿灯上限)
    .forEach(({ e }) => {
      const k = 事件键(e), title = String(e.标题 ?? '').trim();
      const kw = 去重词([title, ...提取负责人关键词(e.代表人物 ?? '')]), tm = String(e.时间 ?? '').trim();
      out.push({ 角色: '往事', 键: k, 显示名: title, 关键词: kw.length ? kw : [title], 内容: `[烟火 · 往事结局]\n已结束事态「${title}」的公开结果${tm ? `（${tm}）` : ''}：\n${e.结束原因}` });
    });
  return out;
}

export interface 天时氛围 { 图标: 'sun' | 'moon' | 'wind'; 标签: string; }
const 时段表: readonly [number, number, string, 'sun' | 'moon' | 'wind'][] = [[5, 7, '黎明', 'sun'], [8, 11, '上午', 'sun'], [12, 13, '正午', 'sun'], [14, 17, '午后', 'sun'], [18, 19, '黄昏', 'wind']];

export function 取天时氛围(时间文本: string): 天时氛围 | null {
  const s = String(时间文本 ?? '').trim();
  if (!s) return null;
  const m = Number(/(?:年|\d{4}-)(\d{1,2})(?:月|-)/.exec(s)?.[1] ?? NaN);
  const season = m >= 3 && m <= 5 ? '春' : m >= 6 && m <= 8 ? '夏' : m >= 9 && m <= 11 ? '秋' : (m === 12 || m === 1 || m === 2) ? '冬' : '';
  const h = Number(/(?:^|[\s·T])(\d{1,2}):\d{2}/.exec(s)?.[1] ?? NaN);
  const hit = !Number.isNaN(h) && h >= 0 && h <= 23 ? 時段命中(h) : null;
  const tag = [season, hit?.slot ?? ''].filter(Boolean).join(' · ');
  return tag ? { 图标: hit?.icon ?? 'wind', 标签: tag } : null;
}
const 時段命中 = (h: number) => { const x = 时段表.find(([a, b]) => h >= a && h <= b); return { slot: x ? x[2] : '夜晚', icon: (x ? x[3] : 'moon') as 'sun' | 'moon' | 'wind' }; };
