import { useHost } from './host';
import type { Settings, WorldData } from './schema';
import { WORLDBOOK_ENTRY_NAME } from './state';
import { 构建公开摘要, 构建绿灯条目, type 公开摘要结果, type 绿灯条目 } from './公开摘要';
import { 有世界数据 } from './世界数据';
import { toastWarning } from './toast';
import { 串行写世界书 } from '../共用/世界书锁';

const 默认蓝灯顺序 = 99990;
const 默认绿灯起始顺序 = 99991;
const 防递归 = { prevent_incoming: true, prevent_outgoing: true, delay_until: null };
const 绿灯前缀: Record<绿灯条目['角色'], string> = { 组织: '【烟火】组织·', 地区: '【烟火】地区·', 事态: '【烟火】事态·', 往事: '【烟火】往事·' };
const 绿灯前缀列表 = Object.values(绿灯前缀), 绿灯角色集 = new Set(Object.keys(绿灯前缀));
const ACU_BLOCKED_KEYWORDS = ['规则', '思维链', 'cot', 'MVU', 'mvu', '变量', '状态', 'Status', 'Rule', 'rule', '检定', '判断', '叙事', '文风', 'InitVar', '格式'];

const 是绿灯条目名 = (name: unknown) => { const s = String(name ?? ''); return 绿灯前缀列表.some(p => s.startsWith(p)); };
const 是绿灯条目 = (e: any) => 绿灯角色集.has(e?.extra?.yanhuoRole) || 是绿灯条目名(e?.name) || 是绿灯条目名(e?.comment);
const isYanhuoEntry = (e: any) => e?.name === WORLDBOOK_ENTRY_NAME || e?.comment === WORLDBOOK_ENTRY_NAME || e?.extra?.yanhuo === true || 是绿灯条目名(e?.name) || 是绿灯条目名(e?.comment);
const 是蓝灯条目 = (e: any) => isYanhuoEntry(e) && !是绿灯条目(e);
const sanitizeEntryName = (n: string) => { const s = String(n || '').trim(); return ACU_BLOCKED_KEYWORDS.some(k => s.toLowerCase().includes(k.toLowerCase())) ? WORLDBOOK_ENTRY_NAME : s; };

function 剥屏蔽词(名: string): string {
  const out = ACU_BLOCKED_KEYWORDS.reduce((acc, w) => acc.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ''), String(名 ?? ''));
  return out.replace(/[\s\-_·]+/g, '').trim();
}
function 短哈希(text: string, len = 8): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h) ^ text.charCodeAt(i);
  return (h >>> 0).toString(16).padStart(len, '0').slice(0, len);
}
function 绿灯条目名(角色: 绿灯条目['角色'], 键: string): string {
  const prefix = 绿灯前缀[角色], cand = `${prefix}${键}`;
  if (sanitizeEntryName(cand) === cand) return cand;
  const clean = 剥屏蔽词(键);
  return clean ? `${prefix}${clean}-${短哈希(键)}` : `${prefix}${短哈希(键)}`;
}

const 匹配绿灯键 = (e: any, item: 绿灯条目) => e?.extra?.yanhuoRole && e?.extra?.yanhuoKey ? e.extra.yanhuoRole === item.角色 && e.extra.yanhuoKey === item.键 : e?.name === 绿灯条目名(item.角色, item.显示名);
const 关键词等价 = (a: unknown, b: unknown) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
const 防递归已齐 = (e: any) => e?.recursion?.prevent_incoming === true && e?.recursion?.prevent_outgoing === true && (e?.recursion?.delay_until ?? null) === null;
const 烟火标记已齐 = (e: any, exp: Record<string, any>) => !!e && typeof e === 'object' && (!('extra' in e) || (!!e.extra && typeof e.extra === 'object' && Object.entries(exp).every(([k, v]) => e.extra[k] === v)));
const 建条目 = (name: string, content: string, type: 'constant' | 'selective', keys: string[], order: number, extra: Record<string, any>) => ({
  name, content, enabled: true, probability: 100,
  strategy: { type, keys, keys_secondary: { logic: 'not_any', keys: [] }, scan_depth: 'same_as_global' },
  position: { type: 'after_character_definition', role: 'system', depth: 0, order },
  recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null }, extra,
});

let warnedNoWorldbook = false;
export interface 世界书同步结果 { 状态: '已同步' | '已停用' | '待同步'; 说明: string; 摘要?: 公开摘要结果; }

function 收集可清理世界书(host: ReturnType<typeof useHost>): string[] {
  const names: string[] = [];
  try { const p = host.worldbook.boundNames().primary; if (p) names.push(p); } catch { /* ignore */ }
  try { const c = host.worldbook.chatName?.(); if (c && !names.includes(c)) names.push(c); } catch { /* ignore */ }
  return names;
}

export async function syncWorldbookEntry(data: WorldData, enabled: boolean, settings: Settings, 仍属当前: () => boolean = () => true): Promise<世界书同步结果> {
  const staleRes: 世界书同步结果 = { 状态: '待同步', 说明: '聊天、分支或世界修订已变化，本次旧投影未写入世界书' };
  try {
    const host = useHost();
    const 目标 = settings.运转?.世界书写入目标 ?? '角色卡主世界书';
    if (!仍属当前()) return staleRes;

    if (!enabled || !有世界数据(data)) {
      const books = 收集可清理世界书(host);
      if (!books.length) return { 状态: enabled ? '待同步' : '已停用', 说明: '当前未绑定世界书，无需清理' };
      for (const name of books) {
        await 串行写世界书(name, async () => {
          if (仍属当前()) await useHost().worldbook.remove(name, isYanhuoEntry);
        });
      }
      return { 状态: '已同步', 说明: '公开摘要已关闭或当前无公开数据，烟火条目已移除' };
    }

    let wbName: string | null = null;
    if (目标 === '聊天世界书') {
      try { wbName = (await host.worldbook.getOrCreateChat?.()) ?? host.worldbook.chatName?.() ?? null; }
      catch (e) { return { 状态: '待同步', 说明: `获取或创建聊天世界书失败：${e instanceof Error ? e.message : String(e)}` }; }
      if (!wbName) {
        if (!warnedNoWorldbook) { warnedNoWorldbook = true; toastWarning('未能取到当前聊天的世界书，世界快照不受影响；请先在聊天上绑定一本世界书。', '烟火'); }
        return { 状态: '待同步', 说明: '未能取到当前聊天的世界书' };
      }
    } else {
      try { wbName = host.worldbook.boundNames().primary ?? null; } catch { wbName = null; }
      if (!wbName) {
        const isGroup = (host.worldbook.groupMemberNames?.().length ?? 0) > 0;
        if (!warnedNoWorldbook) {
          warnedNoWorldbook = true;
          toastWarning(isGroup
            ? '群聊里没有「当前角色卡」，写不进角色卡主世界书；请把烟火设置里的「写入世界书」改成「聊天世界书」。'
            : '当前角色卡没有绑定主世界书，世界快照不受影响；请先绑定主世界书，或把「写入世界书」改成「聊天世界书」。', '烟火');
        }
        return { 状态: '待同步', 说明: isGroup ? '群聊无法写入角色卡主世界书，请改用「聊天世界书」' : '当前角色卡未绑定主世界书，未自动创建或重绑' };
      }
    }

    const targetBook = wbName;
    const result = await 串行写世界书(targetBook, async (): Promise<世界书同步结果> => {
      if (!仍属当前()) return staleRes;
      const summary = 构建公开摘要(data, settings);
      const content = summary.text;
      const greens = 构建绿灯条目(data, settings, undefined, summary.omittedIds, summary.了结Ids);
      const all = await useHost().worldbook.entries(targetBook);
      const blues = all.filter(是蓝灯条目);
      const existing = blues[0];
      const existingGreen = all.filter(是绿灯条目);
      if (!仍属当前()) return staleRes;

      const keptKeys = new Set<string>();
      const toDel = new Set<any>(blues.slice(1));
      for (const e of existingGreen) {
        const hit = greens.find(g => 匹配绿灯键(e, g));
        const ck = hit ? `${hit.角色}:${hit.键}` : '';
        if (!hit || keptKeys.has(ck)) toDel.add(e);
        else keptKeys.add(ck);
      }
      if (toDel.size) {
        const delUids = new Set([...toDel].map(e => e?.uid).filter(u => u !== undefined));
        const delGreenNames = new Set([...toDel].filter(e => e?.uid === undefined && 是绿灯条目(e)).map(e => e?.name));
        const delBlueRefs = new Set(blues.slice(1).filter(e => e?.uid === undefined));
        await useHost().worldbook.remove(targetBook, (e: any) => isYanhuoEntry(e) && (e?.uid !== undefined ? delUids.has(e.uid) : (是绿灯条目(e) ? delGreenNames.has(e?.name) : delBlueRefs.has(e))));
      }

      const needBlue = Boolean(existing && (
        existing.name !== sanitizeEntryName(existing.name || WORLDBOOK_ENTRY_NAME)
        || existing.content !== content || existing.position?.order === 100
        || !防递归已齐(existing) || !烟火标记已齐(existing, { yanhuo: true, yanhuoRole: '简报' })
      ));
      const needGreen = existingGreen.some(e => {
        if (toDel.has(e)) return false;
        const g = greens.find(item => 匹配绿灯键(e, item));
        return !!g && (
          e.name !== 绿灯条目名(g.角色, g.显示名) || e.content !== g.内容 || e.enabled !== true
          || e.strategy?.type !== 'selective' || !关键词等价(e.strategy?.keys, g.关键词)
          || !防递归已齐(e) || !烟火标记已齐(e, { yanhuo: true, yanhuoRole: g.角色, yanhuoKey: g.键 })
        );
      });
      if (needBlue || needGreen) {
        await useHost().worldbook.update(targetBook, wb => wb.map(e => {
          if (是蓝灯条目(e)) {
            return {
              ...e, name: sanitizeEntryName(e.name || WORLDBOOK_ENTRY_NAME), content,
              ...(e.position?.order === 100 ? { position: { ...e.position, order: 默认蓝灯顺序 } } : {}),
              extra: { ...(e.extra ?? {}), yanhuo: true, yanhuoRole: '简报' }, recursion: { ...防递归 },
            };
          }
          if (是绿灯条目(e)) {
            const g = greens.find(item => 匹配绿灯键(e, item));
            if (!g) return e;
            return {
              ...e, name: 绿灯条目名(g.角色, g.显示名), content: g.内容, enabled: true,
              strategy: { ...(e.strategy ?? {}), type: 'selective', keys: g.关键词, keys_secondary: e.strategy?.keys_secondary ?? { logic: 'not_any', keys: [] }, scan_depth: e.strategy?.scan_depth ?? 'same_as_global' },
              extra: { ...(e.extra ?? {}), yanhuo: true, yanhuoRole: g.角色, yanhuoKey: g.键 }, recursion: { ...防递归 },
            };
          }
          return e;
        }));
      }

      const toCreate: any[] = [];
      if (!existing) toCreate.push(建条目(WORLDBOOK_ENTRY_NAME, content, 'constant', [], 默认蓝灯顺序, { yanhuo: true, yanhuoRole: '简报' }));
      greens.forEach((g, i) => {
        if (!existingGreen.some(e => 匹配绿灯键(e, g))) {
          toCreate.push(建条目(绿灯条目名(g.角色, g.显示名), g.内容, 'selective', g.关键词, 默认绿灯起始顺序 + i, { yanhuo: true, yanhuoRole: g.角色, yanhuoKey: g.键 }));
        }
      });
      if (toCreate.length) await useHost().worldbook.create(targetBook, toCreate);
      warnedNoWorldbook = false;
      // 摘要随结果带出，调用方不必再算一遍（它就是这一份 data 算出来的）
      return { 状态: '已同步' as const, 说明: `公开摘要已同步到${目标}「${targetBook}」${greens.length ? `（含 ${greens.length} 条绿灯档案）` : ''}`, 摘要: summary };
    });

    if (result.状态 === '已同步' && 仍属当前()) {
      for (const other of 收集可清理世界书(host).filter(n => n !== targetBook)) {
        try {
          await 串行写世界书(other, async () => {
            if (!仍属当前()) return;
            if ((await useHost().worldbook.entries(other)).some(isYanhuoEntry)) await useHost().worldbook.remove(other, isYanhuoEntry);
          });
        } catch (e) { console.warn(`[烟火] 清理旧世界书「${other}」残留条目失败:`, e); }
      }
    }
    return result;
  } catch (e) {
    console.error('[烟火] 同步世界动向到世界书失败:', e);
    return { 状态: '待同步', 说明: `世界书同步未完成：${e instanceof Error ? e.message : String(e)}` };
  }
}
