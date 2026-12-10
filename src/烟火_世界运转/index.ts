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
try {
  设提示条模式(getSettings().运转.提示条模式);
} catch {
  // 酒馆 API 未就绪时保持默认档，后续推进前会再同步
}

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
  const data = useStateStore().data;
  const result = await syncWorldbookEntry(data, settings.运转.注入世界书条目, settings);
  if (ticket !== epoch) return; // 已换聊天/分支的晚结果不驱动当前界面
  if (result.状态 === '待同步') console.warn(`[烟火] ${result.说明}`);
}
function handleChatChanged() {
  invalidateWork();
  clearPendingRefresh();
  重置提示条状态();
  try {
    设提示条模式(getSettings().运转.提示条模式);
  } catch {
    // 忽略
  }
  useDebugStore().clear();
  useDebugStore().恢复();
  reloadAndSync().catch(error => console.error('[烟火] 切聊天重载失败:', error));
}
function refreshAfterFloorChange() {
  invalidateWork();
  重置提示条状态();
  reloadAndSync().catch(error => console.error('[烟火] 删楼/切分支后重载失败:', error));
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
    // 忙碌期间可能来了多条回复；只跑最新请求，它会完整收集此前未处理楼层。
    if (pendingLatest && ticket === epoch) {
      pendingLatest = false;
      await runLatest();
    }
  }
}
async function handleMessageReceived(message_id: number) {
  const settings = getSettings();
  if (!settings.启用运转 || !settings.运转.自动更新) return;
  // 楼层 #0 是角色卡开场白：进入新聊天或切换/重滑开场白时酒馆也会触发 MESSAGE_RECEIVED(0)，不自动推进
  if (!Number.isFinite(message_id) || message_id <= 0) {
    console.info('[烟火] 跳过开场白楼层(#0)的自动推进（如需从开场白初始化，可手动点击推进）');
    return;
  }
  try {
    const latest = useHost().chat.messages(message_id).at(-1);
    if (!latest || latest.message_id <= 0 || latest.role !== 'assistant' || latest.is_hidden) return;
    if (busy) { pendingLatest = true; return; }
    const filter = createTextFilter(settings.标签);
    const replyText = filter(String(latest.message || '')).replace(/[\r\n\t]+/g, '').trim();
    const minLength = Math.max(0, settings.运转.自动推进最短字数 ?? 200);
    if (minLength > 0 && replyText.length < minLength) {
      console.warn(`[烟火] 最新正文回复过短(过滤后 ${replyText.length}字 < 阈值 ${minLength}字), 疑似被截断, 已跳过本次自动推进`);
      return;
    }
    const frequency = Math.max(1, settings.运转.更新频率);
    if (frequency > 1) {
      const world = useStateStore().data;
      const lastId = useHost().chat.lastMessageId();
      const from = Math.max(0, (world.处理到楼层 ?? 0) + 1);
      if (lastId >= from) {
        const fresh = useHost().chat.messages(`${from}-${lastId}`, { role: 'assistant' }).filter(message => message.role === 'assistant' && !message.is_hidden);
        const 可分析新增数 = settings.运转.慢一步 ? Math.max(0, fresh.length - 1) : fresh.length;
        if (可分析新增数 < frequency) return;
      }
    }
  } catch { return; }
  await runLatest();
}

$(() => {
  useHost().events.onMessageReceived((message_id: number) => {
    clearPendingTick();
    const ticket = epoch;
    // 错峰防抖(1800ms，与彼方 1000ms / 剧情导演 2600ms 错开)，避免三家同毫秒齐扫世界书卡顿主线程
    tickTimer = setTimeout(() => {
      tickTimer = null;
      if (ticket !== epoch) return;
      handleMessageReceived(message_id).catch(error => console.error('[烟火] 消息处理失败:', error));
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
    try { lastId = useHost().chat.lastMessageId(); } catch { /* 忽略 */ }
    if (切分支应忽略(messageId, {
      activeAnchor: 当前推进锚点(),
      loadedAnchor: useStateStore().data.锚点楼层,
      slowStep: getSettings().运转.慢一步,
      lastMessageId: lastId,
    })) return;
    clearPendingRefresh();
    refreshAfterFloorChange();
  });
  let lastChatId: string | null = null;
  try { lastChatId = useHost().chat.currentChatId(); } catch { /* 等首次事件 */ }
  useDebugStore().恢复();
  useHost().events.onChatChanged((new_chat_id: string) => {
    if (lastChatId !== new_chat_id) {
      lastChatId = new_chat_id;
      handleChatChanged();
    }
  });
  setTimeout(() => {
    try {
      const store = useStateStore();
      const meta = useHost().vars.get({ type: 'chat' })?.[STORAGE_KEY];
      const hasSnapshots = Array.isArray(meta?.快照楼层) && meta.快照楼层.length > 0;
      if (hasSnapshots && !有世界数据(store.data)) reloadAndSync().catch(error => console.error('[烟火] 启动补读失败:', error));
      else if (有世界数据(store.data)) reloadAndSync().catch(error => console.error('[烟火] 启动同步失败:', error));
    } catch { /* 聊天尚未就绪 */ }
  }, 3000);
  console.info(`[烟火] 世界运转系统已加载 ${版本标签()}`);
});
