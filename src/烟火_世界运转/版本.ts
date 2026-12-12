export const 版本号 = 'v2.10.1';

const 兜底 = { commit: 'dev', 构建时间: 'dev' };

function 取构建信息() {
  try {
    return typeof __构建信息__ === 'undefined' ? 兜底 : __构建信息__;
  } catch {
    return 兜底;
  }
}

export function 版本标签(): string {
  const { commit, 构建时间 } = 取构建信息();
  return `${版本号} (${commit} · 构建 ${构建时间})`;
}
