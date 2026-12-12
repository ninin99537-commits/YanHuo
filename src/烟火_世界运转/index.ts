import { setActivePinia } from 'pinia';
import { pinia } from './pinia';
import { getSettings } from './settings';
import { captureConsole, STORAGE_KEY, useDebugStore, useStateStore } from './state';
import { updateWorld, 取消世界推进, 当前推进锚点, 切分支应忽略 } from './update';
import { syncWorldbookEntry } from './inject';
import { useHost } from './host';
import { 有世界数据 } from './世界数据';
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

function clearPendingRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
}
function clearPendingTick() {
  if (tickTimer) clearTimeout(tickTimer);
  tickTimer = null;
}
function invalidateWork() {
  epoch++;
  pendingLatest = false;
  clearPendingTick();
  取消世界推进();
}
async function reloadAndSync() {
  const ticket = epoch;
  useStateStore().reload();
  const settings = getSettings();
  if (!settings.启用运转) return;
  const result = await syncWorldbookEntry(useStateStore().data, settings.运转.注入世界书条目, settings);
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
async function runLatest() {
  if (busy) { pendingLatest = true; return; }
  busy = true;
  const ticket = epoch;
  try {
    const result = await updateWorld();
    if (ticket !== epoch) return;
    if (result.状态 === '已提交' || result.状态 === '待同步') clearPendingRefresh();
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
    if (busy) { pendingLatest = true; return; }
    const replyText = createTextFilter(settings.标签)(String(latest.message || '')).replace(/[\r\n\t]+/g, '').trim();
    const minLen = Math.max(0, settings.运转.自动推进最短字数 ?? 200);
    if (minLen > 0 && replyText.length < minLen) {
      console.warn(`[烟火] 最新正文回复过短(过滤后 ${replyText.length}字 < 阈值 ${minLen}字), 疑似被截断, 已跳过本次自动推进`);
      return;
    }
    const frequency = Math.max(1, settings.运转.更新频率);
    if (frequency > 1) {
      const lastId = useHost().chat.lastMessageId();
      const from = Math.max(0, (useStateStore().data.处理到楼层 ?? 0) + 1);
      if (lastId >= from) {
        const fresh = useHost().chat.messages(`${from}-${lastId}`, { role: 'assistant' }).filter(m => m.role === 'assistant' && !m.is_hidden);
        const count = settings.运转.慢一步 ? Math.max(0, fresh.length - 1) : fresh.length;
        if (count < frequency) return;
      }
    }
  } catch { return; }
  await runLatest();
}

$(() => {
  useHost().events.onMessageReceived((message_id: number) => {
    clearPendingTick();
    const ticket = epoch;
    tickTimer = setTimeout(() => {
      tickTimer = null;
      if (ticket === epoch) handleMessageReceived(message_id).catch(e => console.error('[烟火] 消息处理失败:', e));
    }, 1800);
  });
  useHost().events.onMessageDeleted(() => {
    invalidateWork();
    clearPendingRefresh();
    const ticket = epoch;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (ticket === epoch) refreshAfterFloorChange();
    }, 2000);
  });
  useHost().events.onMessageSwiped((messageId?: number) => {
    let lastId = -1;
    try { lastId = useHost().chat.lastMessageId(); } catch { /* ignore */ }
    if (切分支应忽略(messageId, { activeAnchor: 当前推进锚点(), loadedAnchor: useStateStore().data.锚点楼层, slowStep: getSettings().运转.慢一步, lastMessageId: lastId })) return;
    clearPendingRefresh();
    refreshAfterFloorChange();
  });
  let lastChatId: string | null = null;
  try { lastChatId = useHost().chat.currentChatId(); } catch { /* ignore */ }
  useDebugStore().恢复();
  useHost().events.onChatChanged((newChatId: string) => {
    if (lastChatId !== newChatId) { lastChatId = newChatId; handleChatChanged(); }
  });
  setTimeout(() => {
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
