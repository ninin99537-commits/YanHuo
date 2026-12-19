import type { Host } from './host';
import { 取最新有效, type 快照索引, type 快照载荷, type 快照存储 } from '../共用/楼层快照';

const BIFANG_STORAGE_KEY = '彼方';
const 每人事务上限 = 3;
export const 联动人数上限 = 12;
export const 随身同行上限 = 2;

const 随身特征词 = /随身|同居|伴侣|贴身|同住|全屋|随行/;
const 净文本 = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

function 取室内聚落键(loc: string): string {
  const s = 净文本(loc);
  if (s.length < 6) return '';
  const segs = s.split(/[·・/／]/).map(x => x.trim()).filter(Boolean);
  const key = segs.length >= 2 ? `${segs[0]}·${segs[1]}` : s;
  return key.length >= 6 ? key : '';
}

export interface 彼方人物公域条 { 名: string; 身份锚点?: string; 位置?: string; 当前目标?: string; 暗中打算?: string; 进行中事务?: string[]; }
export interface 彼方已故人物条 { 名: string; 介绍?: string; 死亡时间?: string; 死亡原因?: string; }
export interface 彼方公域切片 { 楼层: number; 条目: 彼方人物公域条[]; 省略人数?: number; 已故人物?: 彼方已故人物条[]; }

type 只读联动宿主 = Pick<Host, 'vars' | 'chat'>;

function 是主角私事事务(text: string, player?: string | null): boolean {
  const s = text.trim();
  if (!s || /吃顿便饭|吃早饭|吃晚饭|聚餐|喝茶|叙旧|同宿|借宿/.test(s)) return true;
  const name = String(player ?? '').trim();
  return name.length >= 2 && s.includes(name) && /便饭|聚餐|私宅|行李|借宿|叙旧|喝茶|约会/.test(s);
}

function 提取进行中事务(raw: unknown, player?: string | null): string[] {
  if (!raw) return [];
  const pick = (text: string) => { const c = text.trim(); return c && !是主角私事事务(c, player) ? c : ''; };
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const st = 净文本((item as Record<string, unknown>)['状态']);
      if (st && st !== '进行中') continue;
      const t = pick(净文本((item as Record<string, unknown>)['内容']));
      if (t && out.push(t) >= 每人事务上限) break;
    }
    return out;
  }
  const out: string[] = [];
  for (const line of String(raw).trim().split(/[\n；;]/)) {
    const t = line.trim();
    if (!t || /已完成|已作废/.test(t)) continue;
    const c = pick(t.replace(/^\[?T\d+\]?\s*/i, '').replace(/^[[【(（]?\s*进行中\s*[\]】)）]?\s*[：:·-]?\s*/, ''));
    if (c && out.push(c) >= 每人事务上限) break;
  }
  return out;
}

const 切片公域键 = ['身份锚点', '位置', '当前目标', '暗中打算'] as const;
export function 提取彼方公域切片(载荷: Record<string, any> | null | undefined, 主角名?: string | null, 主角位置?: string | null): 彼方公域切片 | null {
  const npcMap = 载荷 && typeof 载荷 === 'object' ? 载荷.NPC : null;
  if (!npcMap || typeof npcMap !== 'object' || Array.isArray(npcMap)) return null;
  const order: string[] = [], seen = new Set<string>();
  const addName = (n: unknown) => { const s = 净文本(n); if (s && !seen.has(s)) { seen.add(s); order.push(s); } };
  if (Array.isArray(载荷!.名单)) 载荷!.名单.forEach(addName);
  Object.keys(npcMap).forEach(addName);

  const cands: Array<{ 条: 彼方人物公域条; 分: number; 提及层: number; 序: number; 随身: boolean; 聚落键: string }> = [];
  const dead: 彼方已故人物条[] = [], pArea = 净文本(主角位置), pName = String(主角名 ?? '').trim();
  const hitPlayer = (s: string) => !!(s && pName.length >= 2 && s.includes(pName));
  const pickVal = (card: Record<string, unknown>, k: string) => 净文本(k === '暗中打算' ? (card['暗线账本'] ?? card['藏起来的打算']) : card[k]);

  order.forEach((名, 序) => {
    const card = npcMap[名];
    if (!card || typeof card !== 'object' || Array.isArray(card)) return;
    if (净文本(card['已故']) === '是') {
      const 介绍 = 净文本(card['身份锚点']) || 净文本(card['外貌印象']);
      dead.push({ 名, ...(介绍 ? { 介绍 } : {}), ...(净文本(card['死亡时间']) ? { 死亡时间: 净文本(card['死亡时间']) } : {}), ...(净文本(card['死亡原因']) ? { 死亡原因: 净文本(card['死亡原因']) } : {}) });
      return;
    }
    const sleep = 净文本(card['休眠']);
    if (sleep === '是' || sleep === '自动') return;
    const vals = Object.fromEntries(切片公域键.map(k => [k, pickVal(card, k)]));
    const 进行中事务 = 提取进行中事务(card['未完成事项'], 主角名);
    if (!Object.values(vals).some(Boolean) && !进行中事务.length) return;
    const 分 = (vals.暗中打算 ? (hitPlayer(vals.暗中打算) ? 20 : 100) : 0) + (进行中事务.length ? 50 : 0) + (vals.当前目标 ? (hitPlayer(vals.当前目标) ? 5 : 20) : 0);
    const 提及层 = typeof card['最后提及楼层'] === 'number' && Number.isFinite(card['最后提及楼层']) ? card['最后提及楼层'] : -1;
    const 随身 = 随身特征词.test(`${vals.身份锚点} ${vals.位置}`) || (pArea.length >= 2 && vals.位置.includes(pArea) && 随身特征词.test(vals.当前目标));
    const entryObj: 彼方人物公域条 = { 名, ...(进行中事务.length ? { 进行中事务 } : {}) };
    for (const k of 切片公域键) if (vals[k]) entryObj[k] = vals[k];
    cands.push({ 条: entryObj, 分, 提及层, 序, 随身, 聚落键: 取室内聚落键(vals.位置) });
  });

  if (!cands.length && !dead.length) return null;
  const clusterCnt = new Map<string, number>();
  for (const x of cands) if (x.聚落键) clusterCnt.set(x.聚落键, (clusterCnt.get(x.聚落键) ?? 0) + 1);
  const pKey = 取室内聚落键(pArea);
  const 聚落属随身 = (clusterKey: string): boolean => {
    if (随身特征词.test(clusterKey)) return true;
    if (pArea.length < 2) return false;
    if (pKey && (clusterKey === pKey || clusterKey.includes(pKey) || pKey.includes(clusterKey))) return true;
    return clusterKey.includes(pArea) || pArea.includes(clusterKey);
  };
  for (const x of cands) if (!x.随身 && x.聚落键 && (clusterCnt.get(x.聚落键) ?? 0) >= 4 && 聚落属随身(x.聚落键)) x.随身 = true;
  cands.sort((a, b) => Number(a.随身) - Number(b.随身) || b.分 - a.分 || b.提及层 - a.提及层 || a.序 - b.序);

  const 条目: 彼方人物公域条[] = [];
  let escortCnt = 0;
  for (const x of cands) {
    if (条目.length >= 联动人数上限) break;
    if (x.随身 && ++escortCnt > 随身同行上限) continue;
    条目.push(x.条);
  }
  const 省略人数 = Math.max(0, cands.length - 条目.length);
  const 楼层 = typeof 载荷!.楼层 === 'number' && Number.isFinite(载荷!.楼层) ? 载荷!.楼层 : -1;
  return { 楼层, 条目, ...(省略人数 > 0 ? { 省略人数 } : {}), ...(dead.length ? { 已故人物: dead } : {}) };
}

const 切片列: readonly [keyof Omit<彼方人物公域条, '名' | '进行中事务'>, string][] = [
  ['身份锚点', '身份'], ['位置', '位置'], ['当前目标', '当前目标'], ['暗中打算', '暗中打算（未公开）'],
];

export function 格式化彼方公域切片(切片: 彼方公域切片 | null | undefined): string {
  if (!切片) return '';
  const active = Array.isArray(切片.条目) ? 切片.条目 : [];
  const dead = Array.isArray(切片.已故人物) ? 切片.已故人物 : [];
  if (!active.length && !dead.length) return '';
  const blocks: string[] = [];
  if (active.length) {
    const rows = active.map(item => {
      const segs = [item.名, ...切片列.filter(([k]) => !!item[k]).map(([k, l]) => `${l}：${item[k]}`)];
      if (item.进行中事务?.length) segs.push(`进行中事务：${item.进行中事务.join('；')}`);
      return `- ${segs.join('｜')}`;
    });
    if (切片.省略人数 && 切片.省略人数 > 0) rows.push(`（其余 ${切片.省略人数} 名暂无明显公共动向的人物已省略）`);
    blocks.push(rows.join('\n'));
  }
  if (dead.length) {
    blocks.push([
      '【彼方已故人物·以下角色已确认死亡，推演世界事件时严禁当作在世角色写入行动或登场】',
      ...dead.map(d => `- 名字：${d.名}｜介绍：${d.介绍 || '未记录'}｜死亡时间：${d.死亡时间 || '未记录'}｜死亡原因：${d.死亡原因 || '未记录'}`),
    ].join('\n'));
  }
  return blocks.join('\n\n');
}

export function 读取彼方公域切片(host: 只读联动宿主 & { persona?: { name?: () => string | null } }, 截至楼层?: number, 主角位置?: string | null): 彼方公域切片 | null {
  try {
    let clearFloor = 0;
    let playerName: string | null = null;
    try { playerName = host.persona?.name?.() ?? null; } catch { /* ignore */ }
    const store: 快照存储 = {
      读索引: () => {
        try {
          const raw = host.vars.get({ type: 'chat' })?.[BIFANG_STORAGE_KEY];
          if (!raw || typeof raw !== 'object' || !Array.isArray(raw.快照楼层)) return null;
          clearFloor = typeof raw.清空层 === 'number' && Number.isFinite(raw.清空层) ? raw.清空层 : 0;
          return raw as 快照索引;
        } catch { return null; }
      },
      写索引: () => false,
      楼层还在: f => { try { return (host.chat.messages(f)?.length ?? 0) > 0; } catch { return false; } },
      读楼层: f => {
        try {
          const raw = host.vars.get({ type: 'message', message_id: f })?.[BIFANG_STORAGE_KEY];
          return raw && typeof raw === 'object' ? raw as 快照载荷 : null;
        } catch { return null; }
      },
      写楼层: () => {},
      删楼层: () => {},
      末层: () => host.chat.lastMessageId(),
    };
    const res = 取最新有效(store, {
      跳过: f => typeof 截至楼层 === 'number' && Number.isFinite(截至楼层) && f > 截至楼层,
      有效: (_p, f) => f > clearFloor,
    });
    return res.未就绪 || !res.载荷 ? null : 提取彼方公域切片(res.载荷, playerName, 主角位置);
  } catch { return null; }
}
