# 声叙 · 多角色有声书工作台

把导入的小说章节变成多角色有声书：AI 云端校对说话人、自动创建角色并配音色、全书同一角色同一声音、批量生成、网页内整章试听、WAV/MP3 导出，以及可以边读边给段落配角色的阅读页。

- 公开演示（打开即用，零实时调用）：https://shengxu-demo-pfykrmmu7el.qoder.website
- 参赛作品：2026 Qoder 高校创造力大赛 · LifeHack 生活娱乐赛道

## 快速开始

需要 Node.js ≥ 20。浏览器验收套件另需本机安装 Chrome（默认路径 `C:/Program Files/Google/Chrome/Application/chrome.exe`）。

```bash
npm install
```

### 本机完整版（真实合成）

```bash
cp .env.example .env   # 填入 DASHSCOPE_API_KEY；也可启动后在设置面板配置
npm start              # http://127.0.0.1:54230
```

密钥只保存在本机后端（`.env` 或 `data/config.json`），不回显浏览器、不进入前端代码。设置面板可更换校对大模型与 TTS 模型、兼容接口地址。每次整章上传与合成都需要在弹窗中明确同意后才提交。

### 演示模式（真实回执回放，不联网、不计费）

```bash
npm run start:demo     # http://127.0.0.1:54230，内置《灯塔来信》69 段样章
```

### 静态演示站（纯前端，可部署到任意静态托管）

```bash
npm run build:demo-site   # 产出 demo-site/public
```

产物即公开演示站的内容：音频与 AI 校对结果均为千问真实模型的预生成回放；改写回放资产之外的文本会被明确拒绝。

## 测试

```bash
npm test                      # 56 项 Node 测试（模型/音频/服务端/设置/演示）
npm run test:browser:api      # 配置态全链路（本地夹具，零付费）
npm run test:browser:settings # 模型与接口自选面板
npm run test:browser:reader   # 阅读页边读边配角色
npm run test:browser:demo     # 演示模式浏览器验收
npm run test:browser:demo-static  # 静态站全链路（自托管，零外部请求）
npm run test:browser:clone    # 假麦克风克隆链路（本地夹具，零付费）
npm run test:browser -- http://127.0.0.1:54230  # 未配置后端验收（先 npm start 且不留密钥）
```

所有自动化测试只使用本地夹具或预生成回放，不产生任何付费调用。

## 目录结构

| 路径 | 职责 |
|---|---|
| `server.mjs` | 本机后端：同源本地 API、密钥保管、千问 TTS/校对调用、回执落盘 |
| `web/` | 前端：三栏工作台、阅读页、设置面板、播放器与导出 |
| `audio.mjs` | WAV 拼接、停顿与 MP3 编码辅助 |
| `preview.mjs` | 启动入口（`--demo` 切换回放数据目录） |
| `tools/` | `build-demo.mjs` 从真实回执提取回放资产；`build-demo-site.mjs` 构建静态站 |
| `tests/` | Node 测试与 Playwright 真浏览器验收 |
| `demo-assets/` | 69 段真实合成 WAV 与 manifest（回放资产源） |
| `data-demo/` | 演示模式运行数据（`start:demo` 使用） |
| `data/` | 本机运行数据与密钥配置（git 忽略，不入库） |

## 安全与计费约定

- 真实密钥绝不入库：`.env`、`data/` 均在 `.gitignore` 中；仓库只含空模板 `.env.example`。
- 浏览器只调用同源本地 API；云端调用一律由本机后端发起。
- 演示与测试零付费；真实合成逐次显式授权，失败不自动重试。