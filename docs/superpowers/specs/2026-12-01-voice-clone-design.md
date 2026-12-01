# 克隆音色功能设计（声叙 · 本机完整版）

日期：2026-12-01
状态：设计已获用户分段确认（§1 架构与数据合同、§2 录音交互与授权/计费、§3 错误处理与测试）
范围：仅本机完整版（voice-studio 服务端＋工作室前端）。公开演示站为静态回放、无后端，不做克隆，也不预生成克隆回放章节。

## 1. 背景与平台合同

声叙现有链路：角色 → 音色（官方目录 10 音）→ 千问 TTS 合成 → 章内播放/导出。本功能新增「网页录音 → 音色复刻 → 克隆音色入目录 → 指派角色配音」子系统。

平台事实（2026-12-01 官方文档核对）：
- 复刻接口：`POST {base}/api/v1/services/audio/tts/customization`，`model: "voice-enrollment"`，`input.action` ∈ create_voice / list_voice / query_voice / update_voice / delete_voice。本平台 base 沿用 TTS 镜像域 `https://maas.qianwenaiapi.com`（由当前 TTS endpoint 尾段 `SpeechSynthesizer` 替换为 `customization` 推导；首次真实调用需实测确认）。
- 创建入参：`target_model`（必须与后续合成模型一致）、`prefix`（仅数字英文字母 ≤10 字符）、`audio`（公网 URL 或 Base64 Data URI，本功能用后者）、可选 `language_hints: ["zh"]`。返回 `output.voice_id`，格式 `{target_model}-{prefix}-{唯一标识}`。
- 状态：DEPLOYING（审核中）→ OK（可用）/ UNDEPLOYED（审核未通过）。创建后需轮询 query_voice。
- 支持复刻的 TTS 模型（北京）：qwen-audio-3.1-tts-plus、qwen-audio-3.1-tts-flash、qwen-audio-3.0-tts-plus、qwen-audio-3.0-tts-flash。本项目默认模型 qwen-audio-3.1-tts-flash 在列。
- 样本要求：WAV(16-bit)/MP3/M4A；推荐 10–20 秒、最长 60 秒；≤10MB；≥16kHz；单声道或双声道（仅处理首声道）；至少 5 秒连续清晰朗读。
- 计费：创建/查询/更新/删除免费；用克隆音色合成按 target_model 计费（与官方音色同价）。配额：每账号 1000 个自定义音色，长期有效，删除释放配额。
- 文档入口：https://help.aliyun.com/zh/model-studio/voice-clone-design-http-api 、https://www.alibabacloud.com/help/zh/model-studio/voice-cloning-user-guide

## 2. 架构与数据合同（§1 已确认）

集成方案：独立音色库模块（服务端存储＋三个同源 API＋录音弹窗）。合成链路零改动（voice ID 透传）。

### 2.1 存储
新文件 `data/cloned-voices.json`：数组，每项 `{ id, name, prefix, targetModel, status, createdAt }`。
- `id`：平台返回 voice_id；`name`：用户中文名（≤12 字，仅展示）；`prefix`：服务端自动生成，规则 `sx`＋6 位随机小写字母数字（共 8 字符，满足 ≤10 且仅字母数字）；`targetModel`：创建时的 cfg.model；`status`：OK / DEPLOYING / UNDEPLOYED（UNDEPLOYED 不入库，见 §4）；`createdAt`：毫秒时间戳。
- 演示模式（demo=true）不启用克隆 API（返回 400/404 明确提示），data-demo 不含克隆数据。

### 2.2 API
- `POST /api/voices/clone`，body `{ name, audio, consent: true }`。
  - 校验：consent 必须 true；name 非空 ≤12 字；audio 为 `data:audio/wav;base64,` 前缀的 Data URI；解码后 ≤10MB；WAV 头解析时长 10–60 秒、16-bit、采样率 ≥16kHz（浏览器产出固定 24kHz 单声道）。
  - target_model = 当前 cfg.model；不在四个支持模型内 → 400 明确提示。
  - customization 地址由 cfg.endpoint 尾段替换推导；cfg.endpoint 不以 `/SpeechSynthesizer` 结尾 → 400 提示当前 TTS 接口不支持复刻。
  - 调 create_voice（language_hints ["zh"]），随后同请求内轮询 query_voice（间隔 1s、上限 60s）：OK → 入库返回完整记录；UNDEPLOYED → 不入库、返回审核未通过原因提示；超时 → 以 DEPLOYING 入库返回。
  - 平台创建失败（如配额满）→ 透传错误摘要，不入库。
- `GET /api/voices/cloned`：返回全部记录；对 DEPLOYING 项顺带 query_voice 刷新一次（免费管理调用），刷新失败保留原状态。
- `DELETE /api/voices/cloned/:id`：先平台 delete_voice，成功后删本地记录；平台失败 → 本地保留并报错。未知 id → 404。

### 2.3 与现有链路接合
- `/api/status` 增加 `cloned` 数组：仅 `targetModel === cfg.model` 的记录（含状态），前端合并进音色下拉，带「克隆」标记；DEPLOYING 项在下拉中禁用态展示。
- 生成校验（server.mjs 现 `voices.some(v => v.id === input.voice)` 处）扩展为：官方目录命中，或克隆记录存在且 status=OK 且 targetModel=cfg.model。合成请求体不变。
- AI 校对（/api/attribute 链路）传给模型的音色目录**不含克隆音色**：克隆仅人工指派。uncast 补配同样仅官方目录。
- 删除克隆后：前端扫描本地草稿，把引用该 id 的角色/段指派清为未配音并 persist；服务端生成校验兜底拒绝失效音色。
- 设置切换自定义 TTS 模型/接口后：targetModel 不匹配的克隆自动从下拉隐藏；音色库面板仍列出全部记录并标注「当前模型不可用」；创建入口在不支持时禁用并显示原因。

## 3. 录音交互与授权/计费（§2 已确认）

### 3.1 入口与音色库面板
- 工作室工具栏「音色库」按钮 → 模态面板：克隆列表（名称、状态徽章 可用/审核中/审核未通过仅 transient 提示、创建时间、删除按钮）＋「克隆新音色」按钮；空态一句引导文案。
- 删除确认弹窗文案：平台侧音色将删除、引用它的角色指派回退未配音。

### 3.2 录音弹窗三步
1. 告知与授权：权利勾选「样本为本人声音或已获声音权利人明确授权；我知悉样本将上传千问 AI 平台审核并用于合成」＋计费说明「创建与审核免费；使用克隆音色合成按当前 TTS 模型计费，与现有生成流程相同、沿用每次生成确认」。未勾选不能录音。
2. 录音：展示约 70 字连贯朗读提示文案；MediaRecorder 采集（webm/opus）；计时器；满 10 秒才允许停止提交（不足 10 秒停止＝放弃重录）；60 秒自动停止；麦克风拒绝/不可用给明确错误，不做文件上传兜底。
3. 本地预听与提交：停止后 decodeAudioData → OfflineAudioContext 重采样 24kHz 单声道 → WAV 16-bit 编码 → 本地播放预听（免费）＋「重录」；填中文名后提交；按钮态「审核中…」；成功入列表，失败给原因。

### 3.3 计费与自动化纪律
- 创建/查询/删除免费但改动账号配额与平台状态：自动化测试一律夹具回放；任何真实创建调用先经用户明确授权（与付费纪律同级）。
- 克隆音色合成不新增计费入口：沿用现有生成确认弹窗与每章上传同意。
- 密钥纪律不变：key 仅服务端持有，浏览器只调同源 API；克隆 API 不返回 key。

## 4. 错误处理（§3 已确认）

全部给可操作中文提示，不静默：
- 麦克风拒绝/无设备：提示检查浏览器权限，不进入录音态。
- 录音 <10 秒：停止提交禁用＋「至少录满 10 秒」；60 秒自动停止并提示上限。
- 解码/编码失败或 WAV >10MB：提示重录（24kHz 单声道 60s ≈2.8MB，正常不超）。
- 创建 4xx：配额满 → 提示先删除旧音色；模型不支持 → 提示不在支持列表；endpoint 不支持 → 提示当前 TTS 接口不支持复刻；其余透传平台错误码摘要。
- UNDEPLOYED：不入库；提示「样本未过审核（常见原因：噪声/多人声/敏感内容），请安静环境重录」。
- 审核超时：DEPLOYING 入库；列表刷新免费转态；审核中不可指派、不可生成（服务端 400 兜底）。
- 删除平台失败：本地保留、提示重试；不本地先删。
- 生成/导出引用已删除或审核中音色：沿用现有 400/409 链路，文案指明「音色已失效，请重新指派」。

## 5. 测试（§3 已确认，零付费）

- Node 测试（fetchImpl 夹具）：创建合同字段（model/action/target_model/prefix 规则/audio Data URI/language_hints）；审核三态轮询与超时入库；列表刷新；删除顺序（平台先本地后）与平台失败保留；生成校验扩展四例（OK 放行／DEPLOYING 拒／未知拒／targetModel 不匹配拒）；status cloned 过滤；AI 校对目录不含克隆；demo 模式克隆 API 禁用；WAV 时长/格式/大小校验边界。
- 浏览器测试：Chrome 假麦克风旗标 `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` ＋夹具服务端；走通 录音→预听→提交→列表→指派→删除回退；授权勾选门禁与 10 秒门禁。
- 回归：`npm test` 全量＋现有浏览器套件（api/settings/reader/demo/demo-static）保持绿。
- 真实验收（用户授权后）：一次真实创建（免费）＋一句合成（付费、单独授权），人工听相似度定稿。

## 6. 不做（YAGNI）

- 不做文件上传兜底、不做 update_voice 重录更新（重录＝新建）、不做一句话试听入口、不做演示站克隆或克隆回放章节、不做跨模型克隆迁移、不做音色库搜索/分页（配额内列表全量）。