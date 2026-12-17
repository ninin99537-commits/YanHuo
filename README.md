# 烟火 · 世界运转系统 (Yanhuo)

一个 SillyTavern 原生扩展（第三方扩展，不再依赖酒馆助手脚本系统）。**彼方记录"小事件"——具体 NPC 的个人生活与行踪；
烟火只记"大事件"——组织、群体、地区、天时与远方变化。**
两边尺度分工明确，互不抢地盘。

每次 AI 完成正文回复后（频率可配），用独立的 OpenAI 兼容 API 请求世界引擎，
推进世界状态并把一份**公开摘要**写进角色卡主世界书，供主 AI 保持世界的真实感。

---

## 装进 SillyTavern（原生扩展）

在 **酒馆 → 扩展（Extensions）→ 安装扩展（Install Extension）** 里填本仓库地址：

`https://github.com/ninin99537-commits/YanHuo`

发布仓根目录的 `manifest.json` 已指向 `dist/烟火_世界运转/index.js`，安装器克隆仓库后可直接加载。

> 这是原生扩展，不再需要酒馆助手。旧版「烟火」酒馆助手脚本请停用，避免出现两个悬浮球。设置与聊天快照存放在酒馆原生变量（`extension_settings.variables.global` / `chat_metadata.variables` / `message.variables`），旧数据继续可用。


## 从源码构建

```bash
pnpm install
pnpm build          # 产出 dist/烟火_世界运转/index.js
```

`pnpm build:dev` 带 sourcemap；`pnpm watch` 是开发监听。

> 仓库里**不含**测试、设计文档、其它插件。那些在开发用的完整仓库里。

## 目录

```
src/烟火_世界运转/               本脚本的全部源码
  README.md                     **详细文档在这里**（工作原理、消息结构、字段、机制）
  index.ts                      入口
  prompts.ts                    提示词引擎
  update.ts                     一次推进的流水线
  世界字段表.ts                  世界数据的字段事实来源
  保存世界状态.ts / 世界数据.ts   状态的存取与形状
  公开摘要.ts                    写进世界书的那份投影（脱敏，只给主 AI 用）
  worldbook-read.ts             读世界书（会排除自己与别的插件的常驻条目）
  悬浮球界面.vue / 面板相关      界面
src/共用/                       与本脚本无关的共享层（楼层快照内核、世界书求值等）
@types/                         酒馆助手与酒馆接口的类型声明（构建需要）
dist/烟火_世界运转/index.js      构建产物（引子直接加载它）
```

## 与其它脚本的关系

- **不依赖**彼方或剧情导演。三者都写各自的常驻世界书条目。
- 读世界书时会**排除自己和别的插件（彼方 / 剧情导演）写的常驻条目** ——
  那是"上一轮的推演结论"，不是世界设定；当设定用就是自我反馈。

## 许可

见 `LICENSE`。
