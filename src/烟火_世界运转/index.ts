import { setActivePinia } from 'pinia';
import { pinia } from './pinia';
import { flushSettings, getSettings } from './settings';
import { captureConsole, restoreConsole, STORAGE_KEY, useDebugStore, useStateStore } from './state';
import { updateWorld, 取消世界推进, 当前推进锚点, 切分支应忽略, 正在推进 } from './update';
import { syncWorldbookEntry } from './inject';
import { useHost } from './host';
import { 有世界数据 } from './世界数据';
import { 最近读取失败 } from './保存世界状态';
import { 版本标签 } from './版本';
import { createTextFilter } from '../共用/楼层标签过滤';
import { 设提示条模式, 重置提示条状态 } from './toast';
import './悬浮球界面';

setActivePinia(pinia);
captureConsole();
try { 设提示条模式(getSettings().运转.提示条模式); } catch { /* ignore */ }

let epoch = 0;
let busy = false;
let pendingLatest = false;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let tickTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let bootTimer: ReturnType<typeof setTimeout> | null = null;
const eventDisposers: Array<() => void> = [];

function registerDisposer(handle: unknown) {
  if (typeof handle === 'function') eventDisposers.push(handle as () => void);
  else if (handle && typeof (handle as { stop?: unknown }).stop === 'function') eventDisposers.push(() => (handle as { stop: () => void }).stop());
}

function clearPendingRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
}
function clearPendingTick() {
  if (tickTimer) clearTimeout(tickTimer);
  tickTimer = null;
}
function clearPendingRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}
function invalidateWork() {
  epoch++;
  pendingLatest = false;
  clearPendingTick();
  clearPendingRetry();
  取消世界推进();
}
async function reloadAndSync() {
  const ticket = epoch;
  useStateStore().reload();
  // 读档失败：不同步世界书 —— 空世界会让 syncWorldbookEntry 把烟火条目删掉
  if (最近读取失败()) { console.warn('[烟火] 读取世界状态失败，本次不刷新界面也不同步世界书（保留现有条目）'); return; }
  const settings = getSettings();
  if (!settings.启用运转) return;
  // 归属守卫：切聊天/分支/删楼后 epoch 已变，旧同步不得写进新书
  const result = await syncWorldbookEntry(useStateStore().data, settings.运转.注入世界书条目, settings, () => ticket === epoch);
  if (ticket === epoch && result.状态 === '待同步') console.warn(`[烟火] ${result.说明}`);
}
function handleChatChanged() {
  invalidateWork();
  clearPendingRefresh();
  重置提示条状态();
  try { 设提示条模式(getSettings().运转.提示条模式); } catch { /* ignore */ }
  useDebugStore().clear();
  useDebugStore().恢复();
  reloadAndSync().catch(e => console.error('[烟火] 切聊天重载失败:', e));
}
function refreshAfterFloorChange() {
  invalidateWork();
  重置提示条状态();
  reloadAndSync().catch(e => console.error('[烟火] 删楼/切分支后重载失败:', e));
}
/** 待同步重试：只重跑世界书同步，不重新调用世界模型；最多 3 次，退避 3s/6s/9s */
async function retryWorldbookSync(ticket: number, attempt: number) {
  retryTimer = null;
  if (ticket !== epoch) return;
  try {
    const stateStore = useStateStore();
    stateStore.reload();
    if (最近读取失败()) return;
    const s = getSettings();
    if (!s.启用运转) return;
    const r = await syncWorldbookEntry(stateStore.data, s.运转.注入世界书条目, s, () => ticket === epoch);
    if (r.状态 !== '待同步') return;
    console.warn(`[烟火] 世界书待同步重试 ${attempt}/3 仍未成功：${r.说明}`);
    if (attempt < 3 && ticket === epoch) scheduleWorldbookRetry(ticket, attempt + 1);
  } catch (e) {
    console.warn('[烟火] 世界书待同步重试失败:', e);
  }
}
function scheduleWorldbookRetry(ticket: number, attempt: number) {
  retryTimer = setTimeout(() => { retryWorldbookSync(ticket, attempt).catch(() => {}); }, attempt * 3000);
}
async function runLatest() {
  if (busy || 正在推进()) { pendingLatest = true; return; }
  busy = true;
  const ticket = epoch;
  try {
    const result = await updateWorld();
    if (ticket !== epoch) return;
    if (result.状态 === '已提交' || result.状态 === '待同步') clearPendingRefresh();
    if (result.状态 === '待同步') {
      clearPendingRetry();
      scheduleWorldbookRetry(ticket, 1);
    } else if (result.状态 === '已提交') clearPendingRetry();
  } finally {
    busy = false;
    if (pendingLatest && ticket === epoch) { pendingLatest = false; await runLatest(); }
  }
}
async function handleMessageReceived(message_id: number) {
  const settings = getSettings();
  if (!settings.启用运转 || !settings.运转.自动更新) return;
  if (!Number.isFinite(message_id) || message_id <= 0) {
    console.info('[烟火] 跳过开场白楼层(#0)的自动推进（如需从开场白初始化，可手动点击推进）');
    return;
  }
  try {
    const latest = useHost().chat.messages(message_id).at(-1);
    if (!latest || latest.message_id <= 0 || latest.role !== 'assistant' || latest.is_hidden) return;
    if (busy || 正在推进()) { pendingLatest = true; return; }
    const replyText = createTextFilter(settings.标签)(String(latest.message || '')).replace(/[\r\n\t]+/g, '').trim();
    const minLen = Math.max(0, settings.运转.自动推进最短字数 ?? 200);
    if (minLen > 0 && replyText.length < minLen) {
      console.warn(`[烟火] 最新正文回复过短(过滤后 ${replyText.length}字 < 阈值 ${minLen}字), 疑似被截断, 已跳过本次自动推进`);
      return;
    }
    // 更新频率（每 N 条可见 AI 回复）由 update.ts 读取 (上次, anchor] 小区间内的可见 assistant 条数判定（不扫全量历史）
  } catch { return; }
  await runLatest();
}

$(() => {
  registerDisposer(useHost().events.onMessageReceived((message_id: number) => {
    clearPendingTick();
    const ticket = epoch;
    tickTimer = setTimeout(() => {
      tickTimer = null;
      if (ticket === epoch) handleMessageReceived(message_id).catch(e => console.error('[烟火] 消息处理失败:', e));
    }, 1800);
  }));
  registerDisposer(useHost().events.onMessageDeleted(() => {
    invalidateWork();
    clearPendingRefresh();
    const ticket = epoch;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (ticket === epoch) refreshAfterFloorChange();
    }, 2000);
  }));
  registerDisposer(useHost().events.onMessageSwiped((messageId?: number) => {
    let lastId = -1;
    try { lastId = useHost().chat.lastMessageId(); } catch { /* ignore */ }
    if (切分支应忽略(messageId, { activeAnchor: 当前推进锚点(), loadedAnchor: useStateStore().data.锚点楼层, slowStep: getSettings().运转.慢一步, lastMessageId: lastId })) return;
    clearPendingRefresh();
    refreshAfterFloorChange();
  }));
  let lastChatId: string | null = null;
  try { lastChatId = useHost().chat.currentChatId(); } catch { /* ignore */ }
  useDebugStore().恢复();
  registerDisposer(useHost().events.onChatChanged((newChatId: string) => {
    if (lastChatId !== newChatId) { lastChatId = newChatId; handleChatChanged(); }
  }));
  bootTimer = setTimeout(() => {
    bootTimer = null;
    try {
      const store = useStateStore();
      const meta = useHost().vars.get({ type: 'chat' })?.[STORAGE_KEY];
      const hasSnapshots = Array.isArray(meta?.快照楼层) && meta.快照楼层.length > 0;
      if (hasSnapshots && !有世界数据(store.data)) reloadAndSync().catch(e => console.error('[烟火] 启动补读失败:', e));
      else if (有世界数据(store.data)) reloadAndSync().catch(e => console.error('[烟火] 启动同步失败:', e));
    } catch { /* ignore */ }
  }, 3000);
  console.info(`[烟火] 世界运转系统已加载 ${版本标签()}`);
});

$(window).on('pagehide', () => {
  try { flushSettings(); } catch { /* ignore */ }
  if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; }
  clearPendingRefresh();
  try { invalidateWork(); } catch { clearPendingTick(); clearPendingRetry(); }
  while (eventDisposers.length > 0) {
    try { eventDisposers.pop()?.(); } catch { /* ignore */ }
  }
  restoreConsole();
});
