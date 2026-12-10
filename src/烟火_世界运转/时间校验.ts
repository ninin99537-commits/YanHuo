// 烟火 · 正文时间约束
//
// 世界引擎可以维护正文镜头之外的事件, 但世界时钟不能脱离正文凭空向未来漂移。
// 这里把"从正文认出时间"与"校验 AI 返回的世界时间"收成纯函数, 供提示词和数据
// 校验共同使用。纯函数不碰酒馆平台, 可以直接在 node 用例里覆盖真实跳跃与误跳跃。

export type 日期值 = {
  年: number;
  月: number;
  日: number;
  天: number;
};

export type 世界时间约束 = {
  类型: '正文绝对时间' | '正文相对跳跃' | '无正文时间';
  正文日期: 日期值 | null;
  最早日期: 日期值 | null;
  最晚日期: 日期值 | null;
  跳跃: string | null;
  提示: string;
  /**
   * 2026-11-24 P6-B：**这一档不拦跨日**（只要求日期可解析）。
   *
   * 用户口径：「时间还是得用提示词来约束，而不是代码。」—— 所以「无正文时间」这一档
   * **不再用代码硬拦跨日**，改由提示词要求模型不要自行跳日。
   *
   * ⚠️ 为什么不是直接把 `最早/最晚` 置 null：那样 `校验世界时间` 里
   * `有公历边界 = !!(最早 && 最晚)` 会变成 false → **连乱码一起放行**
   * （文件头 :475-480 明确要求"可解析公历的旧值 → 新值乱码必须拒绝"）。
   * 加一个显式标记，才能做到"跳过范围检查、但仍要求可解析"。
   */
  不拦跨日?: boolean;
};

/**
 * 相对跳跃词表: 词义 → 世界时间可落的天数区间。
 *
 * v2.8 对着"卡片正文会自然写出的时间表达"整张复查过一遍。判据只有一条:
 * **卡片正文会自然写出它, 而它确实表示跨日。**
 *
 * 复查**补进来**的: 翌日 / 隔日 / 转天 / 第二日(=次日); 数日后(=几天后);
 * 十来天后(=十几天后); 一个星期后 / 一星期后 / 一周后(=7 天); 半个月后(=15 天);
 * 大半年后(6~9 个月); 以及全表统一的"…之后"写法(三天之后 / 两周之后 / 半年之后, 由 归一跳跃词 折算)。
 * 带具体天数的"N天后 / N日后 / N天之后 / N日之后"不写在这里——min/max 是变量, 由 找跳跃们 单独认。
 *
 * **故意不收的**(写下来, 免得下一个人再问一遍):
 *  - 半晌后 / 片刻后 / 一会儿后 / 少顷: 表示几小时以内, **不跨日**。世界时间的时分由模型按剧情补全
 *    (§13 已定: 时钟·时分在码里看不见), 跨日判定只认"天";
 *  - 当天 / 同日 / 当晚 / 今天: 0 天, 本来就不是跳跃(默认态就是"未跨日");
 *  - 第三天 / 半个月里: 语义取决于故事起点, 而不是"从上轮世界时间算 +N"——给 min/max 会误判
 *    (第二天 / 第二日 是既有裁决, 保留);
 *  - 日后 / 之后(不带数字): 指"将来的某天", 不是跳跃;
 *  - "10月14日之后"这类**日期后缀**: 它是绝对日期不是跳跃词, 由 找跳跃们 的左边界挡掉
 *    (数字紧跟在 数字/年/月/日/-///. 后面就不算)。
 */
const 相对跳跃 = [
  { pattern: /一夜之间|第二天一早|第二天|第二日|次日|翌日|隔日|隔天|转天/, text: '次日', min: 1, max: 1 },
  { pattern: /十几天后|十来天后/, text: '十几天后', min: 10, max: 19 },
  { pattern: /一两周后/, text: '一两周后', min: 7, max: 14 },
  { pattern: /两周后/, text: '两周后', min: 14, max: 14 },
  { pattern: /一个星期后|一星期后|一周后/, text: '一周后', min: 7, max: 7 },
  { pattern: /几周后|数周后|几个星期后|几个礼拜后/, text: '几周后', min: 14, max: 56 },
  { pattern: /几天后|数天后|数日后/, text: '几天后', min: 2, max: 14 },
  { pattern: /半个月后/, text: '半个月后', min: 15, max: 15 },
  { pattern: /一个月后/, text: '一个月后', min: 28, max: 31 },
  { pattern: /两个月后/, text: '两个月后', min: 56, max: 62 },
  { pattern: /大半年后/, text: '大半年后', min: 180, max: 270 },
  { pattern: /半年后/, text: '半年后', min: 180, max: 184 },
  { pattern: /一年后/, text: '一年后', min: 365, max: 366 },
  { pattern: /两年后/, text: '两年后', min: 730, max: 731 },
  { pattern: /几个月后|数月后/, text: '几个月后', min: 60, max: 365 },
  { pattern: /几年后|数年后|多年后|若干年后/, text: '几年后', min: 730, max: 3650 },
] as const;

function 天数(年: number, 月: number, 日: number): number {
  const date = new Date(0);
  date.setUTCFullYear(年, 月 - 1, 日);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

function 合法日期(年: number, 月: number, 日: number): 日期值 | null {
  if (月 < 1 || 月 > 12 || 日 < 1 || 日 > 31) return null;
  const 天 = 天数(年, 月, 日);
  const date = new Date(天);
  if (date.getUTCFullYear() !== 年 || date.getUTCMonth() + 1 !== 月 || date.getUTCDate() !== 日) return null;
  return { 年, 月, 日, 天 };
}

/**
 * 解析中文数字或阿拉伯数字的年/月/日片段:
 *  - 年份: "二十二" → 22, "元" → 1, "七三四" → 734, "2026" → 2026
 *  - 月份: "正月/元月" → 1, "腊月" → 12, "冬月" → 11, "十" → 10, "十二" → 12
 *  - 日期: "十六" → 16, "初七"(仅当显式带"日/号"时调用) → 7, "廿三" → 23, "卅" → 30
 */
const 中文数位: Readonly<Record<string, number>> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

function 解析中文小整数(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '元' || s === '正') return 1;
  if (s === '腊') return 12;
  if (s === '冬') return 11;
  const 去初 = s.startsWith('初') && s.length > 1 ? s.slice(1) : s;
  if (去初 === '十') return 10;
  if (去初 === '二十' || 去初 === '廿') return 20;
  if (去初 === '三十' || 去初 === '卅') return 30;
  if (去初.startsWith('十') && 去初.length === 2 && 中文数位[去初[1]] != null) return 10 + 中文数位[去初[1]];
  if (去初.startsWith('廿') && 去初.length === 2 && 中文数位[去初[1]] != null) return 20 + 中文数位[去初[1]];
  if (去初.startsWith('卅') && 去初.length === 2 && 中文数位[去初[1]] != null) return 30 + 中文数位[去初[1]];
  const 十位 = /^([一二三四五六七八九])十([一二三四五六七八九])?$/.exec(去初);
  if (十位) return 中文数位[十位[1]] * 10 + (十位[2] ? 中文数位[十位[2]] : 0);
  const 百位 = /^([一二三四五六七八九])百(?:([零〇一二三四五六七八九])(?:十([一二三四五六七八九])?)?)?$/.exec(去初);
  if (百位) {
    if (!百位[2]) return 中文数位[百位[1]] * 100;
    if (百位[2] === '零' || 百位[2] === '〇') return 中文数位[百位[1]] * 100 + (百位[3] ? 中文数位[百位[3]] : 0);
    return 中文数位[百位[1]] * 100 + 中文数位[百位[2]] * 10 + (百位[3] ? 中文数位[百位[3]] : 0);
  }
  if ([...去初].every(ch => 中文数位[ch] != null)) {
    let val = 0;
    for (const ch of 去初) val = val * 10 + 中文数位[ch];
    return val;
  }
  return null;
}

/** 常见历史年号元年（公元年），使「开元二十二年」与「0734年」直接落在同一年 */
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

const 年号纪年式 = /(?:([\u4e00-\u9fa5]{2,4}?))?([元正一二三四五六七八九十百零〇\d]{1,4})年([\s·\-/]*)([正元腊冬一二三四五六七八九十\d]{1,2})月([\s·\-/]*)(初?[一二三四五六七八九十廿卅\d]{1,3})([日号])/;

const 中文数字字 = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

function 格式化中文小整数(n: number): string {
  if (!Number.isInteger(n) || n <= 0 || n >= 1000) return String(n);
  if (n < 10) return 中文数字字[n];
  if (n < 20) return n === 10 ? '十' : `十${中文数字字[n % 10]}`;
  if (n < 100) {
    const 十 = Math.floor(n / 10);
    const 个 = n % 10;
    return `${中文数字字[十]}十${个 ? 中文数字字[个] : ''}`;
  }
  const 百 = Math.floor(n / 100);
  const 余 = n % 100;
  if (余 === 0) return `${中文数字字[百]}百`;
  if (余 < 10) return `${中文数字字[百]}百零${中文数字字[余]}`;
  return `${中文数字字[百]}百${格式化中文小整数(余)}`;
}

function 解析年号或中文日期匹配(match: RegExpExecArray): 日期值 | null {
  const 年号 = match[1] ?? '';
  const 年数 = 解析中文小整数(match[2]);
  const 月数 = 解析中文小整数(match[4]);
  const 日数 = 解析中文小整数(match[6]);
  if (年数 == null || 月数 == null || 日数 == null || 年数 <= 0) return null;
  let 公元年 = 年数;
  if (年号) {
    // 尝试匹配已知年号后缀（如"唐开元" → "开元"）
    let 元年 = 历史年号元年[年号];
    if (元年 == null && 年号.length > 2) {
      元年 = 历史年号元年[年号.slice(-2)] ?? 历史年号元年[年号.slice(-4)];
    }
    if (元年 != null) {
      公元年 = 元年 + 年数 - 1;
    } else {
      // 架空/未知年号：映射到稳定的公历年份区间（3000~7000），同一纪年内跨日与到期差值完全精确
      let h = 0;
      for (const ch of 年号) h = (h * 131 + ch.charCodeAt(0)) % 4000;
      公元年 = 3000 + h + 年数 - 1;
    }
  }
  return 合法日期(公元年, 月数, 日数);
}

/**
 * 将日期字符串中的年月日部分替换为新日期（保留原有历法风格、年号与时分后缀）：
 *  - `2039年7月13日 09:00` → `2040年7月13日 09:00`
 *  - `2039-07-13 09:00` → `2040-07-13 09:00`
 *  - `开元二十二年十月二十五日 17:00` → `开元二十三年十月二十五日 17:00`
 * 匹配不到可替换的日期片段时返回 null（绝不静默返回原串假装顺延成功）。
 */
export function 替换日期文本(原时间: string, 新日期: Date): string | null {
  const 文 = String(原时间 ?? '');
  const 年 = 新日期.getUTCFullYear();
  const 月 = 新日期.getUTCMonth() + 1;
  const 日 = 新日期.getUTCDate();
  const cn = /(\d{4})年(\d{1,2})月(\d{1,2})([日号]?)/.exec(文);
  if (cn) {
    const 替换 = `${年}年${月}月${日}${cn[4] || '日'}`;
    return `${文.slice(0, cn.index)}${替换}${文.slice(cn.index + cn[0].length)}`;
  }
  const iso = /(^|[^\d])(\d{4})([-/.])(\d{1,2})\3(\d{1,2})(?=[^\d]|$)/.exec(文);
  if (iso) {
    const 隔 = iso[3];
    const 替换 = `${iso[1]}${年}${隔}${String(月).padStart(2, '0')}${隔}${String(日).padStart(2, '0')}`;
    return `${文.slice(0, iso.index)}${替换}${文.slice(iso.index + iso[0].length)}`;
  }
  const era = 年号纪年式.exec(文);
  if (era) {
    const 原日期 = 解析年号或中文日期匹配(era);
    const 原年数 = 解析中文小整数(era[2]);
    if (!原日期 || 原年数 == null) return null;
    const 新纪年 = 原年数 + (年 - 原日期.年);
    if (新纪年 <= 0) return null;
    const 阿拉伯年 = /^\d+$/.test(era[2]);
    const 阿拉伯月 = /^\d+$/.test(era[4]);
    const 阿拉伯日 = /^\d+$/.test(era[6]);
    const 新年串 = 阿拉伯年 ? String(新纪年) : (新纪年 === 1 && era[2] === '元' ? '元' : 格式化中文小整数(新纪年));
    const 新月串 = 阿拉伯月 ? String(月) : (月 === 1 && era[4] === '正' ? '正' : 格式化中文小整数(月));
    const 带初 = era[6].startsWith('初');
    const 新日串 = 阿拉伯日 ? String(日) : (带初 && 日 <= 10 ? `初${格式化中文小整数(日)}` : 格式化中文小整数(日));
    const 替换 = `${era[1] ?? ''}${新年串}年${era[3]}${新月串}月${era[5]}${新日串}${era[7]}`;
    return `${文.slice(0, era.index)}${替换}${文.slice(era.index + era[0].length)}`;
  }
  return null;
}

/**
 * 解析烟火世界时间或正文里的绝对日期 —— **世界时钟的唯一解析入口**(跨日、校验、完成日志都从这里过)。
 *
 * 支持三种写法:
 *   - 中文公历: `2008年5月2日 08:15` / `2008年5月2号`
 *   - ISO公历:  `2008-05-02 08:15` / `2008/5/2` / `2008.5.2`
 *   - 年号/中文完整年月日(显式带"日/号"): `开元二十二年十月十六日 13:20` / `开元二十二年·十月十六日`
 *     （注：不含"日/号"的模糊阴历如"元和三年·三月初七"或仅写年月的"元和三年"仍返回 null 走降级态）
 */
export function 解析日期(text: unknown): 日期值 | null {
  const value = String(text ?? '').trim();
  const cn = /(\d{4})年(\d{1,2})月(\d{1,2})[日号]/.exec(value);
  if (cn) return 合法日期(Number(cn[1]), Number(cn[2]), Number(cn[3]));
  const iso = /(?:^|[^\d])(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[^\d]|$)/.exec(value);
  if (iso) return 合法日期(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const era = 年号纪年式.exec(value);
  if (era) return 解析年号或中文日期匹配(era);
  return null;
}

function 加天(日期: 日期值, days: number): 日期值 {
  const date = new Date(日期.天);
  date.setUTCDate(date.getUTCDate() + days);
  return 合法日期(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())!;
}

// ---------------------------------------------------------------------------
// 时间证据: 当前场景 / 叙述 / 引述 / 回忆 / 未来约定
// ---------------------------------------------------------------------------
// v2.8 之前这里只有"正文最先出现的日期"。链条详审 第10项 指出两个方向的误判:
//   ① 一层里先给旧场景日期、后切到新日期 → 取第一个就落后;
//   ② 正文没有场景日期, 但引述/回忆/未来约定里先出现日期 → 取第一个就凭空跳。
// 两个方向相反, 所以**不能简单改成"取最后一个日期"**。现在改成先认时间证据:
//   - **明确场景时间标记**(【场景时间】/【当前时间】/【时间】/场景时间：/时间：…)优先, 紧跟其后的
//     **绝对日期**就是当前场景; 同一层出现多个场景标记时, 当前时间是**最后一个**有效时间终点;
//   - 没有标记时, 只在**独立叙述位置**认日期(段首, 或紧跟"…后/次日/来到/已是"这类推进词),
//     句子中间顺带提到的日期不算;
//   - 引号内、以及引述/回忆/未来约定的段落里, 日期与跳跃词一律**不采纳**(只记进证据供上层说明);
//   - 回忆协议块(`<recall>…</recall>`)与裸 AM 编码行不是世界时钟原料:
//     "AM0256 | 0m" 不是当前动作, "185d17h15m" 不是让世界时钟跳 185 天的指令;
//     协议块没闭合时**整层不做时钟判定**(不拿半截层的 prefix 推日期)。
export type 时间跳跃 = { text: string; min: number; max: number };

export type 时间证据 = {
  /** 该证据所在的句子(原文片段, 用于诊断与提示) */
  文本: string;
  日期: 日期值 | null;
  跳跃: 时间跳跃 | null;
  来源: '场景标记' | '叙述日期' | '叙述跳跃' | '未采纳';
  /** 仅在 来源='未采纳' 时非空: 引述 / 回忆 / 未来约定 / 非场景位置 */
  未采纳原因: string | null;
};

/**
 * 明确场景时间标记。
 * 两类写法都认: 方括号式(【场景时间】【当前时间】【时间】)与行内式("场景时间：""时间：""time:")。
 * 行内"时间："/"time:"是现有卡片最常见的写法("时间：2039年7月13日11:35"、"time: 开元二十二年·十月十六日"),
 * 它只让**紧跟其后的绝对日期**成为场景时间; "时间：三天后"里没有日期, 照旧按相对跳跃处理。
 */
const 场景标记 = /【\s*(?:场景|当前|现在|此刻)?时间\s*】|(?:(?:场景|当前|现在|此刻)?时间|\btime)\s*[::：]/i;

/** 引述线索: 说的不是"此刻发生", 而是某个人/某份文书里的话 */
const 引述线索 = /引述|原话|口信|据说|听说|声称|转述|记载|诏书|公文|信上|纸上|账上|笔记|写着|念道|说道|问道|答道|喊道|叫道|笑道|低声道|告诉你|告诉他|对.{0,4}说|他\s*说|她\s*说/;

/** 回忆线索: 指向"以前", 不是当前场景 */
const 回忆线索 = /回想|回忆|忆起|想起|记得|记忆|梦里|梦见|梦到|往事|当年|昔日|曾经|从前|那时|旧事|前尘|追溯|上回|上次|多年前|早先|早年|往昔|回首/;

/** 未来约定线索: 计划/约定不是已经过去的时间 */
const 未来线索 = /计划|打算|约定|约好|将要|将会|未来|将来|今后|明日|明天|届时|预计|承诺|答应|发誓|说好|等到|盘算|琢磨着/;

const 回溯开标签 = /<recall(?:\s[^>]*)?>/gi;
const 回溯闭标签 = /<\/recall>/gi;
const 回溯块 = /<recall(?:\s[^>]*)?>[\s\S]*?<\/recall>/gi;
// 说明段只从固定协议开头起算(不带"本行任意前缀"): 协议同一行前面写的行动不能被吞掉。
const 说明段 = /以上是用户的本轮输入[\s\S]*?(?=<recall(?:\s[^>]*)?>)/gi;

/**
 * 时间原料里先剥掉回忆协议块与裸 AM 编码行。
 * 对**时间**比"模型正文"更狠是故意的: 一条旧记忆的日期被当成本轮场景时间, 方向就是错的。
 *
 * 仅在文本确实含记忆回溯协议特征时生效（未装记忆插件的普通用户偶发 <recall> 不受影响）；
 * 协议未闭合(或闭合多出来)时**整层不采用**, 返回空串: 不许拿半截层的 prefix 推时钟 ——
 * 这一层的时间证据由 单段证据 自然变成空, 世界时钟保持旧日期 + 在提示里说明。
 */
function 剥离回忆协议块(文本: string): string {
  const 像协议 = /AM\d+\s*\|/.test(文本) || 文本.includes('以上是用户的本轮输入') || 文本.includes('<记忆回溯>');
  if (!像协议)
    return 文本;
  const 开 = (文本.match(回溯开标签) ?? []).length;
  const 闭 = (文本.match(回溯闭标签) ?? []).length;
  if (开 !== 闭)
    return '';
  return 文本
    .replace(说明段, '')
    .replace(回溯块, '')
    .replace(/^[ \t]*AM\d+[ \t]*\|[^\n]*$/gm, '');
}

function 最新正文段(reply: string): string {
  const markers = ['【本轮最新回复】', '【最新回复】'];
  let bestIndex = -1;
  let bestLen = 0;
  for (const marker of markers) {
    const idx = reply.lastIndexOf(marker);
    if (idx > bestIndex) {
      bestIndex = idx;
      bestLen = marker.length;
    }
  }
  return bestIndex >= 0 ? reply.slice(bestIndex + bestLen) : reply;
}

/** 一条或多条新正文 → 要分析的正文段(每条各自只取最新回复段) */
function 正文段列表(reply: string | readonly string[]): string[] {
  const 列表 = Array.isArray(reply) ? reply : [reply];
  return 列表.map(段 => 最新正文段(String(段 ?? '')));
}

/** 中文引号(可跨行)与英文双引号(不跨行)里的内容: 引述/对白 */
function 引号区间(text: string): Array<[number, number]> {
  const 区间: Array<[number, number]> = [];
  for (const match of text.matchAll(/[“「『][\s\S]*?[”」』]/g))
    区间.push([match.index ?? 0, (match.index ?? 0) + match[0].length]);
  for (const match of text.matchAll(/"[^"\n]*"/g))
    区间.push([match.index ?? 0, (match.index ?? 0) + match[0].length]);
  return 区间;
}

function 在引号内(区间: Array<[number, number]>, index: number): boolean {
  return 区间.some(([起, 止]) => index >= 起 && index < 止);
}

/** 某个位置所在句子(以 。！？；; 换行 分段) */
function 所在段(text: string, index: number): { 起: number; 文: string } {
  let 起 = 0;
  const 段界 = /[。！？；;\n]/g;
  let 匹配: RegExpExecArray | null;
  while ((匹配 = 段界.exec(text)) && 匹配.index < index)
    起 = 匹配.index + 匹配[0].length;
  const 余 = text.slice(index);
  const 止相对 = 余.search(/[。！？；;\n]/);
  const 止 = 止相对 >= 0 ? index + 止相对 : text.length;
  return { 起, 文: text.slice(起, 止) };
}

/** 日期是否紧跟在一个明确场景时间标记后面("【场景时间】" 与日期之间只有空白/标点) */
function 紧跟在场景标记后(text: string, index: number): boolean {
  const 标记 = new RegExp(场景标记.source, 'g');
  let 起 = -1;
  let 匹配: RegExpExecArray | null;
  while ((匹配 = 标记.exec(text)) && 匹配.index + 匹配[0].length <= index)
    起 = 匹配.index + 匹配[0].length;
  if (起 < 0)
    return false;
  return /^[\s·、,，:：\-—…|｜]*$/.test(text.slice(起, index));
}

/** 引述/回忆/未来约定 → 不采纳原因; 都不是则 null */
function 排除原因(段文: string, index: number, 引号: Array<[number, number]>): string | null {
  if (在引号内(引号, index))
    return '引述';
  if (引述线索.test(段文))
    return '引述';
  if (回忆线索.test(段文))
    return '回忆';
  if (未来线索.test(段文))
    return '未来约定';
  return null;
}

/** 独立叙述位置: 段首, 或紧跟"…后 / 次日 / 来到 / 已是"这类推进词 */
function 属于独立叙述(段文: string, 段起: number, index: number): boolean {
  const 前 = 段文.slice(0, index - 段起);
  if (前.replace(/[\s·、,，:：\-—…|｜【】]/g, '') === '')
    return true;
  return /(?:后|过后|次日|翌日|隔日|转天|第二日|第二天|来到|已是|到了|时至|转眼|过了|又过)\s*[，,]?\s*$/.test(前);
}

type 识别日期项 = {
  index: number;
  end: number;
  date: 日期值;
  是区间终点: boolean;
};

/** 两个日期之间的间隔是否属于明确的向后时间区间连接（如 `-`、`至`、`到`、`~` 或 `(星期二)☆17:50-`） */
function 是区间连接(gap: string): boolean {
  if (!gap || gap.length > 40) return false;
  if (/[。！？；;\n“”「」『』"]/.test(gap)) return false;
  return /[-—–~～至到]\s*$/.test(gap);
}

/** 正文里所有合法日期(含绝对日期与可继承年份的无年份月日, 带位置与区间终点标记) */
function 找日期们(text: string, 基准年?: number): 识别日期项[] {
  type 完整候选 = { index: number; end: number; date: 日期值; 无年份: false };
  type 无年候选 = { index: number; end: number; 月: number; 日: number; 无年份: true };
  const 完整们: 完整候选[] = [];
  for (const match of text.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})[日号]/g)) {
    const date = 合法日期(Number(match[1]), Number(match[2]), Number(match[3]));
    if (date) {
      const index = match.index ?? 0;
      完整们.push({ index, end: index + match[0].length, date, 无年份: false });
    }
  }
  for (const match of text.matchAll(/(?:^|[^\d])(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[^\d]|$)/g)) {
    const date = 合法日期(Number(match[1]), Number(match[2]), Number(match[3]));
    if (date) {
      const index = (match.index ?? 0) + match[0].indexOf(match[1]);
      完整们.push({ index, end: index + `${match[1]}-${match[2]}-${match[3]}`.length, date, 无年份: false });
    }
  }
  for (const match of text.matchAll(new RegExp(年号纪年式.source, 'g'))) {
    const date = 解析年号或中文日期匹配(match);
    if (!date) continue;
    const index = match.index ?? 0;
    const end = index + match[0].length;
    if (完整们.some(r => index < r.end && end > r.index)) continue;
    完整们.push({ index, end, date, 无年份: false });
  }

  const 无年们: 无年候选[] = [];
  const 与已有重叠 = (index: number, end: number) =>
    完整们.some(r => index < r.end && end > r.index) || 无年们.some(r => index < r.end && end > r.index);
  const 前接年份 = (index: number) => /年[\s·\-/]*$/.test(text.slice(Math.max(0, index - 4), index));

  // 1. 数字中文月日: 12月15日 / 10月16号
  for (const match of text.matchAll(/(?:^|[^\d])(\d{1,2})月(\d{1,2})[日号]/g)) {
    const index = (match.index ?? 0) + match[0].indexOf(match[1]);
    const end = (match.index ?? 0) + match[0].length;
    if (与已有重叠(index, end) || 前接年份(index)) continue;
    const 月 = Number(match[1]);
    const 日 = Number(match[2]);
    if (月 >= 1 && 月 <= 12 && 日 >= 1 && 日 <= 31) 无年们.push({ index, end, 月, 日, 无年份: true });
  }
  // 2. 数字连字符月日: 12-15 / 01-05（排除带量词/单位的数值区间如 10-15天/人/万）
  for (const match of text.matchAll(/(?:^|[^\d.:/年])(\d{1,2})-(\d{1,2})(?=[^\d\-./:天日周月年时分秒点人个件条次米元万亿千百%％岁层楼排座名]|$)/g)) {
    const index = (match.index ?? 0) + match[0].indexOf(match[1]);
    const end = index + `${match[1]}-${match[2]}`.length;
    if (与已有重叠(index, end) || 前接年份(index)) continue;
    const 月 = Number(match[1]);
    const 日 = Number(match[2]);
    if (月 >= 1 && 月 <= 12 && 日 >= 1 && 日 <= 31) 无年们.push({ index, end, 月, 日, 无年份: true });
  }
  // 3. 中文月日: 十二月十五日 / 正月初五日 / 腊月廿三号
  for (const match of text.matchAll(/([正元腊冬一二三四五六七八九十]{1,2})月(初?[一二三四五六七八九十廿卅]{1,3})[日号]/g)) {
    const index = match.index ?? 0;
    const end = index + match[0].length;
    if (与已有重叠(index, end) || 前接年份(index)) continue;
    const 月 = 解析中文小整数(match[1]);
    const 日 = 解析中文小整数(match[2]);
    if (月 != null && 日 != null && 月 >= 1 && 月 <= 12 && 日 >= 1 && 日 <= 31) {
      无年们.push({ index, end, 月, 日, 无年份: true });
    }
  }

  const 全部: Array<完整候选 | 无年候选> = [...完整们, ...无年们].sort((a, b) => a.index - b.index);
  const 结果: 识别日期项[] = [];
  let 最近年份 = 基准年;
  for (const 项 of 全部) {
    const 上一个 = 结果[结果.length - 1];
    const 是区间终点 = !!上一个 && 是区间连接(text.slice(上一个.end, 项.index));
    if (!项.无年份) {
      最近年份 = 项.date.年;
      结果.push({ index: 项.index, end: 项.end, date: 项.date, 是区间终点 });
      continue;
    }
    const 承接年 = 是区间终点 && 上一个 ? 上一个.date.年 : 最近年份;
    if (承接年 == null) continue;
    let 年 = 承接年;
    if (是区间终点 && 上一个 && (项.月 < 上一个.date.月 || (项.月 === 上一个.date.月 && 项.日 < 上一个.date.日))) {
      年 = 上一个.date.年 + 1;
    }
    const date = 合法日期(年, 项.月, 项.日);
    if (!date) continue;
    结果.push({ index: 项.index, end: 项.end, date, 是区间终点 });
  }
  return 结果;
}

/**
 * 正文里所有跳跃词(带位置)。词表与"带具体天数"的写法都在这儿, 只多做两件事:
 * 给出位置(供排除引述/回忆)与保留原有左边界(挡住"十五天后→五天""10月14日之后→14天后")。
 */
function 找跳跃们(text: string): Array<{ index: number; 跳跃: 时间跳跃 }> {
  const 结果: Array<{ index: number; 长度: number; 跳跃: 时间跳跃 }> = [];
  for (const match of text.matchAll(/(?:^|[^\d年月日\-/.])(\d+)\s*[天日]后/g)) {
    const 天 = Number(match[1]);
    const index = (match.index ?? 0) + match[0].indexOf(match[1]);
    if (天 >= 1 && 天 <= 3650)
      结果.push({ index, 长度: match[0].length - (match[0].indexOf(match[1])), 跳跃: { text: `${match[1]}天后`, min: 天, max: 天 } });
  }
  for (const match of text.matchAll(/(?:^|[^一二三四五六七八九十两\d年月日])(十[一二三四五六七八九]?|[一二三四五六七八九两])[天日]后/g)) {
    const 词 = match[1];
    const 天 = 词.length === 1 ? 中文数[词] : 10 + 中文数[词[1]];
    const index = (match.index ?? 0) + match[0].indexOf(词);
    if (天 >= 1)
      结果.push({ index, 长度: match[0].length - (match[0].indexOf(词)), 跳跃: { text: `${词}天后`, min: 天, max: 天 } });
  }
  for (const 词条 of 相对跳跃) {
    // 词条正则本身不带 g; 这里逐处找, 免得"前一句在引述里、后一句才是叙述"时把真的那次丢掉
    const 匹配们 = text.matchAll(new RegExp(词条.pattern.source, 'g'));
    for (const 匹配 of 匹配们)
      结果.push({ index: 匹配.index ?? 0, 长度: 匹配[0].length, 跳跃: { text: 词条.text, min: 词条.min, max: 词条.max } });
  }
  // 同一处可能同时命中长词与短词(「十几天后」也含「十天后」, 「大半年后」也含「半年后」)。
  // 取覆盖该位置的最长匹配, 丢弃被它覆盖的短匹配, 否则一次跳跃会被重复累计成 20~38 天。
  结果.sort((a, b) => a.index - b.index || b.长度 - a.长度);
  const 去重: Array<{ index: number; 长度: number; 跳跃: 时间跳跃 }> = [];
  for (const 项 of 结果) {
    const 上一项 = 去重[去重.length - 1];
    if (上一项 && 项.index < 上一项.index + 上一项.长度)
      continue;
    去重.push(项);
  }
  return 去重.map(({ index, 跳跃 }) => ({ index, 跳跃 }));
}

/** 多层各自跳一次时累计(较早一层写了"两天后"、最后一条只续写动作, 不能漏那两天) */
function 合并跳跃(列表: 时间跳跃[]): 时间跳跃 | null {
  if (列表.length === 0)
    return null;
  return {
    text: [...new Set(列表.map(跳跃 => 跳跃.text))].join('、'),
    min: 列表.reduce((合计, 跳跃) => 合计 + 跳跃.min, 0),
    max: 列表.reduce((合计, 跳跃) => 合计 + 跳跃.max, 0),
  };
}

/** 一段正文的时间证据(逐条; 日期与前后的跳跃都在里面) */
function 单段证据(正文: string, 基准年?: number): 时间证据[] {
  const 结果: 时间证据[] = [];
  const 文本 = 归一跳跃词(剥离回忆协议块(正文));
  if (!文本.trim())
    return 结果;
  const 引号 = 引号区间(文本);
  let 上一日期来源: 时间证据['来源'] | null = null;
  for (const { index, date, 是区间终点 } of 找日期们(文本, 基准年)) {
    const { 起, 文: 段文 } = 所在段(文本, index);
    if (紧跟在场景标记后(文本, index)) {
      结果.push({ 文本: 段文, 日期: date, 跳跃: null, 来源: '场景标记', 未采纳原因: null });
      上一日期来源 = '场景标记';
      continue;
    }
    if (是区间终点 && 上一日期来源 === '场景标记' && !在引号内(引号, index)) {
      结果.push({ 文本: 段文, 日期: date, 跳跃: null, 来源: '场景标记', 未采纳原因: null });
      上一日期来源 = '场景标记';
      continue;
    }
    const 原因 = 排除原因(段文, index, 引号);
    if (原因) {
      结果.push({ 文本: 段文, 日期: date, 跳跃: null, 来源: '未采纳', 未采纳原因: 原因 });
      上一日期来源 = '未采纳';
      continue;
    }
    if (是区间终点 && 上一日期来源 === '叙述日期') {
      结果.push({ 文本: 段文, 日期: date, 跳跃: null, 来源: '叙述日期', 未采纳原因: null });
      上一日期来源 = '叙述日期';
      continue;
    }
    if (!属于独立叙述(段文, 起, index)) {
      结果.push({ 文本: 段文, 日期: date, 跳跃: null, 来源: '未采纳', 未采纳原因: '非场景位置' });
      上一日期来源 = '未采纳';
      continue;
    }
    结果.push({ 文本: 段文, 日期: date, 跳跃: null, 来源: '叙述日期', 未采纳原因: null });
    上一日期来源 = '叙述日期';
  }
  for (const { index, 跳跃 } of 找跳跃们(文本)) {
    const { 文: 段文 } = 所在段(文本, index);
    const 原因 = 排除原因(段文, index, 引号);
    if (原因) {
      结果.push({ 文本: 段文, 日期: null, 跳跃, 来源: '未采纳', 未采纳原因: 原因 });
      continue;
    }
    结果.push({ 文本: 段文, 日期: null, 跳跃, 来源: '叙述跳跃', 未采纳原因: null });
  }
  return 结果;
}

/** 一条或多条新正文 → 逐段的时间证据(按正文先后顺序摊平) */
function 分段证据(reply: string | readonly string[], 基准年?: number): 时间证据[][] {
  let 当前年 = 基准年;
  return 正文段列表(reply).map(段 => {
    const 证据 = 单段证据(段, 当前年);
    const 有效日期 = 证据.filter(条 => (条.来源 === '场景标记' || 条.来源 === '叙述日期') && 条.日期);
    if (有效日期.length > 0) 当前年 = 有效日期[有效日期.length - 1].日期!.年;
    return 证据;
  });
}

/**
 * 从新正文里提取**结构化的时间证据**(只认当前场景/叙述, 引述·回忆·未来约定记成"未采纳")。
 * 主代理可以直接读它做诊断; `建立世界时间约束` 也走这一条, 保证两边口径一样。
 */
export function 提取正文时间证据(reply: string | readonly string[], oldWorldTime?: string): 时间证据[] {
  return 分段证据(reply, 解析日期(oldWorldTime)?.年).flat();
}

/**
 * 只从最新正文段提取日期, 不读取世界书或旧快照。
 * 场景时间标记优先; 没有标记时取**最先出现的独立叙述日期**(正文顶部通常就是场景时间)。
 * 引述/回忆/未来约定里的日期不会在这里冒出来。
 */
export function 提取正文日期(reply: string | readonly string[], oldWorldTime?: string): 日期值 | null {
  const 证据 = 提取正文时间证据(reply, oldWorldTime);
  const 场景 = 证据.find(条 => 条.来源 === '场景标记' && 条.日期);
  if (场景?.日期)
    return 场景.日期;
  const 叙述 = 证据.find(条 => 条.来源 === '叙述日期' && 条.日期);
  return 叙述?.日期 ?? null;
}

/** 词形归一: 把"…之后"折成"…后"(三天之后 = 三天后, 半年之后 = 半年后), 免得每个词条都要写两遍。 */
function 归一跳跃词(text: string): string {
  return text.replace(/([天日周月年])之后/g, '$1后');
}

/** 中文数字(一~十; "两"当 2 用) —— 找跳跃们 认"三天后 / 十五天后"时用 */
const 中文数: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

// "三天后 / 15天后 / 十五天后 / 三日后"这类**带具体天数**的跳跃词在 找跳跃们 里认。
// 两处边界照旧(它们由 v2.8 §3 定下来, 这次只加了"给位置"):
//  - 左边界的字符类挡掉"十X 被读成 X"(否则"十五天后"会变成 5 天)与**日期后缀**
//    ("10月14日之后"里的"14日后"不是跳跃词, 前面跟着 数字/年/月/日/-///. 都不算);
//  - "天"与"日"两种写法都认(古风卡多写"三日后"), 上限 3650 天挡住离谱数字。

/**
 * 根据新正文与上轮世界时间建立本轮时间约束。
 * - 有明确场景日期: 世界日期必须与正文日期一致, 允许正文一层跨越任意时长;
 *   同一层多个场景时间标记时, 取**最后一个**有效时间终点;
 * - 只有相对跳跃: 按词义给出日期范围; 多层各跳一次时按天累计(更新频率 > 1 时不漏中间跨日);
 * - 没有时间: 世界日期必须原样沿用, 防止每轮惯性加天; 引述/回忆/未来约定里出现过的
 *   日期只在提示里说明"未作为当前场景时间", 不当成时钟依据。
 *
 * `reply` 可以是**多条新正文**(按时间先后), 也可以是 update.ts 那种已标注
 * 【较早回复 n】/【最新回复】 的一整段 —— 两种形状都吃得下。
 */
export function 建立世界时间约束(reply: string | readonly string[], oldWorldTime: string): 世界时间约束 {
  const 各段 = 分段证据(reply, 解析日期(oldWorldTime)?.年);
  const 证据 = 各段.flat();
  const 未采纳原因 = [...new Set(证据.filter(条 => 条.来源 === '未采纳' && 条.未采纳原因).map(条 => 条.未采纳原因!))];
  const 排除说明 = 未采纳原因.length > 0
    ? `（正文里的时间出现在${未采纳原因.join('、')}中，未作为当前场景时间）`
    : '';
  const 显示 = (日期: 日期值) => `${日期.年}-${String(日期.月).padStart(2, '0')}-${String(日期.日).padStart(2, '0')}`;

  // 按正文先后逐段推进"当前场景时间": 一段给出日期就落到那一天; 只有跳跃词就从当前日期往后推。
  // 这样较早一段写的"两天后"不会被最后一段的"续写动作"吞掉。
  let 绝对日期: 日期值 | null = null;
  let 绝对来源: 时间证据['来源'] | null = null;
  let 最早日期: 日期值 | null = null;
  let 最晚日期: 日期值 | null = null;
  const 跳跃们: 时间跳跃[] = [];
  for (const 段 of 各段) {
    const 段日期条 = 段.filter(条 => (条.来源 === '场景标记' || 条.来源 === '叙述日期') && 条.日期);
    const 段跳跃们 = 段.filter(条 => 条.来源 === '叙述跳跃' && 条.跳跃).map(条 => 条.跳跃!);
    跳跃们.push(...段跳跃们);
    if (段日期条.length > 0) {
      const 最后 = 段日期条[段日期条.length - 1];
      绝对日期 = 最后.日期!;
      绝对来源 = 最后.来源;
      最早日期 = 绝对日期;
      最晚日期 = 绝对日期;
      continue;
    }
    const 段跳跃 = 合并跳跃(段跳跃们);
    const 基准最早 = 最早日期 ?? 解析日期(oldWorldTime);
    const 基准最晚 = 最晚日期 ?? 解析日期(oldWorldTime);
    if (段跳跃 && 基准最早 && 基准最晚) {
      最早日期 = 加天(基准最早, 段跳跃.min);
      最晚日期 = 加天(基准最晚, 段跳跃.max);
    }
  }

  const 跳跃 = 合并跳跃(跳跃们);
  const 场景说明 = 绝对来源 === '场景标记' ? '（当前时间取自正文的场景时间标记；同一层出现多个场景时间时取最后一个时间终点）' : '';

  if (绝对日期 && 最早日期 && 最晚日期) {
    const 是区间 = 最早日期.天 !== 最晚日期.天;
    return {
      类型: '正文绝对时间',
      正文日期: 绝对日期,
      最早日期,
      最晚日期,
      跳跃: 跳跃?.text ?? null,
      提示: 是区间
        ? `正文明确日期为 ${显示(绝对日期)}，之后正文又推进到 ${显示(最早日期)}${最早日期.天 === 最晚日期.天 ? '' : ` 至 ${显示(最晚日期)}`}；世界时间日期必须落在该范围内。${场景说明}${排除说明}`
        : `正文明确日期为 ${显示(绝对日期)}，世界时间日期必须与该日期一致；正文若跨越数小时、数天或数月，只要正文明确写出新的日期就允许。${场景说明}${排除说明}`,
    };
  }
  if (!绝对日期 && 最早日期 && 最晚日期 && 跳跃 && 解析日期(oldWorldTime)) {
    return {
      类型: '正文相对跳跃',
      正文日期: null,
      最早日期,
      最晚日期,
      跳跃: 跳跃.text,
      提示: `正文出现“${跳跃.text}”，世界时间日期必须落在上轮日期之后 ${跳跃.min}~${跳跃.max} 天的范围内；不得跳到范围之外。${排除说明}`,
    };
  }
  const 旧日期 = 解析日期(oldWorldTime);
  return {
    类型: '无正文时间',
    正文日期: null,
    // 2026-11-24 P6-B: 仍填上旧日期（让"可解析"这条边界继续成立），但标记不拦跨日
    最早日期: 旧日期,
    最晚日期: 旧日期,
    不拦跨日: true,
    跳跃: null,
    提示: (旧日期
      ? `正文没有明确时间或跳跃词：世界时间沿用上轮日期 ${显示(旧日期)} 最稳妥；确实需要跨日时，请在正文里写出明确的时间或跳跃词。`
      : '正文没有明确时间，且上轮世界时间不可解析；请不要凭世界书未来日期自行跳日。') + 排除说明,
  };
}

/**
 * 检查模型返回的世界时间（只记录诊断提醒，不再代码拦截抛错）。
 *
 * 约定：
 *  - 时间对齐由提示词严格约束，代码不再因时间超界或格式异常拒收/打回 AI 输出；
 *  - 若存在公历边界而模型返回了无法解析的日期，或在需要校验跨日时日期落在参考区间之外，
 *    返回一条可供日志记录的提醒文本；无异常或非公历卡返回 null。
 */
export function 校验世界时间(worldTime: string, constraint: 世界时间约束): string | null {
  const 世界日期 = 解析日期(worldTime);
  const 有公历边界 = !!(constraint.最早日期 && constraint.最晚日期);
  if (!世界日期) {
    if (有公历边界) {
      const 原值 = String(worldTime ?? '').trim();
      return `「世界.时间」未解析为公历日期（${原值 || '空'}），代码未拦截；${constraint.提示}`;
    }
    return null;
  }
  if (!有公历边界) return null;
  if (constraint.不拦跨日) return null;
  if (世界日期.天 < constraint.最早日期!.天 || 世界日期.天 > constraint.最晚日期!.天) {
    const lower = `${constraint.最早日期!.年}-${String(constraint.最早日期!.月).padStart(2, '0')}-${String(constraint.最早日期!.日).padStart(2, '0')}`;
    const upper = `${constraint.最晚日期!.年}-${String(constraint.最晚日期!.月).padStart(2, '0')}-${String(constraint.最晚日期!.日).padStart(2, '0')}`;
    return `「世界.时间」日期 ${世界日期.年}-${String(世界日期.月).padStart(2, '0')}-${String(世界日期.日).padStart(2, '0')} 超出正文参考范围 ${lower}${lower === upper ? '' : ` 至 ${upper}`}，代码未拦截；${constraint.提示}`;
  }
  return null;
}

const 纯时段词 = /^(凌晨|清晨|早晨|早上|上午|正午|中午|午后|下午|傍晚|黄昏|薄暮|入夜|晚上|夜晚|夜里|夜间|深夜|午夜|半夜)$/;

/**
 * 对模型返回的世界时间做非阻塞软保底（绝不抛错拦截）：
 *  - 若模型返回了可解析的公历日期（无论是否跨日、是否与正文有偏差），原样保留，只附带诊断备注；
 *  - 若上轮时间是标准公历，而模型意外输出了无日期的纯时段词（如“傍晚”）或非法日期/乱码（如“2008年13月40日”），
 *    为避免整条下游时钟（传播时滞/近期日程/到期掷骰/跨日统计）集体失效，自动保住上轮公历日期并记入备注；
 *  - 古代/未知历法或首次建档（上轮不可解析）原样放行。
 */
export function 保底世界时间(
  worldTime: string,
  oldWorldTime: string,
  constraint?: 世界时间约束,
): { 时间: string; 备注: string | null } {
  const 原值 = String(worldTime ?? '').trim().replace(/(^|[\s·T日号])24:00(?=[^\d]|$)/g, '$123:59');
  const 旧文本 = String(oldWorldTime ?? '').trim();
  const 诊断 = constraint ? 校验世界时间(原值, constraint) : null;
  if (解析日期(原值)) {
    return { 时间: 原值, 备注: 诊断 };
  }
  const 旧日期 = 解析日期(旧文本);
  if (!旧日期) {
    return { 时间: 原值, 备注: 诊断 };
  }
  if (纯时段词.test(原值)) {
    const 补全 = /年/.test(旧文本)
      ? `${旧日期.年}年${旧日期.月}月${旧日期.日}日 ${原值}`
      : `${旧日期.年}-${String(旧日期.月).padStart(2, '0')}-${String(旧日期.日).padStart(2, '0')} ${原值}`;
    return {
      时间: 补全,
      备注: `「世界.时间」仅给出时段（${原值}），已自动补全上轮公历日期为「${补全}」，防止传播时滞与日程失效`,
    };
  }
  return {
    时间: 旧文本,
    备注: `「世界.时间」无法解析为公历日期（${原值 || '空'}），已自动沿用上轮公历时间「${旧文本}」，防止传播时滞与日程失效`,
  };
}

/**
 * 跨日判定(脚本给出的事实, 不是让模型估的时长):
 *  - `{ 最少, 最多 }`: 本轮跨了 k 个世界日;
 *  - `'首次'`: **没有上轮世界时间**(开局第一轮)。它既不是"跨了"也不是"解析不出来"——
 *    报成"不可判定"是误报, 而且每个用户每张卡都会看到一次;
 *  - `null`: 上轮世界时间**存在但解析不出来**(古代/仙侠卡的"元和三年·三月初七") → 整条降级成纯提示。
 */
export type 跨日判定 = { 最少: number; 最多: number } | '首次' | null;

const 一日的毫秒 = 86400000;

/**
 * 本轮跨了几个世界日: 由「正文时间约束」与上次世界时间算出, 与 校验世界时间 用的是同一套日期。
 * 这是**脚本给出的事实**——配额键与受校验的字段因此是同一处, 模型骗不开(世界时间本来就受校验)。
 */
export function 算跨世界日(constraint: 世界时间约束, oldWorldTime: string): 跨日判定 {
  if (!String(oldWorldTime ?? '').trim()) return '首次';
  const 旧日期 = 解析日期(oldWorldTime);
  if (!旧日期 || !constraint.最早日期 || !constraint.最晚日期) return null;
  // 正文闪回/回退时差值为负: 按"没有向前跨日"算, 不报负数
  const 最少 = Math.max(0, Math.round((constraint.最早日期.天 - 旧日期.天) / 一日的毫秒));
  const 最多 = Math.max(0, Math.round((constraint.最晚日期.天 - 旧日期.天) / 一日的毫秒));
  return { 最少, 最多: Math.max(最少, 最多) };
}

/**
 * 完成日志用的文案: 旧 / 新世界时间的**日期差**。
 *   `首次推进（无上轮世界时间, 不计跨日）` / `跨了 k 世界日` / `未跨日（沿用上轮日期）` / `时间不可解析, 无法判定`
 * 铁律: 上轮时间**存在**但旧或新任一解析不出来, 都归"不可判定", 不许落成"未推进"
 * (否则用户分不清"正常的静"与"卡住了")。开局不属于"不可判定"——它是**首次推进**。
 * 第五态是"世界时间被写回更早的日期"(正文闪回): 既不是跨日也不是沿用, 所以单独报, 不混进第二态。
 */
/** 提取时间字符串中的分钟偏移（0~1439）；若无时:分则返回 null */
export function 提取时分分钟(text: unknown): number | null {
  const m = /(?:^|[\s·T])(\d{1,2}):(\d{2})(?:[^\d]|$)/.exec(String(text ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h === 24 && min === 0) return 23 * 60 + 59;
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/** 当前时间是否已达到或越过目标时间（同日且双方均有明确 HH:MM 时精确比对时分；任一方无时分则按同日已达处理） */
export function 已达时刻(当前时间: string | undefined, 目标时间: string | undefined): boolean {
  const now = 解析日期(当前时间)?.天;
  const due = 解析日期(目标时间)?.天;
  if (now == null || due == null) return false;
  if (now > due) return true;
  if (now < due) return false;
  const nowMin = 提取时分分钟(当前时间);
  const dueMin = 提取时分分钟(目标时间);
  if (nowMin != null && dueMin != null) return nowMin >= dueMin;
  return true;
}

/** 当前时间是否严格晚于目标时间（跨日为真；同日仅当双方均有明确 HH:MM 且当前时分 > 目标时分时为真） */
export function 已过时刻(当前时间: string | undefined, 目标时间: string | undefined): boolean {
  const now = 解析日期(当前时间)?.天;
  const due = 解析日期(目标时间)?.天;
  if (now == null || due == null) return false;
  if (now > due) return true;
  if (now < due) return false;
  const nowMin = 提取时分分钟(当前时间);
  const dueMin = 提取时分分钟(目标时间);
  if (nowMin != null && dueMin != null) return nowMin > dueMin;
  return false;
}

export function 描述世界日差(旧世界时间: string, 新世界时间: string): string {
  const 旧文本 = String(旧世界时间 ?? '').trim();
  const 新文本 = String(新世界时间 ?? '').trim();
  if (!旧文本) return '首次推进（无上轮世界时间, 不计跨日）';
  const 旧 = 解析日期(旧文本);
  const 新 = 解析日期(新文本);
  if (!旧 || !新) return `时间不可解析, 无法判定${旧文本 === 新文本 ? '（沿用上轮日期）' : ''}`;
  const 差 = Math.round((新.天 - 旧.天) / 一日的毫秒);
  if (差 > 0) return `跨了 ${差} 世界日`;
  if (差 === 0) return '未跨日（沿用上轮日期）';
  return `世界时间回退到更早日期（较上轮早 ${Math.abs(差)} 日）`;
}

