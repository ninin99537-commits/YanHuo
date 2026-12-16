import { parse as parseJson5 } from 'json5';
import type { WorldData, WorldEvent, WorldFaction, 世界历法 } from './schema';
import { EVENT_STAGE, 是世界历法 } from './schema';
import { getSettings } from './settings';
import { clearAllData, emptyData, saveData, useDiffStore, useStateStore } from './state';
import { syncWorldbookEntry } from './inject';
import { 世界状态存档, sanitizeSnapshot } from './保存世界状态';
import { toastWarning } from './toast';
import { pickEnum, 签事件id, 有世界数据 } from './世界数据';
import type { 世界层名, 世界条目层 } from './世界字段表';
import { EVENT_LIMIT, 取层, 字段值, 内容字段, 全部字段, 规范化事件字段 } from './世界字段表';

export type { 世界条目层 };

export interface 世界数据环境 {
  注入世界书条目: boolean;
  保存: (数据: WorldData) => boolean;
  清空: () => WorldData | void;
  同步世界书: (数据: WorldData, 写入: boolean) => unknown;
  提醒?: (文本: string) => void;
}

export interface 变更返回 {
  数据: WorldData;
  说明: string;
  拒绝?: string;
}

export function 建世界数据环境(): 世界数据环境 {
  const s = getSettings();
  return {
    注入世界书条目: Boolean(s.启用运转 && s.运转.注入世界书条目),
    保存: d => { const ok = saveData(d); if (ok) useStateStore().reload(); return ok; },
    清空: () => { clearAllData(); const e = 世界状态存档.读取(); useStateStore().data = e; return e; },
    同步世界书: (d, w) => syncWorldbookEntry(d, w, getSettings()),
    提醒: t => toastWarning(t, '烟火'),
  };
}

const 文本 = (v: unknown) => String(v ?? '').trim();
const 拒绝 = (data: WorldData, reason: string): 变更返回 => ({ 数据: data, 说明: '', 拒绝: reason });
const 构条目 = (defs: ReturnType<typeof 全部字段>, raw: Record<string, any>, old: Record<string, any> = {}, nameKey = '', name?: string): Record<string, string> =>
  Object.fromEntries(defs.flatMap(f => {
    const v = f.键 === nameKey && nameKey ? (name ?? '') : 字段值(f, f.可选 && !(f.键 in raw) ? old[f.键] : raw[f.键]);
    return f.可选 && !v ? [] : [[f.键, v]];
  }));
const 只写改动 = (draft: Record<string, any>, base: Record<string, any> | undefined, cur: Record<string, any>): Record<string, any> =>
  Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, base && JSON.stringify(base[k] ?? '') === JSON.stringify(v ?? '') && k in cur ? cur[k] : v]));

function 同步世界书(data: WorldData, env: 世界数据环境): '已同步' | '同步中' | '未启用' {
  if (!env.注入世界书条目) return '未启用';
  const warn = (v: any) => v?.状态 && v.状态 !== '已同步' && (env.提醒?.(`世界书同步未完成：${v.说明 ?? v.状态}`), true);
  const fail = (e: unknown) => { console.error('[烟火] 同步世界书条目失败:', e); env.提醒?.('世界书同步失败；世界快照已保存，稍后可重试同步'); };
  try {
    const res = env.同步世界书(data, 有世界数据(data));
    if (res && typeof (res as Promise<unknown>).then === 'function') {
      (res as Promise<any>).then(warn).catch(fail);
      return '同步中';
    }
    return warn(res) ? '同步中' : '已同步';
  } catch (e) {
    fail(e);
    return '同步中';
  }
}

function 落盘并同步(next: WorldData, env: 世界数据环境, msg: string): 变更返回 {
  if (env.保存(next) === false) env.提醒?.('改动已生效, 但快照没能写进楼层(楼层可能已被删除), 刷新后会丢——请先推进一次世界再改');
  const st = 同步世界书(next, env);
  const suf = st === '未启用' ? ', 世界书注入已关闭' : st === '同步中' ? ', 世界书同步进行中' : ', 世界书条目已同步';
  return { 数据: next, 说明: `${msg}${suf}` };
}

function 存映射(
  data: WorldData,
  layer: 世界层名,
  oldName: string,
  name: string,
  draft: Record<string, any>,
  env: 世界数据环境,
  base: Record<string, any> | undefined,
  opts: { emptyMsg: string; msg: string; requireExist?: boolean; useAll?: boolean; trackKey?: string; trackRequireVal?: boolean },
): 变更返回 {
  const def = 取层(layer);
  const map = { ...((data[layer] ?? {}) as unknown as Record<string, Record<string, string>>) };
  if (opts.requireExist) {
    if (!oldName || !map[oldName]) return 拒绝(data, `这条${layer}已经不在清单里了`);
  } else {
    if (!name) return 拒绝(data, opts.emptyMsg);
    if (name !== oldName && map[name]) return 拒绝(data, `「${name}」已经存在, 请换个名字`);
    if (!oldName && Object.keys(map).length >= def.容量) return 拒绝(data, `${layer}最多 ${def.容量} 条, 请先删掉一条再添加`);
  }
  const old = (oldName ? map[oldName] : undefined) ?? {};
  const fields = base || oldName ? 只写改动(draft, base, old) : draft;
  const item = 构条目(opts.useAll ? 全部字段(def) : 内容字段(def), fields, old);
  if (opts.trackKey) {
    const changed = !oldName || item[opts.trackKey] !== 文本(old[opts.trackKey]);
    const u = changed && data.世界.时间 && (!opts.trackRequireVal || item[opts.trackKey]) ? data.世界.时间 : 文本(old.更新于);
    if (u) item.更新于 = u;
  }
  if (oldName && oldName !== name) delete map[oldName];
  map[name] = item;
  const world = layer === '地区' && oldName && oldName !== name && 文本(data.世界?.主角所在) === oldName
    ? { ...data.世界, 主角所在: name }
    : data.世界;
  return 落盘并同步({ ...data, 世界: world, [layer]: map } as WorldData, env, opts.msg);
}

type 概述草稿 = { 时间?: string; 主角所在?: string; 氛围?: string; 历法?: 世界历法 | ''; 纪元?: string; 天时?: string };
export function 保存世界概述(数据: WorldData, 草稿: 概述草稿, 环境: 世界数据环境, 基准?: 概述草稿): 变更返回 {
  const pick = (s: 概述草稿) => ({
    时间: 文本(s.时间),
    主角所在: 文本(s.主角所在),
    氛围: 文本(s.氛围),
    ...('历法' in s ? { 历法: 文本(s.历法) } : {}),
    ...('纪元' in s ? { 纪元: 文本(s.纪元) } : {}),
    ...('天时' in s ? { 天时: 文本(s.天时) } : {}),
  });
  const cur = { ...数据.世界, 主角所在: 数据.世界.主角所在 ?? '', 历法: 数据.世界.历法 ?? '', 纪元: 数据.世界.纪元 ?? '', 天时: 数据.世界.天时 ?? '' };
  const f = 只写改动(pick(草稿), 基准 ? pick(基准) : undefined, cur);
  const loc = 文本(f.主角所在);
  const calRaw = '历法' in f ? 文本(f.历法) : 文本(数据.世界.历法);
  const cal: 世界历法 | undefined = 是世界历法(calRaw) ? calRaw : undefined;
  const era = '纪元' in f ? 文本(f.纪元) : 文本(数据.世界.纪元);
  const 天时 = '天时' in f ? 文本(f.天时) : 文本(数据.世界.天时);
  const { 时间: _t, 主角所在: _l, 氛围: _a, 历法: _c, 纪元: _e, 天时: _s, 总览: _o, ...rest } = 数据.世界 as Record<string, any>;
  return 落盘并同步(
    {
      ...数据,
      世界: {
        ...rest,
        时间: 文本(f.时间),
        ...(loc ? { 主角所在: loc } : {}),
        氛围: 文本(f.氛围),
        ...(cal ? { 历法: cal } : {}),
        ...(era ? { 纪元: era } : {}),
        ...(天时 ? { 天时 } : {}),
      },
    },
    环境,
    '已保存世界概述',
  );
}

export function 保存世界条目(
  数据: WorldData,
  层: 世界条目层,
  原名: string,
  草稿: Record<string, string>,
  环境: 世界数据环境,
  基准?: Record<string, string>,
): 变更返回 {
  const def = 取层(层);
  const k = def.名称键;
  const oldName = 文本(原名);
  const name = 文本(草稿[k]);
  if (def.形态 === '映射') {
    return 存映射(数据, 层, oldName, name, 草稿, 环境, 基准, {
      emptyMsg: `${k}不能为空`,
      msg: `已保存${层}「${name}」`,
      trackKey: 层 === '地区' ? '局势' : undefined,
    });
  }
  if (!name) return 拒绝(数据, `${k}不能为空`);
  const list = [...((数据[层] ?? []) as any[])];
  const idx = oldName ? list.findIndex(e => e[k] === oldName) : -1;
  if (list.some((e, i) => e[k] === name && i !== idx)) return 拒绝(数据, `「${name}」已经存在, 请换个名字`);
  if (idx < 0 && list.length >= def.容量) return 拒绝(数据, `${层}最多 ${def.容量} 条, 请先删掉一条再添加`);
  const oldItem = idx >= 0 ? list[idx] : {};
  const item = 构条目(全部字段(def), 只写改动(草稿, 基准, oldItem), oldItem, k, name);
  if (idx >= 0) list[idx] = item;
  else list.push(item);
  return 落盘并同步({ ...数据, [层]: list } as WorldData, 环境, `已保存${层}「${name}」`);
}

export function 移除世界条目(数据: WorldData, 层: 世界条目层, 名: string, 环境: 世界数据环境): 变更返回 {
  const target = 文本(名);
  const def = 取层(层);
  if (def.形态 === '映射') {
    const map = { ...((数据[层] ?? {}) as Record<string, unknown>) };
    delete map[target];
    return 落盘并同步({ ...数据, [层]: map } as WorldData, 环境, `已移除${层}「${target}」`);
  }
  return 落盘并同步({ ...数据, [层]: ((数据[层] ?? []) as any[]).filter(e => e[def.名称键] !== target) } as WorldData, 环境, `已移除${层}「${target}」`);
}

export function 保存事件(数据: WorldData, 草稿: WorldEvent, 环境: 世界数据环境, 基准?: WorldEvent): 变更返回 {
  const title = 文本(草稿.标题);
  if (!title) return 拒绝(数据, '事件标题不能为空');
  const active = [...(数据.事件 ?? [])];
  const ended = [...(数据.已结束 ?? [])];
  const id = 文本(草稿.id);
  const oldTitle = 基准?.标题 ?? 草稿.标题;
  const find = (l: WorldEvent[]) => l.findIndex(e => (id ? e.id === id : !e.id && e.标题 === oldTitle));
  const ai = find(active);
  const ei = find(ended);
  const exists = ai >= 0 || ei >= 0;
  const cur = (ai >= 0 ? active[ai] : ei >= 0 ? ended[ei] : {}) as Record<string, any>;
  const f = 只写改动(草稿 as Record<string, any>, 基准 as Record<string, any> | undefined, cur);
  const stage = pickEnum(f.阶段, EVENT_STAGE, '进行中');
  const toActive = stage !== '已结束';
  const bucket = toActive ? active : ended;
  const bi = toActive ? ai : ei;
  if (bucket.some((e, i) => e.标题 === title && i !== bi)) return 拒绝(数据, `已有同名事件「${title}」, 请改个标题`);
  if (toActive && ai < 0 && active.length >= EVENT_LIMIT) return 拒绝(数据, `事件最多 ${EVENT_LIMIT} 条, 请先删掉一条再添加`);

  const evFields = 规范化事件字段({ ...cur, ...f, 阶段: stage }, '手改', { 世界时间: 数据.世界.时间 });
  if (!evFields) return 拒绝(数据, '事件标题不能为空');
  const oldT = 文本(cur.时间);
  const draftT = 文本(f.时间);
  const changed = ['描述', '阶段', '背景'].some(k => JSON.stringify(f[k]) !== JSON.stringify(cur[k]));
  const timeVal = draftT && draftT !== oldT ? draftT : (changed && 数据.世界.时间 ? 数据.世界.时间 : oldT);
  const opt: Record<string, string> = {};
  for (const k of ['结束原因', '等待条件', '下次判定时间'] as const) {
    const v = f[k] !== undefined ? 文本(f[k]) : 文本(cur[k]);
    if (v) opt[k] = v;
  }
  const oldJudge = (cur as WorldEvent).判定;
  const keepJudge = toActive && !!oldJudge && opt.下次判定时间 === oldJudge.到期;
  const item: WorldEvent = {
    id: exists && cur.id ? cur.id : 签事件id(),
    ...(evFields as unknown as Omit<WorldEvent, 'id' | '演变'>),
    ...(timeVal ? { 时间: timeVal } : {}),
    ...opt,
    ...(keepJudge ? { 判定: { ...oldJudge! } } : {}),
    演变: exists ? [...((cur.演变 as WorldEvent['演变']) ?? [])] : [],
  };
  const put = (l: WorldEvent[], i: number) => (i >= 0 ? l.map((e, j) => (j === i ? item : e)) : [...l, item]);
  const del = (l: WorldEvent[], i: number) => (i >= 0 ? l.filter((_, j) => j !== i) : l);
  return 落盘并同步(
    { ...数据, 事件: toActive ? put(active, ai) : del(active, ai), 已结束: toActive ? del(ended, ei) : put(ended, ei) },
    环境,
    '已保存事件修改',
  );
}

export function 移除事件(数据: WorldData, id: string, 环境: 世界数据环境): 变更返回 {
  const target = 文本(id);
  if (!target) return 拒绝(数据, '事件标识为空，请先保存这条旧事件以分配标识');
  const active = 数据.事件 ?? [];
  const ended = 数据.已结束 ?? [];
  const hit = active.find(e => e.id === target) ?? ended.find(e => e.id === target);
  if (!hit) return { 数据, 说明: '这条事件已经不在清单里了' };
  return 落盘并同步({ ...数据, 事件: active.filter(e => e.id !== target), 已结束: ended.filter(e => e.id !== target) }, 环境, `已移除事件「${hit.标题}」`);
}

export function 保存组织(数据: WorldData, 原名: string, 草稿: WorldFaction, 环境: 世界数据环境, 基准?: WorldFaction): 变更返回 {
  const name = 文本(原名);
  return 存映射(数据, '组织', name, name, 草稿 as Record<string, any>, 环境, 基准 as Record<string, any> | undefined, {
    emptyMsg: '组织名不能为空',
    msg: '已保存组织修改',
    requireExist: true,
    useAll: true,
    trackKey: '动向',
  });
}

export function 添加组织(数据: WorldData, 名: string, 草稿: WorldFaction, 环境: 世界数据环境): 变更返回 {
  const name = 文本(名);
  return 存映射(数据, '组织', '', name, 草稿 as Record<string, any>, 环境, undefined, {
    emptyMsg: '组织名不能为空',
    msg: `已添加组织「${name}」`,
    useAll: true,
    trackKey: '动向',
    trackRequireVal: true,
  });
}

export function 移除组织(数据: WorldData, 名: string, 环境: 世界数据环境): 变更返回 {
  const target = 文本(名);
  const map = { ...(数据.组织 ?? {}) };
  if (!map[target]) return { 数据, 说明: '这条组织已经不在清单里了' };
  delete map[target];
  return 落盘并同步({ ...数据, 组织: map }, 环境, `已移除组织「${target}」`);
}

export function 清空世界(环境: 世界数据环境): 变更返回 {
  const empty = 环境.清空() ?? emptyData();
  try { useDiffStore().clear(); } catch { /* ignore */ }
  同步世界书(empty, 环境);
  return { 数据: empty, 说明: '世界已归零: 快照清空, 世界书条目已删除, 之后只推进新楼层' };
}

export function 导出初始世界模板(数据: WorldData): string {
  return JSON.stringify({
    烟火模板版本: 1,
    世界: 数据.世界,
    地区: 数据.地区 ?? {},
    形势: 数据.形势 ?? {},
    暗线: 数据.暗线 ?? [],
    日程: 数据.日程 ?? [],
    指标: 数据.指标 ?? {},
    组织: 数据.组织 ?? {},
    事件: (数据.事件 ?? []).map(({ 判定: _drop, ...rest }) => rest),
  }, null, 2);
}

export function 导入初始世界模板(文本内容: string, 环境: 世界数据环境, 当前数据: WorldData): 变更返回 {
  const raw = 文本(文本内容);
  if (!raw) return 拒绝(当前数据, '请先粘贴初始世界模板 JSON');
  let parsed: unknown;
  try { parsed = parseJson5(raw); }
  catch (e) { return 拒绝(当前数据, `模板 JSON 解析失败：${e instanceof Error ? e.message : String(e)}`); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 拒绝(当前数据, '模板格式不正确：顶层必须是对象');
  const norm = sanitizeSnapshot(parsed);
  if (!有世界数据(norm)) return 拒绝(当前数据, '模板里没有有效的世界档案数据');
  const base = Math.max(当前数据.处理到楼层 ?? 0, 当前数据.锚点楼层 ?? 0);
  const next: WorldData = {
    ...norm,
    事件: norm.事件.map(e => ({ ...e, id: e.id || 签事件id() })),
    已结束: [],
    已失效暗线: [],
    已过期日程: [],
    已解体组织: [],
    已平息形势: [],
    处理到楼层: base > 0 ? base : -1,
    小结: '',
    统计: { 推进次数: 0, 最后推进: 0 },
  };
  try { useDiffStore().clear(); } catch { /* ignore */ }
  return 落盘并同步(next, 环境, '已导入初始世界模板');
}
