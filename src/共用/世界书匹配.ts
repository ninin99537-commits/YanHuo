// 共用 · 世界书关键词正则与次级键（keys_secondary / keysecondary）匹配

export function 解析正则字面量(raw: string): RegExp | null {
  const m = raw.match(/^\/([\s\S]+)\/([dgimsuvy]*)$/);
  if (!m) return null;
  try { return new RegExp(m[1], m[2].replace(/g/g, '')); }
  catch { return null; }
}

export function 关键词命中(text: string, key: unknown): boolean {
  if (key instanceof RegExp) {
    try { key.lastIndex = 0; return key.test(text); } catch { return false; }
  }
  const 词 = String(key ?? '').trim();
  if (!词) return false;
  const 正则 = 解析正则字面量(词);
  if (正则) {
    try { return 正则.test(text); } catch { return false; }
  }
  return text.toLowerCase().includes(词.toLowerCase());
}

const 原生逻辑表: Record<number, string> = { 0: 'and_any', 1: 'not_all', 2: 'not_any', 3: 'and_all' };
const 非空键 = (k: unknown) => (k instanceof RegExp) || String(k ?? '').trim().length > 0;
const 推键 = (v: unknown, out: unknown[]) => {
  if (v == null) return;
  if (Array.isArray(v)) v.forEach(x => 推键(x, out));
  else if (非空键(v)) out.push(v);
};

export function 提取主键(entry: any): unknown[] {
  const out: unknown[] = [];
  推键(entry?.strategy?.keys, out);
  推键(entry?.key, out);
  return out;
}

export function 提取次级键(entry: any): { keys: unknown[]; logic: string } {
  const sec = entry?.strategy?.keys_secondary;
  const keys: unknown[] = [];
  推键(sec?.keys, keys);
  if (!keys.length && entry?.selective !== false) 推键(entry?.keysecondary, keys);
  const rawLogic = sec?.logic ?? (typeof entry?.selectiveLogic === 'number' ? 原生逻辑表[entry.selectiveLogic] : entry?.selectiveLogic);
  return { keys, logic: String(rawLogic ?? 'and_any').trim().toLowerCase() };
}

/** 校验酒馆世界书原生次级键（and_any / and_all / not_any / not_all）；无次级键直接放行 */
export function 次级键通过(entry: any, scanText: string): boolean {
  const { keys, logic } = 提取次级键(entry);
  if (keys.length === 0) return true;
  if (logic === 'and_all') return keys.every(k => 关键词命中(scanText, k));
  if (logic === 'not_any') return !keys.some(k => 关键词命中(scanText, k));
  if (logic === 'not_all') return !keys.every(k => 关键词命中(scanText, k));
  return keys.some(k => 关键词命中(scanText, k));
}

const 是正则键 = (k: unknown) => k instanceof RegExp || (typeof k === 'string' && 解析正则字面量(k.trim()) !== null);
export function 含正则键(entry: any): boolean {
  return 提取主键(entry).some(是正则键) || 提取次级键(entry).keys.some(是正则键);
}
