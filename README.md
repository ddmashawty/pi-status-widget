# pi-status-widget

pi（[pi-coding-agent](https://github.com/earendil-works/pi-mono)）的中文状态栏扩展：在输入框上方常驻显示一行

```
📅 2026年8月18日 周二  🕐 11:18:31  ☀️ 长沙市 32°C 大部晴朗  💰 余额 ¥21.61
```

- 📅 **日期** — 中文格式（含星期）
- 🕐 **时间** — 每秒刷新
- ⛅ **天气** — Open-Meteo（免 key），默认按 IP 自动定位，城市名与天气同源；也可手动指定城市
- 💰 **余额** — 当前 provider 的 API 账户余额（已内置 DeepSeek / OpenRouter / SiliconFlow 适配器）

窄终端自动精简：依次隐藏秒 → 星期 → 余额 → 天气，最后截断。

## 安装

```bash
pi install git:github.com/<你的用户名>/pi-status-widget@v1.0.0
```

或直接加入 `~/.pi/agent/settings.json` 的 `packages` 字段后执行 `pi update --extensions`：

```json
{
  "packages": ["git:github.com/<你的用户名>/pi-status-widget@v1.0.0"]
}
```

安装后 `/reload` 或重启 pi 生效。

## 配置

配置文件 `~/.pi/agent/status-widget.json`（不存在时使用默认值）：

```json
{
  "location": "auto",
  "city": "上海",
  "weatherRefreshMinutes": 30,
  "balanceProvider": "auto",
  "balanceRefreshSeconds": 60
}
```

| 字段 | 默认值 | 说明 |
|------|--------|------|
| `location` | `"auto"` | `auto`=按 IP 自动定位（推荐）；`manual`=使用手动城市或坐标 |
| `city` | `""` | `manual` 模式下的城市名（中文），或用 `latitude`/`longitude` 直接指定坐标 |
| `weatherRefreshMinutes` | `30` | 天气刷新间隔（分钟） |
| `balanceProvider` | `"auto"` | `auto`=当前 provider；`off`=不显示余额；或 `deepseek`/`openrouter`/`siliconflow` |
| `balanceRefreshSeconds` | `60` | 余额查询最小间隔（秒），避免频繁请求 |

## 命令

- `/status` — 显示/隐藏状态栏（不带参数切换）
- `/status on` / `/status off` — 指定显示或隐藏

## 数据源（全部免费、无需 API key）

| 数据 | 服务 |
|------|------|
| IP 定位 | [ipinfo.io](https://ipinfo.io) |
| 中文地理编码 | [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) |
| 天气 | [Open-Meteo](https://open-meteo.com) |
| 余额 | 各 provider 官方接口（DeepSeek `/user/balance`、OpenRouter `/api/v1/credits`、SiliconFlow `/v1/user/info`） |

## 开源许可

MIT
