import { parse as parseJson5 } from 'json5';
import { 去信封 } from '../共用/去信封';

function nextTopBrace(text: string, from: number): number {
  for (let next = text.indexOf('{', from); next !== -1; next = text.indexOf('{', next + 1)) {
    let i = next - 1;
    while (i >= 0 && /\s/.test(text[i])) i--;
    if (i < 0 || text[i] !== ':') return next;
  }
  return -1;
}

function sliceBalancedCandidates(text: string, loose = false): string[] {
  const out: string[] = [];
  let start = text.indexOf('{');
  while (start !== -1) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    let closed = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (!loose && inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (!loose && ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        out.push(text.slice(start, i + 1));
        start = text.indexOf('{', i + 1);
        closed = true;
        break;
      }
    }
    if (!closed) start = nextTopBrace(text, start + 1);
  }
  return out;
}

function findBareQuoteInString(text: string): number {
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch !== '"') continue;
    if (!inStr) { inStr = true; continue; }
    let j = i + 1;
    while (j < text.length && /\s/.test(text[j])) j++;
    const next = text[j];
    if (next === undefined || ',:}]'.includes(next)) inStr = false;
    else return i;
  }
  return -1;
}

function repairBareQuotesInStrings(text: string): string {
  let out = text;
  let touched = false;
  for (let round = 0; round < 200; round++) {
    const bad = findBareQuoteInString(out);
    if (bad === -1) break;
    out = `${out.slice(0, bad)}\\"${out.slice(bad + 1)}`;
    touched = true;
  }
  return touched ? out : text;
}

// 命中判据：结构要对 —— 世界/world 必须是对象、事件/events 必须是数组、其余已知层必须是对象或数组。
// 只按"键名出现"会被散文里的 {"事件":"空"} 劫持（那种东西不该当载荷返回）。
const 是对象值 = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
const 是容器值 = (v: unknown) => !!v && typeof v === 'object';
// 顶层映射层/数组层的键（含英文别名与旧层名），用于"任一已知层键是对象/数组"的兜底判据
const WORLD_KEYS = ['地区', 'region', 'regions', '形势', 'trend', 'trends', '组织', 'faction', 'factions', '地域', '大势', '势力', '暗线', 'seed', 'seeds', 'foreshadow', 'foreshadows', '日程', 'occasion', 'occasions', 'festival', 'festivals', '指标', 'metric', 'metrics', 'indicator', 'indicators'];
const looksLikeWorldPayload = (v: any) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  if (是对象值(v['世界']) || 是对象值(v.world)) return true;
  if (Array.isArray(v['事件']) || Array.isArray(v.events)) return true;
  return WORLD_KEYS.some(k => k in v && 是容器值(v[k]));
};

const TOP_KEY_ALIASES: Record<string, string> = {
  protocol: '协议', world: '世界', world_info: '世界', region: '地区', regions: '地区', areas: '地区',
  trend: '形势', trends: '形势', seed: '暗线', seeds: '暗线', foreshadow: '暗线', foreshadows: '暗线',
  occasion: '日程', occasions: '日程', festival: '日程', festivals: '日程',
  metric: '指标', metrics: '指标', indicator: '指标', indicators: '指标',
  event: '事件', events: '事件', faction: '组织', factions: '组织', powers: '组织', summary: '小结',
  地域: '地区', 大势: '形势', 伏笔: '暗线', 节令: '日程', 势力: '组织',
};

const SECTION_FIELD_ALIASES: Record<string, Record<string, string>> = {
  世界: { time: '时间', atmosphere: '氛围', mood: '氛围', calendar: '历法', chronology: '历法', era: '纪元', epoch: '纪元', protagonist_location: '主角所在', player_location: '主角所在', location: '主角所在', weather: '天时', season: '天时', sky: '天时', comm_speed: '传讯速度', speed: '传讯速度' },
  地区: { overview: '概况', description: '概况', situation: '局势', state: '局势', ruler: '主事方', power: '主事方', foreign_relations: '外部关系', foreign: '外部关系', relations: '外部关系', parent_region: '上级地区', parent: '上级地区', adjacent: '邻近地区', neighbors: '邻近地区', adjacent_regions: '邻近地区', alias: '别名', aliases: '别名', aka: '别名', short_name: '别名', background: '背景', history: '背景' },
  形势: { overview: '概况', description: '概况', progress: '进展', direction: '走向', trend: '走向', background: '背景', history: '背景', status: '状态', state: '状态', end_reason: '结束原因', reason: '结束原因', updated_at: '更新于' },
  暗线: { title: '标题', name: '标题', setup: '线索', basis: '线索', aim: '指向', direction: '指向', point: '指向', maturity: '成熟度', trigger: '触发条件', trigger_condition: '触发条件', condition: '触发条件', related_factions: '关联组织', related_regions: '关联地区', related_events: '关联事件', created_at: '创建于', updated_at: '更新于', end_reason: '结束原因', reason: '结束原因' },
  日程: { name: '名称', title: '名称', cycle: '周期', period: '周期', frequency: '周期', time: '时间', date: '时间', overview: '概况', description: '概况', scope: '范围', region: '范围', outcome: '后果', result: '后果', updated_at: '更新于' },
  指标: { value: '值', amount: '值', level: '值', number: '数值', numeric: '数值', unit: '单位', baseline: '基线', trend: '趋势', direction: '趋势', note: '说明', description: '说明', scope: '范围', region: '范围', status: '状态', updated_at: '更新于', history: '历史' },
  事件: { title: '标题', name: '标题', description: '描述', detail: '描述', background: '背景', history: '背景', omen: '外在征兆', surface_sign: '外在征兆', sign: '外在征兆', change: '变化', delta: '变化', location: '地点', place: '地点', time: '时间', date: '时间', start_time: '开始时间', started_at: '开始时间', end_time: '结束时间', ended_at: '结束时间', public_time: '公开时间', declassified_at: '公开时间', revealed_at: '公开时间', scale: '规模', spread: '传播', channel: '渠道', faction: '组织', participants: '参与组织', involved_factions: '参与组织', 参与方: '参与组织', trend: '关联形势', related_trend: '关联形势', linked_trend: '关联形势', causes: '前因', caused_by: '前因', prior_events: '前因', consequences: '后果', outcomes: '后果', aftermath: '后果', recurring: '可复发', repeatable: '可复发', source_seed: '源暗线', seed_ref: '源暗线', stage: '阶段', secrecy: '公开性', secret: '公开性', representative: '代表人物', figure: '代表人物', end_reason: '结束原因', wait_condition: '等待条件', next_check_time: '下次判定时间', next_judge_time: '下次判定时间' },
  组织: { goal: '目标', objective: '目标', movement: '动向', action: '动向', condition: '现状', current_status: '现状', power: '实力', strength: '实力', background: '背景', history: '背景', located_in: '所在地区', based_in: '所在地区', scope: '覆盖范围', range: '覆盖范围', territory: '覆盖范围', relations: '外部关系', foreign_relations: '外部关系', relations_detail: '关系', head: '负责人', leader: '负责人', figure: '负责人', alias: '别名', aliases: '别名', aka: '别名', short_name: '别名', status: '状态', state: '状态', end_reason: '结束原因', dissolution_reason: '结束原因', reason: '结束原因' },
};

const 危险键 = new Set(['__proto__', 'constructor', 'prototype']);

function remapKeys(v: any, aliases?: Record<string, string>): any {
  if (!aliases || !v || typeof v !== 'object' || Array.isArray(v)) return v;
  // 两遍：先写规范键，再写别名键 —— 别名键只在目标不存在时才落，绝不覆盖已有的规范键
  // （否则模型同时给 time 和 时间 时，别名会把规范值顶掉）
  const out: Record<string, any> = {};
  // 别名表只认自有属性：aliases[k] 会沿原型链摸到 constructor/toString 等内置成员，被当成别名写出异常键
  const 查别名 = (k: string): string | undefined => {
    if (危险键.has(k) || !Object.prototype.hasOwnProperty.call(aliases, k)) return undefined;
    const n = aliases[k];
    return typeof n === 'string' && !危险键.has(n) ? n : undefined;
  };
  // 输出跳过 __proto__ / constructor / prototype：不当源键、不当目标键，避免原型写或 [object Object] 之类的键
  for (const [k, item] of Object.entries(v)) {
    if (危险键.has(k)) continue;
    const n = 查别名(k);
    if (n === undefined) out[k] = item;
  }
  for (const [k, item] of Object.entries(v)) {
    if (危险键.has(k)) continue;
    const n = 查别名(k);
    if (n !== undefined && !Object.prototype.hasOwnProperty.call(out, n)) out[n] = item;
  }
  return out;
}

function normalizeKeyAliases(parsed: any): any {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return parsed;
  const out = remapKeys(parsed, TOP_KEY_ALIASES);
  if ('世界' in out) out['世界'] = remapKeys(out['世界'], SECTION_FIELD_ALIASES['世界']);
  for (const s of ['地区', '形势', '指标', '组织']) {
    const rec = out[s];
    if (rec && typeof rec === 'object' && !Array.isArray(rec)) {
      out[s] = Object.fromEntries(Object.entries(rec).map(([n, e]) => [n, remapKeys(e, SECTION_FIELD_ALIASES[s])]));
    }
  }
  for (const s of ['暗线', '日程', '事件']) {
    if (Array.isArray(out[s])) out[s] = out[s].map((item: any) => remapKeys(item, SECTION_FIELD_ALIASES[s]));
  }
  return out;
}

const THINKING_FIELD_KEYS = ['静默思考流程', '思考流程', '思考过程', '思维链', '推理过程'];

function escapeRawControlCharsInStrings(text: string): string {
  const src = String(text ?? '');
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { out += ch; inStr = false; continue; }
      const c = ch.charCodeAt(0);
      out += c === 0x0a ? '\\n' : c === 0x0d ? '\\r' : c === 0x09 ? '\\t' : c < 0x20 ? `\\u${c.toString(16).padStart(4, '0')}` : ch;
      continue;
    }
    if (ch === '"') inStr = true;
    out += ch;
  }
  return out;
}

function stripThinkingFields(text: string): string {
  let res = String(text ?? '');
  for (const key of THINKING_FIELD_KEYS) {
    const re = new RegExp(`"${key}"\\s*:`, 'g');
    for (let m = re.exec(res); m; m = re.exec(res)) {
      let p = re.lastIndex;
      while (p < res.length && /\s/.test(res[p])) p++;
      let end = -1, atClose = false;
      if (res[p] === '"') {
        for (let i = p + 1, esc = false; i < res.length; i++) {
          if (esc) { esc = false; continue; }
          if (res[i] === '\\') { esc = true; continue; }
          if (res[i] === '"') {
            let j = i + 1;
            while (j < res.length && /\s/.test(res[j])) j++;
            if (res[j] === ',') end = j;
            else if (res[j] === '}') { end = j; atClose = true; }
            break;
          }
        }
      }
      if (end === -1) {
        for (let i = p; i < res.length; i++) {
          if (res[i] === ',' && /^\s*\n\s*"/.test(res.slice(i + 1))) { end = i; break; }
        }
      }
      if (end === -1) break;
      res = res.slice(0, m.index) + res.slice(end + (atClose ? 0 : 1)).replace(/^\s*/, '');
      re.lastIndex = 0;
    }
  }
  return res;
}

function parseModelResponse(content: string): any {
  let text = content.trim();
  const fence = text.match(/^```(?:json|yaml)?\s*([\s\S]*?)\s*```$/i);
  if (fence) text = fence[1].trim();
  text = 去信封(text);
  let candidates = sliceBalancedCandidates(text);
  if (!candidates.length) candidates = sliceBalancedCandidates(text, true);
  if (!candidates.length) {
    const l = (text.match(/\{/g) ?? []).length;
    const r = (text.match(/\}/g) ?? []).length;
    const q = (text.match(/"/g) ?? []).length;
    throw Error(`AI 没有返回 JSON 对象(只输出了文字/推理内容, 或大括号不配平被截断)。\n原始内容(共 ${content.length} 字, 完整保留): ${content}\n诊断: '{' ${l} / '}' ${r} / '"' ${q}${q % 2 ? '(奇数←不配平)' : ''}`);
  }
  let fallback: any = null;
  let lastError: unknown = null;
  for (const cand of candidates) {
    const stripped = stripThinkingFields(cand);
    const escStripped = escapeRawControlCharsInStrings(stripped);
    const variants = [...new Set([
      ...(stripped !== cand ? [escStripped, stripped] : []),
      escapeRawControlCharsInStrings(cand),
      repairBareQuotesInStrings(cand),
      repairBareQuotesInStrings(escStripped),
      cand,
    ])];
    for (const v of variants) {
      for (const parse of [JSON.parse, parseJson5]) {
        let parsed: any;
        try { parsed = parse(v); } catch (e) { lastError = e; continue; }
        const norm = normalizeKeyAliases(parsed);
        if (looksLikeWorldPayload(norm)) return norm;
        if (fallback === null) fallback = norm;
      }
    }
  }
  if (fallback !== null) return fallback;
  throw Error(
    `AI 返回的 JSON 不完整或格式错误(多次失败请调大「最大输出Token」或检查模型)。解析错误: ${lastError instanceof Error ? lastError.message : String(lastError)}\n原始内容(共 ${content.length} 字, 完整保留): ${content}`,
    { cause: lastError },
  );
}

export type 解析结果 =
  | { 成功: true; 载荷: any }
  | { 成功: false; 原因: string; 截断: boolean };

export function 解析世界载荷(原始文本: string): 解析结果 {
  try {
    return { 成功: true, 载荷: parseModelResponse(原始文本) };
  } catch (e) {
    const 截断 = (原始文本.match(/\{/g) ?? []).length > (原始文本.match(/\}/g) ?? []).length;
    return { 成功: false, 原因: e instanceof Error ? e.message : String(e), 截断 };
  }
}
