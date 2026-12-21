import { klona } from 'klona';
import { chatCompletion, maskBaseUrl } from './api';
import { buildTickMessages } from './prompts';
import { getFreshSettings, getSettings } from './settings';
import { useDebugStore, useDiffStore, useStateStore, useUpdatingStore } from './state';
import { 世界状态存档, 绑定楼层, 归属仍有效, 诊断归属失效, 最近读取失败, type 楼层归属 } from './保存世界状态';
import { getActiveWorldbookBundle, 列出未激活绿灯候选, 求值补充绿灯条目, type 未激活绿灯候选 } from './worldbook-read';
import { useHost } from './host';
import { syncWorldbookEntry } from './inject';
import { toastError, toastInfo, toastSuccess, toastWarning, 设提示条模式 } from './toast';
import { 请求并校验 } from '../共用/模型往返';
import { createTextFilter } from '../共用/楼层标签过滤';
import { 事件账目, 推断传讯速度, 构建推进弹窗文案, validateAndNormalize } from './世界数据';
import { 解析世界载荷 } from './解析';
import { 收集推进输入, type 推进消息 } from './更新输入';
import { 建立世界时间约束, 描述世界日差, 算跨世界日 } from './时间校验';
import { 构建公开摘要, 选工作事件 } from './公开摘要';
import { 属于本地 } from './传播';
import { 版本标签 } from './版本';
import { 判定给模型, 掷到期判定, 掷阵营回合, 收尾到期判定 } from './到期判定';
import { 维护节奏 } from './节奏';
import { 格式化彼方公域切片, 读取彼方公域切片 } from './彼方联动';
import { 决策已配置, 执行前置决策, 执行后置决策, 应用后置决策, 筛选首次建档绿灯, 过滤个人人设绿灯, type 前置决策 } from './决策';
import type { WorldData } from './schema';

export function 收集世界实体扫描词(data: WorldData, 选项?: { 含人名?: boolean }): string {
  const 含人名 = 选项?.含人名 !== false;
  const words = new Set<string>();
  const add = (v: unknown) => { const t = String(v ?? '').trim(); if (t.length >= 2) words.add(t); };
  for (const k of [...Object.keys(data.地区 ?? {}), ...Object.keys(data.形势 ?? {})]) add(k);
  for (const [k, f] of Object.entries(data.组织 ?? {})) { add(k); if (含人名) add(f?.负责人); }
  for (const s of data.暗线 ?? []) add(s?.标题);
  for (const e of data.事件 ?? []) { add(e?.标题); add(e?.地点); add(e?.组织); if (含人名) add(e?.代表人物); }
  return [...words].join(' ');
}

export interface 推进结果 { 状态: '已提交' | '待同步' | '跳过' | '取消' | '失败'; 说明: string; }
export interface 推进选项 { 指定补扫绿灯?: ReadonlyArray<{ 书名: string; entry: any }>; }
let isUpdating = false;

/** 供空档手动挑条面板使用：复用最新楼层扫描文本列出未激活绿灯候选与已自动激活设定名 */
export async function 预览首次建档绿灯候选(): Promise<{ 候选: 未激活绿灯候选[]; 已激活设定: string[] }> {
  const settings = klona(getFreshSettings());
  const host = useHost();
  const saved = 世界状态存档.读取();
  const clearFloor = saved.清空截止 ?? (saved.清空层 > 0 ? saved.清空层 : null);
  const tail = 读取尾部可见AI(host, host.chat.lastMessageId(), 1, clearFloor);
  const anchor = tail.at(-1)?.message_id;
  let scanText = '';
  if (anchor != null) {
    const inp = 收集推进输入(读取输入窗口(anchor, settings.运转.读取最近回复数, saved.处理到楼层, false), {
      anchorFloor: anchor, recentCount: settings.运转.读取最近回复数,
      processedFloor: saved.处理到楼层, clearFloor, initialized: false, filter: createTextFilter(settings.标签),
    });
    scanText = inp.scanText;
  }
  const books = scanText
    ? await getActiveWorldbookBundle(scanText, { excludeNames: settings.运转.世界书排除, includeGlobal: false })
    : null;
  const 已激活设定 = (books?.entries ?? []).filter(e => e.分类 === '设定').map(e => e.条目名);
  const 候选 = await 列出未激活绿灯候选({ scanText, excludeNames: settings.运转.世界书排除, 已激活: books?.entries ?? [], 蓝灯文本: books?.facts ?? '' });
  return { 候选, 已激活设定 };
}
let generation = 0;
let activeAnchor: number | null = null;

export const 当前推进锚点 = (): number | null => activeAnchor;
export const 正在推进 = (): boolean => isUpdating;

export function 切分支应忽略(
  messageId: number | undefined,
  state: { activeAnchor: number | null; loadedAnchor: number; slowStep: boolean; lastMessageId: number },
): boolean {
  if (typeof messageId !== 'number' || !Number.isFinite(messageId) || state.loadedAnchor >= messageId) return false;
  return state.activeAnchor !== null ? messageId > state.activeAnchor : state.slowStep && messageId > 0 && messageId >= state.lastMessageId;
}

export function 取消世界推进(): void {
  generation++;
  useUpdatingStore().cancel();
}

function 读取输入窗口(anchor: number, recentCount: number, processed: number, initialized: boolean): 推进消息[] {
  const host = useHost();
  const step = Math.max(60, recentCount * 10);
  let start = Math.max(0, anchor - step);
  if (initialized) start = Math.min(start, Math.max(0, processed));
  let msgs = host.chat.messages(`${start}-${anchor}`);
  while (start > 0 && msgs.filter(m => m.role === 'assistant' && !m.is_hidden && (!initialized || m.message_id <= processed)).length < recentCount) {
    const prev = Math.max(0, start - step);
    msgs = [...host.chat.messages(`${prev}-${start - 1}`), ...msgs];
    start = prev;
  }
  return msgs;
}

function 读取尾部可见AI(host: ReturnType<typeof useHost>, last: number, minCount: number, cutoff: number | null) {
  const minStart = cutoff === null ? 0 : Math.max(0, cutoff + 1);
  if (last < 0 || last < minStart) return [];
  for (let win = 60; ; win *= 2) {
    const start = Math.max(minStart, last - win);
    const vis = host.chat.messages(`${start}-${last}`, { role: 'assistant' }).filter(m => m.role === 'assistant' && !m.is_hidden);
    if (vis.length >= minCount || start <= minStart) return vis;
  }
}

function 计算处理签名(原料: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < 原料.length; i++) {
    const c = 原料.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + (i & 0xff)), 0x85ebca6b);
  }
  return `h1:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}:${原料.length}`;
}

export function 同日可节流跳过(
  data: WorldData,
  latestReply: string,
  crossed: ReturnType<typeof 算跨世界日>,
  新增可见AI: number,
  本轮到期数: number,
): boolean {
  if (新增可见AI >= 3 || 本轮到期数 > 0) return false;
  if (!crossed || crossed === '首次' || crossed.最多 > 0) return false;
  const text = String(latestReply ?? '');
  const curLoc = String(data.世界?.主角所在 ?? '').trim();
  const keys: string[] = [];
  for (const ev of data.事件 ?? []) {
    keys.push(ev.标题, ev.组织);
    if (ev.地点 && !属于本地(ev, curLoc)) keys.push(ev.地点);
  }
  for (const s of data.暗线 ?? []) keys.push(s.标题);
  for (const r of Object.keys(data.地区 ?? {})) if (r !== curLoc) keys.push(r);
  return !keys.some(k => { const t = String(k ?? '').trim(); return t.length >= 2 && text.includes(t); });
}

const 失效错误 = (msg: string) => { const e = Error(msg); e.name = '失效推进'; return e; };

export async function updateWorld(force = false, options?: 推进选项): Promise<推进结果> {
  if (isUpdating) return { 状态: '跳过', 说明: '上一次推进尚未结束' };
  isUpdating = true;
  const run = ++generation;
  const debug = useDebugStore();
  const updating = useUpdatingStore();
  const store = useStateStore();
  const signal = updating.start('读取完整世界材料…');
  let origin: 楼层归属 | null = null;
  let inputOrigins: 楼层归属[] = [];
  let stage = '读取';
  let committed = false;
  const check = () => {
    if (signal.aborted || generation !== run) throw 失效错误('本轮推进已被中断（手动中断、删楼或切换分支）');
    if (!origin) throw 失效错误('本轮锚点楼层未绑定');
    const why = 诊断归属失效(origin) ?? inputOrigins.map(诊断归属失效).find(Boolean);
    if (why) throw 失效错误(`本轮已取消：${why}`);
    const cur = getFreshSettings();
    if (!cur.启用运转 || (!force && !cur.运转.自动更新)) throw 失效错误('世界推进已停用，本次结果不提交');
  };
  try {
    const settings = klona(getFreshSettings());
    设提示条模式(settings.运转.提示条模式);
    if (!settings.启用运转 || (!force && !settings.运转.自动更新)) return { 状态: '跳过', 说明: '世界推进已停用或自动更新已暂停' };
    if (!settings.接口.地址 || !settings.接口.模型) {
      if (force) toastWarning('尚未配置接口地址或模型，请先完成设置', '烟火');
      return { 状态: '跳过', 说明: '接口未配置' };
    }
    const host = useHost();
    const saved = 世界状态存档.读取();
    // 读档失败：拿到的 saved 是空世界，继续会请求/落盘一份空世界把现有存档覆盖掉 —— 一律跳过（force 也不放过）
    if (最近读取失败()) {
      const msg = '世界状态读取失败，本次跳过推进（不写入空状态）';
      toastWarning(msg, '烟火');
      return { 状态: '跳过', 说明: msg };
    }
    const clearFloor = saved.清空截止 ?? (saved.清空层 > 0 ? saved.清空层 : null);
    const slow = !force && settings.运转.慢一步;
    const tail = 读取尾部可见AI(host, host.chat.lastMessageId(), slow ? 2 : 1, slow ? clearFloor : null);
    if (slow && tail.length === 1) {
      const msg = '烟火：已开启「慢一步」，但当前只有 1 条 AI 回复，跳过本轮推进（至少需要两条）。';
      toastWarning(msg, '烟火');
      console.warn(msg);
      return { 状态: '跳过', 说明: msg };
    }
    const anchor = (slow ? tail.slice(0, -1) : tail).at(-1)?.message_id;
    if (anchor == null) return { 状态: '跳过', 说明: '没有可分析的AI回复' };
    activeAnchor = anchor;
    if (!force && saved.处理到楼层 > anchor) return { 状态: '跳过', 说明: `楼层 #${anchor} 已包含在已处理进度（#${saved.处理到楼层}）内，不重复推进` };
    const 频率 = Math.max(1, settings.运转.更新频率 ?? 1);
    const 有先前进度 = typeof saved.处理到楼层 === 'number' && Number.isFinite(saved.处理到楼层) && saved.处理到楼层 >= 0;
    let 新增可见AI = 0;
    if (有先前进度) {
      const 上次 = Math.max(saved.锚点楼层, saved.处理到楼层);
      新增可见AI = anchor > 上次
        ? host.chat.messages(`${上次 + 1}-${anchor}`, { role: 'assistant' }).filter(m => m.role === 'assistant' && !m.is_hidden).length
        : 0;
    }
    if (!force && 频率 > 1 && 有先前进度) {
      const 上次 = Math.max(saved.锚点楼层, saved.处理到楼层);
      if (新增可见AI < 频率) {
        const 末文 = createTextFilter(settings.标签)(String(host.chat.messages(anchor).at(-1)?.message ?? ''));
        const 破频跨日 = saved.世界?.时间 ? 算跨世界日(建立世界时间约束(末文, saved.世界.时间), saved.世界.时间) : null;
        if (!(typeof 破频跨日 === 'object' && 破频跨日 && 破频跨日.最多 > 0)) {
          return { 状态: '跳过', 说明: `距上次快照不足 ${频率} 条可见 AI 回复（上次 #${上次}，本轮 #${anchor}，新增 ${新增可见AI} 条），等凑够 ${频率} 条 AI 回复再推进` };
        }
        console.info('[烟火] 检测到正文跨日，自动打破更新频率等待立即推进');
      }
    }
    origin = 绑定楼层(anchor);
    if (!origin.聊天) throw Error('当前聊天身份不可确认，未发起推进');
    // 手动重推只回滚"推进写下的那一份"；手改/模板导入的存档（写入来源非推进）不得被手动推进回滚
    const 可重推 = force && saved.锚点楼层 === anchor && saved.写入来源 === '推进';
    // 重推基准也是一次读档：读失败同样不能用空世界继续（会覆盖现有存档）
    const 基准 = 可重推 ? 世界状态存档.重推基准(anchor) : null;
    if (可重推 && 最近读取失败()) {
      const msg = '重推基准读取失败，本次跳过推进（不写入空状态）';
      toastWarning(msg, '烟火');
      return { 状态: '跳过', 说明: msg };
    }
    // 取不到更早的有效快照（锚点楼层 < 0 = 没有更早快照）时不能静默用空世界覆盖：按当前快照重推
    const data = 基准 && 基准.锚点楼层 >= 0 ? 基准 : saved;
    if (可重推 && !基准) console.warn('[烟火] 重推基准为空（没有更早的有效快照），本次按当前快照重推，不回滚');
    const 输入有进度 = typeof data.处理到楼层 === 'number' && Number.isFinite(data.处理到楼层) && data.处理到楼层 >= 0;
    const input = 收集推进输入(读取输入窗口(anchor, settings.运转.读取最近回复数, data.处理到楼层, data.锚点楼层 >= 0 && 输入有进度), {
      anchorFloor: anchor, recentCount: settings.运转.读取最近回复数,
      processedFloor: data.处理到楼层, clearFloor,
      initialized: data.锚点楼层 >= 0 && 输入有进度, filter: createTextFilter(settings.标签),
    });
    if (!input.recent.length) return { 状态: '跳过', 说明: input.warnings.join('\n') };
    if (!input.latestReply.trim()) return { 状态: '跳过', 说明: '本轮过滤后没有完整有效正文' };
    inputOrigins = input.recent.map(r => 绑定楼层(r.message_id));
    const fingerprint = 计算处理签名(JSON.stringify([origin.楼层, origin.分支, input.recent.map(r => [r.message_id, r.原文]), input.context, input.recall]));
    if (!force && saved.处理到楼层 >= anchor && saved.处理签名 === fingerprint) return { 状态: '跳过', 说明: '这份聊天分支和完整正文已经处理，不重复推进' };
    const timeRows = force && saved.锚点楼层 === anchor
      ? input.recent.filter(row => row.message_id === anchor).map(row => row.正文)
      : input.recent.filter(row => data.锚点楼层 < 0 || input.unprocessedIds.includes(row.message_id)).map(row => row.正文);
    const timeConstraint = 建立世界时间约束(timeRows.length ? timeRows : [input.latestReply], data.世界.时间);
    const crossed = 算跨世界日(timeConstraint, data.世界.时间);
    const recalled = input.recall.at(-1)?.编码.map(r => r.码) ?? [];
    check();
    const 本轮判定 = settings.运转.到期掷骰 !== false
      ? 掷到期判定(data, typeof crossed === 'object' && crossed ? crossed.最少 : 0)
      : new Map();
    if (!force && settings.运转.同日节流 && 有先前进度 && data.锚点楼层 >= 0 && 同日可节流跳过(data, input.latestReply, crossed, 新增可见AI, 本轮判定.size)) {
      const msg = '同日无跨日且无相关世界线索，已节流跳过本轮调用（每 3 轮保底推进）';
      console.info(`[烟火] ${msg}`);
      return { 状态: '跳过', 说明: msg };
    }
    const 跨日数 = typeof crossed === 'object' && crossed ? Math.max(crossed.最少, crossed.最多) : 0;
    const 大跨日 = 跨日数 >= 7 && data.锚点楼层 >= 0;
    const 本轮新增楼层 = 大跨日 ? input.recent.filter(m => input.unprocessedIds.includes(m.message_id)) : [];
    const 有效楼层 = 本轮新增楼层.length > 0 ? 本轮新增楼层 : input.recent;
    const 有效正文 = 大跨日 && 本轮新增楼层.length > 0
      ? 本轮新增楼层.map((m, i) => `【${i === 本轮新增楼层.length - 1 ? '本轮最新回复' : `本轮新增回复 ${i + 1}`}】\n${m.正文}`).join('\n\n')
      : input.reply;
    const 有效扫描文 = 大跨日 && 本轮新增楼层.length > 0
      ? 本轮新增楼层.map(m => `【楼层 #${m.message_id} · ${m.角色}】\n${m.原文}`).join('\n\n')
      : input.scanText;
    const 阵营回合 = 大跨日 ? 掷阵营回合(data, 跨日数) : null;
    stage = '世界书读取';
    const books = settings.运转.读取世界书 ? await getActiveWorldbookBundle(有效扫描文, {
      excludeNames: settings.运转.世界书排除, includeGlobal: settings.运转.读取全局世界书, expectedAM: recalled,
      extraFactsScanText: 收集世界实体扫描词(data, { 含人名: !大跨日 }), signal,
    }) : null;
    check();
    let 人设过滤备注 = '';
    const 原始已激活 = books ? [...books.entries] : [];
    if (books && books.entries.length > 0) {
      const 实体名集 = new Set([...Object.keys(data.地区 ?? {}), ...Object.keys(data.组织 ?? {}), ...Object.keys(data.形势 ?? {})]);
      const 过滤 = await 过滤个人人设绿灯(books.entries, settings, 实体名集, signal);
      check();
      if (过滤.剔除.length > 0) {
        const 省字 = 过滤.剔除.reduce((n, e) => n + e.text.length, 0);
        books.entries = 过滤.保留;
        books.facts = 过滤.保留.filter(e => e.分类 === '设定').map(e => e.text).join('\n\n');
        const 举例 = 过滤.剔除.slice(0, 5).map(e => e.条目名).join('、');
        人设过滤备注 = `已过滤 ${过滤.剔除.length} 条个人人设绿灯（${举例}${过滤.剔除.length > 5 ? '…' : ''}，省去 ${省字} 字）`;
      }
    }
    let 补扫备注 = '';
    let 补扫正文 = '';
    if (crossed === '首次' && settings.运转.读取世界书 && books) {
      let 待补扫: ReadonlyArray<{ 书名: string; entry: any }> = [];
      if (options?.指定补扫绿灯 !== undefined) {
        待补扫 = options.指定补扫绿灯;
        补扫备注 = 待补扫.length
          ? `首次建档手动补扫 ${待补扫.length} 条绿灯设定`
          : '首次建档手动勾选 0 条额外绿灯，仅用原激活条目建档';
      } else if (settings.运转.首次建档补扫绿灯 !== false) {
        const 候选 = await 列出未激活绿灯候选({
          scanText: input.scanText, excludeNames: settings.运转.世界书排除,
          已激活: 原始已激活, 蓝灯文本: books.facts,
        });
        check();
        if (候选.length > 0) {
          stage = '首次绿灯筛选';
          updating.message = `筛选世界书绿灯设定（${候选.length} 条候选）…`;
          const 筛选 = await 筛选首次建档绿灯(settings, 候选, {
            正文: input.reply, 时间提示: timeConstraint.提示, 蓝灯字数: books.facts.length,
          }, signal);
          check();
          待补扫 = 筛选.选中;
          补扫备注 = 筛选.说明;
        }
      }
      if (待补扫.length > 0) {
        const 补 = await 求值补充绿灯条目(待补扫, input.scanText);
        check();
        if (补.warnings.length) books.warnings.push(...补.warnings);
        if (补.entries.length) {
          books.entries.push(...补.entries);
          补扫正文 = 补.text;
          if (options?.指定补扫绿灯 !== undefined) {
            补扫备注 = `首次建档手动补扫 ${补.entries.length} 条绿灯设定（${补.entries.map(e => e.条目名).join('、')}，共 ${补.text.length} 字）`;
          } else {
            补扫备注 += `，共补入 ${补.text.length} 字`;
          }
        }
      }
    }
    const 完整世界书设定 = 补扫正文
      ? `${books?.facts ? `${books.facts}\n\n` : ''}【首次建档补扫设定（以下未激活绿灯仅用于补全宏观格局；涉未公开黑幕或隐秘身份请标“保密”或暂不入档）】\n${补扫正文}`
      : (books?.facts ?? '');
    const 彼方切片 = settings.运转.联动彼方 !== false ? 读取彼方公域切片(host, anchor, data.世界.主角所在) : null;
    const 彼方人物动向 = 彼方切片 ? 格式化彼方公域切片(彼方切片) : '';
    let workEvents = 选工作事件(data, settings, [input.context, input.reply].join('\n'), new Set(本轮判定.keys())).map(e => e.id || e.标题);
    // 语义层·前置决策：可补充工作集（只认现存事件键）；失败/未配置一律跳过，不影响本轮推进
    let 前置: 前置决策 | null = null;
    if (决策已配置(settings)) {
      try {
        前置 = await 执行前置决策(settings, {
          正文: input.reply, 世界时间: data.世界.时间, 主角所在: data.世界.主角所在,
          地区名: Object.keys(data.地区 ?? {}),
          非工作集事件: data.事件.filter(ev => !workEvents.includes(ev.id || ev.标题)),
          暗线: data.暗线,
        }, signal);
        if (前置?.补充工作事件?.length) {
          const 有效 = new Set(data.事件.map(ev => ev.id || ev.标题));
          workEvents = [...new Set([...workEvents, ...前置.补充工作事件.filter(k => 有效.has(k))])];
        }
      } catch (e) { console.warn('[烟火] 前置决策失败，已跳过:', e); }
    }
    // 到期判定只作用于本轮工作集：没发给模型的事件不得被收尾记成"未展开沿用"
    const 工作集判定 = new Map([...本轮判定].filter(([k]) => workEvents.includes(k)));
    const messages = buildTickMessages({
      world: data, reply: 有效正文, replyCount: 有效楼层.length, context: input.context,
      timeJump: timeConstraint.跳跃, 时间约束: timeConstraint.提示, 跨日: crossed,
      worldbook: 完整世界书设定, memory: books?.memory ?? '', recallContext: JSON.stringify(input.recall),
      工作事件: workEvents, 运转: settings.运转,
      playerName: host.persona.name(), playerDesc: host.persona.description(),
      预填充: settings.运转.预填充, 世界形势: settings.运转.世界形势,
      世界日程: settings.运转.世界日程, 世界指标: settings.运转.世界指标, 世界密度: settings.运转.世界密度,
      到期判定: 判定给模型(工作集判定), 阵营回合, 彼方人物动向, 自定义提示词: settings.运转.自定义提示词,
      语义信号: 前置?.提示文本 ?? '',
    });
    const notes = [
      ...input.warnings, ...(books?.warnings ?? []),
      ...(大跨日 && 本轮新增楼层.length > 0 && 本轮新增楼层.length < input.recent.length ? [`大跨日（${跨日数} 天）已剥离 ${input.recent.length - 本轮新增楼层.length} 条已处理旧楼层，聚焦宏观演进`] : []),
      ...(人设过滤备注 ? [人设过滤备注] : []),
      ...(补扫备注 ? [补扫备注] : []),
      '世界书记忆按完整聊天原文独立重扫，未核实与主请求同批',
      ...(彼方切片 ? [`已联动彼方幕后人物（${彼方切片.条目.length} 人，截至 #${彼方切片.楼层} 楼；仅公域与暗中打算字段）`] : []),
      ...[...本轮判定].map(([k, j]) => `到期判定：${data.事件.find(e => (e.id || e.标题) === k)?.标题 ?? k} → ${j.结果}`),
      ...(阵营回合 ? [`大跨日阵营点名（跨 ${阵营回合.跨日数} 天）：${阵营回合.组织们.map(x => `${x.组织}→${x.结果}`).join('、')}${阵营回合.地区们.length ? `；远方地区：${阵营回合.地区们.join('、')}` : ''}`] : []),
      ...(前置?.提示文本 ? ['语义信号：' + 前置.提示文本.replace(/\n/g, '；')] : []),
    ];
    debug.开始新记录({
      time: Date.now(), model: settings.接口.模型, replyIds: input.recent.map(r => r.message_id), replyPreview: input.reply,
      timeConstraint: timeConstraint.提示, 版本: 版本标签(), request: messages.map(m => `【${m.role}】\n${m.content}`).join('\n\n'),
      备注: notes, 输入来源: books?.entries ?? [], 提交状态: '候选尚未提交', 工作事件: workEvents,
    });
    stage = '模型调用';
    let 原始世界候选: unknown = null;
    const 最多尝试 = (settings.运转.重试次数 ?? 2) + 1;
    let 校验次 = 0;
    let 阵营未达标备注 = '';
    const result = await 请求并校验({
      messages, 预填充: settings.运转.预填充, signal,
      最多尝试,
      发请求: (prompt, opts) => { check(); return chatCompletion(prompt, { ...opts, api: settings.接口 }); },
      解析: text => {
        stage = 'JSON解析'; check();
        const val = 解析世界载荷(text);
        if (val.成功) return val.载荷;
        const err = Error(val.原因); err.name = val.截断 ? '截断' : '解析'; throw err;
      },
      校验: candidate => {
        stage = '字段校验'; check();
        校验次++;
        if (candidate.协议 !== '烟火增量-v2' && candidate.协议 !== '烟火增量-v1') throw Error('响应必须声明协议“烟火增量-v2”，未按形似内容猜测协议');
        原始世界候选 = candidate.世界;
        const next = validateAndNormalize(candidate, data, timeConstraint, { 密度: settings.运转.世界密度, 运转: settings.运转, 工作事件: workEvents, 正文: input.latestReply });
        if (阵营回合 && 阵营回合.组织们.length > 0) {
          const 未动 = 阵营回合.组织们.filter(x => {
            const oldM = String(data.组织?.[x.组织]?.动向 ?? '').trim();
            const newM = String(next.组织?.[x.组织]?.动向 ?? '').trim();
            const 解体 = (next.已解体组织 ?? []).some(a => a.名称 === x.组织);
            return !解体 && newM === oldM;
          }).map(x => x.组织);
          const 已动 = 阵营回合.组织们.length - 未动.length;
          const 最低要求 = Math.min(阵营回合.组织们.length, Math.max(1, 阵营回合.组织们.length - 1));
          if (已动 < 最低要求) {
            const msg = `大跨日阵营回合未结算：被点名外部组织（${未动.join('、')}）动向均未更新`;
            if (校验次 < 最多尝试) throw Error(msg);
            阵营未达标备注 = `${msg}（已达重试上限，本次放行）`;
          } else {
            阵营未达标备注 = '';
          }
        }
        return next;
      },
      判断错误: (err, phase) => err.name === '失效推进' ? '致命' : phase === '解析' && err.name !== '截断' ? '致命' : phase === '请求' ? '接口' : '反馈',
      名字: '烟火', 结构失败标签: '推进失败', 中断文案: '用户已中断本次推进',
      取重试理由: () => '本轮候选未通过校验，原样重试',
      记日志: log => { if (origin && host.chat.currentChatId() === origin.聊天) debug.record(log); },
      报进度: text => { updating.message = text; },
    });
    check(); stage = '语义质检';
    // 语义层·后置质检：命中时按设置决定仅告警或回退命中条目；失败/未配置一律跳过
    let 后置备注: string[] = [];
    if (决策已配置(settings)) {
      try {
        const 后置 = await 执行后置决策(settings, {
          旧数据: data, 新数据: result.parsed, 前置, 正文: input.reply,
          世界书: 完整世界书设定 ? 完整世界书设定.slice(0, 6000) : '',
          彼方人物动向,
        }, signal);
        if (后置) {
          const 处置 = settings.决策.质检处置 === '回退命中' ? '回退命中' : '仅告警';
          const 应用 = 应用后置决策(data, result.parsed, 后置, 处置);
          result.parsed = 应用.数据;
          后置备注 = 应用.备注;
        }
      } catch (e) { console.warn('[烟火] 后置语义质检失败，已跳过:', e); }
      check();
    }
    stage = '快照提交';
    // 收尾只喂工作集那份判定
    const 收尾 = 收尾到期判定(data, result.parsed, 工作集判定);
    result.parsed = { ...收尾.数据, 维护备注: [...(收尾.数据.维护备注 ?? []), ...收尾.备注, ...后置备注, ...(阵营未达标备注 ? [阵营未达标备注] : [])] };
    const 节奏 = 维护节奏(data, result.parsed, 事件账目(data.事件, result.parsed.事件).added.length);
    const 自动速度 = (data.统计.推进次数 ?? 0) === 0 && 世界状态存档.读传讯速度() === '未选'
      ? 推断传讯速度(原始世界候选, result.parsed)
      : null;
    if (自动速度 && 世界状态存档.设传讯速度(自动速度)) {
      result.parsed = { ...result.parsed, 传讯速度: 自动速度, 维护备注: [...(result.parsed.维护备注 ?? []), `已按世界观自动设定传讯速度：${自动速度}（可在首页随时调整）`] };
    }
    const 本轮注入 = 构建公开摘要({ ...result.parsed, 上次注入: data.上次注入 }, getFreshSettings()).selectedIds;
    const candidate = {
      ...result.parsed, 上次注入: 本轮注入, 处理签名: fingerprint,
      统计: {
        推进次数: (data.统计.推进次数 ?? 0) + 1, 最后推进: Date.now(),
        ...(节奏.上次重大事件时间 ? { 上次重大事件时间: 节奏.上次重大事件时间 } : {}),
        ...(节奏.上次新增时间 ? { 上次新增时间: 节奏.上次新增时间 } : {}),
      },
    };
    const commit = 世界状态存档.推进落盘(candidate, anchor, origin);
    if (!commit.落盘) throw Error(commit.说明);
    committed = true;
    store.data = commit.数据;
    useDiffStore().record(data, commit.数据);
    const diff = 事件账目(data.事件, commit.数据.事件);
    debug.record({
      addedEvents: diff.added, updatedEvents: diff.updated, removedEvents: diff.removed, summary: commit.数据.小结,
      备注: [...(debug.log?.备注 ?? notes), ...(candidate.维护备注 ?? [])], 提交状态: '快照已提交',
      请求统计: { 次数: result.请求次数, 毫秒: result.请求耗时 },
    });
    stage = '世界书同步';
    const current = getFreshSettings();
    const syncOrigin = 绑定楼层(anchor);
    // 投影用「上一轮注入粘性」算，不拿本轮 selection 当粘性 —— 否则同一批事件每轮自我强化、永远换不掉
    // （持久化的 commit.数据.上次注入 仍是本轮 selection，不改）
    const 投影视图 = { ...commit.数据, 上次注入: data.上次注入 };
    const synced = await syncWorldbookEntry(投影视图, current.启用运转 && current.运转.注入世界书条目, current,
      () => generation === run && !signal.aborted && 归属仍有效(syncOrigin));
    // 同步时已经算过同一份视图的摘要，直接复用；只有同步没走到"已同步"（没算摘要）才自己算
    const projection = synced.摘要 ?? 构建公开摘要(投影视图, current);
    if (projection.overTarget) {
      debug.record({ 备注: [...(debug.log?.备注 ?? notes), `公开摘要${projection.characters}字符超过目标${projection.targetCharacters}字符：完整条目未截断，不冒充token计数`] });
      toastWarning('公开摘要篇幅较长，内容仍完整保留；可在设置里调低「运转密度」精简条数', '烟火');
    }
    if (projection.传播.说明) debug.record({ 备注: [...(debug.log?.备注 ?? []), projection.传播.说明] });
    debug.record({ 提交状态: synced.状态 === '已同步' ? '快照及世界书已同步' : synced.说明 });
    console.info(`[烟火] 世界推进完成: ${描述世界日差(data.世界.时间, candidate.世界.时间)} (进行中 ${candidate.事件.length} 件 / 已结束 ${(candidate.已结束 ?? []).length} 件, 新增 ${diff.added.length} 件, 更新 ${diff.updated.length} 件${diff.removed.length ? `, 了结 ${diff.removed.length} 件` : ''})`);
    if (synced.状态 !== '已同步' && current.运转.注入世界书条目) {
      toastWarning(`快照已保存，${synced.说明}`, '烟火');
      return { 状态: '待同步', 说明: synced.说明 };
    }
    toastSuccess(构建推进弹窗文案(data, commit.数据, diff, candidate.维护备注), '烟火');
    return { 状态: '已提交', 说明: commit.说明 };
  } catch (error) {
    const cancelled = signal.aborted || generation !== run || (error instanceof Error && error.name === '失效推进');
    const reason = error instanceof Error ? error.message : String(error);
    if (origin && useHost().chat.currentChatId() !== origin.聊天) return { 状态: '取消', 说明: '聊天已切换，旧任务不写入当前状态' };
    if (cancelled) {
      debug.record({ error: '', 备注: [reason], 提交状态: committed ? '快照已提交，后续操作取消' : '取消，未提交' });
      toastInfo('本次推进已取消，未校验的新候选不会写入', '烟火');
      return { 状态: '取消', 说明: reason };
    }
    const detail = `[烟火] 世界推进失败\n阶段：${stage}\n接口：${maskBaseUrl(getSettings().接口.地址)}\n错误：${reason}\n${error instanceof Error ? error.stack ?? '' : ''}`;
    debug.record({ error: detail, 提交状态: committed ? '快照已保存，等待重试同步' : '失败，原世界保持' });
    toastError(reason, '烟火推进失败');
    return { 状态: committed ? '待同步' : '失败', 说明: reason };
  } finally { isUpdating = false; activeAnchor = null; updating.stop(); }
}
