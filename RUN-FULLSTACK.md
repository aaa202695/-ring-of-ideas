# 观念年轮前后端启动说明

仓库根目录同时包含 Next.js 前端、Python 后端、测试数据和启动脚本。

## 1. 环境要求

- Node.js 20+
- Python 3.11+
- Windows PowerShell 或其他可运行 PowerShell 的环境

后端仅使用 Python 标准库，不需要额外安装 Python 依赖。

## 2. 配置环境变量

```powershell
Copy-Item .env.example .env
```

按需填写知乎和 DeepSeek 配置。`.env` 包含密钥，不应提交到 Git。

## 3. 安装前端依赖

```powershell
npm.cmd ci
```

## 4. 一次性启动前后端

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-fullstack.ps1
```

脚本会自动寻找空闲端口，并启动 Next.js 前端和 Python HTTP API。

## 5. 分别启动

后端：

```powershell
python -m zhihu_api.server --host 127.0.0.1 --port 8787 --data-dir .\data
```

前端：

```powershell
$env:BACKEND_API_URL = "http://127.0.0.1:8787"
npm.cmd run dev -- --hostname 127.0.0.1 --port 3000
```

## 6. 刘看山口吻总结

口吻总结已缓存在 `data/voice-summaries.json`。普通运行不会调用 DeepSeek。

只有在年度洞察、主题摘要或提示词发生变化后，才需要重新生成：

```powershell
python -m zhihu_api.voice_summaries --data-dir .\data
```

生成器会按内容哈希跳过未变化的话题，未变化时产生 0 次模型调用。

## 7. 验证

```powershell
python -m unittest discover -s tests -v
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
```

注意：不要在前端开发服务运行时执行 `next build`，两者共用 `.next` 目录。需要验证生产构建时，应先停止开发服务。
