<script setup lang="ts">
import {
  PhArrowCounterClockwise, PhArrowsInSimple, PhArrowsOutSimple, PhCaretDown, PhCaretLeft, PhChatCircleDots, PhCheck, PhCopySimple,
  PhEye, PhEyeSlash, PhGear, PhGraph, PhLightning, PhMapPin, PhMoonStars, PhPause,
  PhPencilSimple, PhPlay, PhPlus, PhScroll, PhStar, PhSun, PhTrash, PhWind, PhX,
} from '@phosphor-icons/vue';
import { klona } from 'klona';
import { storeToRefs } from 'pinia';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { fetchModelList, 测试连接, 直连是否已降级, 重置直连降级, type 测试连接结果 } from './api';
import { 版本标签 } from './版本';
import { syncWorldbookEntry } from './inject';
import { buildInjectionPrompt } from './prompts';
import { 世界历法表, 传讯速度表, type WorldData, type WorldEvent, type 传讯速度 } from './schema';
import { 设传讯速度, 撤销快照并重读, 最近读取失败 } from './保存世界状态';
import { 取节奏 } from './节奏';
import { 解析日期 } from './时间校验';
import { 取近期日程, 取天时氛围, 取数据变化, 构建公开摘要, 相对日 } from './公开摘要';
import { getSettings, useSettingsStore } from './settings';
import { UI_KEY, useConsoleStore, useDebugStore, useDiffStore, useStateStore, useUpdatingStore } from './state';
import { useHost } from './host';
import { clearQueuedToasts, setToastAnchor, setToastColors, setToastSuppressed, 提示条模式列表, 设提示条模式, 设面板内展示, 订阅提示条状态, toastError, toastInfo, toastSuccess, toastWarning } from './toast';
import { updateWorld, 预览首次建档绿灯候选 } from './update';
import type { 未激活绿灯候选 } from './worldbook-read';
import { 有世界数据 } from './世界数据';
import { 事件枚举, 取层, 表单定义 } from './世界字段表';
import type { 任意编辑会话, 事件编辑会话, 组织编辑会话, 条目编辑会话, 概述编辑会话 } from './世界编辑会话';
import { 取消会话, 打开事件会话, 打开新事件会话, 打开组织会话, 打开概述会话, 打开条目会话, 提交会话 } from './世界编辑会话';
import type { 世界条目层, 变更返回 } from './世界数据变更';
import { 属于本地 } from './传播';
import { 保存事件, 切换关注事件, 建世界数据环境, 导出初始世界模板, 导入初始世界模板, 应用组织整合, 清空世界, 添加组织, 移除事件, 移除组织, 移除世界条目 } from './世界数据变更';
import { 生成组织整合方案, type 组织整合项 } from './组织整合';
import { 筛事件, 构建推进记录, 构建报错报告, 计算事件可见态, 构建打听文案, 构建编年史, 可打听事件, 见闻可见事件, 取组织关联事件 } from './面板动作';
import { use名单草稿, 规范标签名单 } from '../共用/名单草稿';
import { 校验标签规则 } from '../共用/楼层标签过滤';
import { 测试决策接口, 解析决策密钥池 } from '../共用/决策接口';
import { 层序, 取弹窗配色, 取根变量, 悬浮球直径 } from './主题';
import { 使用面板机制 } from '../共用/面板机制';
import { 使用推进弹条 } from './推进弹条';
import WorldEditForm from './世界编辑表单.vue';

const { settings } = storeToRefs(useSettingsStore());
const stateStore = useStateStore();
const { data } = storeToRefs(stateStore);
const { log: debugLog } = storeToRefs(useDebugStore());
const consoleStore = useConsoleStore();
const { lines: consoleLines } = storeToRefs(consoleStore);
const consoleLinesReversed = computed(() => [...consoleLines.value].reverse());
const updatingStore = useUpdatingStore();
const { active: updatingActive, message: updatingMessage } = storeToRefs(updatingStore);
const {
  新增事件: diff新增事件, 变更事件: diff变更事件, 变更组织: diff变更组织, 变更地区: diff变更地区,
  变更形势: diff变更形势, 变更暗线: diff变更暗线, 变更日程: diff变更日程, 变更指标: diff变更指标,
} = storeToRefs(useDiffStore());

const 面板 = 使用面板机制({
  面板类名: 'yh-panel', 阴影变量: '--yh-shadow', 球直径: 悬浮球直径, 阴影层序: 层序.面板阴影,
  面板宽: 400, 面板高: 660, 大面板宽: 1020, 大面板高: 720, 默认大面板: false,
  提示条: { 取配色: 取弹窗配色, 设配色: setToastColors, 设锚点: setToastAnchor, 设抑制: setToastSuppressed },
  存储: {
    读全局: () => useHost().vars.get({ type: 'global' })?.[UI_KEY],
    写全局: v => useHost().vars.insertOrAssign({ [UI_KEY]: v }, { type: 'global' }),
    读本地: () => localStorage.getItem('烟火_界面'),
    写本地: t => localStorage.setItem('烟火_界面', t),
  },
});

const {
  rootEl, panelRef, headerEl, parentWin, theme, panelOpen,
  isDragging, isPanelDragging, orbStyle, panelStyleRef,
  onOrbPointerDown, onOrbClick: 原始点球, onPanelPointerDown,
  closePanel: 原始收起, 淡出阴影, isNarrow, isWide, 切换大面板,
} = 面板;
void rootEl; void panelRef; void headerEl;

const 收起中 = ref(false);
let closeTimer: ReturnType<typeof setTimeout> | null = null;
function closePanel() {
  if (!panelOpen.value || 收起中.value) return;
  clearQueuedToasts();
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { 原始收起(); return; }
  收起中.value = true;
  淡出阴影(160);
  closeTimer = setTimeout(() => { closeTimer = null; 收起中.value = false; clearQueuedToasts(); 原始收起(); }, 155);
}
function onOrbClick() {
  if (panelOpen.value) { closePanel(); return; }
  if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; 收起中.value = false; }
  原始点球();
}
watch(panelOpen, 开 => {
  设面板内展示(开);
  if (!开) clearQueuedToasts();
}, { immediate: true });

const 提示条模式 = computed(() => settings.value.运转.提示条模式);
watch(提示条模式, m => 设提示条模式(m), { immediate: true });
使用推进弹条({ 推进中: updatingActive, 推进文案: updatingMessage, 中断推进: () => updatingStore.cancel(), 提示条模式 }, 面板);

const 最近提示 = ref<{ type: 'error' | 'warning' | 'success' | 'info'; message: string; title?: string; time: number } | null>(null);
const 已确认日志报错 = ref(false);
let tipTimer: ReturnType<typeof setTimeout> | null = null;
const 停提示回落 = () => { if (tipTimer !== null) { clearTimeout(tipTimer); tipTimer = null; } };
const 清除球警报 = () => { 停提示回落(); 最近提示.value = null; 已确认日志报错.value = true; };
const 看日志并清提示 = () => { 子页.value = 'logs'; 清除球警报(); nextTick(() => scrollEl.value?.scrollTo({ top: 0 })); };

const 取消订阅提示 = 订阅提示条状态(e => {
  if (!e) { 停提示回落(); 最近提示.value = null; 已确认日志报错.value = false; return; }
  if (e.type === 'warning' && 最近提示.value?.type === 'error') return;
  停提示回落();
  if (e.type === 'error' || e.type === 'success') 已确认日志报错.value = e.type === 'success';
  最近提示.value = { type: e.type, message: e.message, title: e.title, time: e.时间 };
  if (e.type === 'success' || e.type === 'info') {
    tipTimer = setTimeout(() => {
      tipTimer = null;
      if (最近提示.value?.type === e.type && 最近提示.value.time === e.时间) 最近提示.value = null;
    }, 3000);
  }
});
watch(() => debugLog.value?.error, err => { if (err) 已确认日志报错.value = false; });
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !panelOpen.value) return;
  if (modelMenuOpen.value) {
    e.preventDefault();
    modelMenuOpen.value = false;
    modelQueryDirty.value = false;
    return;
  }
  if (mergePlan.value) {
    e.preventDefault();
    mergePlan.value = null;
    return;
  }
  if (greenPicker.value) {
    e.preventDefault();
    greenPicker.value = null;
    return;
  }
  if (会话.value || newFactionDraft.value) {
    e.preventDefault();
    取消编辑();
    newFactionDraft.value = null;
    return;
  }
  e.preventDefault();
  closePanel();
}
onMounted(() => { window.addEventListener('keydown', onKeydown); });
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  设面板内展示(false);
  停提示回落();
  取消订阅提示();
  if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
  if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = null; }
  if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
  if (deleteConfirmTimer) { clearTimeout(deleteConfirmTimer); deleteConfirmTimer = null; }
});

const 球状态 = computed<'err' | 'running' | 'warn' | 'ok' | 'off' | 'idle'>(() =>
  最近提示.value?.type === 'error' || (!!debugLog.value?.error && !已确认日志报错.value) ? 'err'
  : updatingActive.value ? 'running'
  : 最近提示.value?.type === 'warning' ? 'warn'
  : 最近提示.value?.type === 'success' ? 'ok'
  : settings.value.启用运转 ? 'idle' : 'off',
);
const 面板提示条 = computed<{ type: 'error' | 'warning' | 'success' | 'info'; message: string } | null>(() => {
  if (最近提示.value?.type === 'error') return { type: 'error', message: 最近提示.value.message };
  if (debugLog.value?.error && !已确认日志报错.value) {
    const why = debugLog.value.error.split('\n').find(l => l.startsWith('错误：'))?.slice(3) || debugLog.value.error.split('\n')[0];
    return { type: 'error', message: why.slice(0, 90) || '推进失败，请查看日志' };
  }
  if (最近提示.value) return { type: 最近提示.value.type, message: 最近提示.value.message };
  return null;
});
const 球悬停文案 = computed(() => {
  const s = 球状态.value;
  return s === 'err' ? `烟火 · 报错：${面板提示条.value?.message || '推进失败'}（点开查看）`
    : s === 'running' ? `烟火 · ${updatingMessage.value || '世界推进中…'}`
    : s === 'warn' ? `烟火 · 提醒：${最近提示.value?.message || '请关注面板提示'}`
    : s === 'ok' ? '烟火 · 世界推进完成'
    : s === 'off' ? '烟火 · 已停转（点开设置可重新启用）' : '烟火 · 世界运转';
});

const 根样式 = computed(() => 取根变量(theme.value));
const 子页 = ref<'logs' | 'settings' | null>(null);
const scrollEl = ref<HTMLElement | null>(null);
type 分区键 = 'now' | 'chronicle' | 'factions' | 'world';
const 当前分区 = ref<分区键>('now');

function 跳到(键: 分区键) {
  子页.value = null;
  if (键 === 'chronicle' && 当前分区.value === 'factions') { stageFilter.value = '全部'; scaleFilter.value = '全部'; }
  当前分区.value = 键;
  nextTick(() => {
    const 盒 = scrollEl.value;
    if (!盒) return;
    if (isWide.value && 键 !== 'chronicle') { 盒.scrollTo({ top: 0 }); return; }
    const 段 = 盒.querySelector<HTMLElement>(`[data-sec="${键}"]`);
    if (段) 盒.scrollTo({ top: Math.max(0, 段.offsetTop - (isWide.value ? 10 : 6)), behavior: 'smooth' });
    else if (isWide.value) 盒.scrollTo({ top: 0 });
  });
}
function 同步当前分区() {
  if (子页.value !== null || isWide.value || !scrollEl.value) return;
  const 锚 = scrollEl.value.scrollTop + 28;
  let hit: 分区键 = 'now';
  for (const k of ['now', 'chronicle', 'factions', 'world'] as const) {
    const el = scrollEl.value.querySelector<HTMLElement>(`[data-sec="${k}"]`);
    if (el && el.offsetTop <= 锚) hit = k;
  }
  当前分区.value = hit;
}
function 开子页(p: 'logs' | 'settings') {
  子页.value = 子页.value === p ? null : p;
  if (子页.value === 'logs') 清除球警报();
  else if (子页.value === 'settings') 同步直连状态();
  nextTick(() => scrollEl.value?.scrollTo({ top: 0 }));
}

const 见闻模式 = ref((() => { try { return localStorage.getItem('烟火_见闻模式') === '1'; } catch { return false; } })());
watch(见闻模式, v => { try { localStorage.setItem('烟火_见闻模式', v ? '1' : '0'); } catch { /* ignore */ } });
const world = computed<WorldData>(() => data.value);
const hasWorld = computed(() => 有世界数据(world.value));
const 进行中件数 = computed(() => world.value.事件.length);
const 关注集 = computed(() => new Set(world.value.关注 ?? []));
const 时间显示 = computed(() => {
  const s = String(world.value.世界.时间 || '').trim();
  const m = /^(.*?)[\s·T]*(\d{1,2}:\d{2})$/.exec(s);
  return m && m[1] ? { 大: m[2], 小: m[1].trim() } : { 大: s || '未知', 小: '' };
});
const factionEntries = computed(() => Object.entries(world.value.组织).filter(([, f]) => !见闻模式.value || f?.公开性 !== '保密'));
const regionEntries = computed(() => Object.entries(world.value.地区 ?? {}));
const trendEntries = computed(() => Object.entries(world.value.形势 ?? {}).filter(([, t]) => !见闻模式.value || t?.公开性 !== '保密'));
const seedList = computed(() => world.value.暗线 ?? []);
const occasionList = computed(() => world.value.日程 ?? []);
const metricEntries = computed(() => Object.entries(world.value.指标 ?? {}));
const 主角所在 = computed(() => String(world.value.世界.主角所在 ?? '').trim());
const 本地异象们 = computed(() => {
  if (!主角所在.value) return [];
  return (world.value.事件 ?? [])
    .filter(e => e.公开性 === '保密' && e.阶段 !== '已结束' && Boolean(e.外在征兆?.trim()) && 属于本地(e, 主角所在.value))
    .map(e => String(e.外在征兆 ?? '').trim());
});
const 天时 = computed(() => {
  const t = String(world.value.世界.天时 ?? '').trim();
  if (!t) return 取天时氛围(world.value.世界.时间);
  const 图标: 'sun' | 'moon' | 'wind' = /夜|月|星|昏|宵/.test(t) ? 'moon' : /风|雨|雪|雷|霜|雾|阴|霾/.test(t) ? 'wind' : 'sun';
  return { 图标, 标签: t };
});
const 所在地 = computed(() => {
  const r = 主角所在.value ? world.value.地区?.[主角所在.value] : undefined;
  return r && (r.局势 || r.主事方 || r.外部关系 || r.概况) ? { 名: 主角所在.value, 地区: r } : null;
});
const 近期日程 = computed(() => 取近期日程(world.value, settings.value, 解析日期(world.value.世界.时间)?.天, 主角所在.value));
const 数据变化 = computed(() => 取数据变化(world.value, settings.value, 主角所在.value));
const 分区 = computed<{ 键: 分区键; 名: string; 数: number | null }[]>(() => {
  const evCnt = 见闻模式.value ? 编年史节点们.value.length : world.value.事件.length + (world.value.已结束?.length ?? 0);
  return isWide.value
    ? [{ 键: 'now', 名: '简报', 数: evCnt || null }, { 键: 'factions', 名: '组织', 数: factionEntries.value.length || null }, { 键: 'world', 名: '档案', 数: null }]
    : [{ 键: 'now', 名: '概况', 数: null }, { 键: 'chronicle', 名: '动态', 数: evCnt }, { 键: 'factions', 名: '组织', 数: factionEntries.value.length }, { 键: 'world', 名: '档案', 数: null }];
});
const 简报激活 = computed(() => 当前分区.value === 'now' || 当前分区.value === 'chronicle');

type WorldLayer = 世界条目层;
const layerFields: Record<WorldLayer, ReturnType<typeof 表单定义>> = {
  地区: 表单定义(取层('地区')), 形势: 表单定义(取层('形势')), 暗线: 表单定义(取层('暗线')), 日程: 表单定义(取层('日程')), 指标: 表单定义(取层('指标')),
};
const 会话 = ref<任意编辑会话 | null>(null);
const 条目会话 = computed(() => (会话.value?.目标.种类 === '条目' ? (会话.value as 条目编辑会话) : null));
const editingEvent = computed(() => (会话.value?.目标.种类 === '事件' ? (会话.value as 事件编辑会话) : null));
const 组织会话 = computed(() => (会话.value?.目标.种类 === '组织' ? (会话.value as 组织编辑会话) : null));
const 概述会话 = computed(() => (会话.value?.目标.种类 === '概述' ? (会话.value as 概述编辑会话) : null));
const 取消编辑 = () => { 会话.value = 取消会话(); };

function 提交并提示(s: 任意编辑会话 | null, title?: string) {
  const res = 提交会话(s, data.value, 建世界数据环境());
  if (!res) return;
  if (res.拒绝) { toastWarning(res.拒绝, '烟火'); return; }
  取消编辑();
  toastSuccess(res.说明, title);
}
function 处理移除(res: 变更返回, onOk?: () => void) {
  if (res.拒绝) { toastWarning(res.拒绝, '烟火'); return; }
  onOk?.();
  toastInfo(res.说明, '烟火');
}

const startWorldEdit = (layer: WorldLayer, key: string) => { 会话.value = 打开条目会话(data.value, layer, key); };
const startWorldAdd = (layer: WorldLayer) => { 会话.value = 打开条目会话(data.value, layer, ''); };
const saveWorldEdit = () => 提交并提示(条目会话.value, '烟火');
const removeWorldItem = (layer: WorldLayer, key: string) =>
  处理移除(移除世界条目(data.value, layer, key, 建世界数据环境()), () => {
    if (条目会话.value?.草稿.layer === layer && 条目会话.value.草稿.key === key) 取消编辑();
  });

const stageFilter = ref<'全部' | '未结束' | '已结束'>('全部');
const scaleFilter = ref<'全部' | '一般' | '重大'>('全部');
const chronicleView = ref<'list' | 'timeline'>('list');
const { 规模: 规模选项, 传播: 传播选项, 渠道: 渠道选项, 阶段: 阶段选项, 公开性: 公开性选项 } = 事件枚举;
const 阶段筛选项: readonly (typeof stageFilter.value)[] = ['全部', '未结束', '已结束'];
const 规模筛选项: readonly (typeof scaleFilter.value)[] = ['全部', ...事件枚举.规模];
const chronicleEvents = computed(() => {
  const list = 筛事件(world.value.事件, world.value.已结束 ?? [], stageFilter.value, scaleFilter.value);
  return 见闻模式.value ? list.filter(e => 见闻可见事件(e, 事件可见(e))) : list;
});
const 编年史节点们 = computed(() => {
  const list = 构建编年史(world.value.事件, world.value.已结束 ?? []);
  return 见闻模式.value ? list.filter(n => 见闻可见事件(n.原事件, 事件可见(n.原事件))) : list;
});
const 本轮变动项 = computed<{ 标签: string; 分区: 分区键 }[]>(() => {
  const out: { 标签: string; 分区: 分区键 }[] = [];
  if (diff新增事件.value.size) out.push({ 标签: `新事件 ${diff新增事件.value.size}`, 分区: 'chronicle' });
  if (diff变更事件.value.size) out.push({ 标签: `推进 ${diff变更事件.value.size}`, 分区: 'chronicle' });
  if (diff变更组织.value.size) out.push({ 标签: `组织 ${diff变更组织.value.size}`, 分区: 'factions' });
  if (diff变更地区.value.size) out.push({ 标签: `地区 ${diff变更地区.value.size}`, 分区: 'world' });
  if (diff变更形势.value.size) out.push({ 标签: `形势 ${diff变更形势.value.size}`, 分区: 'world' });
  if (!见闻模式.value && diff变更暗线.value.size) out.push({ 标签: `暗线 ${diff变更暗线.value.size}`, 分区: 'world' });
  if (diff变更日程.value.size) out.push({ 标签: `日程 ${diff变更日程.value.size}`, 分区: 'world' });
  if (diff变更指标.value.size) out.push({ 标签: `指标 ${diff变更指标.value.size}`, 分区: 'world' });
  return out;
});

const selectedFaction = ref('');
watch(factionEntries, entries => { if (!entries.some(([n]) => n === selectedFaction.value)) selectedFaction.value = entries[0]?.[0] ?? ''; }, { immediate: true });
const selectedFactionData = computed(() => factionEntries.value.find(([n]) => n === selectedFaction.value)?.[1] ?? null);
const trendArrow = (t: string) => (t === '上升' ? '↑' : t === '下降' ? '↓' : '→');
const fmtTimestamp = (ts?: number) => (ts ? new Date(ts).toLocaleString('zh-CN', { hour12: false }) : '');

function 同步当前世界书(on: boolean, tag: string) {
  if (最近读取失败()) return;
  let cid: string | null = null, fail = false;
  try { cid = useHost().chat.currentChatId?.() ?? null; } catch { fail = true; }
  const 仍属当前 = () => { if (fail) return false; try { return (useHost().chat.currentChatId?.() ?? null) === cid; } catch { return false; } };
  syncWorldbookEntry(stateStore.data, on, settings.value, 仍属当前).catch(e => console.error(`[烟火] ${tag}失败:`, e));
}
watch(
  () => [settings.value.启用运转, settings.value.运转.注入世界书条目, settings.value.运转.拆分绿灯条目, settings.value.运转.世界书写入目标, settings.value.运转.注入保密事件, settings.value.运转.世界形势, settings.value.运转.世界日程, settings.value.运转.世界指标, settings.value.运转.世界密度, settings.value.运转.传播时滞],
  ([on, inj]) => { 同步当前世界书(!!(on && inj), '切换注入开关后同步世界书条目'); },
);

const 拆邻近地区 = (t?: string) => String(t ?? '').split(/[、,，；;\r\n]+/).map(s => s.trim()).filter(Boolean);
function 跳转地区(目标名: string) {
  子页.value = null;
  当前分区.value = 'world';
  nextTick(() => {
    const 盒 = scrollEl.value;
    const 卡 = 盒?.querySelector<HTMLElement>(`[data-region="${CSS.escape(目标名)}"]`);
    if (盒 && 卡) {
      const 折 = 卡.closest('details');
      if (折) 折.open = true;
      nextTick(() => 盒.scrollTo({ top: Math.max(0, 卡.offsetTop - 10), behavior: 'smooth' }));
    } else toastInfo(`未找到地区「${目标名}」的档案`, '烟火');
  });
}
function 跳转组织(名称: string) {
  if (!名称 || !(名称 in world.value.组织)) return;
  if (见闻模式.value && world.value.组织[名称]?.公开性 === '保密') return;
  selectedFaction.value = 名称;
  跳到('factions');
}
function 跳转形势(名称: string) {
  if (!名称 || !(名称 in (world.value.形势 ?? {}))) return;
  if (见闻模式.value && world.value.形势?.[名称]?.公开性 === '保密') return;
  跳到('world');
}
async function 打听事件(event: WorldEvent) {
  const prompt = 构建打听文案(event);
  if (useHost().chat.insertInput?.(prompt)) {
    toastSuccess(`已将「${event.标题}」打听引子填入输入框`);
    return;
  }
  await copyText(prompt, `已复制「${event.标题}」打听引子`);
}

const 显示模板导入 = ref(false);
const 模板导入草稿 = ref('');
async function 导出模板到剪贴板() {
  if (!hasWorld.value) { toastWarning('当前尚无世界档案可导出', '烟火'); return; }
  const text = 导出初始世界模板(world.value);
  if (!(await copyText(text, '已复制初始世界模板 JSON 到剪贴板', true))) {
    模板导入草稿.value = text; 显示模板导入.value = true; toastInfo('已将模板填入下方文本框，请手动全选复制', '烟火');
  }
}
function 确认导入模板() {
  const res = 导入初始世界模板(模板导入草稿.value, 建世界数据环境(), world.value);
  if (res.拒绝) { toastWarning(res.拒绝, '烟火'); return; }
  显示模板导入.value = false; 模板导入草稿.value = ''; toastSuccess(res.说明, '烟火');
}

const 传讯速度说明: Record<传讯速度, string> = {
  未选: '未选——远方消息不按时差过滤',
  古代: '古代——传遍全域约 7 日、邻近地区约 4 日',
  近代: '近代——传遍全域约 2 日、邻近地区约 1 日',
  现代: '现代——传得到就立刻知道（本地小事仍传不出当地）',
};
const 当前传讯速度 = computed<传讯速度>(() => world.value.传讯速度 ?? '未选');
const 节奏行 = computed(() => {
  if (!world.value.世界.时间) return '';
  const { 上次重大事件时间, 上次新增时间 } = 取节奏(world.value);
  return `上次重大事件 ${上次重大事件时间 || '—'} · 上次新增 ${上次新增时间 || '—'}`;
});
function 改传讯速度(event: Event) {
  const 值 = (event.target as HTMLSelectElement).value as 传讯速度;
  if (!设传讯速度(值)) { toastError('传讯速度未能保存（聊天尚未就绪？）', '烟火'); return; }
  stateStore.reload();
  同步当前世界书(settings.value.启用运转 && settings.value.运转.注入世界书条目, '改传讯速度后同步世界书条目');
  toastSuccess(`本聊天的传讯速度：${值}`);
}

const openEdit = () => { 会话.value = 打开概述会话(data.value); };
const saveEdit = () => 提交并提示(概述会话.value);
const pendingDeleteKey = ref<string | null>(null);
let deleteConfirmTimer: ReturnType<typeof setTimeout> | null = null;
function 确认后删除(key: string, action: () => void) {
  if (pendingDeleteKey.value !== key) {
    pendingDeleteKey.value = key;
    if (deleteConfirmTimer) clearTimeout(deleteConfirmTimer);
    deleteConfirmTimer = setTimeout(() => { pendingDeleteKey.value = null; deleteConfirmTimer = null; }, 3000);
    return;
  }
  pendingDeleteKey.value = null;
  if (deleteConfirmTimer) { clearTimeout(deleteConfirmTimer); deleteConfirmTimer = null; }
  action();
}
const removeEvent = (event: WorldEvent) => 确认后删除(`ev:${event.id || event.标题}`, () => 处理移除(移除事件(data.value, event.id, 建世界数据环境())));
const removeFaction = (name: string) => 确认后删除(`fac:${name}`, () => 处理移除(移除组织(data.value, name, 建世界数据环境())));
const requestRemoveWorldItem = (layer: WorldLayer, key: string) => 确认后删除(`world:${layer}:${key}`, () => removeWorldItem(layer, key));
const 同一条事件 = (s: 任意编辑会话 | null, c: WorldEvent) => {
  const o = s?.目标.种类 === '事件' ? (s.基准 as WorldEvent | null) : null;
  return !!o && (o.id && c.id ? o.id === c.id : o.标题 === c.标题);
};
const addingEvent = computed(() => (editingEvent.value && !editingEvent.value.基准 ? editingEvent.value : null));
const startAddEvent = () => { 会话.value = 打开新事件会话(world.value.世界.时间 || ''); };
const startEditEvent = (event: WorldEvent) => { 会话.value = 打开事件会话(event); };
const saveEventEdit = () => 提交并提示(editingEvent.value);
function quickToggleEventSecret(event: WorldEvent) {
  const nextSecret = event.公开性 === '保密' ? '公开' : '保密';
  const res = 保存事件(data.value, { ...klona(event), 公开性: nextSecret }, 建世界数据环境(), klona(event));
  if (res.拒绝) { toastWarning(res.拒绝, '烟火'); return; }
  toastSuccess(`已将「${event.标题}」设为${nextSecret}`);
}
function quickFinishEvent(event: WorldEvent) {
  if (event.阶段 === '已结束') return;
  const res = 保存事件(data.value, { ...klona(event), 阶段: '已结束' }, 建世界数据环境(), klona(event));
  if (res.拒绝) { toastWarning(res.拒绝, '烟火'); return; }
  toastSuccess(`已将「${event.标题}」标记为已结束`);
}

function toggleFollowEvent(event: WorldEvent) {
  const res = 切换关注事件(data.value, event.id || event.标题, 建世界数据环境());
  if (res.拒绝) { toastWarning(res.拒绝, '烟火'); return; }
  toastSuccess(res.说明);
}
const factionRelatedEvents = computed(() => {
  const list = 取组织关联事件(world.value.事件, world.value.已结束 ?? [], selectedFaction.value, 8);
  return 见闻模式.value ? list.filter(e => 见闻可见事件(e, 事件可见(e))) : list;
});
const 组织表单字段 = [
  { key: '目标', label: '目标', rows: 2 },
  { key: '动向', label: '动向', rows: 2 },
  { key: '现状', label: '现状（可选，如 活跃/蛰伏/内耗）', ph: '活跃 / 蛰伏 / 扩张中' },
  { key: '实力', label: '实力（可选，体量/资源/武装）', ph: '人员、资金、武装或渠道体量' },
  { key: '背景', label: '背景（来龙去脉滚动总结）', rows: 3 },
  { key: '所在地区', label: '所在地区（可选，总部或主要据点）', ph: '所属地区名' },
  { key: '覆盖范围', label: '覆盖范围（地盘与影响）', ph: '地区、行业或渠道' },
  { key: '外部关系', label: '外部关系', rows: 2, ph: '与其他组织的关系' },
  { key: '负责人', label: '负责人（无具名人物留空）', ph: '如 家主·林远山' },
  { key: '别名', label: '绿灯关键词/别名（2~5个常用简称、俗称或据点词，顿号分隔）', ph: '如 音乐社、二号排练室、艺术中心（宁宽勿漏）' },
] as const;

type NewFactionDraft = Record<(typeof 组织表单字段)[number]['key'], string> & { 名称: string; 公开性: '公开' | '保密' };
const newFactionDraft = ref<NewFactionDraft | null>(null);
const startEditFaction = () => { const s = 打开组织会话(data.value, selectedFaction.value); if (s) { newFactionDraft.value = null; 会话.value = s; } };
const startAddFaction = () => { 取消编辑(); newFactionDraft.value = { 名称: '', 目标: '', 动向: '', 现状: '', 实力: '', 背景: '', 所在地区: '', 覆盖范围: '', 外部关系: '', 负责人: '', 别名: '', 公开性: '公开' }; };
function saveNewFaction() {
  if (!newFactionDraft.value) return;
  const { 名称, ...draft } = newFactionDraft.value;
  const res = 添加组织(data.value, 名称, draft, 建世界数据环境());
  if (res.拒绝) { toastWarning(res.拒绝, '烟火'); return; }
  newFactionDraft.value = null;
  if (名称.trim()) selectedFaction.value = 名称.trim();
  toastSuccess(res.说明);
}
const saveFactionEdit = () => 提交并提示(组织会话.value);
watch(selectedFaction, () => { if (会话.value?.目标.种类 === '组织') 取消编辑(); });

const mergingFactions = ref(false);
const mergePlan = ref<{ 说明: string; 项: Array<组织整合项 & { 选中: boolean }> } | null>(null);
const selectedMergeItems = computed(() => (mergePlan.value?.项 ?? []).filter(i => i.选中));
const freedMergeSlots = computed(() => selectedMergeItems.value.reduce((n, i) => n + Math.max(0, i.来源.length - 1), 0));
async function onPlanFactionMerge() {
  if (mergingFactions.value) return;
  if (!settings.value.接口.地址?.trim() || !settings.value.接口.模型?.trim()) {
    toastWarning('请先在设置里配置接口地址与模型', '烟火');
    return;
  }
  if (Object.keys(data.value.组织 ?? {}).length < 2) {
    toastInfo('当前组织不足 2 个，无需整合');
    return;
  }
  mergingFactions.value = true;
  try {
    const plan = await 生成组织整合方案(klona(data.value));
    if (plan.方案.length === 0) {
      mergePlan.value = null;
      toastInfo(plan.说明 || '当前组织划分清晰，无需整合');
      return;
    }
    取消编辑();
    newFactionDraft.value = null;
    mergePlan.value = { 说明: plan.说明, 项: plan.方案.map(x => ({ ...x, 选中: true })) };
  } catch (e) {
    toastError(e instanceof Error ? e.message : String(e), '烟火·组织整合分析失败');
  } finally {
    mergingFactions.value = false;
  }
}
function confirmFactionMerge() {
  const picked = selectedMergeItems.value;
  if (!picked.length) { toastWarning('请至少勾选一组要整合的组织', '烟火'); return; }
  const res = 应用组织整合(data.value, picked, 建世界数据环境());
  if (res.拒绝) { toastWarning(res.拒绝, '烟火'); return; }
  const firstTarget = picked[0]?.目标名;
  mergePlan.value = null;
  if (firstTarget && !(selectedFaction.value in res.数据.组织)) selectedFaction.value = firstTarget;
  toastSuccess(res.说明);
}

const tickNow = async () => { await updateWorld(true); };
const loadingGreenPicker = ref(false);
const greenPicker = ref<{ 已激活: string[]; 项: Array<未激活绿灯候选 & { 选中: boolean }> } | null>(null);
const selectedGreens = computed(() => (greenPicker.value?.项 ?? []).filter(i => i.选中));
const selectedGreenChars = computed(() => selectedGreens.value.reduce((n, i) => n + i.字数, 0));
async function openGreenPicker() {
  if (loadingGreenPicker.value || updatingActive.value) return;
  loadingGreenPicker.value = true;
  try {
    const { 候选, 已激活设定 } = await 预览首次建档绿灯候选();
    if (!候选.length) { toastInfo('当前世界书没有额外的未激活绿灯条目，可直接初始化'); return; }
    greenPicker.value = { 已激活: 已激活设定, 项: 候选.map(item => ({ ...item, 选中: false })) };
  } catch (e) {
    toastError(e instanceof Error ? e.message : String(e), '烟火·读取世界书绿灯失败');
  } finally { loadingGreenPicker.value = false; }
}
const setAllGreens = (v: boolean) => { greenPicker.value?.项.forEach(i => { i.选中 = v; }); };
async function confirmGreenInit() {
  if (!greenPicker.value) return;
  const picked = selectedGreens.value.map(({ 书名, entry }) => ({ 书名, entry }));
  greenPicker.value = null;
  await updateWorld(true, { 指定补扫绿灯: picked });
}
const confirmUndo = ref(false);
let undoTimer: ReturnType<typeof setTimeout> | null = null;
function undoLastRound() {
  const floor = world.value.锚点楼层;
  if (floor < 0) { toastWarning('当前没有可撤销的推进快照', '烟火'); return; }
  if (!confirmUndo.value) {
    confirmUndo.value = true;
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { confirmUndo.value = false; undoTimer = null; }, 3000);
    return;
  }
  confirmUndo.value = false;
  if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
  try {
    const prev = 撤销快照并重读(floor);
    stateStore.data = prev;
    useDiffStore().clear();
    同步当前世界书(settings.value.启用运转 && settings.value.运转.注入世界书条目, '撤销上轮后同步世界书条目');
    toastSuccess(`已撤销楼层 #${floor} 快照，回到${prev.锚点楼层 >= 0 ? `楼层 #${prev.锚点楼层}` : '空状态'}`);
  } catch (e) {
    toastWarning(`撤销上轮失败：${e instanceof Error ? e.message : String(e)}`, '烟火');
  }
}
const confirmClear = ref(false);
let confirmTimer: ReturnType<typeof setTimeout> | null = null;
function clearWorld() {
  if (!confirmClear.value) {
    confirmClear.value = true;
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => { confirmClear.value = false; }, 3000);
    return;
  }
  confirmClear.value = false;
  try {
    const res = 清空世界(建世界数据环境());
    if (res.拒绝) toastWarning(res.拒绝, '烟火');
    else toastSuccess(res.说明);
  } catch (e) {
    toastWarning(`清空世界失败：${e instanceof Error ? e.message : String(e)}`, '烟火');
  }
}

const showKey = ref(false);
const fetchingModels = ref(false);
const modelInputEl = ref<HTMLInputElement | null>(null);
const modelMenuOpen = ref(false);
const modelQueryDirty = ref(false);
const filteredModels = computed(() => {
  const list = settings.value.接口.模型列表 ?? [];
  if (!modelQueryDirty.value) return list;
  const q = String(settings.value.接口.模型 ?? '').trim().toLowerCase();
  if (!q) return list;
  return list.filter(m => m.toLowerCase().includes(q));
});
const openModelMenu = () => {
  if ((settings.value.接口.模型列表?.length ?? 0) > 0) {
    modelQueryDirty.value = false;
    modelMenuOpen.value = true;
  }
};
const toggleModelMenu = () => {
  if (modelMenuOpen.value) { modelMenuOpen.value = false; modelQueryDirty.value = false; }
  else { openModelMenu(); modelInputEl.value?.focus(); }
};
const onModelInput = () => {
  modelQueryDirty.value = true;
  if ((settings.value.接口.模型列表?.length ?? 0) > 0) modelMenuOpen.value = true;
};
const onModelBlur = () => { modelMenuOpen.value = false; modelQueryDirty.value = false; };
const pickModel = (model: string) => { settings.value.接口.模型 = model; modelMenuOpen.value = false; modelQueryDirty.value = false; };
const testing = ref(false);
const testResult = ref<测试连接结果 | null>(null);
const testingDecision = ref(false);
const 决策密钥数 = computed(() => 解析决策密钥池(settings.value.决策?.密钥).length);
const directDegraded = ref(直连是否已降级());
const 同步直连状态 = () => { directDegraded.value = 直连是否已降级(); };
const onDirectToggle = () => { 重置直连降级(); 同步直连状态(); };
watch(() => settings.value.接口.地址, onDirectToggle);

async function onFetchModels() {
  fetchingModels.value = true;
  try {
    const list = await fetchModelList(klona(settings.value.接口));
    settings.value.接口.模型列表 = list;
    toastSuccess(`获取到 ${list.length} 个模型`);
    if (list.length > 0) { modelQueryDirty.value = false; modelMenuOpen.value = true; nextTick(() => modelInputEl.value?.focus()); }
  }
  catch (e) { toastError(e instanceof Error ? e.message : String(e), '烟火·获取模型失败'); }
  finally { 同步直连状态(); fetchingModels.value = false; }
}
async function onTestConnection() {
  testing.value = true; testResult.value = null;
  try {
    const res = await 测试连接(klona(settings.value.接口));
    testResult.value = res;
    if (res.可用) toastSuccess(res.提示); else toastError(res.提示, '烟火·测试失败');
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    testResult.value = { 可用: false, 提示: msg, 耗时毫秒: 0, 探测: [msg] };
    toastError(msg, '烟火·测试失败');
  } finally { 同步直连状态(); testing.value = false; }
}
async function onTestDecisionConnection() {
  if (!String(settings.value.决策?.地址 ?? '').trim() || !String(settings.value.决策?.模型 ?? '').trim()) {
    toastWarning('请先填写决策接口地址与模型名', '烟火');
    return;
  }
  testingDecision.value = true;
  try {
    const res = await 测试决策接口(settings.value);
    if (res.总数 === 0) {
      toastWarning(res.明细[0]?.错误 || '未配置有效决策密钥', '烟火');
      return;
    }
    if (res.可用数 === res.总数) {
      toastSuccess(`决策模型连接正常：${res.可用数}/${res.总数} 可用，平均耗时 ${res.平均耗时ms}ms`);
    } else if (res.可用数 > 0) {
      const 失败摘要 = res.明细.filter(m => !m.ok).map(m => `${m.掩码}:${m.错误 || '失败'}`).join('；');
      toastWarning(`决策模型部分可用：${res.可用数}/${res.总数} 可用（${失败摘要}）`, '烟火');
    } else {
      const 失败摘要 = res.明细.map(m => `${m.掩码}:${m.错误 || '失败'}`).join('；');
      toastError(`决策模型连接失败：${失败摘要}`, '烟火·决策测试失败');
    }
  } catch (e) {
    toastError(e instanceof Error ? e.message : String(e), '烟火·决策测试失败');
  } finally { testingDecision.value = false; }
}

const presetName = ref('');
const selectedPreset = ref('');
const presetNames = computed(() => Object.keys(settings.value.接口预设 ?? {}));
function 操预设(op: 'save' | 'load' | 'del') {
  const name = (op === 'save' ? presetName.value : selectedPreset.value).trim();
  const presets = settings.value.接口预设;
  if (op === 'save') {
    if (!name) { toastWarning('请填写预设名'); return; }
    (settings.value.接口预设 ??= {})[name] = klona(settings.value.接口);
    presetName.value = ''; selectedPreset.value = name; toastSuccess(`已保存接口配置预设「${name}」`);
    return;
  }
  if (!name || !presets?.[name]) { toastWarning(op === 'load' ? '请选择要加载的预设' : '请选择要删除的预设'); return; }
  if (op === 'load') { settings.value.接口 = klona(presets[name]); onDirectToggle(); toastSuccess(`已加载接口配置预设「${name}」`); }
  else { delete presets[name]; selectedPreset.value = ''; toastSuccess(`已删除接口配置预设「${name}」`); }
}

const worldbookExcludeText = use名单草稿(
  () => settings.value.运转.世界书排除,
  v => { settings.value.运转.世界书排除 = v; },
);
const tagListText = use名单草稿(
  () => settings.value.标签.列表,
  v => { settings.value.标签.列表 = v; },
  规范标签名单,
);
const tagRegexErrors = computed(() => 校验标签规则(settings.value.标签?.列表));

const joinRecord = () => 构建推进记录(debugLog.value, fmtTimestamp);
const buildErrorReport = () => 构建报错报告(debugLog.value, getSettings().接口.模型 || '(未选)', 版本标签(), fmtTimestamp);
async function copyText(text: string, tip = '已复制到剪贴板', silentFail = false): Promise<boolean> {
  const cb = parentWin.value?.navigator.clipboard ?? navigator.clipboard;
  if (cb?.writeText) { try { await cb.writeText(text); toastSuccess(tip); return true; } catch { /* fallback */ } }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) { toastSuccess(tip); return true; }
  } catch { /* ignore */ }
  if (!silentFail) toastError('复制失败, 请手动选择文本复制', '烟火');
  return false;
}

const injectionPreview = ref<string | null>(null);
const 本轮摘要 = computed(() => (hasWorld.value ? 构建公开摘要(world.value, settings.value) : null));
const 在途事件们 = computed(() => 本轮摘要.value?.在途 ?? []);
const 事件可见 = (event: WorldEvent) => (本轮摘要.value
  ? 计算事件可见态(event, 本轮摘要.value, {
      注入开启: Boolean(settings.value.启用运转 && settings.value.运转.注入世界书条目),
      拆分绿灯: settings.value.运转.拆分绿灯条目 !== false,
      注入保密: Boolean(settings.value.运转.注入保密事件),
    })
  : null);
const showInjection = () => { injectionPreview.value = buildInjectionPrompt(world.value, getSettings()); };
const collapsed = ref<Record<string, boolean>>({});
const toggleCollapse = (k: string) => { collapsed.value[k] = !collapsed.value[k]; };
const trailOpen = ref<Record<string, boolean>>({});
const toggleTrail = (k: string) => { trailOpen.value[k] = !trailOpen.value[k]; };
const 日志折叠段 = [{ k: 'request', t: '发送给世界引擎的内容' }, { k: 'response', t: '世界引擎输出' }] as const;
const 组织基础列 = [['目标', '目标'], ['现状', '现状'], ['实力', '实力'], ['负责人', '负责人'], ['所在地区', '所在地区'], ['覆盖范围', '覆盖范围'], ['外部关系', '外部关系']] as const;
const 所在地字段 = [['局势', '局势'], ['主事方', '主事方'], ['外部关系', '外部关系'], ['概况', '概况']] as const;
const 世界档案段 = computed(() => [
  { key: '形势' as WorldLayer, show: true, count: trendEntries.value.length },
  { key: '地区' as WorldLayer, show: true, count: regionEntries.value.length },
  { key: '暗线' as WorldLayer, show: !见闻模式.value, count: seedList.value.length },
  { key: '日程' as WorldLayer, show: settings.value.运转.世界日程, count: occasionList.value.length },
  { key: '指标' as WorldLayer, show: settings.value.运转.世界指标, count: metricEntries.value.length },
].filter(s => s.show));
</script>

<template>
<div ref="rootEl" class="yh-root" :data-theme="theme" :style="根样式">
<button v-show="!(isNarrow && panelOpen)" class="yh-orb" :class="{ 'is-dragging': isDragging, 'is-updating': updatingActive, 'is-open': panelOpen }" :data-state="球状态" :style="orbStyle" :title="球悬停文案" :aria-label="球悬停文案" @pointerdown="onOrbPointerDown" @click="onOrbClick">
<svg class="yh-orb-mark" viewBox="0 0 24 24" aria-hidden="true"><path class="yh-flame" d="M12 2.8c.6 3 3.9 4.9 4.9 8.4 1 3.7-1.5 8-4.9 8s-5.9-2.8-5.4-6.3c.3-2 1.6-3.2 2.4-4.6.3 1.3.9 2.1 1.8 2.5-.5-3 .1-5.6 1.2-8Z" /></svg>
<span v-if="进行中件数 > 0 && !updatingActive" class="yh-orb-count" :title="`有 ${进行中件数} 条进行中的世界事件`" aria-label="有进行中的世界事件"></span>
<span v-if="球状态 === 'err' || 球状态 === 'warn'" class="yh-orb-alert" aria-hidden="true"></span>
</button>

<section v-if="panelOpen" ref="panelRef" class="yh-panel" :class="{ 'is-dragging': isPanelDragging, 'is-updating': updatingActive, 'is-wide': isWide, 'is-narrow': isNarrow, 'is-closing': 收起中 }" :style="panelStyleRef" role="dialog" aria-label="烟火 · 世界运转">
<header ref="headerEl" class="yh-header" @pointerdown="onPanelPointerDown">
<div class="yh-bar">
<span class="yh-brand"><svg class="yh-brand-mark" viewBox="0 0 24 24" aria-hidden="true"><path class="yh-flame" d="M12 2.8c.6 3 3.9 4.9 4.9 8.4 1 3.7-1.5 8-4.9 8s-5.9-2.8-5.4-6.3c.3-2 1.6-3.2 2.4-4.6.3 1.3.9 2.1 1.8 2.5-.5-3 .1-5.6 1.2-8Z" /></svg><span class="yh-brand-name">烟火</span></span>
<span v-if="updatingActive" class="yh-status is-running"><i class="yh-status-dot" aria-hidden="true"></i>{{ updatingMessage || '正在推进' }}</span>
<span v-else class="yh-status" :class="{ 'is-on': settings.启用运转 && settings.运转.自动更新 }"><i class="yh-status-dot" aria-hidden="true"></i>{{ !settings.启用运转 ? '已停转' : settings.运转.自动更新 ? '自动运转' : '手动' }}</span>
<button v-if="updatingActive" class="yh-btn yh-btn-sm yh-interrupt" title="中断本次推进, 不会写入任何数据" @click="updatingStore.cancel()">中断</button>
<span class="yh-spacer"></span>
<button class="yh-icon-btn" :class="{ 'is-on': 见闻模式 }" :title="见闻模式 ? '当前：见闻模式（防剧透，隐藏保密/暗线/在途）· 点此切回上帝视角' : '当前：上帝视角 · 点此切为见闻模式（防剧透）'" @click="见闻模式 = !见闻模式"><PhEyeSlash v-if="见闻模式" :size="16" weight="regular" /><PhEye v-else :size="16" weight="regular" /></button>
<button class="yh-icon-btn" :class="{ 'is-on': 子页 === 'logs' }" title="日志" @click="开子页('logs')"><PhScroll :size="16" weight="regular" /></button>
<button class="yh-icon-btn" :class="{ 'is-on': 子页 === 'settings' }" title="设置" @click="开子页('settings')"><PhGear :size="16" weight="regular" /></button>
<button v-if="!isNarrow" class="yh-icon-btn" :class="{ 'is-on': isWide }" :title="isWide ? '切换紧凑面板' : '切换大面板'" :aria-label="isWide ? '切换紧凑面板' : '切换大面板'" @click="切换大面板"><PhArrowsInSimple v-if="isWide" :size="16" weight="regular" /><PhArrowsOutSimple v-else :size="16" weight="regular" /></button>
<button class="yh-icon-btn" :title="theme === 'dark' ? '切换白天' : '切换夜晚'" @click="theme = theme === 'dark' ? 'light' : 'dark'"><PhSun v-if="theme === 'dark'" :size="16" weight="regular" /><PhMoonStars v-else :size="16" weight="regular" /></button>
<button class="yh-icon-btn" title="收起" @click="closePanel"><PhX :size="16" weight="regular" /></button>
</div>
<div class="yh-hero">
<div class="yh-hero-time">
<div class="yh-time-row">
<strong class="yh-time-value" :class="{ 'is-long': 时间显示.大.length > 7 }">{{ 时间显示.大 }}</strong>
<span v-if="天时" class="yh-ambient" :title="`当前时令：${天时.标签}`"><PhSun v-if="天时.图标 === 'sun'" :size="12" weight="regular" /><PhMoonStars v-else-if="天时.图标 === 'moon'" :size="12" weight="regular" /><PhWind v-else :size="12" weight="regular" />{{ 天时.标签 }}</span>
</div>
<span v-if="时间显示.小" class="yh-time-sub">{{ 时间显示.小 }}</span>
</div>
<p v-if="world.世界.主角所在" class="yh-where"><PhMapPin :size="13" weight="bold" />主角所在 · {{ world.世界.主角所在 }}</p>
</div>
<div class="yh-progress" aria-hidden="true"><i></i></div>
</header>

<div v-if="面板提示条" class="yh-alert-bar" :class="`is-${面板提示条.type}`" role="alert">
<span class="yh-alert-bar-text">{{ 面板提示条.message }}</span>
<span v-if="面板提示条.type === 'error' || 面板提示条.type === 'warning'" class="yh-alert-bar-ops"><button v-if="面板提示条.type === 'error'" type="button" class="yh-btn yh-btn-sm" @click="看日志并清提示">看日志</button><button type="button" class="yh-btn yh-btn-sm" @click="清除球警报">知道了</button></span>
</div>

<nav class="yh-jump">
<button v-if="子页" class="yh-jump-back" @click="子页 = null"><PhCaretLeft :size="13" weight="bold" />{{ 子页 === 'logs' ? '日志' : '设置' }}</button>
<template v-else><button v-for="分 in 分区" :key="分.键" class="yh-jump-item" :class="{ 'is-active': isWide && 分.键 === 'now' ? 简报激活 : 当前分区 === 分.键 }" @click="跳到(分.键)">{{ 分.名 }}<span v-if="分.数" class="yh-jump-n">{{ 分.数 }}</span></button></template>
</nav>

<div ref="scrollEl" class="yh-body" @scroll.passive="同步当前分区">
<div v-if="子页 === 'logs'" class="yh-page yh-page-logs">
<div class="yh-log-left">
<div v-if="debugLog" class="yh-log-record">
<p class="yh-log-meta">{{ fmtTimestamp(debugLog.time) }} · {{ debugLog.model || '(未选模型)' }} · 楼层 {{ debugLog.replyIds.length > 0 ? debugLog.replyIds.map(id => `#${id}`).join(', ') : '—' }}<template v-if="debugLog.request"> · 请求 {{ debugLog.request.length }} 字</template><template v-if="debugLog.版本"> · {{ debugLog.版本 }}</template></p>
<p v-if="debugLog.summary" class="yh-log-summary">{{ debugLog.summary }}</p>
<p v-for="(条, i) in debugLog.备注 || []" :key="i" class="yh-log-meta">· {{ 条 }}</p>
<div v-if="debugLog.addedEvents.length || debugLog.updatedEvents.length || debugLog.removedEvents.length" class="yh-log-diff">
<span v-if="debugLog.addedEvents.length" class="yh-badge yh-badge-add">新增 {{ debugLog.addedEvents.join('、') }}</span>
<span v-if="debugLog.updatedEvents.length" class="yh-badge yh-badge-upd">推进 {{ debugLog.updatedEvents.join('、') }}</span>
<span v-if="debugLog.removedEvents.length" class="yh-badge yh-badge-done">了结 {{ debugLog.removedEvents.join('、') }}</span>
</div>
<div v-for="s in 日志折叠段" :key="s.k" class="yh-log-section"><button class="yh-collapse" @click="toggleCollapse(s.k)"><PhCaretDown :size="12" :class="{ 'is-flipped': collapsed[s.k] }" />{{ s.t }}</button><pre v-if="!collapsed[s.k]" class="yh-pre">{{ debugLog[s.k] || '（空）' }}</pre></div>
<div v-if="debugLog.error" class="yh-log-section"><button class="yh-collapse" @click="toggleCollapse('error')"><PhCaretDown :size="12" :class="{ 'is-flipped': collapsed.error }" />报错</button><pre v-if="!collapsed.error" class="yh-pre yh-pre-error">{{ debugLog.error }}</pre></div>
<div v-if="debugLog.尝试 && debugLog.尝试.length > 1" class="yh-log-section">
<button class="yh-collapse" @click="toggleCollapse('尝试')"><PhCaretDown :size="12" :class="{ 'is-flipped': collapsed['尝试'] }" />每次尝试（{{ debugLog.尝试.length }} 次，失败 {{ debugLog.尝试.filter(项 => 项.错误).length }} 次）</button>
<div v-if="!collapsed['尝试']"><div v-for="项 in debugLog.尝试" :key="项.次" class="yh-log-attempt"><p class="yh-log-meta">第 {{ 项.次 }} 次 · {{ 项.错误 ? '失败：' + 项.错误 : '通过' }}</p><pre class="yh-pre" :class="{ 'yh-pre-error': !!项.错误 }">{{ 项.原文 || '（这次没拿到输出）' }}</pre></div></div>
</div>
<div class="yh-log-actions">
<button class="yh-btn" @click="copyText(joinRecord(), '已复制推进记录')"><PhCopySimple :size="13" weight="regular" />复制推进记录</button>
<button class="yh-btn" @click="copyText(buildErrorReport(), '已复制报错报告，可直接发给助手排查')"><PhCopySimple :size="13" weight="regular" />复制报错发给助手</button>
</div>
</div>
<div v-else class="yh-empty"><PhScroll :size="26" weight="light" /><p>还没有推进记录</p></div>
</div>
<div class="yh-log-right">
<div class="yh-log-right-head"><h3 class="yh-col-title">注入给主AI的内容</h3><div class="yh-log-right-actions"><button class="yh-btn yh-btn-sm" @click="showInjection">生成预览</button><button v-if="injectionPreview" class="yh-btn yh-btn-sm" @click="copyText(injectionPreview)"><PhCopySimple :size="11" weight="regular" /></button></div></div>
<pre v-if="injectionPreview" class="yh-pre yh-pre-short">{{ injectionPreview }}</pre>
<p v-else class="yh-mini-empty">点「生成预览」查看当前世界动向会注入给主AI的文本</p>
<h3 class="yh-col-title">控制台输出</h3>
<div class="yh-console"><p v-for="(line, index) in consoleLinesReversed" :key="`${line.time}-${index}`" class="yh-console-line" :class="`is-${line.type}`"><span class="yh-console-time">{{ new Date(line.time).toLocaleTimeString('zh-CN', { hour12: false }) }}</span>{{ line.text }}</p><p v-if="consoleLines.length === 0" class="yh-mini-empty">（无输出）</p></div>
<button class="yh-btn yh-btn-sm" @click="consoleStore.clear()">清空控制台</button>
</div>
</div>

<div v-else-if="子页 === 'settings'" class="yh-page yh-page-settings">
<div class="yh-set-stack">
<div class="yh-set-col">
<h3 class="yh-col-title">接口配置</h3>
<div class="yh-preset-row"><select v-model="selectedPreset" class="yh-input yh-select"><option value="">选择预设…</option><option v-for="name in presetNames" :key="name" :value="name">{{ name }}</option></select><button class="yh-btn yh-btn-sm" :disabled="!selectedPreset" @click="操预设('load')">加载</button><button class="yh-btn yh-btn-sm yh-btn-danger" :disabled="!selectedPreset" @click="操预设('del')">删除</button></div>
<div class="yh-preset-row"><input v-model="presetName" class="yh-input" placeholder="预设名，如 DeepSeek" @keyup.enter="操预设('save')" /><button class="yh-btn yh-btn-sm" @click="操预设('save')"><PhPlus :size="11" weight="bold" />存为预设</button></div>
<label class="yh-field"><span class="yh-field-label">接口地址（OpenAI 兼容，末尾自动补 /v1，加 # 跳过）</span><input v-model="settings.接口.地址" type="text" class="yh-input" placeholder="https://api.example.com" /></label>
<label class="yh-field"><span class="yh-field-label">API 密钥</span><div class="yh-key-row"><input v-model="settings.接口.密钥" :type="showKey ? 'text' : 'password'" class="yh-input" placeholder="sk-…" /><button class="yh-icon-btn" @click="showKey = !showKey"><PhEye v-if="!showKey" :size="14" weight="regular" /><PhEyeSlash v-else :size="14" weight="regular" /></button></div></label>
<div class="yh-field"><span class="yh-field-label">模型（可手输或拉取后选择）</span><div class="yh-key-row"><div class="yh-combo"><input ref="modelInputEl" v-model="settings.接口.模型" type="text" class="yh-input" :class="{ 'has-toggle': settings.接口.模型列表.length > 0 }" placeholder="输入模型名或点右侧拉取" autocomplete="off" @focus="openModelMenu" @click="openModelMenu" @input="onModelInput" @blur="onModelBlur" /><button v-if="settings.接口.模型列表.length > 0" type="button" class="yh-combo-toggle" :aria-expanded="modelMenuOpen" title="展开全部模型" @mousedown.prevent="toggleModelMenu"><PhCaretDown :size="12" weight="bold" :class="{ 'is-open': modelMenuOpen }" /></button><div v-if="modelMenuOpen && filteredModels.length > 0" class="yh-combo-menu" role="listbox" @mousedown.prevent><button v-for="model in filteredModels" :key="model" type="button" class="yh-combo-opt" :class="{ 'is-selected': model === settings.接口.模型 }" role="option" :aria-selected="model === settings.接口.模型" @mousedown.prevent="pickModel(model)">{{ model }}</button></div></div><button class="yh-btn yh-btn-sm" :disabled="fetchingModels" @click="onFetchModels">{{ fetchingModels ? '获取中…' : '获取模型列表' }}</button></div></div>
<div class="yh-field-pair">
<label class="yh-field"><span class="yh-field-label">温度（越低越稳定）</span><input v-model.number="settings.接口.温度" type="number" min="0" max="2" step="0.1" class="yh-input" /></label>
<label class="yh-field"><span class="yh-field-label">最大输出Token</span><input v-model.number="settings.接口.最大token" type="number" min="1" max="131072" class="yh-input" /></label>
</div>
<div class="yh-toggles">
<label class="yh-toggle"><input v-model="settings.接口.直连" type="checkbox" @change="onDirectToggle" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">直连接口<em>浏览器直接请求，绕开酒馆转发；跨域不通时自动降级转发</em></span></label>
<span v-if="settings.接口.直连 && directDegraded" class="yh-field-hint">当前已自动降级为酒馆转发（重新开关「直连接口」或修改地址可再次尝试直连）</span>
<label class="yh-toggle"><input v-model="settings.接口.流式" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">流式输出<em>长输出更不易被网关掐断</em></span></label>
</div>
<button class="yh-btn" :disabled="testing" @click="onTestConnection"><PhLightning :size="13" weight="fill" />{{ testing ? '测试中…' : '测试连接' }}</button>
<div v-if="testResult" class="yh-test-result" :class="testResult.可用 ? 'is-ok' : 'is-err'"><div class="yh-test-summary">{{ testResult.提示 }}</div><div v-for="(line, idx) in testResult.探测" :key="idx" class="yh-test-line">{{ line }}</div></div>
</div>
</div>
<div class="yh-set-stack">
<div class="yh-set-col">
<h3 class="yh-col-title">基础运转</h3>
<div class="yh-toggles">
<label class="yh-toggle"><input v-model="settings.启用运转" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">启用世界运转<em>关闭后不再调用接口、不再自动推进</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.自动更新" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">自动推进<em>按 AI 回复轮次自动推进一次世界（检测到正文跨日时会自动破频立即推进）</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.同日节流" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">同日无事降频（每 3 轮保底）<em>未跨日、无到期且未提及外地/事件/暗线时，攒够 3 轮再合并推进，不漏正文、省调用</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.注入世界书条目" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">注入世界动向到主AI<em>写入世界书常驻条目「【烟火】世界动向」，切聊天自动重写</em></span></label>
</div>
<div class="yh-field-pair">
<label class="yh-field"><span class="yh-field-label" title="每 N 轮 AI 回复自动推进一次世界（跳过用户消息层），推荐 1~2">更新频率（每 N 轮 AI 回复）</span><input v-model.number="settings.运转.更新频率" type="number" min="1" max="50" class="yh-input" /></label>
<label class="yh-field"><span class="yh-field-label">读取最近回复数</span><input v-model.number="settings.运转.读取最近回复数" type="number" min="1" max="20" class="yh-input" /></label>
</div>
<div class="yh-field-pair">
<label class="yh-field"><span class="yh-field-label">运转密度</span><select v-model="settings.运转.世界密度" class="yh-input yh-select"><option value="稀疏">稀疏——允许长时间没有新事件</option><option value="正常">正常——每轮主动找，找不到才静止</option><option value="密集">密集——每轮尽量都有产出</option></select><span class="yh-field-hint">稀疏=允许长时间没有新事件；正常=每轮主动找，找不到才静止；密集=每轮尽量都有产出。只调配额，不改事件合格线。</span></label>
<label class="yh-field"><span class="yh-field-label">快照保留份数</span><input v-model.number="settings.运转.快照保留份数" type="number" min="1" max="100" class="yh-input" /><span class="yh-field-hint">删楼回退的保险窗口：保留最近 N 份楼层快照（1~100）。每份几KB~30KB，保留过多时聊天文件随之变大</span></label>
</div>
</div>
<details class="yh-set-advanced">
<summary><PhCaretDown class="yh-world-caret" :size="12" weight="bold" />进阶与专家设置（注入细节 · 世界层 · 重试 · 决策模型 · 过滤 · 模板）</summary>
<div class="yh-set-advanced-body">
<div class="yh-set-col">
<h3 class="yh-col-title">注入细节</h3>
<div class="yh-toggles">
<label class="yh-toggle"><input v-model="settings.运转.拆分绿灯条目" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">拆分绿灯档案条目<em>将未进简报的组织与非所在地地区写成关键词触发的绿灯条目（平时 0 token）</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.注入保密事件" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">保密事件<em>默认关闭——关闭时保密底牌只进面板，当地仅透出外在异常表象；开启后标注"主角绝不可能知道"注入</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.传播时滞" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">传播时滞<em>远方的消息按传讯速度晚几日才传到主角所在地；首次建档会自动推断，也可在首页调整</em></span></label>
</div>
<label class="yh-field"><span class="yh-field-label">写入世界书</span><select v-model="settings.运转.世界书写入目标" class="yh-input yh-select"><option value="聊天世界书">聊天世界书（推荐，每场聊天独立一本）</option><option value="角色卡主世界书">角色卡主世界书（单聊共享）</option></select></label>
</div>
<div class="yh-set-col">
<h3 class="yh-col-title">世界层与联动</h3>
<div class="yh-toggles">
<label class="yh-toggle"><input v-model="settings.运转.慢一步" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">慢一步（不分析最新一层）<em>开启后，自动推进只分析到倒数第二层——刚生成、可能被重roll的回复不会影响状态；点「推进」仍分析到最新一层</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.世界形势" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">世界形势<em>大趋势（战云/商路/教派/新政等）；关掉后保留旧档案但不再维护</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.世界日程" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">日程<em>按世界观生成节日、开市、检阅等周期节点</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.世界指标" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">世界指标<em>少量慢变数值（丰歉/物价/能源/民心等，按世界观取名）</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.到期掷骰" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">到期掷骰<em>事件到了下次判定时间，由脚本掷出推进/僵持/受挫，世界引擎按结果写这一步</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.联动彼方" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">联动彼方幕后人物<em>只读彼方人物的身份、目标与暗中打算（不含恋爱/生理/起居），供烟火联动推演暗线、组织动向或保密事件；无数据时自动跳过</em></span></label>
</div>
<label class="yh-field"><span class="yh-field-label">自动推进最短字数</span><input v-model.number="settings.运转.自动推进最短字数" type="number" min="0" max="5000" step="50" class="yh-input" /><span class="yh-field-hint">过滤标签后的最新回复低于该字数时跳过自动推进（防截断空跑，0 = 不限制；短回复卡可调低）</span></label>
</div>
<div class="yh-set-col">
<h3 class="yh-col-title">请求与重试</h3>
<div class="yh-toggles"><label class="yh-toggle"><input v-model="settings.运转.预填充" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">预填充<em>引导模型直接输出 JSON，减少格式失败</em></span></label></div>
<label class="yh-field"><span class="yh-field-label">失败重试次数</span><input v-model.number="settings.运转.重试次数" type="number" min="0" max="10" class="yh-input" /><span class="yh-field-hint">接口报错或输出格式不合格时自动重试的次数（0 = 不重试，默认 2 次）</span></label>
<label class="yh-field"><span class="yh-field-label">提示条模式</span><select v-model="settings.运转.提示条模式" class="yh-input"><option v-for="档 in 提示条模式列表" :key="档" :value="档">{{ 档 }}</option></select><span class="yh-field-hint">全量=显示全部提示条与推进弹条；精简=仅报错弹出提示条，其余状态改在悬浮球显示；无=不弹任何提示条，含报错在内全部在悬浮球显示</span></label>
<label class="yh-field"><span class="yh-field-label">自定义提示词 / 补充规则（可选）</span><textarea v-model="settings.运转.自定义提示词" class="yh-input yh-textarea" rows="3" placeholder="留空则使用默认规则；可补充本世界观的特殊法则、禁忌或推进偏好"></textarea></label>
</div>
<div class="yh-set-col">
<h3 class="yh-col-title">决策模型（可选 · Gemini Decisions）</h3>
<div class="yh-toggles">
<label class="yh-toggle"><input v-model="settings.决策.启用" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">启用决策模型<em>可选语义增强层：前置信号/暗线触发/工作集补充与后置语义去重/质检拆维；失败静默降级不阻断推进</em></span></label>
</div>
<template v-if="settings.决策.启用">
<label class="yh-field"><span class="yh-field-label">决策接口地址</span><input v-model="settings.决策.地址" type="text" class="yh-input" placeholder="https://generativelanguage.googleapis.com/v1beta/decisions" /></label>
<label class="yh-field"><span class="yh-field-label">API 密钥池（已识别 {{ 决策密钥数 }} 个）</span><textarea v-model="settings.决策.密钥" class="yh-input yh-textarea" rows="3" placeholder="一行一个 API Key，支持逗号/分号分隔，# 开头为注释&#10;AIzaSy…"></textarea><span class="yh-field-hint">支持多 Key 换行/逗号/分号分隔，# 开头为注释；自动轮询均摊额度，遇限流/鉴权错误冷却切换</span></label>
<div class="yh-field-pair">
<label class="yh-field"><span class="yh-field-label">决策模型</span><input v-model="settings.决策.模型" type="text" class="yh-input" placeholder="gemini-decision-1" /></label>
<label class="yh-field"><span class="yh-field-label">超时秒数（3~60）</span><input v-model.number="settings.决策.超时秒数" type="number" min="3" max="60" class="yh-input" /></label>
</div>
<button class="yh-btn" :disabled="testingDecision" @click="onTestDecisionConnection"><PhLightning :size="13" weight="fill" />{{ testingDecision ? '测试中…' : '测试决策连接' }}</button>
<div class="yh-toggles">
<label class="yh-toggle"><input v-model="settings.决策.前置信号" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">前置语义信号<em>判断时间跨度、公共外溢、曝光信号与主角所在地区，作为参考注入本轮请求</em></span></label>
<label class="yh-toggle"><input v-model="settings.决策.工作集补充" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">工作集语义补充<em>扫描未进工作集的活跃事件，命中正文提及或延续时自动补入本轮工作集</em></span></label>
<label class="yh-toggle"><input v-model="settings.决策.语义去重" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">后置语义去重<em>识别与旧事件/旧暗线重合的新事件，自动并入旧事件或关联源暗线并归档</em></span></label>
<label class="yh-toggle"><input v-model="settings.决策.后置质检" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">后置语义质检<em>复核新增/更新/了结事件是否存在主角私事立项、无依据编造或保密泄露</em></span></label>
</div>
<div class="yh-field-pair">
<label class="yh-field"><span class="yh-field-label">质检处置</span><select v-model="settings.决策.质检处置" class="yh-input yh-select"><option value="仅告警">仅告警（仅记备注不改动）</option><option value="回退命中">回退命中（回退旧事件/拦截新事件）</option></select></label>
<label class="yh-field"><span class="yh-field-label">拦截阈值（0.5~0.98）</span><input v-model.number="settings.决策.拦截阈值" type="number" step="0.01" min="0.5" max="0.98" class="yh-input" /></label>
</div>
</template>
</div>
<div class="yh-set-col">
<h3 class="yh-col-title">世界书与标签</h3>
<div class="yh-toggles">
<label class="yh-toggle"><input v-model="settings.运转.读取世界书" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">给世界引擎注入世界书<em>按当前聊天上下文独立重扫并激活世界书条目</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.首次建档补扫绿灯" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">首次建档自动补扫绿灯<em>首次建档时先筛出未激活的地区/组织/世界观绿灯条目再建档（已配决策模型时优先走决策模型）</em></span></label>
<label class="yh-toggle"><input v-model="settings.运转.读取全局世界书" type="checkbox" /><span class="yh-toggle-track"></span><span class="yh-toggle-text">包含全局世界书<em>默认只读角色卡与聊天绑定的世界书</em></span></label>
</div>
<label class="yh-field"><span class="yh-field-label">世界书排除条目（每行一条）</span><textarea v-model="worldbookExcludeText" class="yh-input yh-textarea" rows="3" placeholder="标题里含这些字就排除，如&#10;[mvu_update]"></textarea></label>
<div class="yh-field-pair">
<label class="yh-field"><span class="yh-field-label">楼层标签过滤·模式</span><select v-model="settings.标签.模式" class="yh-input yh-select"><option value="排除">排除——删掉这些标签里的内容</option><option value="只读">只读——只读这些标签里的内容</option></select></label>
<label class="yh-field"><span class="yh-field-label">标签 / 正则列表（每行一条）</span><textarea v-model="tagListText" class="yh-input yh-textarea" rows="3" placeholder="标签名或 /正则/标志，如&#10;thinking&#10;aftertalk&#10;/【系统】[\s\S]*?【\/系统】/g"></textarea><span class="yh-field-hint">支持直接写标签名，或写 /正则/标志（只读模式优先取括号捕获组）；可混写</span><span v-if="tagRegexErrors.length" class="yh-field-hint is-err">正则语法无效（将跳过）：{{ tagRegexErrors.map(e => `${e.raw}（${e.error}）`).join('；') }}</span></label>
</div>
</div>
<div class="yh-set-col">
<h3 class="yh-col-title">开局世界模板</h3>
<div class="yh-tpl-actions"><button class="yh-btn yh-btn-sm" @click="导出模板到剪贴板"><PhCopySimple :size="12" weight="regular" />导出当前为模板</button><button class="yh-btn yh-btn-sm" @click="显示模板导入 = !显示模板导入">{{ 显示模板导入 ? '收起导入框' : '导入开局模板' }}</button></div>
<div v-if="显示模板导入" class="yh-tpl-box"><textarea v-model="模板导入草稿" class="yh-input yh-textarea" rows="4" placeholder="粘贴初始世界模板 JSON，导入后将作为本聊天的初始世界快照并同步世界书"></textarea><div class="yh-edit-actions"><button class="yh-btn yh-btn-primary yh-btn-sm" @click="确认导入模板"><PhCheck :size="12" weight="bold" />确认导入</button><button class="yh-btn yh-btn-sm" @click="显示模板导入 = false">取消</button></div></div>
</div>
</div>
</details>
</div>
<p class="yh-about">{{ settings.接口.模型 || '未配置接口' }} · 快照 {{ world.锚点楼层 >= 0 ? `#${world.锚点楼层}` : '无' }} · {{ 版本标签() }}</p>
</div>

<div v-else class="yh-page yh-brief">
<div class="yh-brief-main" :class="{ 'is-active-pane': 简报激活, 'has-side': Boolean(所在地 || 近期日程.length > 0 || 数据变化.length > 0 || (!见闻模式 && 在途事件们.length > 0) || (见闻模式 && 本地异象们.length > 0)) }">
<section class="yh-sec yh-sec-now" data-sec="now">
<div class="yh-now-banner">
<div class="yh-now-lead">
<div v-if="world.世界.氛围 || 节奏行" class="yh-mood-quote"><p v-if="world.世界.氛围" class="yh-now-mood">{{ world.世界.氛围 }}</p><p v-if="节奏行" class="yh-now-pace">{{ 节奏行 }}</p></div>
<div v-if="!hasWorld" class="yh-now-empty">
<p>{{ !settings.接口.地址 || !settings.接口.模型 ? '尚未配置独立接口——配好接口后即可自动运转，或随时点下方「推进」建档。' : '世界尚无档案——可直接根据当前开场白或正文一键初始化世界，或在下一条 AI 回复后自动建立。' }}</p>
<button v-if="!settings.接口.地址 || !settings.接口.模型" class="yh-btn yh-btn-primary yh-btn-sm yh-empty-cta" @click="开子页('settings')"><PhGear :size="12" weight="regular" />前往配置接口</button>
<div v-else class="yh-empty-actions"><button class="yh-btn yh-btn-primary yh-btn-sm" :disabled="updatingActive" @click="tickNow"><PhLightning :size="12" weight="fill" />从开场白/正文初始化世界</button><button v-if="settings.运转.读取世界书" class="yh-btn yh-btn-sm" :disabled="updatingActive || loadingGreenPicker" title="手动勾选要一并读入的未激活绿灯设定后再建档" @click="openGreenPicker">{{ loadingGreenPicker ? '读取中…' : '挑世界书建档' }}</button></div>
<div v-if="greenPicker" class="yh-merge-box yh-empty-cta">
<div class="yh-merge-head"><strong>补选未激活绿灯（已选 {{ selectedGreens.length }}/{{ greenPicker.项.length }} 条，约 {{ selectedGreenChars }} 字）</strong><p v-if="greenPicker.已激活.length" class="yh-merge-summary">已自动激活 {{ greenPicker.已激活.length }} 条设定（默认读入，无需再选）：{{ greenPicker.已激活.join('、') }}</p><p class="yh-merge-summary">以下仅列尚未激活且符合当前时期条件的绿灯，勾选想额外补扫的条目即可</p></div>
<ul class="yh-merge-list"><li v-for="item in greenPicker.项" :key="item.id" class="yh-merge-item" :class="{ 'is-unchecked': !item.选中 }"><label class="yh-merge-check"><input v-model="item.选中" type="checkbox" /><span class="yh-merge-flow"><strong>{{ item.条目名 }}</strong><span class="yh-badge yh-badge-plain">{{ item.字数 }}字</span><span v-if="item.蓝灯提及" class="yh-badge yh-badge-add">设定提及</span></span></label><p v-if="item.预览" class="yh-merge-reason">{{ item.预览 }}</p></li></ul>
<div class="yh-edit-actions"><button class="yh-btn yh-btn-primary yh-btn-sm" :disabled="updatingActive" @click="confirmGreenInit"><PhCheck :size="12" weight="bold" />按所选建档（{{ selectedGreens.length }} 条）</button><button class="yh-btn yh-btn-sm" @click="setAllGreens(true)">全选</button><button class="yh-btn yh-btn-sm" @click="setAllGreens(false)">清空</button><button class="yh-btn yh-btn-sm" @click="greenPicker = null">取消</button></div>
</div>
</div>
<div v-if="本轮变动项.length > 0" class="yh-round-diff"><span class="yh-round-diff-label">本轮变动</span><button v-for="项 in 本轮变动项" :key="项.标签" type="button" class="yh-region-chip" @click="跳到(项.分区)">{{ 项.标签 }}</button></div>
</div>
<div class="yh-now-ctrl">
<div class="yh-now-actions">
<button class="yh-btn yh-btn-primary" :disabled="updatingActive" @click="tickNow"><PhLightning :size="13" weight="fill" />推进</button>
<button class="yh-btn" @click="settings.运转.自动更新 = !settings.运转.自动更新"><PhPause v-if="settings.运转.自动更新" :size="13" weight="regular" /><PhPlay v-else :size="13" weight="regular" />{{ settings.运转.自动更新 ? '暂停自动' : '恢复自动' }}</button>
<button class="yh-btn" @click="概述会话 ? saveEdit() : openEdit()"><PhCheck v-if="概述会话" :size="13" weight="regular" />{{ 概述会话 ? '保存' : '编辑' }}</button>
<button v-if="概述会话" class="yh-btn" @click="取消编辑()">取消</button>
<button v-if="world.锚点楼层 >= 0" class="yh-btn" :class="{ 'is-confirm': confirmUndo }" title="撤销当前楼层快照并回退到上一份快照" @click="undoLastRound"><PhArrowCounterClockwise :size="13" weight="regular" />{{ confirmUndo ? '再点确认撤销' : '撤销上轮' }}</button>
<button class="yh-btn yh-btn-danger" :class="{ 'is-confirm': confirmClear }" @click="clearWorld"><PhTrash :size="13" weight="regular" />{{ confirmClear ? '再点一次确认' : '清空' }}</button>
</div>
<div class="yh-chat-speed"><span class="yh-chat-speed-label">传讯速度</span><select :value="当前传讯速度" class="yh-input yh-select yh-chat-speed-select" aria-label="传讯速度（本聊天）" title="每个聊天单独保存；选定时代后，远方消息按时差传到主角所在地" @change="改传讯速度"><option v-for="速度 in 传讯速度表" :key="速度" :value="速度">{{ 传讯速度说明[速度] }}</option></select></div>
<p v-if="!settings.运转.传播时滞" class="yh-chat-speed-hint">设置中「传播时滞」已关闭，当前不会按距离延迟</p>
<p class="yh-now-meta">已推进 {{ world.统计.推进次数 }} 次 · 上次 {{ fmtTimestamp(world.统计.最后推进) }}{{ world.小结 ? ` · ${world.小结}` : '' }}</p>
</div>
</div>
<div v-if="概述会话" class="yh-edit-grid">
<label class="yh-field"><span class="yh-field-label">当前时间</span><input v-model="概述会话.草稿.时间" type="text" class="yh-input" placeholder="如 0137-06-12 07:45" /></label>
<label class="yh-field"><span class="yh-field-label">主角所在</span><input v-model="概述会话.草稿.主角所在" type="text" class="yh-input" placeholder="填地区名；留空 = 未知（不判本地、不出【所在地】）" /></label>
<label class="yh-field"><span class="yh-field-label">历法（可选）</span><select v-model="概述会话.草稿.历法" class="yh-input yh-select"><option value="">未指定</option><option v-for="c in 世界历法表" :key="c" :value="c">{{ c }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">纪元（可选）</span><input v-model="概述会话.草稿.纪元" type="text" class="yh-input" placeholder="如 开元 / 新历 / 帝国历" /></label>
<label class="yh-field"><span class="yh-field-label">天时（可选）</span><input v-model="概述会话.草稿.天时" type="text" class="yh-input" placeholder="当前天气/时令/天象，如 梅雨初歇 / 寒潮将至" /></label>
<label class="yh-field yh-field-wide"><span class="yh-field-label">氛围</span><input v-model="概述会话.草稿.氛围" type="text" class="yh-input" placeholder="一句当前世界整体氛围，非主角身边的氛围，而是整个世界的主调" /></label>
</div>
</section>

<div v-if="所在地 || 近期日程.length > 0 || 数据变化.length > 0 || (!见闻模式 && 在途事件们.length > 0) || (见闻模式 && 本地异象们.length > 0)" class="yh-now-side">
<section v-if="所在地" class="yh-sec"><h3 class="yh-sec-title">所在地 · {{ 所在地.名 }}</h3><dl class="yh-kv"><template v-for="[k, l] in 所在地字段" :key="k"><template v-if="所在地.地区[k]"><dt>{{ l }}</dt><dd>{{ 所在地.地区[k] }}</dd></template></template></dl></section>
<section v-if="见闻模式 && 本地异象们.length > 0" class="yh-sec"><h3 class="yh-sec-title">本地异象<span>仅表象</span></h3><ul class="yh-rows"><li v-for="(sign, i) in 本地异象们" :key="i"><span class="yh-rows-k">异象</span><span class="yh-rows-v">{{ sign }}</span></li></ul></section>
<section v-if="近期日程.length > 0" class="yh-sec"><h3 class="yh-sec-title">近期日程</h3><ul class="yh-rows"><li v-for="项 in 近期日程" :key="项.日程.名称"><span class="yh-rows-k">{{ 相对日(项.差) }}</span><span class="yh-rows-v"><strong>{{ 项.日程.名称 }}</strong>{{ 项.日程.概况 }}</span></li></ul></section>
<section v-if="数据变化.length > 0" class="yh-sec"><h3 class="yh-sec-title">数据变化</h3><ul class="yh-rows"><li v-for="[名, 指标] in 数据变化" :key="名"><span class="yh-rows-k">{{ 名 }}</span><span class="yh-rows-v"><strong class="yh-arrow">{{ trendArrow(指标.趋势) }} {{ 指标.趋势 }}</strong>{{ [指标.值, 指标.说明].filter(Boolean).join(' · ') }}</span></li></ul></section>
<section v-if="!见闻模式 && 在途事件们.length > 0" class="yh-sec"><h3 class="yh-sec-title">在途消息<span>{{ 在途事件们.length }} 件</span></h3><ul class="yh-rows yh-transit-list"><li v-for="项 in 在途事件们" :key="`${项.标题}-${项.地点}`"><span class="yh-rows-k">{{ 项.原因 === '在途' && 项.预计剩余天数 != null ? `约 ${项.预计剩余天数} 天后到` : '传不到本地' }}</span><span class="yh-rows-v"><strong>{{ 项.标题 }}</strong>{{ 项.地点 }} · {{ 项.传播 }}</span></li></ul></section>
</div>

<section class="yh-sec yh-sec-chronicle" data-sec="chronicle">
<div class="yh-chronicle-head">
<h3 class="yh-sec-title">动态<span>{{ chronicleEvents.length }} 件</span><button class="yh-btn yh-btn-sm yh-world-add" @click="startAddEvent"><PhPlus :size="11" weight="bold" />新增</button></h3>
<div class="yh-filter-row">
<div class="yh-chip-group"><button class="yh-chip" :class="{ 'is-active': chronicleView === 'list' }" @click="chronicleView = 'list'">列表</button><button class="yh-chip" :class="{ 'is-active': chronicleView === 'timeline' }" @click="chronicleView = 'timeline'">编年史</button></div>
<template v-if="chronicleView === 'list'">
<div class="yh-chip-group"><button v-for="o in 阶段筛选项" :key="o" class="yh-chip" :class="{ 'is-active': stageFilter === o }" @click="stageFilter = o">{{ o }}</button></div>
<div class="yh-chip-group"><button v-for="o in 规模筛选项" :key="o" class="yh-chip" :class="{ 'is-active': scaleFilter === o }" @click="scaleFilter = o">{{ o }}</button></div>
</template>
</div>
</div>
<div v-if="addingEvent" class="yh-inline-edit yh-event-form-new">
<div class="yh-edit-row"><label class="yh-field"><span class="yh-field-label">标题</span><input v-model="addingEvent.草稿.标题" class="yh-input" placeholder="事件标题" /></label><label class="yh-field"><span class="yh-field-label">时间</span><input v-model="addingEvent.草稿.时间" class="yh-input" placeholder="最近进展时间" /></label><label class="yh-field"><span class="yh-field-label">地点</span><input v-model="addingEvent.草稿.地点" class="yh-input" placeholder="事发地区" /></label></div>
<label class="yh-field"><span class="yh-field-label">描述</span><textarea v-model="addingEvent.草稿.描述" class="yh-input yh-textarea" rows="2" placeholder="当前现状与实质影响"></textarea></label>
<div class="yh-edit-row">
<label class="yh-field"><span class="yh-field-label">阶段</span><select v-model="addingEvent.草稿.阶段" class="yh-input yh-select"><option v-for="s in 阶段选项" :key="s" :value="s">{{ s }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">公开性</span><select v-model="addingEvent.草稿.公开性" class="yh-input yh-select"><option v-for="s in 公开性选项" :key="s" :value="s">{{ s }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">规模</span><select v-model="addingEvent.草稿.规模" class="yh-input yh-select"><option v-for="s in 规模选项" :key="s" :value="s">{{ s }}</option></select></label>
</div>
<label v-if="addingEvent.草稿.阶段 === '已结束' || addingEvent.草稿.结束原因" class="yh-field"><span class="yh-field-label">结束原因</span><input v-model="addingEvent.草稿.结束原因" class="yh-input" placeholder="阶段为已结束时填写" /></label>
<details class="yh-form-more">
<summary><PhCaretDown class="yh-world-caret" :size="11" weight="bold" />更多属性（背景 · 传播 · 组织 · 调度 · 外在征兆）</summary>
<div class="yh-inline-edit">
<label class="yh-field"><span class="yh-field-label">背景（可选）</span><input v-model="addingEvent.草稿.背景" class="yh-input" placeholder="起因与来龙去脉总结" /></label>
<label class="yh-field"><span class="yh-field-label">外在征兆（保密事件的本地表面反常，不泄底牌）</span><input v-model="addingEvent.草稿.外在征兆" class="yh-input" placeholder="如：码头入夜戒备骤严，内情未明" /></label>
<div class="yh-edit-row">
<label class="yh-field"><span class="yh-field-label">传播</span><select v-model="addingEvent.草稿.传播" class="yh-input yh-select"><option v-for="s in 传播选项" :key="s" :value="s">{{ s }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">渠道</span><select v-model="addingEvent.草稿.渠道" class="yh-input yh-select"><option v-for="s in 渠道选项" :key="s" :value="s">{{ s }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">归属组织</span><input v-model="addingEvent.草稿.组织" class="yh-input" placeholder="留空表示无单一归属" /></label>
</div>
<div class="yh-edit-row">
<label class="yh-field"><span class="yh-field-label">关联形势</span><input v-model="addingEvent.草稿.关联形势" class="yh-input" placeholder="可选" /></label>
<label class="yh-field"><span class="yh-field-label">代表人物</span><input v-model="addingEvent.草稿.代表人物" class="yh-input" placeholder="头衔·姓名，可选" /></label>
<label class="yh-field"><span class="yh-field-label">下次判定时间</span><input v-model="addingEvent.草稿.下次判定时间" class="yh-input" placeholder="可选" /></label>
</div>
<label class="yh-field"><span class="yh-field-label">等待条件（可选）</span><input v-model="addingEvent.草稿.等待条件" class="yh-input" placeholder="未达成前保持当前阶段" /></label>
</div>
</details>
<div class="yh-edit-actions"><button class="yh-btn yh-btn-primary yh-btn-sm" @click="saveEventEdit"><PhCheck :size="12" weight="bold" />保存</button><button class="yh-btn yh-btn-sm" @click="取消编辑()">取消</button></div>
</div>
<ol v-if="chronicleView === 'timeline' && 编年史节点们.length > 0" class="yh-timeline">
<li v-for="node in 编年史节点们" :key="node.id" class="yh-timeline-item" :class="[`scale-${node.规模}`, `is-${node.阶段}`]">
<span class="yh-timeline-dot" aria-hidden="true"></span>
<div class="yh-timeline-body">
<div class="yh-timeline-meta"><span>{{ node.时间 }}</span><span v-if="node.地点">{{ node.地点 }}</span><span class="yh-badge" :class="{ 'yh-badge-重大': node.规模 === '重大', 'yh-badge-done': node.阶段 === '已结束' }">{{ node.阶段 }}</span></div>
<strong class="yh-timeline-title">{{ node.标题 }}</strong>
<p v-if="node.摘要" class="yh-timeline-desc">{{ node.摘要 }}</p>
<ul v-if="node.演变.length > 1" class="yh-timeline-steps"><li v-for="(s, idx) in node.演变" :key="idx"><span class="yh-trail-time">{{ s.时间 || '—' }}</span><span>{{ s.变化 }}</span></li></ul>
</div>
</li>
</ol>
<ol v-else-if="chronicleView === 'list' && chronicleEvents.length > 0" class="yh-feed">
<li v-for="(event, index) in chronicleEvents" :key="event.id || `${event.标题}-${index}`" class="yh-feed-item" :class="[`is-${event.阶段}`, `scale-${event.规模}`, { 'is-editing': 同一条事件(editingEvent, event) }]">
<div class="yh-feed-main">
<template v-if="同一条事件(editingEvent, event)">
<div class="yh-inline-edit">
<div class="yh-edit-row"><label class="yh-field"><span class="yh-field-label">标题</span><input v-model="editingEvent!.草稿.标题" class="yh-input" placeholder="事件标题" /></label><label class="yh-field"><span class="yh-field-label">时间</span><input v-model="editingEvent!.草稿.时间" class="yh-input" placeholder="最近进展时间" /></label><label class="yh-field"><span class="yh-field-label">地点</span><input v-model="editingEvent!.草稿.地点" class="yh-input" placeholder="事发地区" /></label></div>
<label class="yh-field"><span class="yh-field-label">描述</span><textarea v-model="editingEvent!.草稿.描述" class="yh-input yh-textarea" rows="2" placeholder="当前现状与实质影响"></textarea></label>
<div class="yh-edit-row">
<label class="yh-field"><span class="yh-field-label">阶段</span><select v-model="editingEvent!.草稿.阶段" class="yh-input yh-select"><option v-for="s in 阶段选项" :key="s" :value="s">{{ s }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">公开性</span><select v-model="editingEvent!.草稿.公开性" class="yh-input yh-select"><option v-for="s in 公开性选项" :key="s" :value="s">{{ s }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">规模</span><select v-model="editingEvent!.草稿.规模" class="yh-input yh-select"><option v-for="s in 规模选项" :key="s" :value="s">{{ s }}</option></select></label>
</div>
<label v-if="editingEvent!.草稿.阶段 === '已结束' || editingEvent!.草稿.结束原因" class="yh-field"><span class="yh-field-label">结束原因</span><input v-model="editingEvent!.草稿.结束原因" class="yh-input" placeholder="阶段为已结束时填写" /></label>
<details class="yh-form-more">
<summary><PhCaretDown class="yh-world-caret" :size="11" weight="bold" />更多属性（背景 · 传播 · 组织 · 调度 · 外在征兆）</summary>
<div class="yh-inline-edit">
<label class="yh-field"><span class="yh-field-label">背景</span><input v-model="editingEvent!.草稿.背景" class="yh-input" placeholder="来龙去脉总结" /></label>
<label class="yh-field"><span class="yh-field-label">外在征兆（保密事件的本地表面反常，不泄底牌）</span><input v-model="editingEvent!.草稿.外在征兆" class="yh-input" placeholder="如：码头入夜戒备骤严，内情未明" /></label>
<div class="yh-edit-row">
<label class="yh-field"><span class="yh-field-label">传播</span><select v-model="editingEvent!.草稿.传播" class="yh-input yh-select"><option v-for="s in 传播选项" :key="s" :value="s">{{ s }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">渠道</span><select v-model="editingEvent!.草稿.渠道" class="yh-input yh-select"><option v-for="s in 渠道选项" :key="s" :value="s">{{ s }}</option></select></label>
<label class="yh-field"><span class="yh-field-label">归属组织</span><input v-model="editingEvent!.草稿.组织" class="yh-input" placeholder="关联组织" /></label>
</div>
<div class="yh-edit-row">
<label class="yh-field"><span class="yh-field-label">关联形势</span><input v-model="editingEvent!.草稿.关联形势" class="yh-input" placeholder="可选" /></label>
<label class="yh-field"><span class="yh-field-label">公开时间</span><input v-model="editingEvent!.草稿.公开时间" class="yh-input" placeholder="保密翻公开时记录" /></label>
<label class="yh-field"><span class="yh-field-label">下次判定时间</span><input v-model="editingEvent!.草稿.下次判定时间" class="yh-input" placeholder="可选" /></label>
</div>
<label class="yh-field"><span class="yh-field-label">代表人物</span><input v-model="editingEvent!.草稿.代表人物" class="yh-input" placeholder="头衔·姓名，可选" /></label>
<label class="yh-field"><span class="yh-field-label">等待条件</span><input v-model="editingEvent!.草稿.等待条件" class="yh-input" placeholder="未达成前保持当前阶段" /></label>
</div>
</details>
<div class="yh-edit-actions"><button class="yh-btn yh-btn-primary yh-btn-sm" @click="saveEventEdit"><PhCheck :size="12" weight="bold" />保存</button><button class="yh-btn yh-btn-sm" @click="取消编辑()">取消</button></div>
</div>
</template>
<template v-else>
<div class="yh-feed-meta-top"><span>{{ event.时间 || '时间未知' }}</span><button v-if="event.地点 && event.地点 in (world.地区 ?? {})" type="button" class="yh-link-inline" title="查看该地区档案" @click="跳转地区(event.地点)">{{ event.地点 }}</button><span v-else-if="event.地点">{{ event.地点 }}</span><span v-if="event.传播">{{ event.传播 }}</span><span v-if="event.渠道">{{ event.渠道 }}</span></div>
<div class="yh-feed-head">
<strong class="yh-feed-title">{{ event.标题 }}</strong>
<span v-if="diff新增事件.has(event.id)" class="yh-diff-badge is-new" title="本轮新增">新</span>
<span v-else-if="diff变更事件.has(event.id)" class="yh-diff-badge" title="本轮更新">变</span>
<div class="yh-feed-ops">
<button v-if="event.阶段 !== '已结束'" class="yh-icon-btn yh-feed-star" :class="{ 'is-starred': 关注集.has(event.id || event.标题) }" :title="关注集.has(event.id || event.标题) ? '取消关注此事件' : '关注此事件（优先推进与呈现）'" @click="toggleFollowEvent(event)"><PhStar :size="13" :weight="关注集.has(event.id || event.标题) ? 'fill' : 'regular'" /></button>
<button v-if="event.公开性 === '公开'" class="yh-icon-btn yh-feed-act" :disabled="!可打听事件(event, 事件可见(event))" :title="可打听事件(event, 事件可见(event)) ? '填入输入框，向周围打听这条消息' : '消息尚未传到本地，暂不可打听'" @click="打听事件(event)"><PhChatCircleDots :size="13" weight="regular" /></button>
<button v-if="!见闻模式" class="yh-icon-btn yh-feed-edit" :title="event.公开性 === '保密' ? '设为公开' : '设为保密'" @click="quickToggleEventSecret(event)"><PhEyeSlash v-if="event.公开性 === '保密'" :size="13" weight="regular" /><PhEye v-else :size="13" weight="regular" /></button>
<button v-if="event.阶段 !== '已结束'" class="yh-icon-btn yh-feed-edit" title="快速标记为已结束" @click="quickFinishEvent(event)"><PhCheck :size="13" weight="bold" /></button>
<button class="yh-icon-btn yh-feed-edit" title="编辑此事件" @click="startEditEvent(event)"><PhPencilSimple :size="13" weight="regular" /></button>
<button class="yh-icon-btn yh-feed-remove" :class="{ 'is-confirm': pendingDeleteKey === `ev:${event.id || event.标题}` }" :title="pendingDeleteKey === `ev:${event.id || event.标题}` ? '再点一次确认删除' : '移除此事件'" @click="removeEvent(event)"><PhX :size="13" weight="bold" /></button>
</div>
</div>
<p class="yh-feed-desc">{{ event.描述 }}</p>
<p v-if="event.外在征兆 && event.公开性 === '保密'" class="yh-feed-cause">异象 · {{ event.外在征兆 }}</p>
<p v-if="event.背景" class="yh-feed-cause">背景 · {{ event.背景 }}</p>
<p v-if="event.阶段 === '已结束' && event.结束原因" class="yh-feed-cause">结因 · {{ event.结束原因 }}</p>
<div class="yh-tags">
<span v-if="event.规模 === '重大'" class="yh-badge yh-badge-重大">重大</span>
<span class="yh-badge" :class="{ 'yh-badge-done': event.阶段 === '已结束' }">{{ event.阶段 === '已结束' ? '已结束' : event.阶段 }}</span>
<span v-if="!见闻模式 && 事件可见(event)" class="yh-badge" :class="`yh-vis-${事件可见(event)!.态}`" :title="事件可见(event)!.说明">{{ 事件可见(event)!.文案 }}</span>
<span v-if="!见闻模式 && event.公开性 === '保密'" class="yh-badge yh-badge-secret">保密</span>
<span v-if="!见闻模式 && event.判定" class="yh-badge yh-badge-urgent" :title="`到期 ${event.判定.到期} 掷出的结果，世界引擎还没写这一步；下一轮沿用`">到期 · {{ event.判定.结果 }}</span>
<button v-if="event.组织 && event.组织 in world.组织" type="button" class="yh-badge yh-badge-plain yh-badge-link" title="查看该组织档案" @click="跳转组织(event.组织)">{{ event.组织 }}</button>
<span v-else-if="event.组织" class="yh-badge yh-badge-plain">{{ event.组织 }}</span>
<button v-if="event.关联形势 && event.关联形势 in (world.形势 ?? {})" type="button" class="yh-badge yh-badge-plain yh-badge-link" title="查看关联形势" @click="跳转形势(event.关联形势)">势 · {{ event.关联形势 }}</button>
<span v-else-if="event.关联形势" class="yh-badge yh-badge-plain" title="关联形势">势 · {{ event.关联形势 }}</span>
<span v-if="event.代表人物" class="yh-badge yh-badge-plain">{{ event.代表人物 }}</span>
<span v-if="!见闻模式 && event.阶段 !== '已结束' && (event.下次判定时间 || event.等待条件)" class="yh-badge yh-badge-plain" :title="event.等待条件">{{ event.下次判定时间 ? '待判 · ' + event.下次判定时间 : '待 · ' + event.等待条件 }}</span>
</div>
<button v-if="event.演变.length > 0" class="yh-collapse yh-trail-toggle" @click="toggleTrail(event.id || event.标题)"><PhCaretDown :size="11" :class="{ 'is-flipped': !trailOpen[event.id || event.标题] }" />演变 · {{ event.演变.length }}</button>
<ul v-if="event.演变.length > 0 && trailOpen[event.id || event.标题]" class="yh-feed-trail"><li v-for="(step, stepIndex) in event.演变" :key="stepIndex"><span class="yh-trail-time">{{ step.时间 || '时间未知' }}</span><span class="yh-trail-text">{{ step.变化 }}</span></li></ul>
</template>
</div>
</li>
</ol>
<div v-else class="yh-empty"><PhWind :size="26" weight="light" /><p>{{ stageFilter === '已结束' ? '还没有了结的事' : '无事发生——世界很安静' }}</p></div>
</section>
</div>

<section class="yh-sec yh-sec-factions" :class="{ 'is-active-pane': 当前分区 === 'factions' }" data-sec="factions">
<h3 class="yh-sec-title">组织<span>{{ factionEntries.length }} 个</span><span class="yh-sec-tools"><button v-if="!见闻模式 && factionEntries.length >= 2" class="yh-btn yh-btn-sm" :disabled="mergingFactions" title="用 AI 合并同阵营下属部门，腾出组织槽位（先预览再确认）" @click="onPlanFactionMerge"><PhArrowsInSimple :size="11" weight="bold" />{{ mergingFactions ? '分析中…' : 'AI 整合' }}</button><button class="yh-btn yh-btn-sm yh-world-add" @click="startAddFaction"><PhPlus :size="11" weight="bold" />新增</button></span></h3>
<div v-if="mergePlan" class="yh-merge-box">
<div class="yh-merge-head"><strong>AI 整合建议（已选 {{ selectedMergeItems.length }} 组，可释放 {{ freedMergeSlots }} 个槽位）</strong><p v-if="mergePlan.说明" class="yh-merge-summary">{{ mergePlan.说明 }}</p></div>
<ul class="yh-merge-list">
<li v-for="(item, idx) in mergePlan.项" :key="`${item.目标名}-${idx}`" class="yh-merge-item" :class="{ 'is-unchecked': !item.选中 }">
<label class="yh-merge-check"><input v-model="item.选中" type="checkbox" /><span class="yh-merge-flow">{{ item.来源.join(' + ') }} <strong>→ {{ item.目标名 }}</strong><span v-if="item.合并后.公开性 === '保密'" class="yh-badge yh-badge-secret">保密</span></span></label>
<p class="yh-merge-reason">{{ item.理由 }}</p>
<p v-if="item.合并后.别名" class="yh-merge-alias">绿灯词：{{ item.合并后.别名 }}</p>
</li>
</ul>
<div class="yh-edit-actions"><button class="yh-btn yh-btn-primary yh-btn-sm" :disabled="selectedMergeItems.length === 0" @click="confirmFactionMerge"><PhCheck :size="12" weight="bold" />确认整合（{{ selectedMergeItems.length }} 组）</button><button class="yh-btn yh-btn-sm" @click="mergePlan = null">取消</button></div>
</div>
<div v-if="newFactionDraft" class="yh-inline-edit">
<label class="yh-field"><span class="yh-field-label">组织名称</span><input v-model="newFactionDraft.名称" type="text" class="yh-input" placeholder="如 临江商会 / 某科技公司" /></label>
<label v-for="f in 组织表单字段" :key="f.key" class="yh-field"><span class="yh-field-label">{{ f.label }}</span><textarea v-if="'rows' in f" v-model="newFactionDraft[f.key]" class="yh-input yh-textarea" :rows="f.rows" :placeholder="'ph' in f ? f.ph : ''"></textarea><input v-else v-model="newFactionDraft[f.key]" type="text" class="yh-input" :placeholder="'ph' in f ? f.ph : ''" /></label>
<label class="yh-field"><span class="yh-field-label">公开性</span><select v-model="newFactionDraft.公开性" class="yh-input yh-select"><option value="公开">公开（进入已知组织与绿灯）</option><option value="保密">保密（潜伏/秘密组织，防剧透）</option></select></label>
<div class="yh-edit-actions"><button class="yh-btn yh-btn-primary yh-btn-sm" @click="saveNewFaction"><PhCheck :size="12" weight="bold" />保存</button><button class="yh-btn yh-btn-sm" @click="newFactionDraft = null">取消</button></div>
</div>
<div v-if="factionEntries.length > 0" class="yh-fac-layout">
<div class="yh-fac-chips"><button v-for="[name] in factionEntries" :key="name" class="yh-chip" :class="{ 'is-active': selectedFaction === name }" @click="selectedFaction = name">{{ name }}<span v-if="diff变更组织.has(name)" class="yh-diff-dot" title="本轮有更新"></span></button></div>
<div v-if="selectedFactionData" class="yh-detail">
<div class="yh-detail-head">
<h3>{{ selectedFaction }}<span v-if="selectedFactionData.公开性 === '保密'" class="yh-badge yh-badge-secret">保密</span></h3>
<div class="yh-detail-actions"><button v-if="!组织会话" class="yh-icon-btn" title="编辑此组织" @click="startEditFaction()"><PhPencilSimple :size="13" weight="regular" /></button><button class="yh-icon-btn" :class="{ 'is-confirm': pendingDeleteKey === `fac:${selectedFaction}` }" :title="pendingDeleteKey === `fac:${selectedFaction}` ? '再点一次确认删除' : '移除此组织'" @click="removeFaction(selectedFaction)"><PhTrash :size="13" weight="regular" /></button></div>
</div>
<dl v-if="!组织会话" class="yh-detail-rows">
<div v-for="[k, l] in 组织基础列" :key="k" class="yh-detail-row"><dt>{{ l }}</dt><dd>{{ selectedFactionData[k] || '—' }}</dd></div>
<div class="yh-detail-row"><dt>动向</dt><dd>{{ selectedFactionData.动向 || '—' }}<span v-if="selectedFactionData.更新于" class="yh-muted">（更新于 {{ selectedFactionData.更新于 }}）</span></dd></div>
<div v-if="selectedFactionData.别名" class="yh-detail-row"><dt>别名</dt><dd>{{ selectedFactionData.别名 }}</dd></div>
<div v-if="selectedFactionData.背景" class="yh-detail-row"><dt>背景</dt><dd>{{ selectedFactionData.背景 }}</dd></div>
<div class="yh-detail-row"><dt>关联事件</dt><dd><template v-if="factionRelatedEvents.length > 0"><span v-for="event in factionRelatedEvents" :key="event.id || event.标题" class="yh-mini-title yh-related-event" :class="{ 'is-done': event.阶段 === '已结束' }" @click="跳到('chronicle')">{{ event.标题 }}（{{ event.阶段 }}）</span></template><template v-else>—</template></dd></div>
</dl>
<div v-else class="yh-inline-edit">
<label v-for="f in 组织表单字段" :key="f.key" class="yh-field"><span class="yh-field-label">{{ f.label }}</span><textarea v-if="'rows' in f" v-model="组织会话!.草稿[f.key]" class="yh-input yh-textarea" :rows="f.rows" :placeholder="'ph' in f ? f.ph : ''"></textarea><input v-else v-model="组织会话!.草稿[f.key]" type="text" class="yh-input" :placeholder="'ph' in f ? f.ph : ''" /></label>
<label class="yh-field"><span class="yh-field-label">公开性（保密组织不进公共名录与绿灯，防剧透）</span><select v-model="组织会话!.草稿.公开性" class="yh-input yh-select"><option value="公开">公开</option><option value="保密">保密</option></select></label>
<div class="yh-edit-actions"><button class="yh-btn yh-btn-primary yh-btn-sm" @click="saveFactionEdit"><PhCheck :size="12" weight="bold" />保存</button><button class="yh-btn yh-btn-sm" @click="取消编辑()">取消</button></div>
</div>
<p class="yh-detail-hint">组织动向由世界推进自动维护, 也可在此手动修改(保存后同步注入)。</p>
</div>
</div>
<div v-else class="yh-empty yh-empty-slim"><PhGraph :size="22" weight="light" /><p>尚无组织档案<br />世界推进后自动识别</p></div>
<details v-if="(world.已解体组织?.length ?? 0) > 0" class="yh-world-sec">
<summary><PhCaretDown class="yh-world-caret" :size="12" weight="bold" /><span>已解体组织</span><em>{{ world.已解体组织!.length }}</em></summary>
<ul class="yh-world-list"><li v-for="item in world.已解体组织" :key="item.名称" class="yh-world-card"><div class="yh-world-card-head"><strong>{{ item.名称 }}</strong><span v-if="item.解体时间" class="yh-badge yh-badge-plain">{{ item.解体时间 }}</span></div><p v-if="item.结束原因" class="yh-world-main">{{ item.结束原因 }}</p><dl v-if="item.背景" class="yh-world-fields"><div><dt>背景</dt><dd>{{ item.背景 }}</dd></div></dl></li></ul>
</details>
</section>

<section class="yh-sec yh-sec-world" :class="{ 'is-active-pane': 当前分区 === 'world' }" data-sec="world">
<h3 class="yh-sec-title">档案</h3>
<p v-if="!hasWorld" class="yh-world-hint">世界尚无档案——推进后自动建立, 也可用各区块的「新增」手动建档</p>
<div class="yh-world-body">
<details v-for="(sec, idx) in 世界档案段" :key="sec.key" class="yh-world-sec" :open="idx === 0 || (idx === 1 && sec.count > 0)">
<summary><PhCaretDown class="yh-world-caret" :size="12" weight="bold" /><span>{{ sec.key }}</span><em>{{ sec.count }}</em><button class="yh-btn yh-btn-sm yh-world-add" @click.stop="startWorldAdd(sec.key)"><PhPlus :size="11" weight="bold" />新增</button></summary>
<WorldEditForm v-if="条目会话 && 条目会话.草稿.layer === sec.key" :draft="条目会话.草稿" :defs="layerFields[sec.key]" @update="(k, v) => { if (条目会话) 条目会话.草稿.fields[k] = v; }" @save="saveWorldEdit" @cancel="取消编辑()" />

<template v-if="sec.key === '形势'">
<ul v-if="trendEntries.length > 0" class="yh-world-list"><li v-for="[name, t] in trendEntries" :key="name" class="yh-world-card"><div class="yh-world-card-head"><strong>{{ name }}</strong><span v-if="diff变更形势.has(name)" class="yh-diff-dot" title="本轮有更新"></span><span v-if="t.公开性 === '保密'" class="yh-badge yh-badge-secret">保密</span><div class="yh-world-card-actions"><button class="yh-world-act" @click="startWorldEdit('形势', name)"><PhPencilSimple :size="12" weight="regular" /></button><button class="yh-world-act" :class="{ 'is-confirm': pendingDeleteKey === `world:形势:${name}` }" :title="pendingDeleteKey === `world:形势:${name}` ? '再点一次确认删除' : '删除'" @click="requestRemoveWorldItem('形势', name)"><PhTrash :size="12" weight="regular" /></button></div></div><p v-if="t.进展" class="yh-world-main">{{ t.进展 }}</p><dl class="yh-world-fields"><div v-if="t.概况"><dt>概况</dt><dd>{{ t.概况 }}</dd></div><div v-if="t.走向"><dt>走向</dt><dd>{{ t.走向 }}</dd></div><div v-if="t.背景"><dt>背景</dt><dd>{{ t.背景 }}</dd></div></dl></li></ul>
<p v-else class="yh-mini-empty">暂无形势</p>
<details v-if="(world.已平息形势?.length ?? 0) > 0" class="yh-world-sec"><summary><PhCaretDown class="yh-world-caret" :size="12" weight="bold" /><span>已平息形势</span><em>{{ world.已平息形势!.length }}</em></summary><ul class="yh-world-list"><li v-for="item in world.已平息形势" :key="item.名称" class="yh-world-card"><div class="yh-world-card-head"><strong>{{ item.名称 }}</strong><span v-if="item.平息时间" class="yh-badge yh-badge-plain">{{ item.平息时间 }}</span></div><p v-if="item.结束原因" class="yh-world-main">{{ item.结束原因 }}</p><dl v-if="item.背景" class="yh-world-fields"><div><dt>背景</dt><dd>{{ item.背景 }}</dd></div></dl></li></ul></details>
</template>

<template v-else-if="sec.key === '地区'">
<ul v-if="regionEntries.length > 0" class="yh-world-list"><li v-for="[name, r] in regionEntries" :key="name" :data-region="name" class="yh-world-card"><div class="yh-world-card-head"><strong>{{ name }}</strong><span v-if="diff变更地区.has(name)" class="yh-diff-dot" title="本轮有更新"></span><span v-if="r.主事方" class="yh-world-delta">{{ r.主事方 }}</span><div class="yh-world-card-actions"><button class="yh-world-act" @click="startWorldEdit('地区', name)"><PhPencilSimple :size="12" weight="regular" /></button><button class="yh-world-act" :class="{ 'is-confirm': pendingDeleteKey === `world:地区:${name}` }" :title="pendingDeleteKey === `world:地区:${name}` ? '再点一次确认删除' : '删除'" @click="requestRemoveWorldItem('地区', name)"><PhTrash :size="12" weight="regular" /></button></div></div><p v-if="r.局势" class="yh-world-main">{{ r.局势 }}</p><dl class="yh-world-fields"><div v-if="r.概况"><dt>概况</dt><dd>{{ r.概况 }}</dd></div><div v-if="r.外部关系"><dt>外部关系</dt><dd>{{ r.外部关系 }}</dd></div><div v-if="r.邻近地区"><dt>邻近地区</dt><dd class="yh-region-links"><button v-for="邻 in 拆邻近地区(r.邻近地区)" :key="邻" type="button" class="yh-region-chip" @click="跳转地区(邻)">{{ 邻 }}</button></dd></div><div v-if="r.别名"><dt>别名</dt><dd>{{ r.别名 }}</dd></div><div v-if="r.更新于"><dt>局势更新</dt><dd>{{ r.更新于 }}</dd></div></dl></li></ul>
<p v-else class="yh-mini-empty">暂无地区</p>
</template>

<template v-else-if="sec.key === '暗线'">
<ul v-if="seedList.length > 0" class="yh-world-list"><li v-for="seed in seedList" :key="seed.标题" class="yh-world-card"><div class="yh-world-card-head"><strong>{{ seed.标题 }}</strong><span v-if="diff变更暗线.has(seed.标题)" class="yh-diff-dot" title="本轮有更新"></span><span class="yh-badge" :class="'yh-maturity-' + seed.成熟度">{{ seed.成熟度 }}</span><div class="yh-world-card-actions"><button class="yh-world-act" @click="startWorldEdit('暗线', seed.标题)"><PhPencilSimple :size="12" weight="regular" /></button><button class="yh-world-act" :class="{ 'is-confirm': pendingDeleteKey === `world:暗线:${seed.标题}` }" :title="pendingDeleteKey === `world:暗线:${seed.标题}` ? '再点一次确认删除' : '删除'" @click="requestRemoveWorldItem('暗线', seed.标题)"><PhTrash :size="12" weight="regular" /></button></div></div><p v-if="seed.指向" class="yh-world-main">指向 · {{ seed.指向 }}</p><dl class="yh-world-fields"><div v-if="seed.线索"><dt>线索</dt><dd>{{ seed.线索 }}</dd></div><div v-if="seed.触发条件"><dt>触发条件</dt><dd>{{ seed.触发条件 }}</dd></div></dl></li></ul>
<p v-else class="yh-mini-empty">暂无暗线</p>
<details v-if="(world.已失效暗线?.length ?? 0) > 0" class="yh-world-sec"><summary><PhCaretDown class="yh-world-caret" :size="12" weight="bold" /><span>已失效暗线</span><em>{{ world.已失效暗线!.length }}</em></summary><ul class="yh-world-list"><li v-for="s in world.已失效暗线" :key="s.标题" class="yh-world-card"><div class="yh-world-card-head"><strong>{{ s.标题 }}</strong><span class="yh-badge yh-badge-plain">{{ s.成熟度 }}</span></div><p v-if="s.结束原因" class="yh-world-main">{{ s.结束原因 }}</p></li></ul></details>
</template>

<template v-else-if="sec.key === '日程'">
<ul v-if="occasionList.length > 0" class="yh-world-list"><li v-for="o in occasionList" :key="o.名称" class="yh-world-card"><div class="yh-world-card-head"><strong>{{ o.名称 }}</strong><span v-if="diff变更日程.has(o.名称)" class="yh-diff-dot" title="本轮有更新"></span><span v-if="o.时间" class="yh-badge">{{ o.时间 }}</span><span v-if="o.周期" class="yh-world-delta">{{ o.周期 }}</span><span v-if="o.范围" class="yh-world-delta">{{ o.范围 }}</span><div class="yh-world-card-actions"><button class="yh-world-act" @click="startWorldEdit('日程', o.名称)"><PhPencilSimple :size="12" weight="regular" /></button><button class="yh-world-act" :class="{ 'is-confirm': pendingDeleteKey === `world:日程:${o.名称}` }" :title="pendingDeleteKey === `world:日程:${o.名称}` ? '再点一次确认删除' : '删除'" @click="requestRemoveWorldItem('日程', o.名称)"><PhTrash :size="12" weight="regular" /></button></div></div><p v-if="o.概况" class="yh-world-main">{{ o.概况 }}</p></li></ul>
<p v-else class="yh-mini-empty">暂无日程</p>
<details v-if="(world.已过期日程?.length ?? 0) > 0" class="yh-world-sec"><summary><PhCaretDown class="yh-world-caret" :size="12" weight="bold" /><span>已过期日程</span><em>{{ world.已过期日程!.length }}</em></summary><ul class="yh-world-list"><li v-for="o in world.已过期日程" :key="o.名称" class="yh-world-card"><div class="yh-world-card-head"><strong>{{ o.名称 }}</strong><span v-if="o.时间" class="yh-badge yh-badge-plain">{{ o.时间 }}</span></div><p v-if="o.概况" class="yh-world-main">{{ o.概况 }}</p></li></ul></details>
</template>

<template v-else>
<ul v-if="metricEntries.length > 0" class="yh-world-grid"><li v-for="[name, m] in metricEntries" :key="name" class="yh-world-card yh-metric-card"><div class="yh-metric-top"><div class="yh-metric-head"><span class="yh-metric-name">{{ name }}<span v-if="diff变更指标.has(name)" class="yh-diff-dot" title="本轮有更新"></span></span><span v-if="m.范围" class="yh-world-delta yh-metric-scope">{{ m.范围 }}</span></div><div class="yh-world-card-actions"><button class="yh-world-act" @click="startWorldEdit('指标', name)"><PhPencilSimple :size="12" weight="regular" /></button><button class="yh-world-act" :class="{ 'is-confirm': pendingDeleteKey === `world:指标:${name}` }" :title="pendingDeleteKey === `world:指标:${name}` ? '再点一次确认删除' : '删除'" @click="requestRemoveWorldItem('指标', name)"><PhTrash :size="12" weight="regular" /></button></div></div><div class="yh-metric-main"><span class="yh-metric-value">{{ m.值 }}</span><span class="yh-metric-trend">{{ trendArrow(m.趋势) }} {{ m.趋势 }}</span></div><p v-if="m.说明" class="yh-metric-note">{{ m.说明 }}</p></li></ul>
<p v-else class="yh-mini-empty">暂无指标</p>
</template>
</details>
</div>
</section>
</div>
</div>
</section>
</div>
</template>

<style lang="scss" src="./面板样式.scss"></style>
