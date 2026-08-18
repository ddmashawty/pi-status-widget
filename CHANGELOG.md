# Changelog

## [1.0.0] - 2026-08-18

### Added
- 输入框上方中文状态栏：📅 日期（含星期）🕐 时间（每秒刷新）⛅ 天气 💰 API 余额
- 天气默认按 IP 自动定位（ipinfo.io + Open-Meteo 中文地理编码），城市名与天气同源；支持 `manual` 模式手动指定城市或坐标
- 余额查询适配器：DeepSeek（`/user/balance`）、OpenRouter（`/api/v1/credits`）、SiliconFlow（`/v1/user/info`），默认跟随当前 provider，每轮对话结束自动刷新
- `/status` 开关命令（`/status on|off` 指定状态）
- 窄终端自动精简：依次隐藏秒 → 星期 → 余额 → 天气 → 截断
- 配置文件 `~/.pi/agent/status-widget.json` 可调城市、定位方式、刷新间隔、余额来源
