# 观念年轮 · Rings of Discourse

输入一个中文话题，查看知乎长期讨论形成的年轮；识别主题迁移、新词、退场词、转折点和年度变化，并以刘看山的口吻生成总结。

## 技术栈

- Next.js 15 + React 19 + TypeScript
- Tailwind CSS
- Three.js
- Python 标准库 HTTP API
- DeepSeek 云端 API（仅离线生成口吻总结）

## 快速启动

```powershell
Copy-Item .env.example .env
npm.cmd ci
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-fullstack.ps1
```

详细的环境变量、分别启动、验证和口吻总结再生成方式见 [RUN-FULLSTACK.md](RUN-FULLSTACK.md)。

## 目录

```text
app/          Next.js 页面与后端代理
components/   树形场景、年轮图和交互组件
lib/          类型、数据读取、年轮与树形生成逻辑
zhihu_api/    Python HTTP API、规则分析和 DeepSeek 批处理生成器
tests/        Python 后端与接口测试
data/         预设话题、原始数据和刘看山口吻缓存
public/       静态资源和刘看山动画素材
scripts/      数据采集与校验脚本
```

## 主要内容

- 年度洞察使用确定性规则生成，包含主题占比、新词、退场词、转折点、证据 ID 和置信度。
- `data/voice-summaries.json` 缓存每个话题、年份和主题的刘看山口吻总结。
- 口吻总结按内容哈希缓存；数据和提示词未变化时不会调用模型。
- DeepSeek API Key 只由 Python 后端读取，不进入浏览器代码。
- 规则总结和口吻总结都有回退路径，云端服务不可用不影响基础页面。

## 验证

```powershell
python -m unittest discover -s tests -v
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
```

不要在前端开发服务运行时执行 `next build`，两者共用 `.next` 目录。
