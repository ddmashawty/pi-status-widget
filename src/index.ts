/**
 * pi-status-widget — pi 中文状态栏扩展（Pi Package）
 *
 * 在输入框上方常驻显示一行：📅 日期  🕐 时间  ⛅ 天气  💰 API 余额
 * - 日期/时间：本地时间，中文格式，每秒刷新
 * - 天气：Open-Meteo（免 key），默认按 IP 自动定位（城市名与天气同源），也可手动配置城市；每 30 分钟刷新
 * - 余额：DeepSeek / OpenRouter / SiliconFlow 的账户余额查询接口
 * - 窄终端自动精简：先隐藏秒/星期，再隐藏余额、天气，最后截断
 *
 * 安装：pi install git:github.com/<user>/pi-status-widget@v1.0.0
 * 配置：~/.pi/agent/status-widget.json（location: auto=IP定位 / manual=手动城市）
 * 开关：/status（不带参数切换，/status on / /status off 指定）
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

// ================= 配置 =================

interface StatusConfig {
	/** 城市名（中文），用于地理编码和显示；也可直接用 latitude/longitude */
	city?: string;
	latitude?: number;
	longitude?: number;
	/** 天气刷新间隔（分钟） */
	weatherRefreshMinutes?: number;
	/** 余额查询来源：auto=当前 provider / off=关闭 / 具体 provider id */
	balanceProvider?: "auto" | "off" | "deepseek" | "openrouter" | "siliconflow";
	/** 余额查询最小间隔（秒），避免频繁请求 API */
	balanceRefreshSeconds?: number;
	/** 定位方式：auto=按 IP 自动定位(默认) / manual=使用下方手动配置的城市或坐标 */
	location?: "auto" | "manual";
}

const CONFIG_PATH = join(homedir(), ".pi", "agent", "status-widget.json");

const DEFAULT_CONFIG: StatusConfig = {
	city: "",
	weatherRefreshMinutes: 30,
	balanceProvider: "auto",
	balanceRefreshSeconds: 60,
	location: "auto",
};

function loadConfig(): StatusConfig {
	try {
		if (existsSync(CONFIG_PATH)) {
			return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_PATH, "utf8")) };
		}
	} catch (err) {
		console.error("[status-widget] 读取配置失败:", err);
	}
	return { ...DEFAULT_CONFIG };
}

// ================= 日期 / 时间（中文） =================

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const pad = (n: number) => String(n).padStart(2, "0");

function fmtDate(d: Date, withWeekday: boolean): string {
	const base = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
	return withWeekday ? `${base} ${WEEKDAYS[d.getDay()]}` : base;
}

function fmtTime(d: Date, withSeconds: boolean): string {
	const base = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
	return withSeconds ? `${base}:${pad(d.getSeconds())}` : base;
}

// ================= 天气（Open-Meteo） =================

interface WeatherInfo {
	city: string;
	temp: number;
	code: number;
	desc: string;
}

/** WMO 天气代码 → 中文描述 */
const WMO_DESC: Record<number, string> = {
	0: "晴",
	1: "大部晴朗",
	2: "多云",
	3: "阴",
	45: "雾",
	48: "冻雾",
	51: "小毛毛雨",
	53: "毛毛雨",
	55: "浓毛毛雨",
	56: "冻毛毛雨",
	57: "强冻毛毛雨",
	61: "小雨",
	63: "中雨",
	65: "大雨",
	66: "冻雨",
	67: "强冻雨",
	71: "小雪",
	73: "中雪",
	75: "大雪",
	77: "雪粒",
	80: "小阵雨",
	81: "阵雨",
	82: "强阵雨",
	85: "小阵雪",
	86: "强阵雪",
	95: "雷暴",
	96: "雷暴伴小冰雹",
	99: "雷暴伴大冰雹",
};

function weatherEmoji(code: number): string {
	if (code === 0 || code === 1) return "☀️";
	if (code === 2) return "⛅";
	if (code === 3) return "☁️";
	if (code === 45 || code === 48) return "🌫️";
	if (code >= 51 && code <= 57) return "🌦️";
	if (code >= 61 && code <= 67) return "🌧️";
	if (code >= 71 && code <= 77) return "🌨️";
	if (code >= 80 && code <= 82) return "🌧️";
	if (code >= 85 && code <= 86) return "🌨️";
	if (code >= 95) return "⛈️";
	return "🌡️";
}

interface Coords {
	lat: number;
	lon: number;
}

interface Location {
	coords: Coords;
	displayName: string;
}

let locationCache: Location | null = null;

/** 按城市名地理编码（manual 模式） */
async function geocodeCity(city: string): Promise<Coords | null> {
	try {
		const url =
			`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}` +
			`&count=1&language=zh&format=json`;
		const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const data = (await res.json()) as { results?: Array<{ latitude: number; longitude: number }> };
		const first = data.results?.[0];
		if (!first) throw new Error(`未找到城市: ${city}`);
		return { lat: first.latitude, lon: first.longitude };
	} catch (err) {
		console.error("[status-widget] 城市地理编码失败:", err);
		return null;
	}
}

/** 按 IP 定位坐标，并把英文城市名转成中文（auto 模式） */
async function locateByIp(): Promise<Location | null> {
	try {
		const res = await fetch("https://ipinfo.io/json", { signal: AbortSignal.timeout(8000) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const data = (await res.json()) as { loc?: string; city?: string };
		const [lat, lon] = (data.loc || "").split(",").map((s) => Number(s.trim()));
		if (Number.isNaN(lat) || Number.isNaN(lon)) throw new Error("IP 定位无坐标");
		let displayName = data.city || `${lat.toFixed(2)},${lon.toFixed(2)}`;
		// 英文城市名 → Open-Meteo 中文地理编码（失败则用英文名兑底）
		if (data.city) {
			try {
				const gres = await fetch(
					`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(data.city)}` +
						`&count=1&language=zh&format=json`,
					{ signal: AbortSignal.timeout(8000) },
				);
				if (gres.ok) {
					const g = (await gres.json()) as { results?: Array<{ name?: string }> };
					displayName = g.results?.[0]?.name || displayName;
				}
			} catch {
				/* 忽略，使用英文城市名 */
			}
		}
		return { coords: { lat, lon }, displayName };
	} catch (err) {
		console.error("[status-widget] IP 定位失败:", err);
		return null;
	}
}

/** 解析位置：auto=IP 定位 / manual=配置城市或坐标 */
async function resolveLocation(config: StatusConfig): Promise<Location | null> {
	if (locationCache) return locationCache;

	if (config.location === "manual") {
		if (config.latitude != null && config.longitude != null) {
			locationCache = {
				coords: { lat: config.latitude, lon: config.longitude },
				displayName: config.city || `${config.latitude},${config.longitude}`,
			};
			return locationCache;
		}
		if (!config.city) return null;
		const coords = await geocodeCity(config.city);
		if (!coords) return null;
		locationCache = { coords, displayName: config.city };
		return locationCache;
	}

	const loc = await locateByIp();
	if (loc) locationCache = loc;
	return loc;
}

let weather: WeatherInfo | null = null;
let weatherFailed = false;

async function refreshWeather(): Promise<void> {
	const config = loadConfig();
	const loc = await resolveLocation(config);
	if (!loc) {
		weather = null;
		weatherFailed = false; // 定位失败不算故障，静默隐藏
		return;
	}
	try {
		const url =
			`https://api.open-meteo.com/v1/forecast?latitude=${loc.coords.lat}&longitude=${loc.coords.lon}` +
			`&current=temperature_2m,weather_code&timezone=auto`;
		const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const data = (await res.json()) as {
			current?: { temperature_2m?: number; weather_code?: number };
		};
		const cur = data.current;
		if (cur?.temperature_2m == null) throw new Error("响应缺少 current 字段");
		weather = {
			city: loc.displayName,
			temp: Math.round(cur.temperature_2m),
			code: cur.weather_code ?? -1,
			desc: WMO_DESC[cur.weather_code ?? -1] ?? "未知",
		};
		weatherFailed = false;
	} catch (err) {
		console.error("[status-widget] 天气获取失败:", err);
		weather = null;
		weatherFailed = true;
	}
}

// ================= API 余额 =================

interface BalanceInfo {
	amount: number;
	currency: string;
}

interface BalanceAdapter {
	fetch(key: string, baseUrl?: string): Promise<BalanceInfo>;
}

/** 各家 provider 的余额查询适配器 */
const BALANCE_ADAPTERS: Record<string, BalanceAdapter> = {
	deepseek: {
		async fetch(key, baseUrl) {
			// 余额接口在域名根路径，不带 /v1
			const root = (baseUrl || "https://api.deepseek.com").replace(/\/v\d+\/?$/, "");
			const res = await fetch(`${root}/user/balance`, {
				headers: { Authorization: `Bearer ${key}` },
				signal: AbortSignal.timeout(8000),
			});
			const data = (await res.json().catch(() => ({}))) as {
				is_available?: boolean;
				balance_infos?: Array<{ currency?: string; total_balance?: string | number }>;
			};
			if (!res.ok || !data.is_available) throw new Error(`HTTP ${res.status}`);
			const info = data.balance_infos?.[0];
			if (!info) throw new Error("响应缺少 balance_infos");
			return { amount: parseFloat(String(info.total_balance)), currency: info.currency || "CNY" };
		},
	},
	openrouter: {
		async fetch(key) {
			// 需 Management key；普通 API key 会 401
			const res = await fetch("https://openrouter.ai/api/v1/credits", {
				headers: { Authorization: `Bearer ${key}` },
				signal: AbortSignal.timeout(8000),
			});
			const data = (await res.json().catch(() => ({}))) as {
				data?: { total_credits?: number; total_usage?: number };
			};
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const d = data.data;
			return { amount: (d?.total_credits ?? 0) - (d?.total_usage ?? 0), currency: "USD" };
		},
	},
	siliconflow: {
		async fetch(key) {
			const res = await fetch("https://api.siliconflow.cn/v1/user/info", {
				headers: { Authorization: `Bearer ${key}` },
				signal: AbortSignal.timeout(8000),
			});
			const data = (await res.json().catch(() => ({}))) as { data?: { balance?: string | number } };
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			return { amount: parseFloat(String(data.data?.balance ?? 0)), currency: "CNY" };
		},
	},
};

const CURRENCY_SYM: Record<string, string> = {
	CNY: "¥",
	USD: "$",
	EUR: "€",
	GBP: "£",
	JPY: "¥",
	HKD: "HK$",
	TWD: "NT$",
	KRW: "₩",
};

let balance: BalanceInfo | null = null;
let balanceFailed = false;
let lastBalanceAttempt = 0;

/** 解析余额查询的 provider id */
function resolveBalanceProvider(ctx: ExtensionContext, config: StatusConfig): string | null {
	const cfg = config.balanceProvider ?? "auto";
	if (cfg === "off") return null;
	const provider = cfg === "auto" ? ctx.model?.provider : cfg;
	if (!provider || !(provider in BALANCE_ADAPTERS)) return null;
	return provider;
}

async function refreshBalance(ctx: ExtensionContext | null, force = false): Promise<void> {
	if (!ctx) return;
	const now = Date.now();
	const minInterval = (loadConfig().balanceRefreshSeconds ?? 60) * 1000;
	if (!force && now - lastBalanceAttempt < minInterval) return;

	const config = loadConfig();
	const provider = resolveBalanceProvider(ctx, config);
	lastBalanceAttempt = now;
	if (!provider) {
		balance = null;
		balanceFailed = false;
		return;
	}
	try {
		const key = await ctx.modelRegistry.getApiKeyForProvider(provider);
		if (!key) throw new Error("未找到 API key");
		const auth = await ctx.modelRegistry.getProviderAuth(provider);
		balance = await BALANCE_ADAPTERS[provider].fetch(key, auth?.auth?.baseUrl);
		balanceFailed = false;
	} catch (err) {
		console.error(`[status-widget] 余额查询失败 (${provider}):`, err);
		balance = null;
		balanceFailed = true;
	}
}

// ================= 状态栏组件 =================

interface Seg {
	text: string;
	color: string;
}

let enabled = true;
let tuiRef: { requestRender(): void } | null = null;
let themeRef: { fg(color: string, text: string): string } | null = null;
let lastCtx: ExtensionContext | null = null;
let clockTimer: ReturnType<typeof setInterval> | null = null;
let weatherTimer: ReturnType<typeof setInterval> | null = null;
let balanceTimer: ReturnType<typeof setInterval> | null = null;

function stopTimers(): void {
	for (const t of [clockTimer, weatherTimer, balanceTimer]) {
		if (t) clearInterval(t);
	}
	clockTimer = weatherTimer = balanceTimer = null;
}

function startTimers(tui: { requestRender(): void }, config: StatusConfig): void {
	stopTimers();
	tuiRef = tui;
	// 时钟：每秒刷新（render 时实时取当前时间）
	clockTimer = setInterval(() => tuiRef?.requestRender(), 1000);
	// 天气：周期性刷新
	weatherTimer = setInterval(() => void refreshWeather(), (config.weatherRefreshMinutes ?? 30) * 60_000);
	// 余额：周期性刷新（内部有最小间隔限制）
	balanceTimer = setInterval(() => void refreshBalance(lastCtx), (config.balanceRefreshSeconds ?? 60) * 1000);
}

function buildSegments(dateText: string, timeText: string): Seg[] {
	const segs: Seg[] = [
		{ text: `📅 ${dateText}`, color: "muted" },
		{ text: `🕐 ${timeText}`, color: "muted" },
	];
	if (weather) {
		segs.push({
			text: `${weatherEmoji(weather.code)} ${weather.city} ${weather.temp}°C ${weather.desc}`,
			color: "accent",
		});
	} else if (weatherFailed) {
		segs.push({ text: "⛅ 天气不可用", color: "dim" });
	}
	if (balance) {
		const sym = CURRENCY_SYM[balance.currency] ?? `${balance.currency} `;
		const color = balance.amount < 1 ? "error" : balance.amount < 10 ? "warning" : "success";
		segs.push({ text: `💰 余额 ${sym}${balance.amount.toFixed(2)}`, color });
	} else if (balanceFailed) {
		segs.push({ text: "💰 余额获取失败", color: "error" });
	}
	return segs;
}

function styleSegs(segs: Seg[]): string {
	return segs.map((s) => (themeRef ? themeRef.fg(s.color, s.text) : s.text)).join("  ");
}

function buildLine(width: number): string {
	const now = new Date();
	const candidates: Seg[][] = [
		// 1. 完整
		buildSegments(fmtDate(now, true), fmtTime(now, true)),
		// 2. 精简日期时间（去星期/秒）
		buildSegments(fmtDate(now, false), fmtTime(now, false)),
		// 3. 再去掉余额
		buildSegments(fmtDate(now, false), fmtTime(now, false)).filter((s) => !s.text.startsWith("💰")),
		// 4. 再去掉天气
		buildSegments(fmtDate(now, false), fmtTime(now, false)).filter(
			(s) => !s.text.startsWith("💰") && !s.text.startsWith("⛅"),
		),
		// 5. 只剩日期+时间
		[
			{ text: `📅 ${fmtDate(now, false)}`, color: "muted" },
			{ text: `🕐 ${fmtTime(now, false)}`, color: "muted" },
		],
	];

	for (const segs of candidates) {
		const styled = styleSegs(segs);
		if (visibleWidth(styled) <= width) return styled;
	}
	// 极窄终端：用最精简版本（日期+时间）截断，避免切断中文词
	return truncateToWidth(styleSegs(candidates[4]!), width, "…");
}

// ================= 扩展装配 =================

export function setupWidget(ctx: ExtensionContext): void {
	if (!ctx.hasUI || !enabled) return;
	lastCtx = ctx;
	themeRef = ctx.ui.theme;
	const config = loadConfig();

	ctx.ui.setWidget("status-widget", (tui, theme) => {
		tuiRef = tui;
		themeRef = theme;
		startTimers(tui, config);
		// 首次立即拉取，不阻塞启动
		void refreshWeather();
		void refreshBalance(lastCtx);
		return {
			render: (width: number) => [buildLine(width)],
			invalidate: () => {
				/* 无缓存，无需处理 */
			},
			dispose: () => {
				stopTimers();
				tuiRef = null;
			},
		};
	});
}

export function teardownWidget(ctx: ExtensionContext): void {
	stopTimers();
	tuiRef = null;
	ctx.ui.setWidget("status-widget", undefined);
}

export default function statusWidgetExtension(pi: ExtensionAPI): void {
	pi.registerCommand("status", {
		description: "显示/隐藏状态栏（📅 日期 🕐 时间 ⛅ 天气 💰 余额）",
		handler: async (args, ctx) => {
			enabled = args === "off" ? false : args === "on" ? true : !enabled;
			if (enabled) {
				setupWidget(ctx);
				ctx.ui.notify("状态栏已显示", "info");
			} else {
				teardownWidget(ctx);
				ctx.ui.notify("状态栏已隐藏", "info");
			}
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		setupWidget(ctx);
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		teardownWidget(ctx);
		lastCtx = null;
	});

	// 每轮对话结束后刷新余额（内部有最小间隔限制）
	pi.on("turn_end", async (_event, ctx) => {
		void refreshBalance(ctx);
	});

	// 切换模型时强制刷新余额（provider 可能变化）
	pi.on("model_select", async (_event, ctx) => {
		lastCtx = ctx;
		void refreshBalance(ctx, true);
	});
}
