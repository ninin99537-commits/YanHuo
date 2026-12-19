export type 日期值 = { 年: number; 月: number; 日: number; 天: number };
export type 世界时间约束 = { 类型: '正文绝对时间' | '正文相对跳跃' | '无正文时间'; 正文日期: 日期值 | null; 最早日期: 日期值 | null; 最晚日期: 日期值 | null; 跳跃: string | null; 跳跃最少天?: number; 跳跃最多天?: number; 提示: string; 不拦跨日?: boolean };
export type 时间跳跃 = { text: string; min: number; max: number };
export type 时间证据 = { 文本: string; 日期: 日期值 | null; 跳跃: 时间跳跃 | null; 来源: '场景标记' | '叙述日期' | '叙述跳跃' | '未采纳'; 未采纳原因: string | null; 位置?: number };
export type 跨日判定 = { 最少: number; 最多: number } | '首次' | null;

export const 清洗24点 = (v: string) => v.replace(/(^|[\s·T日号])24:00(?=[^\d]|$)/g, '$123:59');

const 一日毫秒 = 86400000;
const 相对跳跃: readonly [RegExp, string, number, number][] = [
  [/一夜之间|第二天一早|第二天|第二日|次日|翌日|隔日|隔天|转天/, '次日', 1, 1],
  [/十几天后|十来天后/, '十几天后', 10, 19], [/一两周后/, '一两周后', 7, 14], [/两周后/, '两周后', 14, 14],
  [/一个星期后|一星期后|一周后/, '一周后', 7, 7], [/几周后|数周后|几个星期后|几个礼拜后/, '几周后', 14, 56],
  [/几天后|数天后|数日后/, '几天后', 2, 14], [/半个月后/, '半个月后', 15, 15], [/一个月后/, '一个月后', 28, 31],
  [/两个月后/, '两个月后', 56, 62], [/大半年后/, '大半年后', 180, 270], [/半年后/, '半年后', 180, 184],
  [/一年后/, '一年后', 365, 366], [/两年后/, '两年后', 730, 731], [/几个月后|数月后/, '几个月后', 60, 365],
  [/几年后|数年后|多年后|若干年后/, '几年后', 730, 3650],
];

const 格式化ISO = (d: 日期值) => `${d.年}-${String(d.月).padStart(2, '0')}-${String(d.日).padStart(2, '0')}`;
function 合法日期(年: number, 月: number, 日: number): 日期值 | null {
  if (月 < 1 || 月 > 12 || 日 < 1 || 日 > 31) return null;
  const dt = new Date(0);
  dt.setUTCFullYear(年, 月 - 1, 日);
  dt.setUTCHours(0, 0, 0, 0);
  return dt.getUTCFullYear() === 年 && dt.getUTCMonth() + 1 === 月 && dt.getUTCDate() === 日 ? { 年, 月, 日, 天: dt.getTime() } : null;
}

const 中文数位: Readonly<Record<string, number>> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const 特殊中文数: Readonly<Record<string, number>> = { 元: 1, 正: 1, 冬: 11, 腊: 12, 十: 10, 二十: 20, 廿: 20, 三十: 30, 卅: 30 };
const 十前缀: Readonly<Record<string, number>> = { 十: 10, 廿: 20, 卅: 30 };
const 中文数字字 = '零一二三四五六七八九';

function 解析中文小整数(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  if (s in 特殊中文数) return 特殊中文数[s];
  const t = s.startsWith('初') && s.length > 1 ? s.slice(1) : s;
  if (t in 特殊中文数) return 特殊中文数[t];
  if (t.length === 2 && t[0] in 十前缀 && t[1] in 中文数位) return 十前缀[t[0]] + 中文数位[t[1]];
  const m10 = /^([一二三四五六七八九])十([一二三四五六七八九])?$/.exec(t);
  if (m10) return 中文数位[m10[1]] * 10 + (m10[2] ? 中文数位[m10[2]] : 0);
  const m100 = /^([一二三四五六七八九])百(?:([零〇一二三四五六七八九])(?:十([一二三四五六七八九])?)?)?$/.exec(t);
  if (m100) {
    const b = 中文数位[m100[1]] * 100;
    return !m100[2] ? b : (m100[2] === '零' || m100[2] === '〇' ? b + (m100[3] ? 中文数位[m100[3]] : 0) : b + 中文数位[m100[2]] * 10 + (m100[3] ? 中文数位[m100[3]] : 0));
  }
  return [...t].every(c => c in 中文数位) ? [...t].reduce((v, c) => v * 10 + 中文数位[c], 0) : null;
}

const 历史年号元年: Readonly<Record<string, number>> = {
  贞观: 627, 永徽: 650, 显庆: 656, 调露: 679, 武周: 690, 神龙: 705, 景龙: 707, 景云: 710,
  先天: 712, 开元: 713, 天宝: 742, 至德: 756, 乾元: 758, 上元: 760, 宝应: 762, 广德: 763,
  永泰: 765, 大历: 766, 建中: 780, 兴元: 784, 贞元: 785, 永贞: 805, 元和: 806, 长庆: 821,
  宝历: 825, 大和: 827, 开成: 836, 会昌: 841, 大中: 847, 咸通: 860, 乾符: 874, 中和: 881,
  光启: 885, 建隆: 960, 乾德: 963, 开宝: 968, 太平兴国: 976, 雍熙: 984, 端拱: 988, 淳化: 990,
  咸平: 998, 景德: 1004, 大中祥符: 1008, 天圣: 1023, 景祐: 1034, 庆历: 1041, 皇祐: 1049, 至和: 1054,
  嘉祐: 1056, 治平: 1064, 熙宁: 1068, 元丰: 1078, 元祐: 1086, 绍圣: 1094, 崇宁: 1102, 大观: 1107,
  政和: 1111, 宣和: 1119, 靖康: 1126, 建炎: 1127, 绍兴: 1131, 隆兴: 1163, 乾道: 1165, 淳熙: 1174,
  庆元: 1195, 嘉泰: 1201, 开禧: 1205, 嘉定: 1208, 宝庆: 1225, 绍定: 1228, 端平: 1234, 嘉熙: 1237,
  淳祐: 1241, 宝祐: 1253, 景定: 1260, 咸淳: 1265, 至元: 1264, 大德: 1297, 至正: 1341,
  洪武: 1368, 建文: 1399, 永乐: 1403, 洪熙: 1425, 宣德: 1426, 正统: 1436, 景泰: 1450, 天顺: 1457,
  成化: 1465, 弘治: 1488, 正德: 1506, 嘉靖: 1522, 隆庆: 1567, 万历: 1573, 泰昌: 1620, 天启: 1621,
  崇祯: 1628, 顺治: 1644, 康熙: 1662, 雍正: 1723, 乾隆: 1736, 嘉庆: 1796, 道光: 1821, 咸丰: 1851,
  同治: 1862, 光绪: 1875, 宣统: 1909, 民国: 1912,
};
// 已知年号按长度降序拼 alternation：只吃真正的年号，不再把前面的叙述汉字（"赤霄""他道"）当成年号
const 已知年号 = Object.keys(历史年号元年).sort((a, b) => b.length - a.length);
const 年号纪年式 = new RegExp(`(${已知年号.join('|')})?([元正一二三四五六七八九十百零〇\\d]{1,4})年([\\s·\\-/]*)([正元腊冬一二三四五六七八九十\\d]{1,2})月([\\s·\\-/]*)(初?[一二三四五六七八九十廿卅\\d]{1,3})([日号])`);
const 汉字 = /[\u4e00-\u9fa5]/;

function 格式化中文小整数(n: number): string {
  if (!Number.isInteger(n) || n <= 0 || n >= 1000) return String(n);
  if (n < 10) return 中文数字字[n];
  if (n < 20) return n === 10 ? '十' : `十${中文数字字[n % 10]}`;
  if (n < 100) return `${中文数字字[Math.floor(n / 10)]}十${n % 10 ? 中文数字字[n % 10] : ''}`;
  const b = Math.floor(n / 100), r = n % 100;
  return r === 0 ? `${中文数字字[b]}百` : r < 10 ? `${中文数字字[b]}百零${中文数字字[r]}` : `${中文数字字[b]}百${格式化中文小整数(r)}`;
}

function 解析年号或中文日期匹配(m: RegExpExecArray, 全文 = ''): 日期值 | null {
  const era = m[1] ?? '', y = 解析中文小整数(m[2]), mo = 解析中文小整数(m[4]), d = 解析中文小整数(m[6]);
  if (y == null || mo == null || d == null || y <= 0) return null;
  let ad = y;
  if (era) {
    const base = 历史年号元年[era];
    if (base == null) return null; // 未知年号：不再用哈希伪造公历年，直接不认
    ad = base + y - 1;
  } else if (y < 1000 && 全文 && 汉字.test(全文[m.index - 1] ?? '') && 全文.slice(Math.max(0, m.index - 2), m.index) !== '公元') {
    // 没捕获到年号、而年份表达式前面紧挨着汉字（"赤霄三年五月初五"被当成"三年五月初五"）→ 不认，
    // 不能把"三年五月初五"当公元 3 年（四位数年份不存在年号歧义，照常认）
    return null;
  }
  return 合法日期(ad, mo, d);
}

export function 替换日期文本(原时间: string, 新日期: Date): string | null {
  const s = String(原时间 ?? ''), y = 新日期.getUTCFullYear(), mo = 新日期.getUTCMonth() + 1, d = 新日期.getUTCDate();
  const splice = (m: RegExpExecArray, rep: string) => `${s.slice(0, m.index)}${rep}${s.slice(m.index + m[0].length)}`;
  const cn = /(\d{4})年(\d{1,2})月(\d{1,2})([日号]?)/.exec(s);
  if (cn) return splice(cn, `${y}年${mo}月${d}${cn[4] || '日'}`);
  const iso = /(^|[^\d])(\d{4})([-/.])(\d{1,2})\3(\d{1,2})(?=[^\d]|$)/.exec(s);
  if (iso) return splice(iso, `${iso[1]}${y}${iso[3]}${String(mo).padStart(2, '0')}${iso[3]}${String(d).padStart(2, '0')}`);
  const era = 年号纪年式.exec(s);
  if (!era) return null;
  const orig = 解析年号或中文日期匹配(era, s), origY = 解析中文小整数(era[2]);
  if (!orig || origY == null || origY + (y - orig.年) <= 0) return null;
  const ny = origY + (y - orig.年);
  const sy = /^\d+$/.test(era[2]) ? String(ny) : (ny === 1 && era[2] === '元' ? '元' : 格式化中文小整数(ny));
  const sm = /^\d+$/.test(era[4]) ? String(mo) : (mo === 1 && era[4] === '正' ? '正' : 格式化中文小整数(mo));
  const sd = /^\d+$/.test(era[6]) ? String(d) : (era[6].startsWith('初') && d <= 10 ? `初${格式化中文小整数(d)}` : 格式化中文小整数(d));
  return splice(era, `${era[1] ?? ''}${sy}年${era[3]}${sm}月${era[5]}${sd}${era[7]}`);
}

export function 解析日期(text: unknown): 日期值 | null {
  const s = String(text ?? '').trim();
  const m = /(\d{4})年(\d{1,2})月(\d{1,2})[日号]/.exec(s) ?? /(?:^|[^\d])(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[^\d]|$)/.exec(s);
  if (m) return 合法日期(Number(m[1]), Number(m[2]), Number(m[3]));
  const era = 年号纪年式.exec(s);
  return era ? 解析年号或中文日期匹配(era, s) : null;
}

export function 提取相对天数(text: unknown): number | null {
  const s = String(text ?? '').trim().replace(/([天日周月年])之后/g, '$1后');
  if (!s) return null;
  if (/^(?:今[天日]|本[天日]|当天|当日)$/.test(s)) return 0;
  if (/^(?:明[天日]|次日|翌日|隔[天日]|转天)$/.test(s)) return 1;
  const hits = 找跳跃们(s);
  return hits.length ? hits.reduce((sum, h) => sum + h.跳跃.min, 0) : null;
}

export function 取世界日序(世界?: { 时间?: string; 世界日?: number } | null): number | null {
  const d = 解析日期(世界?.时间)?.天;
  if (d != null) return Math.floor(d / 一日毫秒);
  return typeof 世界?.世界日 === 'number' && Number.isFinite(世界.世界日) ? Math.max(0, Math.floor(世界.世界日)) : null;
}

const 加天 = (d: 日期值, days: number) => { const dt = new Date(d.天); dt.setUTCDate(dt.getUTCDate() + days); return 合法日期(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())!; };

const 场景标记 = /【\s*(?:场景|当前|现在|此刻)?时间\s*】|(?:(?:场景|当前|现在|此刻)?时间|\btime)\s*[::：]/i;
const 引述线索 = /引述|原话|口信|据说|听说|声称|转述|记载|诏书|公文|信上|纸上|账上|笔记|写着|念道|说道|问道|答道|喊道|叫道|笑道|低声道|告诉你|告诉他|对.{0,4}说|他\s*说|她\s*说/;
const 回忆线索 = /回想|回忆|忆起|想起|记得|记忆|梦里|梦见|梦到|往事|当年|昔日|曾经|从前|那时|旧事|前尘|追溯|上回|上次|多年前|早先|早年|往昔|回首/;
const 未来线索 = /计划|打算|约定|约好|将要|将会|未来|将来|今后|明日|明天|届时|预计|承诺|答应|发誓|说好|等到|盘算|琢磨着/;

function 剥离回忆协议块(s: string): string {
  if (!/AM\d+\s*\|/.test(s) && !['以上是用户的本轮输入', '以下是用户的本轮输入', '以下输入的代码为既定事实记忆', '<记忆回溯>'].some(k => s.includes(k))) return s;
  if ((s.match(/<recall(?:\s[^>]*)?>/gi) ?? []).length !== (s.match(/<\/recall>/gi) ?? []).length) return '';
  return s
    .replace(/(?:以上是用户的本轮输入[\s\S]*?(?=<recall(?:\s[^>]*)?>)|以下是用户的本轮输入[：:]?\s*(?=<本轮用户输入>|<recall(?:\s[^>]*)?>)|以下输入的代码为既定事实记忆[\s\S]*?(?=<recall(?:\s[^>]*)?>|<本轮用户输入>|$))/gi, '')
    .replace(/<recall(?:\s[^>]*)?>[\s\S]*?<\/recall>/gi, '')
    .replace(/^[ \t]*AM\d+[ \t]*\|[^\n]*$/gm, '');
}

function 最新正文段(reply: string): string {
  let idx = -1, len = 0;
  for (const m of ['【本轮最新回复】', '【最新回复】']) { const i = reply.lastIndexOf(m); if (i > idx) { idx = i; len = m.length; } }
  return idx >= 0 ? reply.slice(idx + len) : reply;
}

const 引号区间 = (text: string): Array<[number, number]> =>
  [/[“「『][\s\S]*?[”」』]/g, /"[^"\n]*"/g].flatMap(re => [...text.matchAll(re)].map(m => [m.index ?? 0, (m.index ?? 0) + m[0].length] as [number, number]));
const 在引号内 = (ranges: Array<[number, number]>, idx: number) => ranges.some(([a, b]) => idx >= a && idx < b);

function 所在段(text: string, idx: number): { 起: number; 文: string } {
  let 起 = 0, m: RegExpExecArray | null;
  const re = /[。！？；;\n]/g;
  while ((m = re.exec(text)) && m.index < idx) 起 = m.index + m[0].length;
  const rel = text.slice(idx).search(/[。！？；;\n]/);
  return { 起, 文: text.slice(起, rel >= 0 ? idx + rel : text.length) };
}

function 紧跟在场景标记后(text: string, idx: number): boolean {
  let start = -1, m: RegExpExecArray | null;
  const re = new RegExp(场景标记.source, 'g');
  while ((m = re.exec(text)) && m.index + m[0].length <= idx) start = m.index + m[0].length;
  return start >= 0 && /^[\s·、,，:：\-—…|｜]*$/.test(text.slice(start, idx));
}

const 排除原因 = (文: string, 起: number, idx: number, ranges: Array<[number, number]>) => {
  if (在引号内(ranges, idx)) return '引述';
  const 前文 = 文.slice(0, Math.max(0, idx - 起));
  return 引述线索.test(前文) ? '引述' : 回忆线索.test(前文) ? '回忆' : 未来线索.test(前文) ? '未来约定' : null;
};
const 属于独立叙述 = (文: string, 起: number, idx: number) => {
  const pre = 文.slice(0, idx - 起);
  return pre.replace(/[\s·、,，:：\-—…|｜【】]/g, '') === '' || /(?:后|过后|次日|翌日|隔日|转天|第二日|第二天|来到|已是|到了|时至|转眼|过了|又过)\s*[，,]?\s*$/.test(pre);
};
const 是区间连接 = (g: string) => !!g && g.length <= 40 && !/[。！？；;\n“”「」『』"]/.test(g) && /[-—–~～至到]\s*$/.test(g);

type 识别日期项 = { index: number; end: number; date: 日期值; 是区间终点: boolean };
function 找日期们(text: string, 基准年?: number): 识别日期项[] {
  const full: { index: number; end: number; date: 日期值; 无年份: false }[] = [];
  const noYear: { index: number; end: number; 月: number; 日: number; 无年份: true }[] = [];
  const overlaps = (a: number, b: number) => full.some(r => a < r.end && b > r.index) || noYear.some(r => a < r.end && b > r.index);
  const addFull = (i: number, end: number, date: 日期值 | null, chk = false) => { if (date && (!chk || !overlaps(i, end))) full.push({ index: i, end, date, 无年份: false }); };
  const addNY = (i: number, end: number, mo: number | null, d: number | null) => {
    if (!overlaps(i, end) && !/年[\s·\-/]*$/.test(text.slice(Math.max(0, i - 4), i)) && mo != null && d != null && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) noYear.push({ index: i, end, 月: mo, 日: d, 无年份: true });
  };
  for (const m of text.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})[日号]/g)) addFull(m.index ?? 0, (m.index ?? 0) + m[0].length, 合法日期(+m[1], +m[2], +m[3]));
  for (const m of text.matchAll(/(?:^|[^\d])(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[^\d]|$)/g)) {
    const i = (m.index ?? 0) + m[0].indexOf(m[1]);
    addFull(i, i + `${m[1]}-${m[2]}-${m[3]}`.length, 合法日期(+m[1], +m[2], +m[3]));
  }
  for (const m of text.matchAll(new RegExp(年号纪年式.source, 'g'))) addFull(m.index ?? 0, (m.index ?? 0) + m[0].length, 解析年号或中文日期匹配(m, text), true);
  for (const m of text.matchAll(/(?:^|[^\d])(\d{1,2})月(\d{1,2})[日号]/g)) addNY((m.index ?? 0) + m[0].indexOf(m[1]), (m.index ?? 0) + m[0].length, +m[1], +m[2]);
  for (const m of text.matchAll(/(?:^|[^\d.:/年])(\d{1,2})-(\d{1,2})(?=[^\d\-./:天日周月年时分秒点人个件条次米元万亿千百%％岁层楼排座名]|$)/g)) {
    const i = (m.index ?? 0) + m[0].indexOf(m[1]);
    addNY(i, i + `${m[1]}-${m[2]}`.length, +m[1], +m[2]);
  }
  for (const m of text.matchAll(/([正元腊冬一二三四五六七八九十]{1,2})月(初?[一二三四五六七八九十廿卅]{1,3})[日号]/g)) addNY(m.index ?? 0, (m.index ?? 0) + m[0].length, 解析中文小整数(m[1]), 解析中文小整数(m[2]));

  const out: 识别日期项[] = [];
  let lastYear = 基准年;
  for (const item of [...full, ...noYear].sort((a, b) => a.index - b.index)) {
    const prev = out[out.length - 1], isEnd = !!prev && 是区间连接(text.slice(prev.end, item.index));
    if (!item.无年份) { lastYear = item.date.年; out.push({ index: item.index, end: item.end, date: item.date, 是区间终点: isEnd }); continue; }
    const baseYear = isEnd && prev ? prev.date.年 : lastYear;
    if (baseYear == null) continue;
    const year = isEnd && prev && (item.月 < prev.date.月 || (item.月 === prev.date.月 && item.日 < prev.date.日)) ? prev.date.年 + 1 : baseYear;
    const date = 合法日期(year, item.月, item.日);
    if (date) out.push({ index: item.index, end: item.end, date, 是区间终点: isEnd });
  }
  return out;
}

const 中文数: Record<string, number> = { ...中文数位, 十: 10 };
// 任意中文数（二十/三十/四十/廿/卅…）与数量单位的通用写法；数字版由各分支里的 \d 统一处理
const 中文数字符 = '零〇一二两三四五六七八九十百廿卅';
const 中文数词 = `[${中文数字符}]{1,4}`;
// 前缀排除：数字/中文数字/年月日都不许紧贴在前面（否则"五十五天后"会被拆成两个五、"十月十四日后"会被当跳跃）
const 非数前缀 = `[^${中文数字符}\\d年月日]`;
function 找跳跃们(text: string): Array<{ index: number; 跳跃: 时间跳跃 }> {
  const hits: Array<{ index: number; len: number; 跳跃: 时间跳跃 }> = [];
  for (const m of text.matchAll(/(?:^|[^\d年月日\-/.])(\d+)\s*[天日]后/g)) {
    const d = +m[1], off = m[0].indexOf(m[1]);
    if (d >= 1 && d <= 3650) hits.push({ index: (m.index ?? 0) + off, len: m[0].length - off, 跳跃: { text: `${m[1]}天后`, min: d, max: d } });
  }
  for (const m of text.matchAll(/(?:^|[^一二三四五六七八九十两\d年月日])(十[一二三四五六七八九]?|[一二三四五六七八九两])[天日]后/g)) {
    const w = m[1], d = w.length === 1 ? 中文数[w] : 10 + 中文数[w[1]], off = m[0].indexOf(w);
    if (d >= 1) hits.push({ index: (m.index ?? 0) + off, len: m[0].length - off, 跳跃: { text: `${w}天后`, min: d, max: d } });
  }
  for (const [re, label, min, max] of 相对跳跃) {
    for (const m of text.matchAll(new RegExp(re.source, 'g'))) hits.push({ index: m.index ?? 0, len: m[0].length, 跳跃: { text: label, min, max } });
  }
  // 通用补词：任意中文数 + 天/日后，任意中文数/数字 + (个)?月/周/年后。
  // 与上面已有命中重叠的一律丢弃 —— 表里的词（"一两周后"7~14、"两年后"730~731…）口径逐字不变，只补表里没有的写法
  const 通用: typeof hits = [];
  for (const m of text.matchAll(new RegExp(`(?:^|${非数前缀})((${中文数词})\\s*[天日]后)`, 'g'))) {
    const n = 解析中文小整数(m[2]), off = m[0].indexOf(m[1]);
    if (n != null && n >= 1 && n <= 3650) 通用.push({ index: (m.index ?? 0) + off, len: m[1].length, 跳跃: { text: `${m[2]}天后`, min: n, max: n } });
  }
  const 数量跳跃: readonly [RegExp, (n: number) => [number, number] | null, string][] = [
    [new RegExp(`(?:^|${非数前缀})((${中文数词}|\\d{1,3})\\s*个?月后)`, 'g'), n => (n >= 1 && n <= 120 ? [28 * n, 31 * n] : null), '个月后'],
    [new RegExp(`(?:^|${非数前缀})((${中文数词}|\\d{1,3})\\s*个?周后)`, 'g'), n => (n >= 1 && n <= 520 ? [7 * n, 7 * n] : null), '周后'],
    [new RegExp(`(?:^|${非数前缀})((${中文数词}|\\d{1,3})\\s*个?年后)`, 'g'), n => (n >= 1 && n <= 100 ? [365 * n, 366 * n] : null), '年后'],
  ];
  for (const [re, 区间, 尾] of 数量跳跃) {
    for (const m of text.matchAll(re)) {
      const n = /^\d+$/.test(m[2]) ? +m[2] : 解析中文小整数(m[2]), r = n == null ? null : 区间(n), off = m[0].indexOf(m[1]);
      if (r) 通用.push({ index: (m.index ?? 0) + off, len: m[1].length, 跳跃: { text: `${m[2]}${尾}`, min: r[0], max: r[1] } });
    }
  }
  const 重叠 = (a: { index: number; len: number }, b: { index: number; len: number }) => a.index < b.index + b.len && b.index < a.index + a.len;
  for (const g of 通用) if (!hits.some(h => 重叠(g, h))) hits.push(g);
  hits.sort((a, b) => a.index - b.index || b.len - a.len);
  const kept: typeof hits = [];
  for (const h of hits) { const p = kept[kept.length - 1]; if (!p || h.index >= p.index + p.len) kept.push(h); }
  return kept.map(({ index, 跳跃 }) => ({ index, 跳跃 }));
}

const 合并跳跃 = (list: 时间跳跃[]): 时间跳跃 | null => list.length
  ? { text: [...new Set(list.map(j => j.text))].join('、'), min: list.reduce((s, j) => s + j.min, 0), max: list.reduce((s, j) => s + j.max, 0) }
  : null;

function 单段证据(正文: string, 基准年?: number): 时间证据[] {
  const out: 时间证据[] = [];
  const text = 剥离回忆协议块(正文).replace(/([天日周月年])之后/g, '$1后');
  if (!text.trim()) return out;
  const quotes = 引号区间(text);
  let prevSrc: 时间证据['来源'] | null = null;
  for (const { index, date, 是区间终点 } of 找日期们(text, 基准年)) {
    const { 起, 文 } = 所在段(text, index);
    let src: 时间证据['来源'], reason: string | null = null;
    if (紧跟在场景标记后(text, index) || (是区间终点 && prevSrc === '场景标记' && !在引号内(quotes, index))) src = '场景标记';
    else if ((reason = 排除原因(文, 起, index, quotes))) src = '未采纳';
    else if ((是区间终点 && prevSrc === '叙述日期') || 属于独立叙述(文, 起, index)) src = '叙述日期';
    else { src = '未采纳'; reason = '非场景位置'; }
    out.push({ 文本: 文, 日期: date, 跳跃: null, 来源: src, 未采纳原因: reason, 位置: index });
    prevSrc = src;
  }
  for (const { index, 跳跃 } of 找跳跃们(text)) {
    const { 起, 文 } = 所在段(text, index), reason = 排除原因(文, 起, index, quotes);
    out.push({ 文本: 文, 日期: null, 跳跃, 来源: reason ? '未采纳' : '叙述跳跃', 未采纳原因: reason, 位置: index });
  }
  return out.sort((a, b) => (a.位置 ?? 0) - (b.位置 ?? 0));
}

function 分段证据(reply: string | readonly string[], 基准年?: number): 时间证据[][] {
  let year = 基准年;
  return (Array.isArray(reply) ? reply : [reply]).map(seg => {
    const ev = 单段证据(最新正文段(String(seg ?? '')), year);
    const dates = ev.filter(e => (e.来源 === '场景标记' || e.来源 === '叙述日期') && e.日期);
    if (dates.length) year = dates[dates.length - 1].日期!.年;
    return ev;
  });
}

export const 提取正文时间证据 = (reply: string | readonly string[], oldWorldTime?: string): 时间证据[] => 分段证据(reply, 解析日期(oldWorldTime)?.年).flat();
export const 提取正文日期 = (reply: string | readonly string[], oldWorldTime?: string): 日期值 | null => {
  const ev = 提取正文时间证据(reply, oldWorldTime);
  return ev.find(e => e.来源 === '场景标记' && e.日期)?.日期 ?? ev.find(e => e.来源 === '叙述日期' && e.日期)?.日期 ?? null;
};

export function 建立世界时间约束(reply: string | readonly string[], oldWorldTime: string): 世界时间约束 {
  const oldDate = 解析日期(oldWorldTime), segs = 分段证据(reply, oldDate?.年);
  const rejected = [...new Set(segs.flat().filter(e => e.来源 === '未采纳' && e.未采纳原因).map(e => e.未采纳原因!))];
  const 排除说明 = rejected.length ? `（正文里的时间出现在${rejected.join('、')}中，未作为当前场景时间）` : '';
  let absDate: 日期值 | null = null, absSrc: 时间证据['来源'] | null = null, minDate: 日期值 | null = null, maxDate: 日期值 | null = null;
  const jumps: 时间跳跃[] = [];
  for (const seg of segs) {
    // 段内按位置顺序处理：绝对日期重置边界，其后的跳跃接着加天推进；同段连续同义短跳（如“次日…第二天一早…”）不双倍累加
    const 有效 = seg.filter(e => e.来源 === '场景标记' || e.来源 === '叙述日期' || e.来源 === '叙述跳跃').sort((a, b) => (a.位置 ?? 0) - (b.位置 ?? 0));
    let lastJumpText = '';
    for (const e of 有效) {
      if (e.来源 !== '叙述跳跃') { absDate = minDate = maxDate = e.日期!; absSrc = e.来源; lastJumpText = ''; continue; }
      if (!e.跳跃) continue;
      if (e.跳跃.text === lastJumpText && e.跳跃.max <= 1) continue;
      lastJumpText = e.跳跃.text;
      jumps.push(e.跳跃);
      const bMin = minDate ?? oldDate, bMax = maxDate ?? oldDate;
      if (bMin && bMax) { minDate = 加天(bMin, e.跳跃.min); maxDate = 加天(bMax, e.跳跃.max); }
    }
  }
  const jump = 合并跳跃(jumps);
  const 场景说明 = absSrc === '场景标记' ? '（当前时间取自正文的场景时间标记；同一层出现多个场景时间时取最后一个时间终点）' : '';
  if (absDate && minDate && maxDate) {
    // 有范围 = 边界是区间，或精确跳跃把边界推离了正文日期（否则提示会说"必须与该日期一致"，与实际边界矛盾）
    const 有范围 = minDate.天 !== maxDate.天 || minDate.天 !== absDate.天;
    return {
      类型: '正文绝对时间', 正文日期: absDate, 最早日期: minDate, 最晚日期: maxDate, 跳跃: jump?.text ?? null,
      提示: 有范围
        ? `正文明确日期为 ${格式化ISO(absDate)}，之后正文又推进到 ${格式化ISO(minDate)}${minDate.天 !== maxDate.天 ? ` 至 ${格式化ISO(maxDate)}` : ''}；世界时间日期必须落在该范围内。${场景说明}${排除说明}`
        : `正文明确日期为 ${格式化ISO(absDate)}，世界时间日期必须与该日期一致；正文若跨越数小时、数天或数月，只要正文明确写出新的日期就允许。${场景说明}${排除说明}`,
    };
  }
  if (!absDate && minDate && maxDate && jump && oldDate) {
    return {
      类型: '正文相对跳跃', 正文日期: null, 最早日期: minDate, 最晚日期: maxDate, 跳跃: jump.text, 跳跃最少天: jump.min, 跳跃最多天: jump.max,
      提示: `正文出现“${jump.text}”，世界时间日期必须落在上轮日期之后 ${jump.min}~${jump.max} 天的范围内；不得跳到范围之外。${排除说明}`,
    };
  }
  if (!absDate && !oldDate && jump) {
    return {
      类型: '正文相对跳跃', 正文日期: null, 最早日期: null, 最晚日期: null, 跳跃: jump.text, 跳跃最少天: jump.min, 跳跃最多天: jump.max, 不拦跨日: true,
      提示: `正文出现“${jump.text}”（约推进 ${jump.min}~${jump.max} 天），请按当前世界观历法合理推进时间。${排除说明}`,
    };
  }
  return {
    类型: '无正文时间', 正文日期: null, 最早日期: oldDate, 最晚日期: oldDate, 不拦跨日: true, 跳跃: null,
    提示: (oldDate ? `正文没有明确时间或跳跃词：世界时间沿用上轮日期 ${格式化ISO(oldDate)} 最稳妥；确实需要跨日时，请在正文里写出明确的时间或跳跃词。` : '正文没有明确时间，且上轮世界时间不可解析；请不要凭世界书未来日期自行跳日。') + 排除说明,
  };
}

export function 校验世界时间(worldTime: string, c: 世界时间约束): string | null {
  const d = 解析日期(worldTime), hasBound = !!(c.最早日期 && c.最晚日期);
  if (!d) return hasBound ? `「世界.时间」未解析为公历日期（${String(worldTime ?? '').trim() || '空'}），代码未拦截；${c.提示}` : null;
  if (!hasBound || c.不拦跨日 || (d.天 >= c.最早日期!.天 && d.天 <= c.最晚日期!.天)) return null;
  const lo = 格式化ISO(c.最早日期!), hi = 格式化ISO(c.最晚日期!);
  return `「世界.时间」日期 ${格式化ISO(d)} 超出正文参考范围 ${lo}${lo === hi ? '' : ` 至 ${hi}`}，代码未拦截；${c.提示}`;
}

const 纯时段词 = /^(凌晨|清晨|早晨|早上|上午|正午|中午|午后|下午|傍晚|黄昏|薄暮|入夜|晚上|夜晚|夜里|夜间|深夜|午夜|半夜)$/;

/** 把「上轮世界时间」切成日期部分：去掉末尾的时刻 / 时段词（保留年号、历法写法） */
function 切出日期部分(s: string): string {
  let t = s.trim();
  for (let i = 0; i < 3; i++) {
    const m = /\s+(\S+)$/.exec(t);
    if (m && (纯时段词.test(m[1]) || /^\d{1,2}:\d{2}(?:\D.*)?$/.test(m[1]))) { t = t.slice(0, m.index).trim(); continue; }
    break;
  }
  const iso = /^(.*?)[T·]\d{1,2}:\d{2}(?:\D.*)?$/.exec(t);
  return (iso ? iso[1] : t).trim();
}

export function 保底世界时间(worldTime: string, oldWorldTime: string, constraint?: 世界时间约束): { 时间: string; 备注: string | null } {
  const raw = 清洗24点(String(worldTime ?? '').trim()), oldStr = String(oldWorldTime ?? '').trim();
  const diag = constraint ? 校验世界时间(raw, constraint) : null;
  if (!raw) return { 时间: oldStr, 备注: oldStr ? `「世界.时间」为空，已沿用上轮时间「${oldStr}」` : diag };
  // 模型只给纯时段词：保留上轮的日期部分（含古代年号），只把末尾时刻换成该时段词 —— 不拿公历数值重写年号
  if (纯时段词.test(raw)) {
    const 日期部分 = 切出日期部分(oldStr);
    if (日期部分 && !纯时段词.test(日期部分)) {
      const filled = `${日期部分} ${raw}`;
      return { 时间: filled, 备注: `「世界.时间」仅给出时段（${raw}），已自动补全上轮日期为「${filled}」，防止传播时滞与日程失效` };
    }
  }
  const rawDate = 解析日期(raw), oldDate = rawDate ? null : 解析日期(oldStr);
  // 新时间可解析且正文给了明确边界（不拦跨日的那一档不算）：越界就钳到最近边界，保留原时刻/时段写法
  if (rawDate && constraint && !constraint.不拦跨日 && constraint.最早日期 && constraint.最晚日期
    && (rawDate.天 < constraint.最早日期.天 || rawDate.天 > constraint.最晚日期.天)) {
    const bound = rawDate.天 < constraint.最早日期.天 ? constraint.最早日期 : constraint.最晚日期;
    const 钳制后 = 替换日期文本(raw, new Date(bound.天)) ?? raw;
    return { 时间: 钳制后, 备注: `「世界.时间」${raw} 超出正文参考范围，已钳制到 ${钳制后}（代码兜底）` };
  }
  if (!oldDate) return { 时间: raw, 备注: diag };
  // 新时间不可解析：保留模型给的原文并写备注，不再静默丢弃
  return { 时间: raw, 备注: `「世界.时间」无法解析为公历日期（${raw}），已保留原文未改写；传播时滞与日程换算本轮不生效，请人工确认` };
}

export function 算跨世界日(c: 世界时间约束, oldWorldTime: string): 跨日判定 {
  if (!String(oldWorldTime ?? '').trim()) return '首次';
  const oldDate = 解析日期(oldWorldTime);
  if (oldDate && c.最早日期 && c.最晚日期) {
    const min = Math.max(0, Math.round((c.最早日期.天 - oldDate.天) / 一日毫秒));
    return { 最少: min, 最多: Math.max(min, Math.round((c.最晚日期.天 - oldDate.天) / 一日毫秒)) };
  }
  if (typeof c.跳跃最少天 === 'number' && typeof c.跳跃最多天 === 'number') {
    const min = Math.max(0, c.跳跃最少天);
    return { 最少: min, 最多: Math.max(min, c.跳跃最多天) };
  }
  return null;
}

export function 提取时分分钟(text: unknown): number | null {
  const m = /(?:^|[\s·T])(\d{1,2}):(\d{2})(?:[^\d]|$)/.exec(String(text ?? '').trim());
  if (!m) return null;
  const h = +m[1], min = +m[2];
  return h === 24 && min === 0 ? 1439 : h >= 0 && h <= 23 && min >= 0 && min <= 59 ? h * 60 + min : null;
}

function 比较时刻(cur: string | undefined, due: string | undefined, strict: boolean): boolean {
  const a = 解析日期(cur)?.天, b = 解析日期(due)?.天;
  if (a == null || b == null || a < b) return false;
  if (a > b) return true;
  const ma = 提取时分分钟(cur), mb = 提取时分分钟(due);
  return ma != null && mb != null ? (strict ? ma > mb : ma >= mb) : !strict;
}

export const 已达时刻 = (当前时间: string | undefined, 目标时间: string | undefined): boolean => 比较时刻(当前时间, 目标时间, false);
export const 已过时刻 = (当前时间: string | undefined, 目标时间: string | undefined): boolean => 比较时刻(当前时间, 目标时间, true);

export function 描述世界日差(旧世界时间: string, 新世界时间: string): string {
  const o = String(旧世界时间 ?? '').trim(), n = String(新世界时间 ?? '').trim();
  if (!o) return '首次推进（无上轮世界时间, 不计跨日）';
  const od = 解析日期(o), nd = 解析日期(n);
  if (!od || !nd) return `时间不可解析, 无法判定${o === n ? '（沿用上轮日期）' : ''}`;
  const diff = Math.round((nd.天 - od.天) / 一日毫秒);
  return diff > 0 ? `跨了 ${diff} 世界日` : diff === 0 ? '未跨日（沿用上轮日期）' : `世界时间回退到更早日期（较上轮早 ${Math.abs(diff)} 日）`;
}
