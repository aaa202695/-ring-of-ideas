# 观念年轮 · Rings of Discourse

> 输入一个中文话题，看见知乎十年讨论长成的年轮——新词在哪一年冒出来，旧词在哪一年消失，共识在哪一年断裂。

知乎黑客松 S3 参赛作品 · 赛道 AI×知识与探索。

## 启动

```bash
npm install
cp .env.example .env.local   # 按需填写，无密钥时使用预置数据
npm run dev                  # http://localhost:3000
```

构建与运行：

```bash
npm run build
npm start
```

代码检查：

```bash
npm run lint
```

## 数据采集（离线）

```bash
cp .env.example .env.local    # 填入 ZHIHU_ACCESS_SECRET
npm run collect -- --slug=remote-work   # 只采一个话题；省略 --slug 跑全部
```

- 查询矩阵在 `data/queries.json`（话题 × 年份 × 同义变体）。
- 原始响应缓存到 `data/cache/zhihu/`（不提交）；命中缓存不再请求。
- 归一化结果写入 `data/raw/<slug>/<year>.json`，统计写入 `data/raw/<slug>/stats.json`。
- 去广告 / 去重 / 相关性规则集中在 `lib/filter.ts`，可配置。


## 目录

```
app/          # Next.js App Router 页面与 API
components/   # 组件（年轮、年份卡、UI）
lib/          # 类型、数据读取、知乎 API client、LLM 客户端
data/         # 预置话题静态 JSON、原始采集数据（cache 不提交）
scripts/      # 离线采集 / 分析 / 策展 / 校验脚本
public/       # 静态资源
```

## 技术栈

Next.js 15（App Router）· TypeScript · Tailwind CSS · Framer Motion · 原生 SVG。无数据库、无 UI 组件库、无登录系统。

## 环境变量

见 `.env.example`：`ZHIHU_ACCESS_SECRET`、`LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`。仅 Live 模式与离线分析脚本需要；预置话题不依赖网络。

## 完整前后端启动

当前版本通过 `BACKEND_API_URL` 连接同工作区的 Python API。后端启动、知乎开放平台配置、接口说明和验证命令见：

```text
..\RUN-FULLSTACK.md
```

页面默认从 `/api/backend/catalog` 获取八个话题，点击发送时再按 slug 获取完整话题；输入库外话题则请求 `/api/backend/live`。

## 知乎账号 OAuth

登录入口位于首页右上角，服务端路由如下：

```text
/api/auth/zhihu/start
/api/auth/zhihu/callback
/api/auth/zhihu/session
/api/auth/zhihu/logout
```

需要在部署平台配置以下服务端环境变量：

```text
ZHIHU_OAUTH_APP_ID
ZHIHU_OAUTH_APP_KEY
ZHIHU_ACCESS_SECRET
ZHIHU_OAUTH_REDIRECT_URI
```

`ZHIHU_OAUTH_REDIRECT_URI` 应为部署后的公网 HTTPS 地址，例如
`https://example.com/api/auth/zhihu/callback`，并和知乎项目后台登记值完全一致。`localhost` 只能预览页面，不能完成真实知乎登录。

App Key、Access Secret 和 OAuth Token 均不会返回浏览器。当前 OAuth Token 保存在 Next.js 服务进程内存中，重启后需要重新登录；多实例部署若需要共享登录态，应改为 Redis 或数据库会话。该接口是知乎黑客松联调基线：回调可能不携带 `state`，且当前没有 refresh token、撤销授权或 PKCE。
