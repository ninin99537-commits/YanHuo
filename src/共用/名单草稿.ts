// 共用 · 多行名单文本框草稿 —— 彼方 / 烟火 / 剧情导演 三家共用的 `<textarea>` 双向绑定
// ---------------------------------------------------------------------------
// 为什么不能把 `string[]` 设置直接包成可写 `computed({ get: () => arr.join('\n'), set: v => arr = 解析名单(v) })`:
//   用户输入末尾回车、空行或行尾空格时，`set` 会立刻用 `解析名单` 裁掉空行/空白并赋回新数组；
//   Vue 随之重算 `get()` 并把不含末尾换行的字符串写回 `<textarea>`，导致回车被当场吞掉、无法换行。
//
// 这里统一改为本地 `ref` 草稿：
//   - 草稿变化 → 规范化后仅在数组语义变化时写回设置（按回车/加空行不触发无效落盘）；
//   - 外部设置变化（如切聊天重载、预设恢复）→ 仅当语义数组与当前草稿不一致时才覆盖草稿，保留编辑中的换行与空白。
import { ref, watch, type Ref } from 'vue';
import { 解析名单 } from './世界书排除';
import { 规范标签规则项 } from './楼层标签过滤';

const 同名单 = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export const 规范标签名单 = (列表: readonly string[]): string[] =>
  列表.map(规范标签规则项).filter(Boolean);

export function use名单草稿(
  get: () => string[] | undefined,
  set: (v: string[]) => void,
  规范: (xs: readonly string[]) => string[] = xs => [...xs],
): Ref<string> {
  const draft = ref((get() ?? []).join('\n'));
  watch(draft, value => {
    const 下一份 = 规范(解析名单(String(value ?? '')));
    const 当前 = Array.isArray(get()) ? get()! : [];
    if (!同名单(当前, 下一份)) set(下一份);
  });
  watch(
    get,
    list => {
      const 规范列表 = Array.isArray(list) ? 规范(list) : [];
      if (!同名单(规范(解析名单(draft.value)), 规范列表)) draft.value = 规范列表.join('\n');
    },
    { deep: true },
  );
  return draft;
}
