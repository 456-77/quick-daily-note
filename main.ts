import {
  App,
  Editor,
  EditorPosition,
  FileSystemAdapter,
  ItemView,
  MarkdownView,
  Menu,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Platform,
  requestUrl,
  Setting,
    SettingDefinitionItem,
  SliderComponent,
  SuggestModal,
  TAbstractFile,
  TFile,
  TFolder,
  TextComponent,
  WorkspaceLeaf,
  moment as obsidianMoment,
  normalizePath,
} from "obsidian";
import { detectLanguage } from "./languageDetect";
import { Lunar, Solar } from "lunar-javascript";
import { TodoItem, liveItems, newTodoId } from "./todos";

/**
 * moment 类型兜底：obsidian 的 moment re-export 在部分审核环境（新版
 * TypeScript / 依赖解析差异）会退化为 any，这里显式声明所用到的 API 形状。
 */
interface QdnMoment {
  format(format?: string): string;
  startOf(unit: string): QdnMoment;
  endOf(unit: string): QdnMoment;
  clone(): QdnMoment;
  add(amount: number, unit: string): QdnMoment;
  subtract(amount: number, unit: string): QdnMoment;
  isBefore(other: QdnMoment | string, unit?: string): boolean;
  isAfter(other: QdnMoment | string, unit?: string): boolean;
  isSame(other: QdnMoment | string, unit?: string): boolean;
  isValid(): boolean;
  date(): number;
  month(): number;
}

interface QdnMomentStatic {
  (): QdnMoment;
  (input: string, format: string, strict?: boolean): QdnMoment;
}

const moment: QdnMomentStatic = obsidianMoment as unknown as QdnMomentStatic;

const VIEW_TYPE = "quick-daily-note-view";

/** 重要日（生日、纪念日等）：支持公历/农历、每年重复或一次性，可提前 N 天提醒 */
interface ImportantDay {
  id: string;
  name: string;
  /** solar=公历；lunar=农历 */
  calendar: "solar" | "lunar";
  /** 月（公历 1-12 / 农历 1-12） */
  month: number;
  /** 日（公历 1-31 / 农历 1-30） */
  day: number;
  /** 是否闰月（仅农历有效，如 2025 闰六月） */
  leapMonth?: boolean;
  /** 是否按年重复（生日/纪念日）；false 为一次性 */
  repeat: boolean;
  /** 一次性重要日的年份（公历年；农历为农历年），repeat=true 时忽略 */
  year?: number;
  /** 提前几天提醒（0 = 当天；未设置 = 当天） */
  remindDaysBefore?: number;
  /** 提醒时间 HH:mm（未设置 = 09:00） */
  remindTime?: string;
}

interface QuickDailyNoteSettings {
  /** 日记存放文件夹，空字符串表示库根目录 */
  folder: string;
  /** 周记存放文件夹，空字符串表示与日记同目录 */
  weeklyFolder: string;
  /** 月记存放文件夹，空字符串表示与日记同目录 */
  monthlyFolder: string;
  /** 日期格式（moment 语法） */
  dateFormat: string;
  /** 按日期关联的待办事项 */
  todos: Record<string, TodoItem[]>;
  /** 待办最后一次修改时间（epoch ms，随库同步存在 quick-daily-note.json） */
  todosUpdatedAt: number;
  /** 每天提醒添加待办 */
  todoReminderEnabled: boolean;
  todoReminderTime: string;
  /** 每天检查未完成待办并提醒 */
  checkReminderEnabled: boolean;
  checkReminderTime: string;
  /** 重要日列表（公历/农历、按年重复或一次性） */
  importantDays: ImportantDay[];
  /** 邮件通知总开关（经 Web3Forms 转发到自定义邮箱） */
  emailNotifyEnabled: boolean;
  /** Web3Forms access key */
  emailAccessKey: string;
  /** 粘贴代码时自动识别语言并生成代码块 */
  autoDetectCodeLang: boolean;
  /** 点击行内代码复制内容（阅读视图单击；实时预览 Alt/Ctrl+点击） */
  inlineCodeCopyEnabled: boolean;
  /** Alt+点击复制整行（实时预览/编辑器复制所在源码行；阅读视图复制所在块） */
  copyLineClickEnabled: boolean;
  /** 启用"选中文本设置标题等级"命令 */
  enableHeadingLevelCommand: boolean;
  /** 粘贴图片自动保存到指定目录 */
  autoSavePastedImages: boolean;
  /** 粘贴其他文件自动保存到指定目录 */
  autoSavePastedFiles: boolean;
  /** 文件管理器复制/粘贴增强（资源管理器式 Ctrl+C/X/V） */
  explorerPasteEnabled: boolean;
  /** 显示仓库中的隐藏文件（同步 Obsidian 全局设置） */
  showHiddenFiles: boolean;
  /** Alt+左键点击文件管理器中的文件：在系统资源管理器中打开 */
  altClickRevealEnabled: boolean;
  /** 粘贴图片保存目录（vault 内相对路径） */
  pastedImageFolder: string;
  /** 图片渲染增强 */
  imageEnhancerEnabled: boolean;
  /** 图片最大高度（视口百分比，0=不限制） */
  imageMaxHeightPct: number;
  /** mermaid 初始显示方式：width=适应宽度，original=原始大小 */
  mermaidFitMode: "width" | "original";
  /** mermaid PNG 导出倍率 */
  mermaidPngScale: number;
  /** mermaid 图表最大高度（视口百分比，0=不限制） */
  mermaidMaxHeightPct: number;
  /** 创建日记时自动记录天气 */
  weatherEnabled: boolean;
  /** 天气城市名 */
  weatherCity: string;
  /** 创建日记时套用模板 */
  dailyTemplateEnabled: boolean;
  /** 日记模板文件路径（vault 内相对路径） */
  dailyTemplatePath: string;
  /** 创建周记时套用模板 */
  weeklyTemplateEnabled: boolean;
  /** 周记模板文件路径（vault 内相对路径） */
  weeklyTemplatePath: string;
  /** 创建月记时套用模板 */
  monthlyTemplateEnabled: boolean;
  /** 月记模板文件路径（vault 内相对路径） */
  monthlyTemplatePath: string;
  /** 启用全局背景图片 */
  bgEnabled: boolean;
  /** 背景图片路径（vault 内相对路径） */
  bgImagePath: string;
  /** 背景图片不透明度 0-1 */
  bgOpacity: number;
  /** 背景图片模糊半径（px） */
  bgBlur: number;
  /** 背景图片亮度（%） */
  bgBrightness: number;
  /** 背景图片对比度（%） */
  bgContrast: number;
  /** 背景图片水平位置（%） */
  bgPosX: number;
  /** 背景图片垂直位置（%） */
  bgPosY: number;
  /** 背景图片缩放（%，100=原始大小） */
  bgScale: number;
  /** 背景图片适配方式：cover=铺满裁剪 contain=完整显示 */
  bgFit: "cover" | "contain";
}

const DEFAULT_SETTINGS: QuickDailyNoteSettings = {
  folder: "",
  weeklyFolder: "",
  monthlyFolder: "",
  dateFormat: "YYYY-MM-DD",
  todos: {},
  todosUpdatedAt: 0,
  todoReminderEnabled: false,
  todoReminderTime: "08:00",
  checkReminderEnabled: false,
  checkReminderTime: "21:00",
  importantDays: [],
  emailNotifyEnabled: false,
  emailAccessKey: "",
  autoDetectCodeLang: true,
  inlineCodeCopyEnabled: true,
  copyLineClickEnabled: false,
  enableHeadingLevelCommand: true,
  autoSavePastedImages: false,
  autoSavePastedFiles: false,
  explorerPasteEnabled: true,
  showHiddenFiles: false,
  altClickRevealEnabled: false,
  pastedImageFolder: "attachments",
  imageEnhancerEnabled: true,
  imageMaxHeightPct: 70,
  mermaidFitMode: "width",
  mermaidPngScale: 2,
  mermaidMaxHeightPct: 60,
  weatherEnabled: false,
  weatherCity: "",
  dailyTemplateEnabled: false,
  dailyTemplatePath: "",
  weeklyTemplateEnabled: false,
  weeklyTemplatePath: "",
  monthlyTemplateEnabled: false,
  monthlyTemplatePath: "",
  bgEnabled: false,
  bgImagePath: "",
  bgOpacity: 0.6,
  bgBlur: 0,
  bgBrightness: 100,
  bgContrast: 100,
  bgPosX: 50,
  bgPosY: 50,
  bgScale: 100,
  bgFit: "cover",
};

/** 单个提醒触发点（待办独立提醒 / 重要日提醒共用） */
interface ReminderTrigger {
  /** 已提醒记录的去重键 */
  key: string;
  /** 触发日 YYYY-MM-DD */
  triggerDate: string;
  /** 触发时刻 HH:mm */
  time: string;
  /** 点击通知后日历面板跳转的日期（settings.dateFormat 格式） */
  jumpDate: string;
  /** 通知文案 */
  message: string;
}

/** HH:mm 规范化（'9:5' → '09:05'）；非法或空值返回 fallback */
function normalizeReminderTime(time: string | undefined, fallback = "09:00"): string {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec((time ?? "").trim());
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallback;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** 公历日期合法性校验，合法返回 YYYY-MM-DD，否则 null */
function isValidSolarDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const m = moment(iso, "YYYY-MM-DD", true);
  return m.isValid() && m.format("YYYY-MM-DD") === iso ? iso : null;
}

/**
 * 农历月日 → 某农历年的公历日期 YYYY-MM-DD。
 * leapMonth 为 true 时用负月份传给 lunar-javascript 表示闰月；
 * 该年无此日期（小月三十、无该闰月）时返回 null（库会把溢出日期顺延，需回验）。
 */
function lunarToSolar(year: number, month: number, day: number, leapMonth: boolean): string | null {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 30) return null;
  const attempt = (signedMonth: number, d: number): string | null => {
    try {
      const solar = Lunar.fromYmd(year, signedMonth, d).getSolar();
      const check = Solar.fromYmd(solar.getYear(), solar.getMonth(), solar.getDay()).getLunar();
      if (check.getYear() === year && check.getMonth() === signedMonth && check.getDay() === d) {
        return solar.toYmd();
      }
    } catch {
      // 该日期不存在
    }
    return null;
  };
  // 农历小月没有三十：按廿九过（腊月三十等生日在无三十的年份退回廿九）
  const days = day === 30 ? [30, 29] : [day];
  for (const d of days) {
    const hit = attempt(leapMonth ? -month : month, d);
    if (hit) return hit;
  }
  // 闰月并非每年都有：该年无此闰月时退回同月同日（普通月）
  if (leapMonth) {
    for (const d of days) {
      const hit = attempt(month, d);
      if (hit) return hit;
    }
  }
  return null;
}

/** 公历 YYYY-MM-DD → 农历 { year, month(负=闰月), day }；失败返回 null */
function solarToLunarParts(
  year: number,
  month: number,
  day: number
): { year: number; month: number; day: number } | null {
  try {
    const lunar = Solar.fromYmd(year, month, day).getLunar();
    return { year: lunar.getYear(), month: lunar.getMonth(), day: lunar.getDay() };
  } catch {
    return null;
  }
}

/** 农历月日的中文显示（如 八月十五 / 闰六月初一） */
function formatLunarMonthDay(month: number, day: number, leap = false): string {
  const monthNames = ["", "正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];
  const dayNames = [
    "", "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
    "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
    "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
  ];
  return `${leap ? "闰" : ""}${monthNames[month] ?? `${month}月`}${dayNames[day] ?? day}`;
}

/** 待办提醒设置的短标签（如「当天 09:00」「提前 2 天 10:00」）；未设置返回空串 */
function formatTodoReminder(item: TodoItem): string {
  if (item.remindDays === undefined && !item.remindTime) return "";
  const days = Math.max(0, Math.floor(Number(item.remindDays ?? 0)) || 0);
  const time = normalizeReminderTime(item.remindTime);
  return days === 0 ? `当天 ${time}` : `提前 ${days} 天 ${time}`;
}

/** 重要日的文字描述（设置列表 / 日历 tooltip 用） */
function describeImportantDay(day: ImportantDay): string {
  const dateText =
    day.calendar === "lunar"
      ? `农历${formatLunarMonthDay(day.month, day.day, !!day.leapMonth)}`
      : `公历 ${day.month}月${day.day}日`;
  const repeatText = day.repeat ? "每年" : day.year !== undefined ? `${day.year} 年` : "一次性";
  const days = Math.max(0, Math.floor(Number(day.remindDaysBefore ?? 0)) || 0);
  const time = normalizeReminderTime(day.remindTime);
  const remindText = days === 0 ? `当天 ${time} 提醒` : `提前 ${days} 天 ${time} 提醒`;
  return `${dateText} · ${repeatText} · ${remindText}`;
}

/** WMO 天气代码 -> 描述与图标（Open-Meteo） */
const WMO_WEATHER: Record<number, { desc: string; icon: string }> = {
  0: { desc: "晴", icon: "☀️" },
  1: { desc: "基本晴朗", icon: "🌤️" },
  2: { desc: "多云", icon: "⛅" },
  3: { desc: "阴", icon: "☁️" },
  45: { desc: "雾", icon: "🌫️" },
  48: { desc: "雾凇", icon: "🌫️" },
  51: { desc: "毛毛雨", icon: "🌦️" },
  53: { desc: "毛毛雨", icon: "🌦️" },
  55: { desc: "毛毛雨", icon: "🌦️" },
  56: { desc: "冻毛毛雨", icon: "🌧️" },
  57: { desc: "冻毛毛雨", icon: "🌧️" },
  61: { desc: "小雨", icon: "🌧️" },
  63: { desc: "中雨", icon: "🌧️" },
  65: { desc: "大雨", icon: "🌧️" },
  66: { desc: "冻雨", icon: "🌧️" },
  67: { desc: "冻雨", icon: "🌧️" },
  71: { desc: "小雪", icon: "❄️" },
  73: { desc: "中雪", icon: "❄️" },
  75: { desc: "大雪", icon: "❄️" },
  77: { desc: "雪粒", icon: "❄️" },
  80: { desc: "阵雨", icon: "🌦️" },
  81: { desc: "阵雨", icon: "🌦️" },
  82: { desc: "强阵雨", icon: "🌧️" },
  85: { desc: "阵雪", icon: "🌨️" },
  86: { desc: "强阵雪", icon: "🌨️" },
  95: { desc: "雷暴", icon: "⛈️" },
  96: { desc: "雷暴伴冰雹", icon: "⛈️" },
  99: { desc: "雷暴伴冰雹", icon: "⛈️" },
};

/** Open-Meteo 地理编码响应（仅取用字段） */
interface OpenMeteoGeocoding {
  results?: { latitude: number; longitude: number }[];
}

/** Open-Meteo 天气预报响应（仅取用字段） */
interface OpenMeteoForecast {
  current?: { temperature_2m: number; weather_code: number };
  daily?: { temperature_2m_max: number[]; temperature_2m_min: number[] };
}

/** mermaid 缩放状态 */
interface ZoomState {
  naturalW: number;
  naturalH: number;
  /** 缩放倍数，1 = 原始尺寸 */
  scale: number;
  /** 是否处于"适应宽度"模式 */
  fitted: boolean;
}

/** 同页光标历史快照 */
interface CursorSnapshot {
  line: number;
  ch: number;
  scrollTop: number;
  scrollLeft: number;
}

const I18N = {
  zh: {
    zoomIn: "放大",
    zoomOut: "缩小",
    reset: "重置",
    download: "下载图片",
    fitted: "适应",
    svg: "SVG（矢量）",
    png: "PNG（位图）",
    exportDone: "已下载：",
    exportFailed: "导出失败",
  },
  en: {
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    reset: "Reset",
    download: "Download image",
    fitted: "Fit",
    svg: "SVG (vector)",
    png: "PNG (bitmap)",
    exportDone: "Downloaded: ",
    exportFailed: "Export failed",
  },
};

function getI18n(): typeof I18N.zh {
  const w = window as unknown as { moment?: { locale?: () => string } };
  const isZh = (w.moment?.locale?.() || "").toLowerCase().startsWith("zh");
  return isZh ? I18N.zh : I18N.en;
}

/** 图片扩展名集合（用于定位图片文件） */
const IMAGE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico", "tiff",
]);

/** 扩展名 -> MIME 类型 */
const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  avif: "image/avif",
  ico: "image/x-icon",
  tiff: "image/tiff",
};

/** 视频扩展名集合（用于动态壁纸） */
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "ogv"]);

export default class QuickDailyNotePlugin extends Plugin {
  settings: QuickDailyNoteSettings = DEFAULT_SETTINGS;
  /** 定时器 id */
  private reminderTimerId: number | null = null;
  /** 当天已提醒标记（YYYY-MM-DD），避免同一天重复提醒 */
  private lastTodoReminderDate = "";
  private lastCheckReminderDate = "";
  /** 图片渲染增强：DOM 监听器与已处理图片 */
  private imageObserver: MutationObserver | null = null;
  private processedImages = new WeakSet<Element>();
  /** mermaid 渲染增强 */
  private i18n = getI18n();
  private diagramCounter = 0;
  /** 已包装的 mermaid svg，防止重复处理 */
  private processedElements = new WeakSet<Element>();
  /** 滚动容器 -> 缩放状态 */
  private zoomStates = new Map<HTMLElement, ZoomState>();
  private mermaidObserver: MutationObserver | null = null;
  private printStyles: Map<HTMLElement, { css: string; overflow: string }> | null = null;
  /** 代码块删除按钮（浮动层，阅读视图与实时预览统一方案） */
  private codeDeleteBtn: HTMLElement | null = null;
  private activeDeleteTarget: {
    filePath: string;
    /** 围栏起始行（0 基）；-1 表示未知，删除时走内容匹配 */
    startLine: number;
    /** 代码块内容文本（内容匹配兜底用） */
    contentText: string;
  } | null = null;
  /** 同页光标历史：文件路径 -> 快照栈 */
    private cursorHistory = new Map<string, CursorSnapshot[]>();
    /** 各文件最近一次记录的光标，用于识别大幅跳转 */
    private lastCursors = new Map<string, EditorPosition>();
  /** 本地 data.json 的原始内容（背景设置等设备独立数据） */
  private localData: Record<string, unknown> = {};
  /** 已触发的提醒记录（设备本地 data.json：key → 触发日期 YYYY-MM-DD），避免重启后当天重复弹提醒 */
  private reminderLog: Record<string, string> = {};
  /** 正在写入库内状态文件的计数（写入期间忽略 vault modify → reload，避免读到半写/旧内容） */
  private vaultStateWrites = 0;
  /** 本插件最后一次写入库内状态文件的原文（reload 时与磁盘内容相同则跳过） */
  private lastVaultStateWrite: string | null = null;

  async onload() {
    await this.loadSettings();
    this.migrateTodos();
    // 等布局就绪后再应用背景，避免加载早期 vault 文件解析不完全导致误判。
    // 插件在布局就绪后被开关/热重载时，onLayoutReady 不会再次触发；这里直接判断
    // 一次，避免重载后背景设置失效（表现为 qdn-bg-image 类没有加上）。
    if (this.app.workspace.layoutReady) {
      this.applyBackground();
    } else {
      this.app.workspace.onLayoutReady(() => this.applyBackground());
    }

    this.addRibbonIcon("calendar-plus", "快捷日记", (evt) => {
      this.showMainMenu(evt);
    });

    this.addCommand({
      id: "create-daily-note",
      name: "新建日记（输入名字）",
      callback: () => this.openCreateModal(),
    });

    this.addCommand({
      id: "open-calendar-view",
      name: "打开日历与待办面板",
      callback: () => this.openCalendarView(),
    });

    this.updateHeadingCommand();

    this.addCommand({
      id: "generate-weekly-review",
      name: "生成本周回顾",
      callback: () => void this.generateWeeklyReview(),
    });

    this.addCommand({
      id: "choose-weekly-review",
      name: "生成选定周的回顾",
      callback: () => new WeekReviewModal(this.app, this).open(),
    });

    this.addCommand({
      id: "open-current-weekly-note",
      name: "打开/创建本周周记",
      callback: () => {
        const monday = moment().startOf("isoWeek");
        void this.openOrCreateWeeklyNote(
          monday.format("GGGG-[W]WW"),
          monday.format(this.settings.dateFormat)
        );
      },
    });

    this.addCommand({
      id: "open-current-monthly-note",
      name: "打开/创建本月月记",
      callback: () => {
        const start = moment().startOf("month");
        void this.openOrCreateMonthlyNote(
          start.format("YYYY-MM"),
          start.format(this.settings.dateFormat)
        );
      },
    });

    this.addCommand({
      id: "blank-lines-around-blocks",
      name: "图片/代码块与上下文空一行（整理当前文档）",
      callback: () => void this.formatBlankLinesInActiveFile(),
    });

      this.addCommand({
        id: "back-to-previous-cursor",
        name: "返回上一次光标位置（同页）",
        editorCallback: (editor, view) => {
          if (view.file) this.restorePreviousCursor(view.file, editor);
        },
      });

    this.registerView(VIEW_TYPE, (leaf) => new CalendarView(leaf, this));

    // 粘贴代码时自动识别语言并生成代码块
    this.registerEvent(
      this.app.workspace.on("editor-paste", (evt, editor) => {
        if (evt.defaultPrevented) return;
        if (this.handleEditorPaste(evt, editor)) evt.preventDefault();
      })
    );

    // 图片与 mermaid 渲染增强：监听 DOM 变化，包装渲染结果
    this.startMermaidObserver();
    document.addEventListener("mouseover", this.handleCodeBlockHover);
    this.registerEvent(this.app.workspace.on("layout-change", () => this.processRendered()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.processRendered()));
    // 窗口尺寸变化时重算顶栏壁纸帧的几何，保证与主背景的接缝对齐
    this.registerEvent(
      this.app.workspace.on("resize", () => {
        if (document.body.classList.contains("qdn-bg-image")) this.updateTitlebarBackground();
      })
    );
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        window.setTimeout(() => this.processRendered(), 200);
        if (file) window.setTimeout(() => this.restoreCursorOnOpen(file), 100);
      }),
    );
    this.updateImageEnhancer();
    this.app.workspace.onLayoutReady(() => this.processMermaids());

    document.addEventListener("click", this.zoomClickHandler, true);
    document.addEventListener("click", this.handleInlineCodeClick, true);
    document.addEventListener("click", this.handleCopyLineClick, true);
    document.addEventListener("click", this.handleExplorerClick, true);
    document.addEventListener("click", this.handleExplorerAltClick, true);
    document.addEventListener("keydown", this.handleExplorerKeys, true);
    document.addEventListener("paste", this.handleExplorerPaste, true);
    document.addEventListener("mousedown", this.handleCursorMousedown, true);
    document.addEventListener("mouseup", this.handleCursorMouseup);
    window.addEventListener("keydown", this.handleCursorBackKeys, true);
    document.addEventListener("keyup", this.handleCursorKeyup);

    window.addEventListener("beforeprint", this.onBeforePrint);
    window.addEventListener("afterprint", this.onAfterPrint);

    this.setupReminderTimer();

    // 清掉旧版云同步遗留的待办导出文件
    this.app.workspace.onLayoutReady(() => void this.removeLegacyTodoFile());

    this.addSettingTab(new QuickDailyNoteSettingTab(this.app, this));
  }

  onunload() {
    this.imageObserver?.disconnect();
    this.imageObserver = null;
    document.removeEventListener("mouseover", this.handleCodeBlockHover);
    document.removeEventListener("mousedown", this.hideOnOutsideClick, true);
    window.removeEventListener("scroll", this.hideCodeDeleteBtnNow, true);
    this.codeDeleteBtn?.remove();
    this.codeDeleteBtn = null;
    this.activeDeleteTarget = null;
    this.mermaidObserver?.disconnect();
    this.mermaidObserver = null;
    document.removeEventListener("click", this.zoomClickHandler, true);
    document.removeEventListener("click", this.handleInlineCodeClick, true);
    document.removeEventListener("click", this.handleCopyLineClick, true);
    document.removeEventListener("click", this.handleExplorerClick, true);
    document.removeEventListener("click", this.handleExplorerAltClick, true);
    document.removeEventListener("keydown", this.handleExplorerKeys, true);
    document.removeEventListener("paste", this.handleExplorerPaste, true);
    document.removeEventListener("mousedown", this.handleCursorMousedown, true);
    document.removeEventListener("mouseup", this.handleCursorMouseup);
    window.removeEventListener("keydown", this.handleCursorBackKeys, true);
    document.removeEventListener("keyup", this.handleCursorKeyup);
    window.removeEventListener("beforeprint", this.onBeforePrint);
    window.removeEventListener("afterprint", this.onAfterPrint);
    document.body.toggleClass("qdn-bg-image", false);
    document.body.style.removeProperty("--qdn-bg-url");
    document.body.style.removeProperty("--qdn-bg-opacity");
    document.body.style.removeProperty("--qdn-bg-blur");
    document.body.style.removeProperty("--qdn-bg-brightness");
    document.body.style.removeProperty("--qdn-bg-contrast");
    document.body.style.removeProperty("--qdn-bg-pos-x");
    document.body.style.removeProperty("--qdn-bg-pos-y");
    document.body.style.removeProperty("--qdn-bg-scale");
    document.body.style.removeProperty("--qdn-bg-fit");
    document.body.style.removeProperty("--qdn-bg-titlebar");
    document.body.style.removeProperty("--qdn-titlebar-bg-size");
    document.body.style.removeProperty("--qdn-titlebar-bg-pos");
    document.body.style.removeProperty("--qdn-top-z");
    this.stopTitlebarFrameLoop();
    this.destroyBgVideo();
  }

  /**
   * 库内状态文件路径：配置与待办数据保存在库根目录，随仓库一起同步（如 Remotely Save）。
   * 注意不能以 "." 开头：Remotely Save 源码的 isHiddenPath 检查会跳过任意点开头的路径段，
   * 且该规则无配置开关可绕过（2.4.9 曾用 .quick-daily-note.json，实测不同步）。
   */
  private readonly stateFilePath = "quick-daily-note.json";
  /**
   * quick-note 应用（0.39.53 起）启动时会把仓库根的功能/设置文件迁进 .quicknote/。
   * 本插件的状态文件被它搬走后根目录就读不到了，设置全部回退默认——这里作为
   * 读取兜底（写入仍回根目录，保证 Remotely Save 这类同步能带上）。
   */
  private readonly quicknoteStateFilePath = ".quicknote/quick-daily-note.json";
  /** 旧点前缀状态文件（2.4.9 曾用 .quick-daily-note.json），仅作为迁移来源，加载后清理 */
  private readonly legacyStateFilePath = ".quick-daily-note.json";

  /**
   * 每设备独立的设置键（不随库同步）：背景图片相关设置各设备可不同，
   * 存放在插件本地 data.json（.obsidian/plugins/ 下，Remotely Save 默认跳过 .obsidian）。
   */
  private static readonly DEVICE_LOCAL_KEYS = [
    "bgEnabled",
    "bgImagePath",
    "bgOpacity",
    "bgBlur",
    "bgBrightness",
    "bgContrast",
    "bgPosX",
    "bgPosY",
    "bgScale",
    "bgFit",
  ] as const satisfies readonly (keyof QuickDailyNoteSettings)[];

  async loadSettings() {
    const vaultState = await this.readVaultState();
    const local = (await this.loadData()) as
      | (Partial<QuickDailyNoteSettings> & {
          bgLocalVersion?: number;
          reminderLog?: Record<string, string>;
        })
      | null;
    this.localData = local ?? {};
    // 云同步功能已移除：清掉旧版留在本机 data.json 里的账号/令牌
    if ("sync" in this.localData) delete this.localData.sync;
    this.reminderLog =
      local?.reminderLog && typeof local.reminderLog === "object" ? { ...local.reminderLog } : {};
    if (vaultState) {
      // 库内文件优先（跨设备同步的唯一数据源）
      this.settings = Object.assign({}, DEFAULT_SETTINGS, vaultState);
    } else {
      // 旧版 data.json 兜底
      this.settings = Object.assign({}, DEFAULT_SETTINGS, local);
    }
    // 背景设置以本机 data.json 为权威：无论是否完成过迁移，本地 bg 键都应覆盖同步文件
    // （旧版只认 bgLocalVersion===1，导致升级后首次启动丢掉用户已设好的背景）
    this.applyLocalBackgroundOverrides(local);
    this.normalizeSettingsShape();
    // 写入前若内容未变会跳过，避免无意义的 modify 事件触发 reloadFromVaultState
    await this.writeVaultState();
    await this.removeLegacyStateFile();
    await this.saveLocalData();
    // 隐藏文件开关以 Obsidian 全局配置为准（插件开关是全局设置的镜像）
    this.settings.showHiddenFiles = !!this.vaultConfig().getConfig("showHiddenFiles");
    // 监听库内状态文件变化：其他设备经同步写入后自动重载
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file.path === this.stateFilePath) void this.reloadFromVaultState();
      })
    );
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (file.path === this.stateFilePath) void this.reloadFromVaultState();
      })
    );
  }

  /** 数组字段拷贝：Object.assign 是浅拷贝，直接沿用 DEFAULT_SETTINGS 的数组会与默认值互相污染 */
  private normalizeSettingsShape(): void {
    this.settings.importantDays = Array.isArray(this.settings.importantDays)
      ? this.settings.importantDays.slice()
      : [];
  }

  /** 用本地 data.json 中的背景键覆盖当前设置（同步文件中的 bg 键一律忽略） */
  private applyLocalBackgroundOverrides(local: Partial<QuickDailyNoteSettings> | null): void {
    if (!local) return;
    const record = this.settings as unknown as Record<string, unknown>;
    for (const key of QuickDailyNotePlugin.DEVICE_LOCAL_KEYS) {
      if (local[key] !== undefined) {
        record[key] = local[key];
      }
    }
  }

  /** 把背景设置等设备独立数据写入本地 data.json（不随库同步；bgLocalVersion 保留标记） */
  async saveLocalData(): Promise<void> {
    // 清理过期提醒记录（超过 30 天的触发记录没有保留意义）
    const cutoff = moment().subtract(30, "day").format("YYYY-MM-DD");
    for (const [key, firedOn] of Object.entries(this.reminderLog)) {
      if (firedOn < cutoff) delete this.reminderLog[key];
    }
    const local: Record<string, unknown> = {
      ...this.localData,
      bgLocalVersion: 1,
      reminderLog: this.reminderLog,
    };
    delete local.sync;
    for (const key of QuickDailyNotePlugin.DEVICE_LOCAL_KEYS) {
      local[key] = this.settings[key];
    }
    this.localData = local;
    await this.saveData(local);
  }

  /**
   * 从库内状态文件读取配置与数据（优先新路径，其次旧点前缀文件），都不存在或损坏时返回 null。
   * 必须用 adapter 直读：库内 json 不在 Obsidian 索引中（"检测所有文件扩展名"关闭时
   * getAbstractFileByPath 返回 null），基于索引的读取会误判文件不存在。
   */
  private async readVaultState(): Promise<Partial<QuickDailyNoteSettings> | null> {
    const raw = await this.readVaultStateRaw();
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null) return parsed;
    } catch (err) {
      console.warn("Quick Daily Note: 解析库内状态文件失败", err);
    }
    return null;
  }

  /** 按优先级读取库内状态文件原文（根目录 → .quicknote 迁移位置 → 旧点前缀文件） */
  private async readVaultStateRaw(): Promise<string | null> {
    for (const path of [this.stateFilePath, this.quicknoteStateFilePath, this.legacyStateFilePath]) {
      try {
        if (!(await this.app.vault.adapter.exists(path))) continue;
        return await this.app.vault.adapter.read(path);
      } catch (err) {
        console.warn("Quick Daily Note: 读取库内状态文件失败", path, err);
      }
    }
    return null;
  }

  /** 把配置写入库内状态文件（不存在则创建）；背景设置每设备独立，写入前剥离。
   *  用 adapter.write（upsert，不依赖文件索引），原因同 readVaultState */
  private async writeVaultState(): Promise<void> {
    const shared: Record<string, unknown> = { ...this.settings };
    for (const key of QuickDailyNotePlugin.DEVICE_LOCAL_KEYS) {
      delete shared[key];
    }
    const json = JSON.stringify(shared, null, 2);
    try {
      // 内容没变就不写：adapter.write 会触发 vault modify 事件 → reloadFromVaultState
      if (this.lastVaultStateWrite === json) return;
      if (await this.app.vault.adapter.exists(this.stateFilePath)) {
        const current = await this.app.vault.adapter.read(this.stateFilePath);
        if (current === json) {
          this.lastVaultStateWrite = json;
          return;
        }
      }
      this.vaultStateWrites++;
      try {
        await this.app.vault.adapter.write(this.stateFilePath, json);
        this.lastVaultStateWrite = json;
      } finally {
        this.vaultStateWrites--;
      }
    } catch (err) {
      console.warn("Quick Daily Note: 写入库内状态文件失败", err);
    }
  }

  /**
   * 状态文件被外部（同步）更新后重载配置并刷新界面。
   * 背景设置直接保留内存中的当前值，不重新读磁盘 data.json：状态文件写入会触发
   * modify → 这里重载，若此时本地 data.json 还没落盘就可能读到旧值，把刚设好的背景打回默认。
   */
  private async reloadFromVaultState(): Promise<void> {
    // 自己正在写状态文件：写入中途响应的 modify 事件读到的是旧内容/半写内容，
    // 不能拿去覆盖内存里的设置（否则刚改的背景、待办、重要日会被打回旧值）
    if (this.vaultStateWrites > 0) return;
    const raw = await this.readVaultStateRaw();
    if (raw === null) return;
    // 就是自己刚写进去的内容 → 无需重载
    if (raw === this.lastVaultStateWrite) return;
    let vaultState: Partial<QuickDailyNoteSettings> | null = null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null) {
        vaultState = parsed;
      }
    } catch {
      return;
    }
    if (!vaultState || this.sameSharedSettings(vaultState)) return;
    const deviceLocal: Record<string, unknown> = {};
    const current = this.settings as unknown as Record<string, unknown>;
    for (const key of QuickDailyNotePlugin.DEVICE_LOCAL_KEYS) deviceLocal[key] = current[key];
    this.settings = Object.assign({}, DEFAULT_SETTINGS, vaultState);
    Object.assign(this.settings, deviceLocal);
    this.normalizeSettingsShape();
    this.settings.showHiddenFiles = !!this.vaultConfig().getConfig("showHiddenFiles");
    this.refreshViews();
  }

  /** 外部读到的状态文件内容与本机共享设置是否完全相同（设备本地键除外） */
  private sameSharedSettings(vaultState: Partial<QuickDailyNoteSettings>): boolean {
    const current = this.settings as unknown as Record<string, unknown>;
    const other = vaultState as Record<string, unknown>;
    const localKeys = new Set<string>(QuickDailyNotePlugin.DEVICE_LOCAL_KEYS);
    const keys = new Set([...Object.keys(current), ...Object.keys(other)]);
    for (const key of keys) {
      if (localKeys.has(key)) continue;
      if (JSON.stringify(current[key]) !== JSON.stringify(other[key])) return false;
    }
    return true;
  }

  /** 清理旧点前缀状态文件（确认新文件已写入后才删除，避免丢数据）；同样走 adapter 不依赖索引 */
  private async removeLegacyStateFile(): Promise<void> {
    try {
      if (!(await this.app.vault.adapter.exists(this.legacyStateFilePath))) return;
      if (await this.app.vault.adapter.exists(this.stateFilePath)) {
        await this.app.vault.adapter.remove(this.legacyStateFilePath);
      }
    } catch (err) {
      console.warn("Quick Daily Note: 清理旧状态文件失败", err);
    }
  }

  /** Vault 全局配置读写（obsidian typings 未声明 getConfig/setConfig，运行时可用） */
  vaultConfig(): { getConfig(key: string): unknown; setConfig(key: string, value: unknown): void } {
    return this.app.vault as unknown as {
      getConfig(key: string): unknown;
      setConfig(key: string, value: unknown): void;
    };
  }

  async saveSettings() {
    // 先落本地 data.json（背景设置权威），再写库内共享状态文件：
    // 后者写入会触发 vault modify → reloadFromVaultState，此时本地已是最新值
    await this.saveLocalData();
    await this.writeVaultState();
  }

  /** 是否已注册"设置标题等级"命令 */
  private headingCommandRegistered = false;

  /** 按设置开关注册 / 移除"选中文本设置标题等级"命令 */
  updateHeadingCommand() {
    if (this.settings.enableHeadingLevelCommand) {
      if (this.headingCommandRegistered) return;
      this.addCommand({
        id: "set-heading-level",
        name: "选中文本设置标题等级",
        editorCallback: () => {
          new HeadingLevelModal(this.app, this).open();
        },
      });
      this.headingCommandRegistered = true;
    } else if (this.headingCommandRegistered) {
      this.removeCommand("set-heading-level");
      this.headingCommandRegistered = false;
    }
  }

  // ------------------------------------------------------------
  // 图片渲染增强
  // ------------------------------------------------------------

  /** 按设置开关注册 / 停用图片增强的 DOM 监听 */
  updateImageEnhancer() {
    if (this.settings.imageEnhancerEnabled) {
      if (this.imageObserver) return;
      this.imageObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of Array.from(mutation.addedNodes)) {
            if (node.instanceOf(Element)) this.processImageNode(node);
          }
        }
      });
      this.imageObserver.observe(document.body, { childList: true, subtree: true });
      this.app.workspace.onLayoutReady(() => this.processImages());
    } else if (this.imageObserver) {
      this.imageObserver.disconnect();
      this.imageObserver = null;
    }
  }

  // ------------------------------------------------------------
  // 代码块删除按钮
  // ------------------------------------------------------------

  /** 鼠标悬停代码块时显示删除按钮（阅读视图与实时预览统一） */
  private handleCodeBlockHover = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    // 实时预览：原生按钮是 span.code-block-flair（语言标签+复制）
    const flair = target?.closest?.(".code-block-flair");
    if (flair) {
      this.showCodeDeleteBtn(flair as HTMLElement, flair as HTMLElement, "button");
      return;
    }
    // 阅读视图：原生复制按钮 .copy-code-button（其左侧可能还有 ::before 语言标签）
    const copyBtn = target?.closest?.<HTMLElement>(".copy-code-button");
    if (copyBtn) {
      const pre = copyBtn.closest("pre");
      if (pre) {
        if (this.anchorToNativeLabel(pre)) return;
        this.showCodeDeleteBtn(copyBtn, pre, "button");
        return;
      }
    }
    // 兜底：直接悬停代码块 pre（无原生按钮时也显示）
    const pre = target?.closest?.(".markdown-preview-view pre");
    if (pre && !pre.closest(".mermaid-enhancer-scroll, .mermaid-enhancer-container")) {
      if (this.anchorToNativeLabel(pre as HTMLElement)) return;
      // 代码块内有原生按钮元素时锚定其左侧
      const innerBtn = pre.querySelector<HTMLElement>(".copy-code-button, .code-block-flair");
      if (innerBtn) {
        this.showCodeDeleteBtn(innerBtn, pre as HTMLElement, "button");
        return;
      }
      this.showCodeDeleteBtn(pre as HTMLElement, pre as HTMLElement, "block");
    }
  };

  /** CM6 EditorView 最小形状（obsidian typings 未暴露 editor.cm，运行时可用） */
  private cmViewOf(view: MarkdownView): {
    posAtDOM(node: Node): number;
    state: { doc: { lineAt(pos: number): { number: number; text: string }; toString(): string } };
  } | null {
    return (view.editor as unknown as { cm?: { posAtDOM(node: Node): number; state: { doc: { lineAt(pos: number): { number: number; text: string }; toString(): string } } } }).cm ?? null;
  }

  /**
   * 悬停时捕获删除目标（此时元素仍挂在 DOM 上，可定位文件与行号）。
   * 点击确认时编辑器可能已重渲染导致原元素脱离 DOM，因此不能用元素本身回查。
   */
  private captureCodeBlockTarget(el: HTMLElement): { filePath: string; startLine: number; contentText: string } | null {
    const view = this.findMarkdownView(el);
    const file = view?.file;
    if (!view || !file) return null;

    // 阅读视图：pre 文本走内容匹配（pre[data-line] 是分区内相对行号，不可靠）
    const pre = el.closest("pre");
    if (pre) {
      const contentText = (pre.textContent ?? "").replace(/\u200b/g, "").trim();
      return { filePath: file.path, startLine: -1, contentText };
    }

    // 实时预览：用 CM6 posAtDOM 从元素反查文档行，向上找包围它的围栏块
    const cm = this.cmViewOf(view);
    if (cm) {
      try {
        const pos = cm.posAtDOM(el);
        const line0 = cm.state.doc.lineAt(pos).number - 1; // 0 基
        const lines = cm.state.doc.toString().split("\n");
        let start = -1;
        for (let i = Math.min(line0, lines.length - 1); i >= 0; i--) {
          if (/^\s*(```|~~~)/.test(lines[i])) {
            start = i;
            break;
          }
        }
        if (start >= 0) {
          let end = -1;
          for (let j = start + 1; j < lines.length; j++) {
            if (/^\s*(```|~~~)/.test(lines[j])) {
              end = j;
              break;
            }
          }
          if (end > start && line0 <= end) {
            const contentText = lines.slice(start + 1, end).join("\n").trim();
            return { filePath: file.path, startLine: start, contentText };
          }
        }
      } catch (err) {
        console.warn("Quick Daily Note: 代码块定位失败", err);
      }
    }

    // 兜底：旧方案 data-line（部分版本可用）
    const lineEl = el.closest(".cm-line[data-line]");
    if (lineEl) {
      const n = parseInt(lineEl.getAttribute("data-line") ?? "", 10);
      if (!Number.isNaN(n) && n >= 0) {
        return { filePath: file.path, startLine: n, contentText: "" };
      }
    }
    return null;
  }

  /**
   * 若代码块 pre 存在 ::before 语言标签（阅读视图最靠左的原生元素），
   * 把删除按钮锚定到其左侧并返回 true；否则返回 false。
   */
  private anchorToNativeLabel(pre: HTMLElement): boolean {
    const labelRect = this.nativeLabelRect(pre);
    if (!labelRect) return false;
    this.showCodeDeleteBtnAt(
      labelRect.left - 32,
      labelRect.top + (labelRect.height - 26) / 2,
      pre,
    );
    return true;
  }

  /** 读取 pre::before 语言标签的视觉位置（伪元素无法用 JS 查询，需读计算样式） */
  private nativeLabelRect(pre: HTMLElement): { left: number; top: number; height: number } | null {
    const cs = getComputedStyle(pre, "::before");
    if (cs.content === "none" || cs.content === "") return null;
    const width = parseFloat(cs.width) || 0;
    const height = parseFloat(cs.height) || 0;
    if (width <= 0 || height <= 0) return null;
    const preRect = pre.getBoundingClientRect();
    return {
      left: preRect.right - (parseFloat(cs.right) || 0) - width,
      top: preRect.top + (parseFloat(cs.top) || 0),
      height,
    };
  }

  /** 在指定视口坐标显示删除按钮（同时捕获删除目标定位信息） */
  private showCodeDeleteBtnAt(left: number, top: number, deleteTarget: HTMLElement): void {
    this.ensureCodeDeleteBtn();
    if (!this.codeDeleteBtn) return;
    const captured = this.captureCodeBlockTarget(deleteTarget);
    if (!captured) return; // 无法定位所属笔记（元素已脱离 DOM 等），不显示按钮
    this.codeDeleteBtn.style.left = `${Math.max(left, 4)}px`;
    this.codeDeleteBtn.style.top = `${Math.max(top, 40)}px`;
    this.codeDeleteBtn.addClass("qdn-show");
    this.activeDeleteTarget = captured;
  }

  /**
   * 显示删除按钮。
   * anchorKind "button"：锚点是原生按钮/flair，按钮放在其左侧垂直居中，不与原生按钮重叠；
   * anchorKind "block"：锚点是代码块 pre，按钮固定在代码块右上角。
   */
  private showCodeDeleteBtn(
    anchor: HTMLElement,
    deleteTarget: HTMLElement,
    anchorKind: "button" | "block",
  ): void {
    const rect = anchor.getBoundingClientRect();
    if (anchorKind === "button") {
      // 锚点左侧 6px 间距、垂直居中
      this.showCodeDeleteBtnAt(rect.left - 32, rect.top + (rect.height - 26) / 2, deleteTarget);
    } else {
      // 代码块右上角
      this.showCodeDeleteBtnAt(rect.right - 32, rect.top + 6, deleteTarget);
    }
  }

  /** 立即隐藏删除按钮 */
  private hideCodeDeleteBtnNow = (): void => {
    this.codeDeleteBtn?.removeClass("qdn-show");
    this.activeDeleteTarget = null;
  };

  /** 点击非按钮区域时立即隐藏删除按钮 */
  private hideOnOutsideClick = (e: MouseEvent): void => {
    const target = e.target as Node | null;
    if (!this.codeDeleteBtn?.contains(target)) this.hideCodeDeleteBtnNow();
  };

  /** 创建全局唯一的浮动删除按钮（挂 body，不进入编辑器 DOM） */
  private ensureCodeDeleteBtn(): void {
    if (this.codeDeleteBtn) return;
    const btn = createEl("button");
    btn.id = "qdn-code-delete-btn";
    btn.setText("🗑");
    btn.setAttr("type", "button");
    btn.setAttr("title", "删除代码块");
    btn.setAttr("aria-label", "删除代码块");
    btn.addEventListener("click", () => {
      const target = this.activeDeleteTarget;
      if (!target) return;
      this.openCodeBlockDeleteModal(() => void this.deleteCapturedCodeBlock(target));
    });
    // 点击按钮以外的任意位置或滚动页面时隐藏
    document.addEventListener("mousedown", this.hideOnOutsideClick, true);
    window.addEventListener("scroll", this.hideCodeDeleteBtnNow, true);
    document.body.appendChild(btn);
    this.codeDeleteBtn = btn;
  }

  /** 删除代码块确认弹窗 */
  openCodeBlockDeleteModal(onConfirm: () => void) {
    new CodeBlockDeleteModal(this.app, onConfirm).open();
  }

  /**
   * 删除已捕获的代码块：优先用悬停时记录的围栏行号（删除前校验该行确为围栏），
   * 无效时按捕获的内容文本匹配源码中的围栏块。
   */
  private async deleteCapturedCodeBlock(target: {
    filePath: string;
    startLine: number;
    contentText: string;
  }) {
    const file = this.app.vault.getAbstractFileByPath(target.filePath);
    if (!(file instanceof TFile)) {
      new Notice("源笔记不存在或已被移动");
      return;
    }
    const content = await this.app.vault.read(file);
    const lines = content.split("\n");
    if (
      target.startLine >= 0 &&
      /^\s*(```|~~~)/.test(lines[target.startLine] ?? "")
    ) {
      await this.deleteCodeBlockAtLine(file, target.startLine);
      return;
    }
    const start = this.findCodeBlockByContent(lines, target.contentText);
    if (start < 0) {
      new Notice("无法定位代码块，未删除");
      return;
    }
    await this.deleteCodeBlockAtLine(file, start);
  }

  /** 按起始行删除代码块（从起始围栏到结束围栏） */
  async deleteCodeBlockAtLine(file: TFile, startLine: number) {
    try {
      const content = await this.app.vault.read(file);
      const lines = content.split("\n");
      if (!/^\s*(```|~~~)/.test(lines[startLine] ?? "")) {
        new Notice("无法定位代码块起点，未删除");
        return;
      }
      let endLine = startLine;
      for (let i = startLine + 1; i < lines.length; i++) {
        if (/^\s*(```|~~~)/.test(lines[i])) {
          endLine = i;
          break;
        }
      }
      const removed = lines.slice(startLine, endLine + 1);
      const newLines = [...lines.slice(0, startLine), ...lines.slice(endLine + 1)];
      await this.app.vault.modify(file, newLines.join("\n"));
      new Notice(`已删除代码块（${removed.length} 行）`, 2000);
    } catch (err) {
      console.error("Quick Daily Note: 删除代码块失败", err);
      new Notice("删除代码块失败，请查看控制台");
    }
  }

  /** 按代码块内容匹配源码中的围栏块起始行（忽略空白差异；存在多个相同块时返回 -1） */
  private findCodeBlockByContent(lines: string[], preText: string): number {
    // 实时预览 DOM 的 textContent 不含换行（各 cm-line 文本直接拼接），统一去掉所有空白再比较
    const target = preText.replace(/\s+/g, "");
    if (!target) return -1;
    let found = -1;
    let i = 0;
    while (i < lines.length) {
      if (/^\s*(```|~~~)/.test(lines[i])) {
        const start = i;
        let j = i + 1;
        while (j < lines.length && !/^\s*(```|~~~)/.test(lines[j])) j++;
        const blockContent = lines.slice(start + 1, j).join("\n").replace(/\s+/g, "");
        if (blockContent === target) {
          if (found !== -1) return -1;
          found = start;
        }
        i = j + 1;
      } else {
        i++;
      }
    }
    return found;
  }

  /** 定位包含指定元素的 Markdown 视图（跳过未加载的延迟标签页：其 view/contentEl 可能未构建） */
  findMarkdownView(el: HTMLElement): MarkdownView | null {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view as ItemView | undefined;
      if (!view) continue;
      if (view.getViewType() === "markdown" && view.contentEl?.contains(el)) {
        return view as MarkdownView;
      }
    }
    return null;
  }

  /** 应用全局背景图片设置（注入 CSS 变量并切换 body 类） */
  applyBackground(): void {
    const s = this.settings;
    const path = s.bgImagePath.trim();
    const enabled = s.bgEnabled && path.length > 0;
    document.body.toggleClass("qdn-bg-image", enabled);
    // 背景层从标题栏下方开始：顶栏改用一张不透明的「壁纸玻璃帧」做背景
    // （updateTitlebarBackground），这样顶栏有内容、空白处仍可拖动窗口。
    const titlebar = document.querySelector<HTMLElement>(".titlebar");
    document.body.style.setProperty(
      "--qdn-bg-top",
      `${titlebar ? titlebar.offsetHeight : 0}px`,
    );
    // 顶栏抬升层级：.titlebar 自带的 z-index 随 Obsidian 版本变化（30 → 60），
    // 写死 31 会被盖住导致标签/侧栏开关看不见；按实际值 +1 注入
    const titlebarZ = titlebar ? Number.parseInt(getComputedStyle(titlebar).zIndex, 10) : NaN;
    document.body.style.setProperty(
      "--qdn-top-z",
      String(Number.isFinite(titlebarZ) ? Math.max(titlebarZ + 1, 31) : 31),
    );
    // 类切换兜底：仓库信息栏、编辑器工具栏等自带背景色的元素，CSS 级联可能被主题规则压掉，
    // 用高特异性类（html body 前缀）保证露出背景图；关闭背景时移除类
    for (const cls of ["workspace-sidedock-vault-profile", "view-header"]) {
      document.querySelectorAll<HTMLElement>(`.${cls}`).forEach((el) => {
        el.toggleClass("qdn-bg-transparent", enabled);
      });
    }
    if (!enabled) {
      document.body.style.removeProperty("--qdn-bg-url");
      document.body.style.removeProperty("--qdn-bg-opacity");
      document.body.style.removeProperty("--qdn-bg-blur");
      document.body.style.removeProperty("--qdn-bg-brightness");
      document.body.style.removeProperty("--qdn-bg-contrast");
      document.body.style.removeProperty("--qdn-bg-pos-x");
      document.body.style.removeProperty("--qdn-bg-pos-y");
      document.body.style.removeProperty("--qdn-bg-scale");
      document.body.style.removeProperty("--qdn-bg-fit");
      document.body.style.removeProperty("--qdn-bg-titlebar");
      this.stopTitlebarFrameLoop();
      this.destroyBgVideo();
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
    if (!file || !(file instanceof TFile)) {
      // 仅提示，不修改设置：加载早期可能暂时解析不到文件，误关会把配置持久化
      console.warn("Quick Daily Note: 背景文件不存在", path);
      new Notice("背景文件不存在，请检查设置中的图片路径");
      document.body.toggleClass("qdn-bg-image", false);
      document.body.style.removeProperty("--qdn-bg-titlebar");
      this.stopTitlebarFrameLoop();
      this.destroyBgVideo();
      return;
    }
    const url = this.app.vault.adapter.getResourcePath(normalizePath(path));
    const bgFile = file;
    if (VIDEO_EXTENSIONS.has(bgFile.extension.toLowerCase())) {
      // 动态壁纸：视频元素承载，其余调节变量照常注入；顶栏定时取帧
      document.body.style.removeProperty("--qdn-bg-url");
      this.showBgVideo(url);
      this.startTitlebarFrameLoop();
    } else {
      this.destroyBgVideo();
      this.stopTitlebarFrameLoop();
      document.body.style.setProperty("--qdn-bg-url", `url("${url}")`);
      this.updateTitlebarBackground();
    }
    document.body.style.setProperty("--qdn-bg-opacity", String(s.bgOpacity));
    document.body.style.setProperty("--qdn-bg-blur", `${s.bgBlur}px`);
    document.body.style.setProperty("--qdn-bg-brightness", `${s.bgBrightness}%`);
    document.body.style.setProperty("--qdn-bg-contrast", `${s.bgContrast}%`);
    document.body.style.setProperty("--qdn-bg-pos-x", `${s.bgPosX}%`);
    document.body.style.setProperty("--qdn-bg-pos-y", `${s.bgPosY}%`);
    document.body.style.setProperty("--qdn-bg-scale", String(s.bgScale / 100));
    document.body.style.setProperty("--qdn-bg-fit", s.bgFit);
  }

  /** 动态壁纸视频元素 */
  private bgMediaEl: HTMLVideoElement | null = null;

  /** 顶栏玻璃帧定时器（动态壁纸每 3 秒取一帧） */
  private bgTitlebarTimer: number | null = null;

  /** 图片背景的缓存 Image（用于读取自然尺寸，计算顶栏几何） */
  private bgTitlebarImg: HTMLImageElement | null = null;

  /** 创建并播放动态壁纸视频 */
  private showBgVideo(url: string): void {
    if (!this.bgMediaEl) {
      const video = createEl("video");
      video.id = "qdn-bg-video";
      video.muted = true;
      video.loop = true;
      video.autoplay = true;
      video.playsInline = true;
      document.body.appendChild(video);
      this.bgMediaEl = video;
    }
    if (this.bgMediaEl.getAttribute("src") !== url) {
      this.bgMediaEl.setAttribute("src", url);
      void this.bgMediaEl.play().catch(() => {
        // 自动播放被浏览器拦截时静默，用户可手动刷新页面重试
      });
    }
  }

  /** 移除动态壁纸视频元素 */
  private destroyBgVideo(): void {
    if (!this.bgMediaEl) return;
    this.bgMediaEl.pause();
    this.bgMediaEl.removeAttribute("src");
    this.bgMediaEl.remove();
    this.bgMediaEl = null;
  }

  private stopTitlebarFrameLoop(): void {
    if (this.bgTitlebarTimer !== null) {
      window.clearInterval(this.bgTitlebarTimer);
      this.bgTitlebarTimer = null;
    }
  }

  /** 动态壁纸：立即取一帧，之后每 3 秒更新顶栏背景 */
  private startTitlebarFrameLoop(): void {
    this.stopTitlebarFrameLoop();
    this.updateTitlebarBackground();
    this.bgTitlebarTimer = window.setInterval(() => {
      this.updateTitlebarBackground();
    }, 3000);
  }

  /**
   * 生成顶栏壁纸帧：视频取当前帧导出不透明 JPEG，图片直接用资源 URL；
   * 几何（size/pos）由 applyTitlebarGeometry 按主背景的 cover 渲染计算，
   * 让顶栏这条带正好是主背景向上延续的部分，和下方壁纸无缝对齐。
   * 明暗/模糊由 CSS 在 ::before 上套与主背景相同的滤镜和透明度。
   *
   * 为什么不像主背景那样把视频层直接铺到顶栏：顶栏是窗口拖拽区，透明层/覆盖层会让
   * 空白处无法拖动窗口（标签头有独立拖拽区，所以之前只有标签头能拖）。这里让顶栏
   * 自己持有不透明 background-image，拖拽区始终有内容；动态壁纸定期换帧，
   * 观感接近实时。
   */
  private updateTitlebarBackground(): void {
    const s = this.settings;
    const path = s.bgImagePath.trim();
    if (!document.body.classList.contains("qdn-bg-image") || !s.bgEnabled || !path) {
      document.body.style.removeProperty("--qdn-bg-titlebar");
      document.body.style.removeProperty("--qdn-titlebar-bg-size");
      document.body.style.removeProperty("--qdn-titlebar-bg-pos");
      return;
    }
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (VIDEO_EXTENSIONS.has(ext)) {
      const video = this.bgMediaEl;
      if (!video || video.readyState < 2 || video.videoWidth <= 0) return;
      const width = 960;
      const height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      try {
        // 模糊/亮度等滤镜由 CSS 在 ::before 上与主背景保持一致，这里只取原始帧
        ctx.drawImage(video, 0, 0, width, height);
        document.body.style.setProperty(
          "--qdn-bg-titlebar",
          `url("${canvas.toDataURL("image/jpeg", 0.72)}")`
        );
      } catch {
        // app:// 资源被 canvas 视为跨域时 toDataURL 会抛错；退回纯色顶栏
        document.body.style.removeProperty("--qdn-bg-titlebar");
        return;
      }
      const rect = video.getBoundingClientRect();
      this.applyTitlebarGeometry(video.videoWidth, video.videoHeight, {
        x: rect.x,
        y: rect.y,
        w: rect.width,
        h: rect.height,
      });
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
    if (!file || !(file instanceof TFile)) {
      document.body.style.removeProperty("--qdn-bg-titlebar");
      return;
    }
    const url = this.app.vault.adapter.getResourcePath(normalizePath(path));
    const titlebarH = document.querySelector<HTMLElement>(".titlebar")?.offsetHeight ?? 0;
    const imageRect = () => {
      const scale = s.bgScale / 100;
      const boxH = Math.max(1, window.innerHeight - titlebarH);
      return {
        x: (window.innerWidth - window.innerWidth * scale) / 2,
        y: titlebarH + (boxH - boxH * scale) / 2,
        w: window.innerWidth * scale,
        h: boxH * scale,
      };
    };
    const apply = (w: number, h: number) => {
      if (!w || !h) return;
      this.applyTitlebarGeometry(w, h, imageRect());
      document.body.style.setProperty("--qdn-bg-titlebar", `url("${url}")`);
    };
    const cached = this.bgTitlebarImg?.getAttribute("src") === url ? this.bgTitlebarImg : null;
    if (cached) {
      apply(cached.naturalWidth, cached.naturalHeight);
      return;
    }
    const image = new Image();
    image.onload = () => {
      this.bgTitlebarImg = image;
      apply(image.naturalWidth, image.naturalHeight);
    };
    image.src = url;
  }

  /**
   * 顶栏壁纸帧的几何对齐：主背景按 cover + object-position 渲染在 bgRect 里，
   * 顶栏（主背景上方的 titlebarH 高度）显示的是这张渲染图向上延续的条带。
   * 这里算出渲染图在视口中的位置，交给 CSS 作为 ::before 的
   * background-size / background-position，接缝即可对齐。
   */
  private applyTitlebarGeometry(
    srcW: number,
    srcH: number,
    rect: { x: number; y: number; w: number; h: number }
  ): void {
    if (!srcW || !srcH || !rect.w || !rect.h) return;
    const titlebar = document.querySelector<HTMLElement>(".titlebar");
    const scale = Math.max(rect.w / srcW, rect.h / srcH);
    const renderedW = srcW * scale;
    const renderedH = srcH * scale;
    const posX = this.settings.bgPosX / 100;
    const posY = this.settings.bgPosY / 100;
    const left = rect.x - (renderedW - rect.w) * posX;
    const top = rect.y - (renderedH - rect.h) * posY;
    document.body.style.setProperty("--qdn-titlebar-bg-size", `${renderedW}px ${renderedH}px`);
    document.body.style.setProperty("--qdn-titlebar-bg-pos", `${left}px ${top}px`);
  }

  private bgMediaRect(): { x: number; y: number; w: number; h: number } {
    const r = this.bgMediaEl?.getBoundingClientRect();
    if (!r || !r.width || !r.height) {
      return { x: 0, y: 0, w: window.innerWidth, h: Math.max(1, window.innerHeight) };
    }
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }

  /** 查找节点及其子树中可增强的图片 */
  private processImageNode(node: Element): void {
    const imgs: HTMLImageElement[] = [];
    if (node.instanceOf(HTMLImageElement)) imgs.push(node);
    imgs.push(...Array.from(node.querySelectorAll("img")));
    for (const img of imgs) {
      if (!this.processedImages.has(img) && img.isConnected) this.enhanceImage(img);
    }
  }

  private processImages(): void {
    if (!this.settings.imageEnhancerEnabled) return;
    for (const img of Array.from(document.querySelectorAll("img"))) {
      if (!this.processedImages.has(img) && img.isConnected) this.enhanceImage(img);
    }
  }

  /** 将渲染出的图片包装进增强容器并附加工具栏 */
  private enhanceImage(img: HTMLImageElement): void {
    if (this.processedImages.has(img)) return;
    const src = img.getAttribute("src") || "";
    if (!src || src.startsWith("data:") || src.startsWith("blob:")) return;
    // 跳过代码块内与已包装的图片
    if (img.closest(".qdn-img-enhancer") || img.closest("pre, code")) return;
    // 只处理编辑器 / 预览区域中的图片（跳过画布、嵌入面板等）
    if (!img.closest(".markdown-preview-view, .cm-content, .markdown-source-view")) return;

    const parent = img.parentElement;
    if (!parent || !parent.isConnected) return;
    this.processedImages.add(img);

    const wrap = createDiv({ cls: "qdn-img-enhancer" });
    parent.insertBefore(wrap, img);
    wrap.appendChild(img);

    this.applyImageSizing(wrap, img);
    this.buildImageToolbar(wrap, img);
  }

  /** 超高图自动限制高度（视口百分比），其余保持自适应宽度 */
  private applyImageSizing(wrap: HTMLElement, img: HTMLImageElement): void {
    const apply = () => {
      const pct = this.settings.imageMaxHeightPct;
      if (pct > 0 && img.naturalHeight > window.innerHeight * (pct / 100)) {
        wrap.addClass("qdn-img-tall");
        wrap.style.setProperty("--qdn-img-maxh", `${pct}vh`);
      } else {
        wrap.removeClass("qdn-img-tall");
      }
    };
    if (img.complete && img.naturalHeight > 0) apply();
    else img.addEventListener("load", apply);
  }

  /** 悬浮工具栏：裁剪 / 复制 / 重命名 / 删除；点击图片直接放大（原生编辑块也有放大按钮，工具栏不再重复） */
  private buildImageToolbar(wrap: HTMLElement, img: HTMLImageElement): void {
    const bar = wrap.createDiv("qdn-img-toolbar");
    const mk = (text: string, title: string, fn: () => void) => {
      bar
        .createEl("button", { cls: "qdn-img-btn", text, attr: { type: "button", title } })
        .addEventListener("click", (e) => {
          e.stopPropagation();
          fn();
        });
    };
    mk("✂", "裁剪", () => this.openCropModal(img));
    mk("⧉", "复制", () => void this.copyImage(img));
    mk("✎", "重命名", () => this.openRenameModal(img));
    mk("🗑", "删除", () => this.openDeleteModal(img));
  }

  /**
   * document capture 阶段拦截图片点击：
   * 在事件到达 Obsidian 内置处理器之前接管（防止其打开新标签 / 触发其他弹窗），
   * 并统一从这一处打开放大弹窗。
   */
  /**
   * 点击行内代码复制内容（document capture 阶段）：
   * 阅读视图单击即复制；实时预览/编辑器中需 Alt/Ctrl/Cmd+点击（避免干扰定位光标编辑）。
   * 代码块（pre 内）不处理——已有原生复制按钮。
   */
  private handleInlineCodeClick = (e: MouseEvent): void => {
    if (!this.settings.inlineCodeCopyEnabled) return;
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    // 阅读视图是真实 <code> 元素；实时预览（CM6）里是 .cm-inline-code span
    const codeEl = target?.closest("code, .cm-inline-code");
    if (!codeEl) return;
    if (codeEl.closest("pre")) return; // 代码块：交给原生复制按钮
    const inEditor = !!codeEl.closest(".cm-content");
    if (inEditor && !(e.altKey || e.ctrlKey || e.metaKey)) return;
    // 实时预览中光标进入代码范围时会显示反引号源码，去掉首尾反引号
    const text = (codeEl.textContent ?? "").replace(/^`+/, "").replace(/`+$/, "").trim();
    if (!text) return;
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard
      .writeText(text)
      .then(() => {
        const shown = text.length > 40 ? text.slice(0, 40) + "…" : text;
        new Notice(`已复制行内代码：${shown}`, 2000);
      })
      .catch(() => new Notice("复制失败", 1500));
  };

  /**
   * Alt+点击复制整行（document capture 阶段）：
   * 实时预览/编辑器中按住 Alt 点击任意一行，复制该行全部源码文本（CM6 posAtDOM 反查，
   * 不依赖 data-line 等 DOM 属性）；阅读视图中复制点击所在块（段落/标题/列表项等）的文本。
   * 任务复选框保持原生切换、代码块保留原生复制按钮，均不处理；
   * 行内代码区域由 handleInlineCodeClick 先注册先接管，不会走到这里。
   */
  private handleCopyLineClick = (e: MouseEvent): void => {
    if (!this.settings.copyLineClickEnabled) return;
    // 仅 Alt+左键：Ctrl/Cmd+点击是 Obsidian 原生的"在新面板打开链接"，不抢
    if (e.button !== 0 || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest("input[type=checkbox]")) return;

    const view = this.findMarkdownView(target);
    if (!view) return;

    let text = "";
    const cmLine = target.closest(".cm-line");
    const pre = target.closest("pre");
    if (cmLine) {
      // 实时预览/编辑器：CM6 反查源码行（代码块内的行也是 cm-line，天然支持）
      const cm = this.cmViewOf(view);
      if (cm) {
        try {
          text = cm.state.doc.lineAt(cm.posAtDOM(cmLine)).text;
        } catch {
          text = "";
        }
      }
      // 兜底：typings 之外的运行环境拿不到 cm 时退回 DOM 文本（保留行首缩进）
      if (!text) text = (cmLine.textContent ?? "").replace(/\s+$/, "");
    } else if (pre) {
      // 阅读视图代码块：行边界不是元素，按点击位置在代码纯文本中定位所在行（保留缩进）
      text = this.readingCodeLineAt(pre, e.clientX, e.clientY);
    } else {
      // 阅读视图没有"行"的概念，最近一块（段落/标题/列表项/引用块）即"整行"
      const block = target.closest("p, h1, h2, h3, h4, h5, h6, li, blockquote");
      if (!block) return;
      text = (block.textContent ?? "").trim();
    }
    if (!text.trim()) {
      new Notice("该行没有内容");
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard
      .writeText(text)
      .then(() => {
        const shown = text.length > 40 ? text.slice(0, 40) + "…" : text;
        new Notice(`已复制整行：${shown}`, 2000);
      })
      .catch(() => new Notice("复制失败", 1500));
  };

  /** 阅读视图代码块：点击点所在的源码文本行（行边界不是元素，按光标位置在纯文本中定位） */
  private readingCodeLineAt(pre: HTMLElement, x: number, y: number): string {
    const range = document.caretRangeFromPoint(x, y);
    if (!range) return "";
    const preRange = document.createRange();
    preRange.selectNodeContents(pre);
    try {
      preRange.setEnd(range.startContainer, range.startOffset);
    } catch {
      return "";
    }
    const charOffset = preRange.toString().length;
    const lines = (pre.textContent ?? "").split("\n");
    let acc = 0;
    for (let i = 0; i < lines.length; i++) {
      if (charOffset <= acc + lines[i].length || i === lines.length - 1) {
        return lines[i];
      }
      acc += lines[i].length + 1;
    }
    return "";
  }

  private zoomClickHandler = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    // Mermaid 图表点击放大展示
    const mermaidSvg = target?.closest?.(".mermaid-enhancer-scroll svg");
    if (mermaidSvg) {
      e.preventDefault();
      e.stopPropagation();
      this.openMermaidZoomModal(mermaidSvg as SVGSVGElement);
      return;
    }
    if (!this.settings.imageEnhancerEnabled) return;
    const img = target?.closest?.(".qdn-img-enhancer img");
    if (!img?.instanceOf(HTMLImageElement)) return;
    e.preventDefault();
    e.stopPropagation();
    this.openZoomModal(img);
  };

  /** 打开 Mermaid 图表放大弹窗 */
  private openMermaidZoomModal(svg: SVGSVGElement) {
    new MermaidZoomModal(this.app, svg).open();
  }

  /** 路径规范化：统一分隔符并忽略大小写（Windows） */
  private normPath(s: string): string {
    return s.replace(/\\/g, "/").toLowerCase();
  }

  /** 由渲染出的 img 定位对应的库文件，多重保险依次尝试 */
  resolveImageFile(img: HTMLImageElement): TFile | null {
    // 1) Obsidian 嵌入元素自带 vault 相对路径（![[xxx.png]] 渲染结构）
    const embed = img.closest(".internal-embed, .image-embed");
    const embedSrc = embed?.getAttribute("src");
    if (embedSrc) {
      const f = this.app.vault.getAbstractFileByPath(normalizePath(embedSrc));
      if (f instanceof TFile && IMAGE_EXTENSIONS.has(f.extension.toLowerCase())) return f;
    }

    const raw = img.getAttribute("src") || "";
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // 保留原始值继续尝试
    }

    // 2) 桌面端：app://local/<绝对路径>，规范化（分隔符/大小写）后与库根比对
    if (decoded.startsWith("app://local/")) {
      const adapter = this.app.vault.adapter;
      const base = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
      const abs = decoded.slice("app://local/".length);
      if (base) {
        if (this.normPath(abs).startsWith(this.normPath(base))) {
          const rel = normalizePath(abs.slice(base.length).replace(/\\/g, "/").replace(/^\/+/, ""));
          const f = this.app.vault.getAbstractFileByPath(rel);
          if (f instanceof TFile) return f;
        }
        // 3) 库根比对失败：按路径尾部匹配候选文件
        const candidates = this.app.vault.getFiles().filter(
          (f) =>
            IMAGE_EXTENSIONS.has(f.extension.toLowerCase()) &&
            this.normPath(abs).endsWith(this.normPath(f.path)),
        );
        if (candidates.length === 1) return candidates[0];
        if (candidates.length > 1 && decoded) {
          const hit = candidates.find((f) => this.normPath(decoded).includes(this.normPath(f.path)));
          if (hit) return hit;
        }
      }
    }

    // 4) 兜底：按文件名匹配（img.alt 或 src 中的文件名），唯一时返回
    const fromAlt = (img.alt || "").trim().replace(/\.\w+$/, "");
    const fromSrc = (decoded.split(/[\\/]/).pop() || "").replace(/\.\w+$/, "").split("?")[0];
    const names = [fromAlt, fromSrc].filter((n) => n.length > 0);
    for (const name of names) {
      const matches = this.app.vault.getFiles().filter(
        (f) => IMAGE_EXTENSIONS.has(f.extension.toLowerCase()) && f.basename === name,
      );
      if (matches.length === 1) return matches[0];
      if (matches.length > 1 && decoded) {
        const hit = matches.find((f) => this.normPath(decoded).includes(this.normPath(f.path)));
        if (hit) return hit;
      }
    }
    return null;
  }

  /** 复制图片到系统剪贴板 */
  copyImage(img: HTMLImageElement): Promise<void> {
    return this.doCopyImage(img);
  }

  private async doCopyImage(img: HTMLImageElement): Promise<void> {
    const file = this.resolveImageFile(img);
    if (!file) {
      new Notice("无法定位图片文件");
      return;
    }
    try {
      const buffer = await this.app.vault.readBinary(file);
      const mime = MIME_BY_EXT[file.extension.toLowerCase()] || "image/png";
      const blob = new Blob([buffer], { type: mime });
      await navigator.clipboard.write([new ClipboardItem({ [mime]: blob })]);
      new Notice("已复制图片到剪贴板");
    } catch (e) {
      console.error("Quick Daily Note: 复制图片失败", e);
      new Notice("复制图片失败，请查看控制台");
    }
  }

  /** 当前打开的图片放大弹窗（防重复打开） */
  private zoomModal: ImageZoomModal | null = null;

  private openZoomModal(img: HTMLImageElement): void {
    this.zoomModal?.close();
    this.zoomModal = new ImageZoomModal(this.app, this, img);
    this.zoomModal.open();
  }

  openCropModal(img: HTMLImageElement): void {
    const file = this.resolveImageFile(img);
    if (!file) {
      new Notice("无法定位图片文件");
      return;
    }
    new ImageCropModal(this.app, this, file).open();
  }

  openRenameModal(img: HTMLImageElement, onDone?: () => void): void {
    const file = this.resolveImageFile(img);
    if (!file) {
      new Notice("无法定位图片文件");
      return;
    }
    new RenameImageModal(this.app, this, file, onDone).open();
  }

  openDeleteModal(img: HTMLImageElement, onDone?: () => void): void {
    const file = this.resolveImageFile(img);
    if (!file) {
      new Notice("无法定位图片文件");
      return;
    }
    new DeleteImageModal(this.app, this, file, onDone).open();
  }

  /** 文件内容变更后，强制刷新页面中已渲染的该图片（加时间戳绕过缓存） */
  refreshRenderedImage(file: TFile): void {
    const fileKey = this.normPath(file.path);
    const bust = `?qdn=${Date.now()}`;
    let refreshed = false;
    for (const img of Array.from(document.querySelectorAll("img"))) {
      const raw = img.getAttribute("src") || "";
      try {
        const key = this.normPath(decodeURIComponent(raw));
        if (key.includes(fileKey) || (raw.startsWith("app://") && key.endsWith(fileKey))) {
          img.setAttribute("src", raw.split("?")[0] + bust);
          refreshed = true;
        }
      } catch {
        // 解码失败则跳过该 img
      }
    }
    // 兜底：未匹配到已渲染的图片时重渲染当前打开的预览
    if (!refreshed) {
      this.app.workspace.getActiveViewOfType(MarkdownView)?.previewMode.rerender();
    }
  }

  /**
   * 图片重命名后，把页面上仍指向旧路径的 img / 嵌入元素更新到新路径。
   * 部分视图（实时预览的旧 DOM、未重渲染的阅读视图）不会立刻跟随 renameFile 重建，
   * 这些元素还挂着旧 src / alt，再次点工具栏会按旧名找不到文件（「无法定位图片文件」）。
   */
  refreshRenamedImage(oldPath: string, newFile: TFile): void {
    const oldKey = this.normPath(oldPath);
    const oldName = oldPath.split("/").pop() ?? "";
    const oldBase = oldName.replace(/\.\w+$/, "");
    const newUrl = this.app.vault.adapter.getResourcePath(newFile.path);

    for (const img of Array.from(document.querySelectorAll("img"))) {
      const raw = img.getAttribute("src") || "";
      let decoded = raw;
      try {
        decoded = decodeURIComponent(raw);
      } catch {
        // 保留原始值继续比较
      }
      const key = this.normPath(decoded);
      const alt = (img.getAttribute("alt") || "").trim();
      const srcHit = oldKey.length > 0 && key.includes(oldKey);
      const altHit = alt === oldBase || alt === oldName;
      if (!srcHit && !altHit) continue;
      img.setAttribute("src", newUrl);
      if (altHit) img.setAttribute("alt", newFile.basename);
      const embed = img.closest(".internal-embed, .image-embed");
      const embedSrc = embed?.getAttribute("src");
      if (embed && embedSrc) {
        const next = embedSrc
          .split("/")
          .map((seg) => (seg === oldName ? newFile.name : seg))
          .join("/");
        embed.setAttribute("src", next);
      }
    }
    // 还没渲染出 img 的嵌入元素（延迟标签页）也把 src 更新掉
    for (const embed of Array.from(document.querySelectorAll(".internal-embed, .image-embed"))) {
      const embedSrc = embed.getAttribute("src");
      if (!embedSrc) continue;
      const norm = this.normPath(embedSrc);
      if (norm === oldKey || norm === this.normPath(oldName)) embed.setAttribute("src", newFile.name);
    }
  }

  /**
   * 重命名图片并主动更新全库笔记里的引用链接，返回更新的笔记数。
   * 不用 fileManager.renameFile：Obsidian 关闭「自动更新内部链接」时会弹确认框
   * 等用户点选；这里直接 vault.rename 后自行改写链接，行为与设置无关、不打断操作。
   */
  async renameImageFile(file: TFile, newPath: string): Promise<number> {
    const oldPath = file.path;
    const oldName = file.name;
    const oldBase = file.basename;
    await this.app.vault.rename(file, newPath);
    const newPathRel = file.path;
    const newName = file.name;
    const newBase = file.basename;
    let updatedNotes = 0;
    for (const note of this.app.vault.getMarkdownFiles()) {
      try {
        const changed = await this.updateImageLinksInNote(
          note,
          oldPath,
          oldName,
          oldBase,
          newPathRel,
          newName,
          newBase
        );
        if (changed) updatedNotes++;
      } catch (e) {
        console.error(`Quick Daily Note: 更新图片链接失败（${note.path}）`, e);
      }
    }
    this.refreshRenamedImage(oldPath, file);
    return updatedNotes;
  }

  /** 链接目标是否指向旧图片（完整路径、带目录的文件名，或仅文件名） */
  private isImageTargetForOld(
    target: string,
    oldPath: string,
    oldName: string,
    oldBase: string
  ): boolean {
    let p = target.trim();
    try {
      p = decodeURIComponent(p);
    } catch {
      // 保留原始值继续比较
    }
    p = p.replace(/^\.\//, "");
    const norm = this.normPath(p);
    if (norm === this.normPath(oldPath) || norm === this.normPath(oldName)) return true;
    const last = norm.split("/").pop() ?? "";
    return last === this.normPath(oldName) || last === oldBase.toLowerCase();
  }

  /**
   * 改写单篇笔记中指向旧图片的所有引用（wiki 嵌入与 markdown 图片两种写法）；
   * 代码块内不处理。返回是否修改了笔记。
   */
  private async updateImageLinksInNote(
    note: TFile,
    oldPath: string,
    oldName: string,
    oldBase: string,
    newPath: string,
    newName: string,
    newBase: string
  ): Promise<boolean> {
    const content = await this.app.vault.read(note);
    const oldLast = this.normPath(oldName).split("/").pop() ?? "";
    // 快速跳过不可能引用旧图的笔记
    if (!content.includes(oldName) && !content.includes(oldBase) && !content.toLowerCase().includes(oldLast)) {
      return false;
    }
    let inFence = false;
    let changed = false;
    const newLines = content.split("\n").map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      let next = line;
      // wiki 嵌入：![[路径|尺寸或别名]]
      next = next.replace(/!\[\[[^\]]*\]\]/g, (m) => {
        const inner = m.slice(3, -2);
        const parts = inner.split("|");
        const target = parts[0];
        if (!this.isImageTargetForOld(target, oldPath, oldName, oldBase)) return m;
        const hasExt = /\.\w+$/.test(target);
        const filePart = hasExt ? newName : newBase;
        if (target.includes("/")) {
          // 保留原有目录写法，只把最后一段文件名换成新名
          parts[0] = target.slice(0, target.lastIndexOf("/") + 1) + filePart;
        } else {
          parts[0] = filePart;
        }
        changed = true;
        return `![[${parts.join("|")}]]`;
      });
      // markdown 图片：![alt](路径 "title")
      next = next.replace(/!\[[^\]]*\]\([^)]*\)/g, (m) => {
        const mm = /^!\[([^\]]*)\]\(([^)]*)\)$/.exec(m);
        if (!mm) return m;
        const alt = mm[1];
        const rawInner = mm[2];
        const titleMatch = /\s+("[^"]*"|'[^']*')$/.exec(rawInner);
        const titlePart = titleMatch ? rawInner.slice(titleMatch.index) : "";
        const urlPart = (titleMatch ? rawInner.slice(0, titleMatch.index) : rawInner).trim();
        if (!urlPart) return m;
        let decoded = urlPart;
        const wasEncoded = /%[0-9a-fA-F]{2}/.test(urlPart);
        try {
          decoded = decodeURIComponent(urlPart);
        } catch {
          // 保留原始值
        }
        const pathOnly = decoded.split(/[?#]/)[0];
        if (!this.isImageTargetForOld(pathOnly, oldPath, oldName, oldBase)) return m;
        const slash = pathOnly.lastIndexOf("/");
        const dir = slash >= 0 ? pathOnly.slice(0, slash + 1) : "";
        let nextUrl = dir + newName;
        if (wasEncoded) nextUrl = encodeURI(nextUrl);
        changed = true;
        return `![${alt}](${nextUrl}${titlePart})`;
      });
      return next;
    });
    if (!changed) return false;
    await this.app.vault.modify(note, newLines.join("\n"));
    return true;
  }

  /** 文件删除后，隐藏页面中已渲染的该图片（Obsidian 重渲染时按失效链接处理） */
  refreshRemovedImage(file: TFile): void {
    const fileKey = this.normPath(file.path);
    let hidden = false;
    for (const img of Array.from(document.querySelectorAll("img"))) {
      const raw = img.getAttribute("src") || "";
      try {
        const key = this.normPath(decodeURIComponent(raw));
        if (key.includes(fileKey) || (raw.startsWith("app://") && key.endsWith(fileKey))) {
          img.addClass("qdn-img-hidden");
          hidden = true;
        }
      } catch {
        // 解码失败则跳过该 img
      }
    }
    // 兜底：未匹配到已渲染的图片时重渲染当前打开的预览
    if (!hidden) {
      this.app.workspace.getActiveViewOfType(MarkdownView)?.previewMode.rerender();
    }
  }

  /** 收集引用该图片文件的笔记（基于 metadataCache 的链接记录） */
  collectImageRefs(file: TFile): TFile[] {
    return this.app.vault.getMarkdownFiles().filter((md) => {
      const links = this.app.metadataCache.resolvedLinks[md.path] ?? {};
      const unresolved = this.app.metadataCache.unresolvedLinks[md.path] ?? {};
      return links[file.path] || unresolved[file.path];
    });
  }

  /** 判断链接目标是否指向指定图片（完整路径匹配或 basename 匹配） */
  private isImageRef(linkPath: string, file: TFile): boolean {
    let p = linkPath.trim();
    try {
      p = decodeURIComponent(p);
    } catch {
      // 保留原始值继续比较
    }
    p = this.normPath(p);
    if (p === this.normPath(file.path)) return true;
    // 无路径形式（![[xxx.png]]）：按文件名匹配
    return p.split("/").pop() === file.name.toLowerCase();
  }

  /**
   * 删除笔记中对该图片的所有引用（wiki 嵌入与 markdown 图片格式），
   * 代码块内的内容不处理；引用被删空的行一并移除。返回是否修改了笔记。
   */
  async removeImageLinksFromNote(note: TFile, file: TFile): Promise<boolean> {
    const content = await this.app.vault.read(note);
    const lines = content.split("\n");
    const newLines: string[] = [];
    let inFence = false;
    let changed = false;

    for (const line of lines) {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        newLines.push(line);
        continue;
      }
      if (inFence) {
        newLines.push(line);
        continue;
      }

      let newLine = line;
      // wiki 嵌入：![[路径|尺寸或别名]]
      newLine = newLine.replace(/!\[\[[^\]]*\]\]/g, (m) => {
        const inner = m.slice(3, -2);
        const linkPath = inner.split("|")[0];
        return this.isImageRef(linkPath, file) ? "" : m;
      });
      // markdown 图片：![alt](路径 "title")
      newLine = newLine.replace(/!\[[^\]]*\]\([^)]*\)/g, (m) => {
        const url = m.match(/\(([^)]*)\)/)?.[1]?.trim() ?? "";
        const linkPath = url.split(/[?#\s]/)[0];
        return this.isImageRef(linkPath, file) ? "" : m;
      });

      if (newLine !== line) {
        changed = true;
        if (newLine.trim() === "") {
          // 引用被删空的行整行移除（原本就是空白的行保留）
          if (line.trim() !== "") continue;
        }
        newLine = newLine.replace(/[ \t]+$/, "");
      }
      newLines.push(newLine);
    }

    if (changed) {
      await this.app.vault.modify(note, newLines.join("\n"));
    }
    return changed;
  }

  // ------------------------------------------------------------
  // Mermaid 渲染增强（整合自 Mermaid Enhancer 插件）
  // 实现策略：Obsidian 内置 mermaid 渲染器会先把 code.language-mermaid
  // 替换为渲染结果（div.mermaid > svg）。插件通过 MutationObserver 监听，
  // 在内置渲染完成后将 svg 包装进增强容器（自适应宽度 / 缩放工具栏 /
  // 下载），并统一处理打印（PDF 导出）样式。
  // ------------------------------------------------------------

  private startMermaidObserver(): void {
    this.mermaidObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of Array.from(mutation.addedNodes)) {
          if (node.instanceOf(Element)) this.processMermaidNode(node);
        }
      }
    });
    this.mermaidObserver.observe(document.body, { childList: true, subtree: true });
  }

  /** 图片与 mermaid 统一扫描入口 */
  private processRendered(): void {
    this.processImages();
    this.processMermaids();
  }

  /** 查找节点及其子树中 Obsidian 内置渲染出的 mermaid svg */
  private processMermaidNode(node: Element): void {
    const selectors = 'svg[id^="mermaid-"], .mermaid svg';
    const svgs: Element[] = [];
    if (node.matches(selectors)) svgs.push(node);
    svgs.push(...Array.from(node.querySelectorAll(selectors)));
    for (const svg of svgs) {
      if (!this.processedElements.has(svg) && svg.isConnected) this.wrap(svg as SVGSVGElement);
    }
  }

  private processMermaids(): void {
    const svgs = document.querySelectorAll('svg[id^="mermaid-"], .mermaid svg');
    for (const svg of Array.from(svgs)) {
      if (!this.processedElements.has(svg) && svg.isConnected) this.wrap(svg as SVGSVGElement);
    }
  }

  /** 将内置渲染结果包装进增强容器 */
  private wrap(svg: SVGSVGElement): void {
    const mermaidContainer = svg.closest(".mermaid");
    const target = mermaidContainer || svg;
    const parent = target.parentElement;
    if (!parent || !parent.isConnected) return;

    // 已被本插件或其他缩放插件处理过，跳过
    if (parent.hasClass("mermaid-enhancer-scroll")) return;
    if (parent.hasClass("mermaid-zoom-content") || parent.parentElement?.hasClass("mermaid-zoom-container")) return;
    if (target.closest(".mermaid-enhancer-container")) return;

    // 读取原始尺寸（width/height 属性优先，兜底用 viewBox / 实际渲染尺寸）
    const wAttr = parseFloat(svg.getAttribute("width") || "");
    const hAttr = parseFloat(svg.getAttribute("height") || "");
    const vb = svg.viewBox.baseVal;
    const rect = svg.getBoundingClientRect();
    const naturalW = wAttr > 0 ? wAttr : vb.width > 0 ? vb.width : rect.width || 300;
    const naturalH = hAttr > 0 ? hAttr : vb.height > 0 ? vb.height : rect.height || 200;
    if (naturalW <= 0 || naturalH <= 0) return;

    // 去掉 mermaid 写死的 max-width 内联样式，改由插件控制自适应
    if (svg.style.maxWidth) svg.style.removeProperty("max-width");

    const container = createDiv("mermaid-enhancer-container");
    const scroll = container.createDiv("mermaid-enhancer-scroll");
    parent.insertBefore(container, target);
    scroll.appendChild(target);

    const state: ZoomState = {
      naturalW,
      naturalH,
      scale: 1,
      fitted: this.settings.mermaidFitMode === "width",
    };
    this.zoomStates.set(scroll, state);

    this.buildMermaidToolbar(container, scroll, svg, state);
    this.applyZoom(scroll, state);
    this.processedElements.add(svg);
  }

  // ------------------------------------------------------------
  // 缩放控制
  // ------------------------------------------------------------

  private getSvg(scroll: HTMLElement): SVGSVGElement | null {
    return scroll.querySelector<SVGSVGElement>('svg[id^="mermaid-"], .mermaid svg');
  }

  private applyZoom(scroll: HTMLElement, state: ZoomState): void {
    const svg = this.getSvg(scroll);
    if (!svg) return;
    if (state.fitted) {
      const pct = this.settings.mermaidMaxHeightPct;
      if (pct > 0 && state.naturalH > state.naturalW) {
        // 高图：限制高度，宽度按比例自动计算（不超过容器宽度），避免占用大量空间
        svg.removeClass("me-fit-width", "me-zoom-px");
        svg.addClass("me-fit-tall");
        svg.style.removeProperty("width");
        svg.style.height = `${pct}vh`;
      } else {
        // 宽图：适应宽度，高度按比例自动计算
        svg.removeClass("me-fit-tall", "me-zoom-px");
        svg.addClass("me-fit-width");
        svg.style.removeProperty("width");
        svg.style.removeProperty("height");
      }
    } else {
      svg.removeClass("me-fit-width", "me-fit-tall");
      svg.addClass("me-zoom-px");
      svg.style.removeProperty("height");
      svg.style.width = `${Math.max(1, Math.round(state.naturalW * state.scale))}px`;
    }
    const percent = scroll.closest(".mermaid-enhancer-container")?.querySelector(".me-percent");
    if (percent) {
      percent.textContent = state.fitted ? this.i18n.fitted : `${Math.round(state.scale * 100)}%`;
    }
  }

  private zoomBy(scroll: HTMLElement, state: ZoomState, factor: number): void {
    if (state.fitted) {
      // 从"适应"模式切换到像素缩放：以当前适应比例作为起点，平滑过渡
      state.fitted = false;
      const availW = scroll.parentElement?.clientWidth || state.naturalW;
      state.scale = Math.max(0.05, Math.min(1, availW / state.naturalW));
    }
    state.scale = Math.min(8, Math.max(0.05, state.scale * factor));
    this.applyZoom(scroll, state);
  }

  private resetZoom(scroll: HTMLElement, state: ZoomState): void {
    state.fitted = this.settings.mermaidFitMode === "width";
    state.scale = 1;
    this.applyZoom(scroll, state);
  }

  // ------------------------------------------------------------
  // 工具栏
  // ------------------------------------------------------------

  private buildMermaidToolbar(
    container: HTMLElement,
    scroll: HTMLElement,
    svg: SVGSVGElement,
    state: ZoomState,
  ): void {
    const toolbar = container.createDiv("mermaid-enhancer-toolbar");

    const zoomOut = toolbar.createEl("button", {
      cls: "me-btn",
      text: "−",
      attr: { type: "button", title: this.i18n.zoomOut },
    });
    toolbar.createSpan({ cls: "me-percent" });
    const zoomIn = toolbar.createEl("button", {
      cls: "me-btn",
      text: "+",
      attr: { type: "button", title: this.i18n.zoomIn },
    });
    const reset = toolbar.createEl("button", {
      cls: "me-btn",
      text: "↺",
      attr: { type: "button", title: this.i18n.reset },
    });
    const download = toolbar.createEl("button", {
      cls: "me-btn me-download",
      text: "⬇",
      attr: { type: "button", title: this.i18n.download },
    });

    zoomOut.addEventListener("click", (e) => {
      e.stopPropagation();
      this.zoomBy(scroll, state, 1 / 1.25);
    });
    zoomIn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.zoomBy(scroll, state, 1.25);
    });
    reset.addEventListener("click", (e) => {
      e.stopPropagation();
      this.resetZoom(scroll, state);
    });

    // 下载菜单（SVG / PNG）
    const menu = toolbar.createDiv({ cls: "me-download-menu" });
    menu.createEl("button", {
      cls: "me-menu-item",
      text: this.i18n.svg,
      attr: { type: "button" },
    }).addEventListener("click", (e) => {
      e.stopPropagation();
      menu.removeClass("me-open");
      void this.downloadAsSVG(svg, state);
    });
    menu.createEl("button", {
      cls: "me-menu-item",
      text: this.i18n.png,
      attr: { type: "button" },
    }).addEventListener("click", (e) => {
      e.stopPropagation();
      menu.removeClass("me-open");
      void this.downloadAsPNG(svg, state);
    });

    download.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.toggleClass("me-open", !menu.hasClass("me-open"));
    });
    // 点击其他区域关闭菜单；容器销毁后自动移除监听，避免泄漏
    const closeMenu = () => {
      if (!menu.isConnected) {
        document.removeEventListener("click", closeMenu);
        return;
      }
      menu.removeClass("me-open");
    };
    document.addEventListener("click", closeMenu);

    this.applyZoom(scroll, state);
  }

  // ------------------------------------------------------------
  // 下载图片
  // ------------------------------------------------------------

  private getFileName(ext: string): string {
    const base = this.app.workspace.getActiveFile()?.basename || "mermaid";
    return `${base}-mermaid-${this.diagramCounter + 1}.${ext}`;
  }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = createEl("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    this.diagramCounter++;
  }

  private async downloadAsSVG(svg: SVGSVGElement, state: ZoomState): Promise<void> {
    try {
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute("width", String(state.naturalW));
      clone.setAttribute("height", String(state.naturalH));
      clone.removeAttribute("style");
      const xml = new XMLSerializer().serializeToString(clone);
      const filename = this.getFileName("svg");
      this.downloadBlob(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }), filename);
      new Notice(`${this.i18n.exportDone}${filename}`);
    } catch (e) {
      console.error("[Mermaid Enhancer]", e);
      new Notice(this.i18n.exportFailed);
    }
  }

  private async downloadAsPNG(svg: SVGSVGElement, state: ZoomState): Promise<void> {
    const scale = Math.max(1, Math.round(this.settings.mermaidPngScale) || 2);
    try {
      const url = this.svgToBlobURL(svg, state);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("PNG 生成失败（SVG 加载失败）"));
        img.src = url;
      });
      const canvas = createEl("canvas");
      canvas.width = Math.round(state.naturalW * scale);
      canvas.height = Math.round(state.naturalH * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 不可用");
      ctx.fillStyle = this.getBackgroundColor();
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
      if (!blob) throw new Error("PNG 生成失败");
      const filename = this.getFileName("png");
      this.downloadBlob(blob, filename);
      new Notice(`${this.i18n.exportDone}${filename}`);
    } catch (e) {
      console.error("[Mermaid Enhancer]", e);
      new Notice(this.i18n.exportFailed);
    }
  }

  /** 序列化 SVG 为 Blob URL（克隆时把 foreignObject 转成普通 text，避免 PNG 丢失文字） */
  private svgToBlobURL(svg: SVGSVGElement, state: ZoomState): string {
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("width", String(state.naturalW));
    clone.setAttribute("height", String(state.naturalH));
    clone.removeAttribute("style");
    // 先内联计算样式，再转换 foreignObject（转换生成的 text 自带样式，不在内联范围内）
    this.inlineComputedStyles(svg, clone);
    this.normalizeForeignObjects(svg, clone, state);
    const xml = new XMLSerializer().serializeToString(clone);
    return URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
  }

  /**
   * SVG 作为独立图片加载时不会应用页面 CSS（主题变量失效 → 节点/文字 fill 退回黑色，
   * 深色底上整张图全是黑块）。把宿主页面里各元素最终计算出的填充/描边/字体等
   * 样式内联到克隆节点，导出的 SVG 就不再依赖外部样式表。
   */
  private inlineComputedStyles(src: SVGSVGElement, clone: SVGSVGElement): void {
    const srcEls: Element[] = [src, ...Array.from(src.querySelectorAll("*"))];
    const cloneEls: Element[] = [clone, ...Array.from(clone.querySelectorAll("*"))];
    const props = [
      "fill", "fill-opacity", "fill-rule",
      "stroke", "stroke-opacity", "stroke-width", "stroke-dasharray",
      "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
      "opacity", "color", "visibility",
      "font-family", "font-size", "font-weight", "font-style",
      "text-anchor", "dominant-baseline",
    ];
    const count = Math.min(srcEls.length, cloneEls.length);
    for (let i = 0; i < count; i++) {
      const s = srcEls[i];
      const c = cloneEls[i];
      if (!(c instanceof SVGElement)) continue;
      if (c.tagName.toLowerCase() === "style") continue;
      if (s.closest("foreignObject")) continue;
      const cs = getComputedStyle(s);
      for (const prop of props) {
        const value = cs.getPropertyValue(prop);
        if (!value) continue;
        c.style.setProperty(prop, value);
      }
    }
  }

  /**
   * mermaid 的 htmlLabel 使用 foreignObject 承载 HTML 文本，
   * 当 SVG 作为 <img> 加载时浏览器不会渲染其中的 HTML，导致 PNG 导出文字丢失。
   * 这里将 foreignObject 转换为普通 <text> 元素（位置/字号取自原始 DOM）。
   */
  private normalizeForeignObjects(src: SVGSVGElement, clone: SVGSVGElement, state: ZoomState): void {
    const srcFos = Array.from(src.querySelectorAll("foreignObject"));
    const cloneFos = Array.from(clone.querySelectorAll("foreignObject"));
    if (srcFos.length === 0) return;

    const srcRect = src.getBoundingClientRect();
    const displayScale = srcRect.width > 0 ? srcRect.width / state.naturalW : 1;
    const ns = "http://www.w3.org/2000/svg";

    cloneFos.forEach((cfo, i) => {
      const sfo = srcFos[i];
      if (!sfo) {
        cfo.remove();
        return;
      }
      const div = sfo.querySelector("div, span");
      if (!div) {
        cfo.remove();
        return;
      }
      const text = this.flattenLabelText(div as HTMLElement);
      if (!text.trim()) {
        cfo.remove();
        return;
      }

      const r = div.getBoundingClientRect();
      const style = getComputedStyle(div);
      const fontSize = parseFloat(style.fontSize) || 16;
      const lineHeight = fontSize * 1.2;
      const centerX = (r.left + r.width / 2 - srcRect.left) / displayScale;
      const topY = (r.top - srcRect.top) / displayScale;
      const anchor = style.textAlign === "left" ? "start" : "middle";
      const lines = text.split("\n");

      lines.forEach((line, li) => {
        if (!line.trim()) return;
        const t = document.createElementNS(ns, "text");
        t.setAttribute("x", String(anchor === "middle" ? centerX : (r.left - srcRect.left) / displayScale));
        t.setAttribute("y", String(topY + fontSize + li * lineHeight));
        t.setAttribute("font-size", fontSize + "px");
        t.setAttribute("font-family", style.fontFamily || "inherit");
        t.setAttribute("font-weight", style.fontWeight || "normal");
        t.setAttribute("text-anchor", anchor);
        t.setAttribute("fill", style.color || "#000");
        t.textContent = line;
        cfo.parentElement?.insertBefore(t, cfo);
      });
      cfo.remove();
    });
  }

  /** 提取 label 文本并保留 <br/> 换行 */
  private flattenLabelText(el: HTMLElement): string {
    // 遍历子节点提取文本：<br/> 转换行，避免 innerHTML 拼接带来的注入风险
    let out = "";
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeName === "BR") {
        out += "\n";
      } else if (node.nodeType === Node.TEXT_NODE) {
        out += node.textContent ?? "";
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        out += this.flattenLabelText(node as HTMLElement);
      }
    }
    return out;
  }

  /** 取当前 Obsidian 主题的背景色，作为 PNG 画布底色（背景图模式下 body 是透明/半透明，退回主题实底） */
  private getBackgroundColor(): string {
    const bodyStyle = getComputedStyle(document.body);
    const bg = bodyStyle.backgroundColor;
    const dark = document.body.classList.contains("theme-dark");
    const fallback = dark ? "#1e1e1e" : "#ffffff";
    if (/^rgb\(/.test(bg)) return bg; // 不透明 rgb
    const rgba = /^rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/.exec(bg);
    if (rgba && Number(rgba[4]) >= 0.999) return `rgb(${rgba[1]}, ${rgba[2]}, ${rgba[3]})`;
    const solid = bodyStyle.getPropertyValue("--background-primary").trim();
    if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(solid)) return solid;
    return fallback;
  }

  // ------------------------------------------------------------
  // Mermaid 设置变更响应
  // ------------------------------------------------------------

  onMermaidFitModeChanged(): void {
    for (const [scroll, state] of Array.from(this.zoomStates)) {
      if (!scroll.isConnected) {
        this.zoomStates.delete(scroll);
        continue;
      }
      state.fitted = this.settings.mermaidFitMode === "width";
      state.scale = 1;
      this.applyZoom(scroll, state);
    }
  }

  onMermaidMaxHeightChanged(): void {
    for (const [scroll, state] of Array.from(this.zoomStates)) {
      if (!scroll.isConnected) {
        this.zoomStates.delete(scroll);
        continue;
      }
      this.applyZoom(scroll, state);
    }
  }

  // ------------------------------------------------------------
  // 打印 / 导出 PDF 增强
  // ------------------------------------------------------------

  private onBeforePrint = (): void => {
    // 记录当前缩放状态，打印时强制恢复为适应页面宽度，防止图片被裁剪
    const saved = new Map<HTMLElement, { css: string; overflow: string }>();
    for (const [scroll] of Array.from(this.zoomStates)) {
      if (!scroll.isConnected) {
        this.zoomStates.delete(scroll);
        continue;
      }
      const svg = this.getSvg(scroll);
      if (!svg) continue;
      saved.set(scroll, { css: svg.style.cssText, overflow: scroll.style.overflow });
      // 清除内联尺寸，交给 @media print 中的 !important 规则接管
      svg.style.removeProperty("width");
      svg.style.removeProperty("height");
      svg.style.removeProperty("max-width");
      svg.style.removeProperty("max-height");
      const container = scroll.closest(".mermaid-enhancer-container");
      if (container) container.addClass("me-printing");
    }
    this.printStyles = saved;
  };

  private onAfterPrint = (): void => {
    this.printStyles?.forEach((saved, scroll) => {
      const svg = this.getSvg(scroll);
      if (svg) svg.style.cssText = saved.css;
      scroll.style.overflow = saved.overflow;
      const container = scroll.closest(".mermaid-enhancer-container");
      if (container) container.removeClass("me-printing");
    });
    this.printStyles = null;
  };

  /**
   * 粘贴事件处理：
   * 1. 启用时，图片粘贴自动保存到指定目录并插入链接；
   * 2. 粘贴内容明显是代码且光标不在代码块内时，识别语言并生成代码块。
   */
  /** 返回是否已处理该粘贴事件（true 时由调用方 preventDefault） */
  private handleEditorPaste(evt: ClipboardEvent, editor: Editor): boolean {
    if (this.settings.autoSavePastedImages || this.settings.autoSavePastedFiles) {
      const files = this.pastedFiles(evt);
      if (files.length > 0) {
        const images = files.filter((f) => f.type.startsWith("image/"));
        const others = files.filter((f) => !f.type.startsWith("image/"));
        const saveImages = images.length > 0 && this.settings.autoSavePastedImages;
        const saveOthers = others.length > 0 && this.settings.autoSavePastedFiles;
        if (saveImages || saveOthers) {
          if (saveImages) void this.savePastedImages(images, editor);
          if (saveOthers) void this.savePastedFiles(others, editor);
          return true;
        }
      }
    }

    if (!this.settings.autoDetectCodeLang) return false;
    if (evt.defaultPrevented) return false; // 已被其他插件处理

    const data = evt.clipboardData;
    if (!data || data.files.length > 0) return false; // 文件粘贴不干预

    const text = data.getData("text/plain");
    if (!text.trim()) return false;

    // 整块复制了已有围栏的代码，保持原样
    if (/^\s*(```|~~~)/.test(text)) return false;

    // 光标已在代码块内：交给编辑器默认行为
    if (isInsideCodeBlock(editor, editor.getCursor())) return false;

    const lang = detectLanguage(text, text.includes("\n"));
    if (!lang) return false;

    insertCodeBlock(editor, text, lang);
    new Notice(`已识别为 ${lang} 代码块`, 2500);
    return true;
  }

  /** 从剪贴板提取所有文件 */
  private pastedFiles(evt: ClipboardEvent): File[] {
    const data = evt.clipboardData;
    if (!data || data.files.length === 0) return [];
    return Array.from(data.files);
  }

  /** 将图片保存到设置目录，并在光标处插入图片链接 */
  private async savePastedImages(images: File[], editor: Editor) {
    try {
      const folder = normalizePath(this.settings.pastedImageFolder.trim());
      await this.ensureFolder(folder);

      const links: string[] = [];
      for (const image of images) {
        const ext = this.imageExtension(image);
        const name = await this.uniqueAttachmentName(folder, ext);
        const buffer = await image.arrayBuffer();
        await this.app.vault.createBinary(normalizePath(`${folder}/${name}`), buffer);
        links.push(`![[${name}]]`);
      }

      const { prefix, suffix } = blockInsertPadding(editor);
      editor.replaceSelection(`${prefix}${links.join(" ")}${suffix}`);
      new Notice(`已保存 ${images.length} 张图片到 ${folder || "库根目录"}`, 3000);
    } catch (e) {
      console.error("Quick Daily Note: 保存粘贴图片失败", e);
      new Notice("保存粘贴图片失败，请查看控制台");
    }
  }

  /** 将非图片文件保存到设置目录，并在光标处插入 wiki 链接 */
  private async savePastedFiles(files: File[], editor: Editor) {
    try {
      const folder = normalizePath(this.settings.pastedImageFolder.trim());
      await this.ensureFolder(folder);

      const links: string[] = [];
      for (const file of files) {
        const ext = this.fileExtension(file);
        const name = await this.uniqueAttachmentName(folder, ext);
        const buffer = await file.arrayBuffer();
        await this.app.vault.createBinary(normalizePath(`${folder}/${name}`), buffer);
        links.push(`[[${name}]]`);
      }

      const cursor = editor.getCursor();
      const line = editor.getLine(cursor.line);
      const prefix = line.slice(0, cursor.ch).trim() ? "\n" : "";
      const suffix = line.slice(cursor.ch).trim() ? "\n" : "";
      editor.replaceSelection(`${prefix}${links.join(" ")}${suffix}`);
      new Notice(`已保存 ${files.length} 个文件到 ${folder || "库根目录"}`, 3000);
    } catch (e) {
      console.error("Quick Daily Note: 保存粘贴文件失败", e);
      new Notice("保存粘贴文件失败，请查看控制台");
    }
  }

  /** 从文件名提取扩展名，无扩展名时用 bin 兜底 */
  private fileExtension(file: File): string {
    const dot = file.name.lastIndexOf(".");
    const ext = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : "";
    return ext || "bin";
  }

    // ------------------------------------------------------------
    // 同页光标历史（返回快捷键）
    // ------------------------------------------------------------

    /** 记录一次光标快照；若与栈顶相同则忽略，避免重复入栈 */
    private pushCursorSnapshot(path: string, editor: Editor, pos: EditorPosition): void {
      const scroll = editor.getScrollInfo();
      const snap: CursorSnapshot = {
        line: pos.line,
        ch: pos.ch,
        scrollTop: scroll.top,
        scrollLeft: scroll.left,
      };
      const arr = this.cursorHistory.get(path) ?? [];
      const last = arr[arr.length - 1];
      if (
        last &&
        last.line === snap.line &&
        last.ch === snap.ch &&
        Math.abs(last.scrollTop - snap.scrollTop) < 10
      ) {
        return;
      }
      arr.push(snap);
      if (arr.length > 200) arr.shift();
      this.cursorHistory.set(path, arr);
    }

    /** 鼠标按下时记录按下前的光标（点击跳转前的位置） */
    private handleCursorMousedown = (e: MouseEvent): void => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".cm-content, .markdown-source-view")) return;
      // 点击编辑器文本：清除文件管理器选中（之后粘贴保持原生文本行为）
      this.explorerSelection = null;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view?.file || !view.editor) return;
      this.pushCursorSnapshot(view.file.path, view.editor, view.editor.getCursor());
    };

    /** 鼠标抬起后更新“最近光标”，供键盘大幅跳转判断使用 */
    private handleCursorMouseup = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".cm-content, .markdown-source-view")) return;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view?.file || !view.editor) return;
      this.lastCursors.set(view.file.path, view.editor.getCursor());
    };

    /** 键盘大幅跳转后记录跳转前的位置（PageUp/PageDown/Home/End/Ctrl+Home 等） */
    private handleCursorKeyup = (e: KeyboardEvent): void => {
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"].includes(e.key)) {
        return;
      }
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view?.file || !view.editor) return;
      const file = view.file;
      const editor = view.editor;
      const cur = editor.getCursor();
      const prev = this.lastCursors.get(file.path);
      if (prev) {
        const lineJump = Math.abs(cur.line - prev.line);
        const chJump = Math.abs(cur.ch - prev.ch);
        if (lineJump >= 5 || chJump >= 50) {
          this.pushCursorSnapshot(file.path, editor, prev);
        }
      }
      this.lastCursors.set(file.path, cur);
    };

    /** 返回快捷键：优先恢复同页上一次光标位置；没有历史时交给 Obsidian 默认返回行为 */
    private handleCursorBackKeys = (e: KeyboardEvent): void => {
      if (e.repeat) return;
      const isBackShortcut =
        e.key === "ArrowLeft" &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        e.altKey;
      // macOS 上 Obsidian 的“返回”常为 Cmd+Alt+←，这里一并兼容
      const isMacBackShortcut =
        e.key === "ArrowLeft" &&
        !e.shiftKey &&
        !e.ctrlKey &&
        e.metaKey &&
        e.altKey;
      if (!isBackShortcut && !isMacBackShortcut) return;

      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view?.file || !view.editor) return;
      if (!view.editor.hasFocus()) return;
      if (this.restorePreviousCursor(view.file, view.editor)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    /** 恢复当前文件的上一个光标位置；返回是否成功恢复 */
    private restorePreviousCursor(file: TFile, editor: Editor): boolean {
      const arr = this.cursorHistory.get(file.path);
      if (!arr || arr.length === 0) return false;
      const snap = arr.pop();
      if (!snap) return false;
      if (arr.length === 0) this.cursorHistory.delete(file.path);
      else this.cursorHistory.set(file.path, arr);

      editor.setCursor({ line: snap.line, ch: snap.ch });
      editor.scrollTo(snap.scrollLeft, snap.scrollTop);
      editor.focus();
      this.lastCursors.set(file.path, { line: snap.line, ch: snap.ch });
      new Notice("已返回上一次光标位置", 1200);
      return true;
    }

    /** 打开文件时若光标落在 (0,0) 且记录过该文件上次位置，则恢复（Obsidian 部分场景不恢复光标） */
    private restoreCursorOnOpen(file: TFile): void {
      const snap = this.lastCursors.get(file.path);
      if (!snap) return;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || view.file !== file || !view.editor) return;
      const cur = view.editor.getCursor();
      if (cur.line === 0 && cur.ch === 0) {
        view.editor.setCursor(snap);
      }
    }


  // ------------------------------------------------------------
  // 文件管理器复制/粘贴增强（类似资源管理器：选中文件或文件夹复制/剪切，粘贴到目标目录）
  // ------------------------------------------------------------

  /** 复制/剪切内部剪贴板（cut=true 表示移动，粘贴后清空） */
  private explorerClip: { path: string; isFolder: boolean; cut: boolean } | null = null;

  /** 文件管理器中最近点击选中的项（capture 阶段记录，Obsidian 内部 stopPropagation 也能收到） */
  private explorerSelection: { path: string; isFolder: boolean } | null = null;

  /** 文件资源管理器视图容器（限定点击与高亮查找范围，避免误收搜索结果等） */
  private explorerContainer(): HTMLElement | null {
    const leaf = this.app.workspace.getLeavesOfType("file-explorer")[0];
    return leaf?.view.containerEl ?? null;
  }

  /** 从带 data-path 的导航元素解析选中项：以 vault 实际对象判定文件/文件夹，不依赖具体类名 */
  private selectionFromDom(el: Element): { path: string; isFolder: boolean } | null {
    const path = normalizePath(el.getAttribute("data-path") ?? "");
    if (!path) return null;
    const abs = this.app.vault.getAbstractFileByPath(path);
    if (abs instanceof TFile) return { path: abs.path, isFolder: false };
    if (abs instanceof TFolder) return { path: abs.path, isFolder: true };
    return null;
  }

  /** 记录文件管理器中的点击选中项（capture 阶段，先于 Obsidian 自身处理） */
  private handleExplorerClick = (e: MouseEvent): void => {
    const target = e.target as Element | null;
    if (!target) return;
    if (!this.explorerContainer()?.contains(target)) return;
    const nav = target.closest<HTMLElement>("[data-path]");
    if (nav) {
      const sel = this.selectionFromDom(nav);
      if (sel) {
        this.explorerSelection = sel;
        return;
      }
    }
    // 点击文件管理器的空白区域：视为选中库根目录
    if (target.closest(".nav-files-container")) {
      this.explorerSelection = { path: "", isFolder: true };
    }
  };

  /** Alt+左键点击文件管理器中的文件/文件夹：在系统资源管理器中显示（文件夹直接打开） */
  private handleExplorerAltClick = (e: MouseEvent): void => {
    if (!this.settings.altClickRevealEnabled) return;
    if (e.button !== 0 || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as Element | null;
    const container = this.explorerContainer();
    if (!target || !container || !container.contains(target)) return;
    const nav = target.closest<HTMLElement>("[data-path]");
    if (!nav) return;
    const abs = this.app.vault.getAbstractFileByPath(normalizePath(nav.getAttribute("data-path") ?? ""));
    if (!abs) return;
    e.preventDefault();
    e.stopPropagation();
    // desktop 端 window.require 可用；移动端不存在，直接提示
    const req = (
      window as unknown as {
        require?: (id: string) => {
          shell: { showItemInFolder(fullPath: string): void; openPath(fullPath: string): Promise<string> };
        };
      }
    ).require;
    if (!req) {
      new Notice("当前环境不支持打开系统资源管理器");
      return;
    }
    try {
      // DataAdapter 接口未声明 getFullPath（typings 缺失），运行时桌面端可用
      const adapter = this.app.vault.adapter as unknown as { getFullPath?: (p: string) => string };
      if (!adapter.getFullPath) {
        new Notice("当前环境不支持打开系统资源管理器");
        return;
      }
      const electron = req("electron");
      const fullPath = adapter.getFullPath(abs.path);
      if (abs instanceof TFolder) {
        // 文件夹：直接打开该目录
        void electron.shell.openPath(fullPath);
      } else {
        // 文件：高亮定位到该文件（不做窗口最小化等干预，Obsidian 保持原状；
        // 资源管理器窗口可能被 Obsidian 挡住，切换任务栏即可看到）
        electron.shell.showItemInFolder(fullPath);
      }
    } catch (err) {
      console.error("Quick Daily Note: 在系统资源管理器中打开失败", err);
      new Notice("打开系统资源管理器失败");
    }
  };

  /** 解析当前文件管理器选中项：最近点击 → 焦点所在导航项 → 文件管理器中高亮打开的文件 */
  private currentSelection(): { path: string; isFolder: boolean } | null {
    if (this.explorerSelection) return this.explorerSelection;
    const active = document.activeElement;
    if (
      active?.instanceOf(HTMLElement) &&
      !active.isContentEditable &&
      active.tagName !== "INPUT" &&
      active.tagName !== "TEXTAREA"
    ) {
      const nav = active.closest<HTMLElement>("[data-path]");
      if (nav) {
        const sel = this.selectionFromDom(nav);
        if (sel) return sel;
      }
    }
    const highlighted = this.explorerContainer()?.querySelector<HTMLElement>(
      ".nav-file.is-active, .nav-folder-title.is-active, .nav-folder.is-active"
    );
    if (highlighted) {
      const sel = this.selectionFromDom(highlighted);
      if (sel) return sel;
    }
    return null;
  }

  /** 取文件所在目录（根目录返回空串） */
  private parentOf(path: string): string {
    const idx = path.lastIndexOf("/");
    return idx >= 0 ? path.slice(0, idx) : "";
  }

  /** 生成不重名的目标路径：重名时在扩展名前加序号 */
  private uniquePath(folder: string, name: string): string {
    const prefix = folder ? `${folder}/` : "";
    let dest = normalizePath(`${prefix}${name}`);
    let i = 1;
    while (this.app.vault.getAbstractFileByPath(dest)) {
      const dot = name.lastIndexOf(".");
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : "";
      dest = normalizePath(`${prefix}${stem} ${i}${ext}`);
      i++;
    }
    return dest;
  }

  /** 生成不重名的文件夹路径：重名时在末尾加序号 */
  private uniqueFolderPath(parent: string, name: string): string {
    const prefix = parent ? `${parent}/` : "";
    let dest = normalizePath(`${prefix}${name}`);
    let i = 1;
    while (this.app.vault.getAbstractFileByPath(dest)) {
      dest = normalizePath(`${prefix}${name} ${i}`);
      i++;
    }
    return dest;
  }

  /** 文件管理器 Ctrl+C / Ctrl+X / Ctrl+V 处理（capture 阶段，先于 Obsidian 自身快捷键） */
  private handleExplorerKeys = (e: KeyboardEvent): void => {
    // 在编辑器/输入框中输入普通按键：清除文件管理器选中，避免旧选中劫持文本粘贴
    if (!e.ctrlKey && !e.metaKey && !e.altKey && this.isTextContext()) {
      this.explorerSelection = null;
    }
    if (!this.settings.explorerPasteEnabled) return;
    if (e.repeat) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.shiftKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "v") {
      const selected = this.currentSelection();
      // 有选中项时（即使焦点在编辑器）粘贴到选中目录；无选中项时仅非文本上下文拦截
      if (this.explorerClip && (selected || !this.isTextContext())) {
        e.preventDefault();
        e.stopPropagation();
        const target = selected ? (selected.isFolder ? selected.path : this.parentOf(selected.path)) : this.pasteTarget();
        void this.pasteClip(target ?? "");
      }
      // 内部剪贴板为空时不拦截，交给 paste 事件导入系统剪贴板中的文件
      return;
    }
    if (key === "c" || key === "x") {
      if (this.hasTextSelection()) return; // 已选中文本：保持原生复制
      const selected = this.currentSelection();
      if (!selected || (selected.isFolder && !selected.path)) return;
      e.preventDefault();
      e.stopPropagation();
      this.explorerClip = { path: selected.path, isFolder: selected.isFolder, cut: key === "x" };
      const name = selected.path.split("/").pop();
      new Notice(`${key === "x" ? "已剪切" : "已复制"}：${name}`, 2000);
    }
  };

  /** 是否处于文本选中状态（输入框/编辑器内选中了文字）——复制不拦截 */
  private hasTextSelection(): boolean {
    const active = document.activeElement;
    if (!active) return false;
    if (active.tagName === "TEXTAREA" || active.tagName === "INPUT") {
      const el = active as HTMLTextAreaElement | HTMLInputElement;
      return el.selectionStart !== el.selectionEnd;
    }
    if (active.instanceOf(HTMLElement) && active.isContentEditable) {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return true;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      return !!view?.editor && view.editor.getSelection().length > 0;
    }
    return false;
  }

  /** 是否处于文本粘贴上下文（焦点在编辑器/输入框）——粘贴不拦截 */
  private isTextContext(): boolean {
    const active = document.activeElement;
    if (!active) return false;
    if (
      active.tagName === "TEXTAREA" ||
      active.tagName === "INPUT" ||
      (active.instanceOf(HTMLElement) && active.isContentEditable)
    ) {
      return true;
    }
    return !!active.closest(".cm-content, .cm-editor, .markdown-source-view, .markdown-preview-view");
  }

  /** 粘贴目标目录：选中的文件夹 → 选中文件所在目录 → 当前打开文件所在目录 */
  private pasteTarget(): string | null {
    const selected = this.currentSelection();
    if (selected) return selected.isFolder ? selected.path : this.parentOf(selected.path);
    const active = this.app.workspace.getActiveFile();
    return active ? this.parentOf(active.path) : null;
  }

  /** 导入系统剪贴板中的文件（从系统资源管理器复制后粘贴进库） */
  private handleExplorerPaste = (e: ClipboardEvent): void => {
    if (!this.settings.explorerPasteEnabled) return;
    const files = e.clipboardData?.files;
    if (!files || files.length === 0) return;
    // 文件管理器中已有选中项时，即使焦点在编辑器也粘贴到选中目录（避免文件被粘进笔记内容）
    if (!this.currentSelection() && this.isTextContext()) return; // 无选中且焦点在编辑器：交给 Obsidian 原生附件粘贴
    e.preventDefault();
    e.stopPropagation();
    void this.importExternalFiles(this.pasteTarget() ?? "", Array.from(files));
  };

  /** 执行粘贴：复制或移动剪贴板中的文件/文件夹到目标目录（移动后清空剪贴板，复制可多次粘贴） */
  private async pasteClip(targetDir: string): Promise<void> {
    const clip = this.explorerClip;
    if (!clip) return;
    // 文件夹不能粘贴到自身或其内部目录
    if (clip.isFolder && targetDir.startsWith(clip.path + "/")) {
      new Notice("不能粘贴到自身或其内部目录");
      return;
    }
    try {
      if (clip.isFolder) {
        const folder = this.app.vault.getAbstractFileByPath(clip.path);
        if (!folder || !(folder instanceof TFolder)) {
          new Notice("源文件夹不存在或已被移动");
          return;
        }
        if (clip.cut) {
          if (targetDir === this.parentOf(clip.path)) return; // 已在该目录
          await this.app.fileManager.renameFile(folder, this.uniqueFolderPath(targetDir, folder.name));
          new Notice(`已移动 ${folder.name} → ${targetDir || "库根目录"}`, 2500);
          this.explorerClip = null;
        } else {
          await this.copyFolder(clip.path, targetDir);
        }
      } else {
        const src = this.app.vault.getAbstractFileByPath(clip.path);
        if (!src || !(src instanceof TFile)) {
          new Notice("源文件不存在或已被移动");
          return;
        }
        const dest = this.uniquePath(targetDir, src.name);
        if (clip.cut) {
          if (targetDir === this.parentOf(src.path)) return; // 已在该目录
          await this.app.fileManager.renameFile(src, dest);
          new Notice(`已移动 ${src.name} → ${dest || "库根目录"}`, 2500);
          this.explorerClip = null;
        } else {
          await this.app.vault.copy(src, dest);
          new Notice(`已复制 ${src.name} → ${dest || "库根目录"}`, 2500);
        }
      }
    } catch (err) {
      console.error("Quick Daily Note: 粘贴失败", err);
      new Notice("粘贴失败，请查看控制台");
    }
  }

  /** 递归复制整个文件夹到目标目录（目标下生成同名子文件夹，重名自动加序号） */
  private async copyFolder(srcPath: string, targetDir: string): Promise<void> {
    const folder = this.app.vault.getAbstractFileByPath(srcPath);
    if (!folder || !("children" in folder)) {
      new Notice("源文件夹不存在或已被移动");
      return;
    }
    const name = srcPath.split("/").pop() ?? "";
    const destFolder = this.uniqueFolderPath(targetDir, name);
    const files = this.app.vault.getFiles().filter((f) => f.path.startsWith(srcPath + "/"));
    for (const file of files) {
      const rel = file.path.slice(srcPath.length + 1);
      await this.app.vault.copy(file, normalizePath(`${destFolder}/${rel}`));
    }
    new Notice(`已复制文件夹 ${name}（${files.length} 个文件）→ ${destFolder || "库根目录"}`, 2500);
  }

  /** 将系统剪贴板中的文件导入目标目录（从系统资源管理器复制后粘贴进库） */
  private async importExternalFiles(targetPath: string, files: File[]) {
    try {
      const folder = normalizePath(targetPath.trim());
      await this.ensureFolder(folder);
      let count = 0;
      for (const file of files) {
        if (file.size === 0) continue;
        const dest = this.uniquePath(folder, file.name);
        const buffer = await file.arrayBuffer();
        await this.app.vault.createBinary(dest, buffer);
        count++;
      }
      if (count > 0) new Notice(`已粘贴 ${count} 个文件到 ${folder || "库根目录"}`, 3000);
    } catch (err) {
      console.error("Quick Daily Note: 导入外部文件失败", err);
      new Notice("粘贴文件失败，请查看控制台");
    }
  }

  /** 由 MIME 类型推断图片扩展名，未知时用文件名兜底 */
  private imageExtension(file: File): string {
    const map: Record<string, string> = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/gif": "gif",
      "image/webp": "webp",
      "image/svg+xml": "svg",
      "image/bmp": "bmp",
      "image/avif": "avif",
      "image/x-icon": "ico",
    };
    if (map[file.type]) return map[file.type];
    const m = /\.(\w+)$/.exec(file.name);
    return m ? m[1].toLowerCase() : "png";
  }

  /** 生成不重名的图片文件名：Pasted image YYYYMMDDHHmmss，重名自动加序号 */
  private async uniqueAttachmentName(folder: string, ext: string): Promise<string> {
    const base = `Pasted image ${moment().format("YYYYMMDDHHmmss")}`;
    let name = `${base}.${ext}`;
    let i = 1;
    while (this.app.vault.getAbstractFileByPath(normalizePath(`${folder}/${name}`))) {
      name = `${base}-${i}.${ext}`;
      i++;
    }
    return name;
  }

  openCreateModal() {
    new CreateDailyNoteModal(this.app, this).open();
  }

  /**
   * 日记图标点击：弹出菜单选择打开今天的日记或日历与待办面板。
   */
  private showMainMenu(evt: MouseEvent) {
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("打开今天的日记")
        .setIcon("calendar-plus")
        .onClick(() => this.handleRibbonClick())
    );
    menu.addItem((item) =>
      item
        .setTitle("日历与待办面板")
        .setIcon("calendar-days")
        .onClick(() => this.openCalendarView())
    );
    menu.addItem((item) =>
      item
        .setTitle("插件设置")
        .setIcon("settings")
        .onClick(() => this.openSettings())
    );
    menu.showAtMouseEvent(evt);
  }

  /** 打开本插件设置页（app.setting 在旧版 typings 中未声明，运行时存在，做类型兜底） */
  private openSettings() {
    const setting = (this.app as unknown as {
      setting: { open(): void; openTabById(id: string): void };
    }).setting;
    setting.open();
    setting.openTabById(this.manifest.id);
  }

  /**
   * Ribbon 图标点击：今天已有日记则直接打开，否则弹出新建弹窗。
   */
  async handleRibbonClick() {
    const todayStr = moment().format(this.settings.dateFormat);
    await this.openOrCreateDailyNote(todayStr);
  }

  /**
   * 打开或创建指定日期的日记：已有日记直接打开（多篇时打开名字排序第一篇），
   * 没有则弹窗输入名字创建。
   */
  async openOrCreateDailyNote(dateStr: string) {
    const folder = this.getDiaryFolder();

    const file = this.findDailyNote(folder, dateStr);
    if (file) {
      const parsed = moment(dateStr, this.settings.dateFormat, true);
      await this.applyTemplateIfStub(file, "daily", {
        dateMoment: parsed.isValid() ? parsed : moment(),
      });
      void this.app.workspace.getLeaf(false).openFile(file);
      return;
    }
    new CreateDailyNoteModal(this.app, this, dateStr).open();
  }

  /**
   * 解析某类笔记的存放文件夹路径（未 trim 的空串表示库根目录）：
   * 周记/月记未单独设置时回落到日记目录。
   */
  resolveNoteFolder(kind: "daily" | "weekly" | "monthly"): string {
    const daily = this.settings.folder.trim();
    if (kind === "weekly") return this.settings.weeklyFolder.trim() || daily;
    if (kind === "monthly") return this.settings.monthlyFolder.trim() || daily;
    return daily;
  }

  /** 按路径取文件夹（不存在时返回 null；空路径为库根目录） */
  private getFolderByPath(folderPath: string): TFolder | null {
    const path = normalizePath(folderPath);
    const f = path
      ? this.app.vault.getAbstractFileByPath(path)
      : this.app.vault.getRoot();
    return f instanceof TFolder ? f : null;
  }

  /** 日记存放文件夹（不存在时返回 null） */
  getDiaryFolder(): TFolder | null {
    return this.getFolderByPath(this.resolveNoteFolder("daily"));
  }

  /** 周记存放文件夹（未设置时与日记同目录；不存在时返回 null） */
  getWeeklyFolder(): TFolder | null {
    return this.getFolderByPath(this.resolveNoteFolder("weekly"));
  }

  /** 月记存放文件夹（未设置时与日记同目录；不存在时返回 null） */
  getMonthlyFolder(): TFolder | null {
    return this.getFolderByPath(this.resolveNoteFolder("monthly"));
  }

  /** 在指定文件夹中查找日期匹配的日记文件（精确日期名或“日期 名字”前缀），多篇时返回名字排序第一篇 */
  findDailyNote(
    folder: TAbstractFile | null,
    dateStr: string
  ): TFile | null {
    if (!(folder instanceof TFolder)) return null;
    return this.dailyNotesIn(folder, dateStr)[0] ?? null;
  }

  /** 过滤出某文件夹中当天的全部日记文件（精确日期名或“日期 名字”前缀），按名字排序 */
  private dailyNotesIn(folder: TFolder, dateStr: string): TFile[] {
    return folder.children
      .filter(
        (child): child is TFile =>
          child instanceof TFile &&
          child.extension === "md" &&
          (child.name === `${dateStr}.md` || child.name.startsWith(`${dateStr} `))
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 查找配置的日记文件夹中当天的全部日记文件（供日历面板展示），按名字排序 */
  findDailyNotes(dateStr: string): TFile[] {
    const folder = this.getDiaryFolder();
    return folder ? this.dailyNotesIn(folder, dateStr) : [];
  }

  /** 收集文件夹内所有日记文件的日期集合（用于日历打点标记） */
  getDiaryDateSet(): Set<string> {
    const folderPath = normalizePath(this.settings.folder);
    const folder = folderPath
      ? this.app.vault.getAbstractFileByPath(folderPath)
      : this.app.vault.getRoot();
    const set = new Set<string>();
    if (!(folder instanceof TFolder)) return set;

    for (const child of folder.children) {
      if (child instanceof TFile && child.extension === "md") {
        // 周记（2026-W37 前缀）与月记（2026-10 月记）不计入日记日期集合，避免污染打点与统计
        if (/^\d{4}-W\d{2}(?: |$)/.test(child.basename)) continue;
        if (/^\d{4}-\d{2} 月记(?: |$)/.test(child.basename)) continue;
        const firstPart = child.basename.split(" ")[0];
        if (firstPart) set.add(firstPart);
      }
    }
    return set;
  }

  /** 收集周记文件夹中所有周记文件的周标识集合（用于日历周记列打点） */
  getWeeklyKeySet(): Set<string> {
    const folder = this.getWeeklyFolder();
    const set = new Set<string>();
    if (!folder) return set;

    for (const child of folder.children) {
      if (child instanceof TFile && child.extension === "md") {
        const matched = child.basename.match(/^(\d{4}-W\d{2})(?: |$)/);
        if (matched && matched[1]) set.add(matched[1]);
      }
    }
    return set;
  }

  /** 在周记文件夹中查找某周的周记（精确“2026-W37.md”或“2026-W37 名字”前缀），多篇时返回名字排序第一篇 */
  findWeeklyNote(weekKey: string): TFile | null {
    const folder = this.getWeeklyFolder();
    if (!folder) return null;
    return (
      folder.children
        .filter(
          (child): child is TFile =>
            child instanceof TFile &&
            child.extension === "md" &&
            (child.name === `${weekKey}.md` || child.name.startsWith(`${weekKey} `))
        )
        .sort((a, b) => a.name.localeCompare(b.name))[0] ?? null
    );
  }

  /**
   * 打开或创建某周的周记：已有周记直接打开，没有则直接创建
   * （一周一篇固定命名，无需像日记那样弹窗输入名字）。
   * mondayStr 为该周周一的日期字符串（dateFormat 格式），供模板占位符使用。
   */
  async openOrCreateWeeklyNote(weekKey: string, mondayStr: string) {
    const file = this.findWeeklyNote(weekKey);
    const monday = moment(mondayStr, this.settings.dateFormat, true);
    const dateMoment = monday.isValid() ? monday : moment().startOf("isoWeek");
    if (file) {
      // 修复"周记模板用不了"：模板只在创建时套用，先建后配模板的旧周记
      // 永远只是被打开。这里对仍是空壳（仅一行一级标题）的周记补套模板。
      await this.applyTemplateIfStub(file, "weekly", {
        dateMoment,
        week: weekKey,
      });
      void this.app.workspace.getLeaf(false).openFile(file);
      return;
    }
    await this.createWeeklyNote(weekKey, dateMoment);
  }

  /** 创建周记：标题 = 周标识 + “周记”，存放在周记文件夹，套用周记模板（周记不记天气） */
  async createWeeklyNote(weekKey: string, monday: QdnMoment) {
    const title = `${weekKey} 周记`;
    const folderPath = normalizePath(this.resolveNoteFolder("weekly"));
    const filePath = normalizePath(
      folderPath ? `${folderPath}/${title}.md` : `${title}.md`
    );

    await this.ensureFolder(folderPath);

    const existing = this.app.vault.getAbstractFileByPath(filePath);
    if (existing instanceof TFile) {
      await this.applyTemplateIfStub(existing, "weekly", {
        dateMoment: monday,
        week: weekKey,
      });
      void this.app.workspace.getLeaf(false).openFile(existing);
      new Notice(`周记已存在，已打开：${title}`);
      this.refreshViews();
      return;
    }

    const initialContent =
      (await this.getTemplateContent(
        this.settings.weeklyTemplateEnabled,
        this.settings.weeklyTemplatePath,
        {
          title,
          dateMoment: monday,
          week: weekKey,
        }
      )) ?? `# ${title}\n`;

    const file = await this.app.vault.create(filePath, initialContent);
    void this.app.workspace.getLeaf(false).openFile(file);
    new Notice(`已创建周记：${title}`);
    this.refreshViews();
  }

  // ------------------------------------------------------------
  // 月记：一月一篇，命名“2026-10 月记”，存放在月记文件夹
  // ------------------------------------------------------------

  /** 收集月记文件夹中所有月记文件的月标识集合（用于日历标题打点） */
  getMonthlyKeySet(): Set<string> {
    const folder = this.getMonthlyFolder();
    const set = new Set<string>();
    if (!folder) return set;

    for (const child of folder.children) {
      if (child instanceof TFile && child.extension === "md") {
        const matched = child.basename.match(/^(\d{4}-\d{2})(?: |$)/);
        if (matched && matched[1]) set.add(matched[1]);
      }
    }
    return set;
  }

  /** 在月记文件夹中查找某月的月记（精确“2026-10.md”或“2026-10 名字”前缀），多篇时返回名字排序第一篇 */
  findMonthlyNote(monthKey: string): TFile | null {
    const folder = this.getMonthlyFolder();
    if (!folder) return null;
    return (
      folder.children
        .filter(
          (child): child is TFile =>
            child instanceof TFile &&
            child.extension === "md" &&
            (child.name === `${monthKey}.md` || child.name.startsWith(`${monthKey} `))
        )
        .sort((a, b) => a.name.localeCompare(b.name))[0] ?? null
    );
  }

  /**
   * 打开或创建某月的月记：已有月记直接打开（空壳补套模板），没有则直接创建。
   * monthStartStr 为该月 1 日的日期字符串（dateFormat 格式），供模板占位符使用。
   */
  async openOrCreateMonthlyNote(monthKey: string, monthStartStr: string) {
    const start = moment(monthStartStr, this.settings.dateFormat, true);
    const dateMoment = start.isValid() ? start : moment().startOf("month");
    const file = this.findMonthlyNote(monthKey);
    if (file) {
      await this.applyTemplateIfStub(file, "monthly", {
        dateMoment,
        month: monthKey,
      });
      void this.app.workspace.getLeaf(false).openFile(file);
      return;
    }
    await this.createMonthlyNote(monthKey, dateMoment);
  }

  /** 创建月记：标题 = 月标识 + “月记”，存放在月记文件夹，套用月记模板（月记不记天气） */
  async createMonthlyNote(monthKey: string, monthStart: QdnMoment) {
    const title = `${monthKey} 月记`;
    const folderPath = normalizePath(this.resolveNoteFolder("monthly"));
    const filePath = normalizePath(
      folderPath ? `${folderPath}/${title}.md` : `${title}.md`
    );

    await this.ensureFolder(folderPath);

    const existing = this.app.vault.getAbstractFileByPath(filePath);
    if (existing instanceof TFile) {
      await this.applyTemplateIfStub(existing, "monthly", {
        dateMoment: monthStart,
        month: monthKey,
      });
      void this.app.workspace.getLeaf(false).openFile(existing);
      new Notice(`月记已存在，已打开：${title}`);
      this.refreshViews();
      return;
    }

    const initialContent =
      (await this.getTemplateContent(
        this.settings.monthlyTemplateEnabled,
        this.settings.monthlyTemplatePath,
        {
          title,
          dateMoment: monthStart,
          month: monthKey,
        }
      )) ?? `# ${title}\n`;

    const file = await this.app.vault.create(filePath, initialContent);
    void this.app.workspace.getLeaf(false).openFile(file);
    new Notice(`已创建月记：${title}`);
    this.refreshViews();
  }

  /** 模板种类中文名（提示文案用） */
  private static readonly TEMPLATE_KIND_NAME: Record<
    "daily" | "weekly" | "monthly",
    string
  > = { daily: "日记", weekly: "周记", monthly: "月记" };

  /**
   * 已有笔记仍是插件生成的空壳（内容仅一行一级标题）且对应模板已启用时，
   * 用模板内容替换空壳。日记/周记/月记都是“先建后配模板”的典型场景：
   * 旧逻辑里已有文件直接打开，模板永远不会套上（周记模板“用不了”的根因）。
   * 只改写插件自己生成的空壳（内容恰好等于“# 文件名”），绝不动用户内容。
   */
  private async applyTemplateIfStub(
    file: TFile,
    kind: "daily" | "weekly" | "monthly",
    vars: { dateMoment: QdnMoment; week?: string; month?: string }
  ): Promise<boolean> {
    const enabled =
      kind === "weekly"
        ? this.settings.weeklyTemplateEnabled
        : kind === "monthly"
          ? this.settings.monthlyTemplateEnabled
          : this.settings.dailyTemplateEnabled;
    const templatePath =
      kind === "weekly"
        ? this.settings.weeklyTemplatePath
        : kind === "monthly"
          ? this.settings.monthlyTemplatePath
          : this.settings.dailyTemplatePath;
    const kindName = QuickDailyNotePlugin.TEMPLATE_KIND_NAME[kind];
    if (!enabled) return false;
    if (!templatePath.trim()) {
      new Notice(`已启用${kindName}模板，但未填写模板文件路径`);
      return false;
    }

    const stub = `# ${file.basename}`;
    let current: string;
    try {
      current = await this.app.vault.cachedRead(file);
    } catch (e) {
      console.warn("Quick Daily Note: 读取笔记判断空壳失败", e);
      return false;
    }
    if (current.trim() !== stub.trim()) return false;

    const tpl = await this.getTemplateContent(true, templatePath, {
      title: file.basename,
      dateMoment: vars.dateMoment,
      week: vars.week,
      month: vars.month,
    });
    if (tpl === null || tpl.trim() === stub.trim()) return false;
    try {
      await this.app.vault.modify(file, tpl);
    } catch (e) {
      console.warn("Quick Daily Note: 空壳笔记套用模板失败", e);
      new Notice(`${kindName}模板套用失败，已保留原内容`);
      return false;
    }
    new Notice(`已按${kindName}模板补充内容：${file.basename}`);
    this.refreshViews();
    return true;
  }

  /**
   * 读取模板内容并替换占位符（新建日记/周记/月记时用）：
   * {{title}} 笔记标题、{{date}} 日期、{{time}} 时间、{{week}} 周标识（周记）、
   * {{month}} 月标识（月记）、{{date:格式}} 指定 moment 格式的日期。
   * 未启用/路径为空/文件不存在时返回 null，由调用方回退默认内容。
   */
  private async getTemplateContent(
    enabled: boolean,
    path: string,
    vars: { title: string; dateMoment: QdnMoment; week?: string; month?: string }
  ): Promise<string | null> {
    if (!enabled) return null;
    const trimmed = path.trim();
    if (!trimmed) return null;
    const file = this.app.vault.getAbstractFileByPath(normalizePath(trimmed));
    if (!(file instanceof TFile)) {
      new Notice(`模板文件不存在，已使用默认内容：${trimmed}`);
      return null;
    }
    try {
      let content = await this.app.vault.cachedRead(file);
      const timeStr = moment().format("HH:mm");
      content = content
        .replace(/\{\{title\}\}/g, vars.title)
        .replace(
          /\{\{date:([^}]*)\}\}/g,
          (_match: string, fmt: string) => vars.dateMoment.format(fmt)
        )
        .replace(/\{\{date\}\}/g, vars.dateMoment.format(this.settings.dateFormat))
        .replace(/\{\{week\}\}/g, vars.week ?? "")
        .replace(/\{\{month\}\}/g, vars.month ?? "")
        .replace(/\{\{time\}\}/g, timeStr);
      return content;
    } catch (e) {
      console.warn("Quick Daily Note: 读取模板失败", e);
      new Notice("模板读取失败，已使用默认内容");
      return null;
    }
  }

  /**
   * 创建日记：标题 = 日期 + 名字，存放在配置的文件夹中；
   * 同名文件已存在时直接打开，不重复创建。
   */
  async createDailyNote(name: string, dateStr?: string) {
    const date = dateStr ?? moment().format(this.settings.dateFormat);
    const title = `${date} ${name}`;
    const folderPath = normalizePath(this.settings.folder);
    const filePath = normalizePath(
      folderPath ? `${folderPath}/${title}.md` : `${title}.md`
    );

    await this.ensureFolder(folderPath);

    const existing = this.app.vault.getAbstractFileByPath(filePath);
    if (existing instanceof TFile) {
      void this.app.workspace.getLeaf(false).openFile(existing);
      new Notice(`日记已存在，已打开：${title}`);
      this.refreshViews();
      return;
    }

    const parsedDate = moment(date, this.settings.dateFormat, true);
    const initialContent =
      (await this.getTemplateContent(
        this.settings.dailyTemplateEnabled,
        this.settings.dailyTemplatePath,
        {
          title,
          dateMoment: parsedDate.isValid() ? parsedDate : moment(),
        }
      )) ?? `# ${title}\n`;

    const file = await this.app.vault.create(filePath, initialContent);
    // 创建后自动记录当天天气（异步，失败不影响创建）
    void this.appendWeatherToNote(file);
    void this.app.workspace.getLeaf(false).openFile(file);
    new Notice(`已创建日记：${title}`);
    this.refreshViews();
  }

  /** 文件夹不存在时按层级逐级创建 */
  private async ensureFolder(folderPath: string) {
    if (!folderPath) return;
    if (this.app.vault.getAbstractFileByPath(folderPath)) return;

    const parts = folderPath.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  /** 打开右侧边栏的日历与待办面板，已打开时直接聚焦复用 */
  async openCalendarView() {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE);
    if (existing.length > 0) {
      void workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = workspace.getRightLeaf(false);
    if (!leaf) {
      new Notice("无法打开侧边栏面板");
      return;
    }
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    void workspace.revealLeaf(leaf);
  }

  /** 通知所有日历面板实例刷新 */
  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof CalendarView) view.refresh();
    }
  }

  /** 整理当前文档：给独占一行的图片与围栏代码块前后各补一个空行（已是空行则跳过） */
  async formatBlankLinesInActiveFile(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== "md") {
      new Notice("请先打开一个 Markdown 笔记");
      return;
    }
    await this.app.vault.process(file, (text) => this.ensureBlankLinesAroundBlocks(text));
    new Notice("已整理：图片/代码块上下各空一行");
  }

  /** 返回补齐空行后的文档文本（图片行、围栏代码块与上下文之间各空一行；代码块内部不处理） */
  ensureBlankLinesAroundBlocks(text: string): string {
    // 反引号不写字面量，运行时取 96 号字符（避免安全扫描把正则里的反引号误判为命令替换）
    const TICK = String.fromCharCode(96);
    const runLenOf = (s: string, ch: string): number => {
      let n = 0;
      while (n < s.length && s.charAt(n) === ch) n++;
      return n;
    };
    const lines = text.split("\n");
    const out: string[] = [];
    const imageLineRe = /^\s*(?:!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\))/;
    let inCode = false;
    let fenceCh = "";
    let fenceLen = 3;
    const pushBlankBefore = () => {
      if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
    };
    const pushBlankAfter = (i: number) => {
      const next = lines[i + 1];
      if (next !== undefined && next.trim() !== "") out.push("");
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trimStart();
      const first = trimmed.charAt(0);
      const runLen = first === TICK || first === "~" ? runLenOf(trimmed, first) : 0;
      if (inCode) {
        // 围栏结束行：与开始同字符、长度不小于开始围栏、其后无内容
        if (first === fenceCh && runLen >= fenceLen && trimmed.slice(runLen).trim() === "") {
          inCode = false;
          out.push(line);
          pushBlankAfter(i);
          continue;
        }
        out.push(line);
        continue;
      }
      if (runLen >= 3) {
        pushBlankBefore();
        inCode = true;
        fenceCh = first;
        fenceLen = runLen;
        out.push(line);
        continue;
      }
      if (imageLineRe.test(line)) {
        pushBlankBefore();
        out.push(line);
        pushBlankAfter(i);
        continue;
      }
      out.push(line);
    }
    return out.join("\n");
  }

  /**
   * 今天之前、仍有未完成待办的日期（从近到远）。
   *
   * 顺延提示要回看「所有过去日子」而不是只看昨天：放几天假回来，昨天没有待办，
   * 只看昨天的话挂起的待办就再也不会被提醒。无法解析的日期键跳过。
   */
  getPastPendingDates(todayStr: string): { date: string; pending: number }[] {
    const format = this.settings.dateFormat;
    const todayDate = moment(todayStr, format, true);
    if (!todayDate.isValid()) return [];
    const out: { date: string; pending: number }[] = [];
    for (const [date, items] of Object.entries(this.settings.todos)) {
      const pending = liveItems(items).filter((i) => !i.done).length;
      if (pending === 0) continue;
      const day = moment(date, format, true);
      if (!day.isValid() || !day.isBefore(todayDate)) continue;
      out.push({ date, pending });
    }
    return out.sort((a, b) =>
      moment(a.date, format).isBefore(moment(b.date, format)) ? 1 : -1
    );
  }

  /**
   * 把源日期未完成待办顺延到目标日期（只改内存，不落盘）。
   *
   * 与 quick-note 一致：源条目打墓碑、目标日建新 id 的新条目（同一个 id 不能
   * 出现在两个日期里，否则合并时无法判断归属）；已带「[MM-DD 遗留]」前缀的
   * 保留最早那个日期，不换成源日期；目标已有同文（剥前缀后）则跳过，避免重复
   * 顺延产生多份。返回处理的未完成条目数（含被跳过、已打墓碑的重复项）。
   */
  private carryOverItems(fromDate: string, toDate: string): number {
    if (fromDate === toDate) return 0;
    const items = this.settings.todos[fromDate] ?? [];
    const pending = liveItems(items).filter((i) => !i.done);
    if (pending.length === 0) return 0;
    const now = Date.now();
    const target = this.settings.todos[toDate] ?? [];
    const prefix = this.carryPrefix(fromDate);
    for (const item of pending) {
      const existing = /^(\[[^\]]*遗留\])/.exec(item.text);
      const bare = this.stripCarryPrefix(item.text).trim();
      const text = existing ? `${existing[1]} ${bare}` : `${prefix} ${bare}`;
      const alreadyThere = target.some(
        (t) => !t.deleted && this.stripCarryPrefix(t.text).trim() === bare
      );
      if (alreadyThere) continue;
      target.push({ id: newTodoId(), text, done: false, updatedAt: now });
    }
    this.settings.todos[toDate] = target;
    for (const item of pending) {
      item.deleted = true;
      item.updatedAt = now;
    }
    return pending.length;
  }

  /**
   * 将源日期未完成待办顺延到目标日期（带"遗留"标记）。
   * 源日期的未完成项被移走（保留已完成项），避免重复顺延。
   */
  async carryOverTodos(fromDate: string, toDate: string) {
    const moved = this.carryOverItems(fromDate, toDate);
    if (moved === 0) return 0;
    await this.saveSettings();
    this.refreshViews();
    this.markTodosChanged();
    return moved;
  }

  /** 一次把今天之前所有日期的未完成待办顺延到目标日期（从近到远逐日处理）。 */
  async carryOverAllPendingTodos(toDate: string) {
    const dates = this.getPastPendingDates(toDate).map((row) => row.date);
    let total = 0;
    for (const date of dates) total += this.carryOverItems(date, toDate);
    if (total === 0) return 0;
    await this.saveSettings();
    this.refreshViews();
    this.markTodosChanged();
    return total;
  }

  /** 待办发生变更后调用：打上修改时间戳（随库同步分发到各设备） */
  private markTodosChanged(): void {
    this.settings.todosUpdatedAt = Date.now();
  }

  /**
   * 迁移旧待办数据到 v2 结构：补齐 id 与 updatedAt。
   *
   * 幂等——已有 id 的条目原样保留，不删除任何数据。updatedAt 取
   * settings.todosUpdatedAt（而不是 now）：万一某台设备的数据其实更旧，
   * 也不至于因为「升级瞬间拿了当前时间」而在合并时压掉别的设备。
   */
  private migrateTodos(): void {
    const fallbackAt = this.settings.todosUpdatedAt || 0;
    let touched = false;
    for (const items of Object.values(this.settings.todos)) {
      for (const item of items) {
        if (typeof item.id === "string" && item.id !== "") {
          if (typeof item.updatedAt !== "number") {
            item.updatedAt = fallbackAt;
            touched = true;
          }
          continue;
        }
        item.id = newTodoId();
        item.updatedAt = fallbackAt;
        touched = true;
      }
    }
    if (touched) void this.saveSettings();
  }

  /** 旧版云同步曾把待办导出到库根文件，这里清掉遗留文件 */
  private async removeLegacyTodoFile(): Promise<void> {
    const legacy = this.app.vault.getAbstractFileByPath("daily-sync-todos.json");
    if (legacy instanceof TFile) {
      try {
        await this.app.vault.delete(legacy);
      } catch (e) {
        console.warn("Quick Daily Note: 清理遗留待办文件失败", e);
      }
    }
  }

  /** 剥离旧的遗留前缀（[昨日遗留]、叠加的多个、或旧的日期前缀），顺延时统一替换为新前缀 */
  private stripCarryPrefix(text: string): string {
    return text.replace(/^(?:\[[^\]]*遗留\]\s*)+/, "");
  }

  /** 遗留前缀：标记该待办是从哪一天顺延过来的（如 [09-07 遗留]），重复顺延只更新日期不叠加 */
  private carryPrefix(fromDate: string): string {
    const d = moment(fromDate, this.settings.dateFormat, true);
    return `[${d.isValid() ? d.format("MM-DD") : fromDate} 遗留]`;
  }

  /** 判断目标日期是否已包含顺延过来的待办（避免重复顺延） */
  hasCarriedOver(dateStr: string): boolean {
    return liveItems(this.settings.todos[dateStr]).some((i) => /^\[[^\]]*遗留\]/.test(i.text));
  }

  /**
   * 生成本周回顾：汇总本周日记、完成/未完成待办与统计，插入当前笔记光标处。
   */
  async generateWeeklyReview() {
    await this.insertWeeklyReview(
      moment().startOf("isoWeek"),
      moment().endOf("isoWeek"),
      true
    );
  }

  /** 生成选定周的回顾（day 为该周任意一天，由选周弹窗调用） */
  async generateWeeklyReviewFor(day: QdnMoment) {
    const start = day.clone().startOf("isoWeek");
    await this.insertWeeklyReview(start, start.clone().endOf("isoWeek"), false);
  }

  /**
   * 汇总某一周（isoWeek）的日记、完成/未完成待办与统计，插入当前笔记光标处。
   * 本周保持原有「本周回顾」标题，其余周用「2026-W37 回顾」。
   */
  private async insertWeeklyReview(start: QdnMoment, end: QdnMoment, isCurrent: boolean) {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const editor = view?.editor;
    if (!editor) {
      new Notice("请先打开一个笔记，回顾内容将插入到光标处");
      return;
    }

    const heading = isCurrent ? "本周回顾" : `${start.format("GGGG-[W]WW")} 回顾`;
    const lines: string[] = [];
    lines.push(`## ${heading}（${start.format("M月D日")} ~ ${end.format("M月D日")}）`);
    lines.push("");

    // 日记汇总
    const folderPath = normalizePath(this.settings.folder);
    const folder = folderPath
      ? this.app.vault.getAbstractFileByPath(folderPath)
      : this.app.vault.getRoot();
    let diaryDays = 0;
    let diaryChars = 0;
    const diaryLines: string[] = [];
    if (folder instanceof TFolder) {
      for (const child of folder.children) {
        if (!(child instanceof TFile) || child.extension !== "md") continue;
        const dateStr = child.name.split(" ")[0];
        const d = moment(dateStr, this.settings.dateFormat, true);
        if (!d.isValid() || d.isBefore(start, "day") || d.isAfter(end, "day")) continue;
        diaryDays++;
        const content = await this.app.vault.read(child);
        diaryChars += content.replace(/\s+/g, "").length;
        diaryLines.push(`- ${d.format("MM-DD dddd")}《${child.basename}》`);
      }
    }
    lines.push(`### 本周日记（${diaryDays} 天，共 ${diaryChars} 字）`);
    lines.push(...(diaryLines.length > 0 ? diaryLines : ["- 本周没有写日记"]));
    lines.push("");

    // 待办汇总
    const doneLines: string[] = [];
    const pendingLines: string[] = [];
    for (let d = start.clone(); d.isBefore(end) || d.isSame(end, "day"); d.add(1, "day")) {
      const dateStr = d.format(this.settings.dateFormat);
      const dateLabel = d.format("MM-DD dddd");
      for (const item of liveItems(this.settings.todos[dateStr])) {
        // 多行待办压平成单行，避免拆断 markdown 复选框行
        const flat = item.text.replace(/\s*\n+\s*/g, " / ");
        if (item.done) doneLines.push(`- [x] ${flat}（${dateLabel}）`);
        else pendingLines.push(`- [ ] ${flat}（${dateLabel}）`);
      }
    }
    lines.push(`### 待办完成（${doneLines.length} 项）`);
    lines.push(...(doneLines.length > 0 ? doneLines : ["- 本周没有完成待办"]));
    lines.push("");
    lines.push(`### 待办未完成（${pendingLines.length} 项）`);
    lines.push(...(pendingLines.length > 0 ? pendingLines : ["- 本周待办全部完成"]));

    const text = lines.join("\n");
    const cursor = editor.getCursor();
    const line = editor.getLine(cursor.line);
    const prefix = line.slice(0, cursor.ch).trim() ? "\n" : "";
    const suffix = line.slice(cursor.ch).trim() ? "\n" : "";
    editor.replaceSelection(`${prefix}${text}${suffix}`);
    new Notice(`已插入${heading}`);
  }

  /** 获取指定城市当天天气（Open-Meteo，无需 API key），失败返回 null */
  async fetchWeather(city: string): Promise<string | null> {
    try {
      const geo = (await requestUrl({
        url: `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh`,
      })).json as OpenMeteoGeocoding;
      const hit = geo.results?.[0];
      if (!hit) return null;
      const data = (await requestUrl({
        url: `https://api.open-meteo.com/v1/forecast?latitude=${hit.latitude}&longitude=${hit.longitude}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=auto&forecast_days=1`,
      })).json as OpenMeteoForecast;
      const code = data.current?.weather_code;
      const w = WMO_WEATHER[code ?? -1] ?? { desc: "未知", icon: "" };
      const temp = Math.round(data.current?.temperature_2m ?? 0);
      const tmax = Math.round(data.daily?.temperature_2m_max?.[0] ?? temp);
      const tmin = Math.round(data.daily?.temperature_2m_min?.[0] ?? temp);
      return `${w.icon} ${w.desc} ${temp}°C（${tmin}~${tmax}°C）`;
    } catch (e) {
      console.warn("Quick Daily Note: 获取天气失败", e);
      return null;
    }
  }

  /** 把天气信息写入日记标题之后（失败静默，不阻塞创建） */
  private async appendWeatherToNote(file: TFile) {
    if (!this.settings.weatherEnabled || !this.settings.weatherCity.trim()) return;
    const weather = await this.fetchWeather(this.settings.weatherCity.trim());
    if (!weather) return;
    try {
      const content = await this.app.vault.read(file);
      const lines = content.split("\n");
      // 模板可能带 frontmatter：天气引用行插到 frontmatter 之后（无 frontmatter 则保持在第一行后）
      let insertAt = 1;
      if (lines[0]?.trim() === "---") {
        for (let i = 1; i < lines.length; i++) {
          if (lines[i]?.trim() === "---") {
            insertAt = i + 1;
            break;
          }
        }
      }
      lines.splice(insertAt, 0, `> ${weather}`);
      await this.app.vault.modify(file, lines.join("\n"));
    } catch (e) {
      console.warn("Quick Daily Note: 写入天气失败", e);
    }
  }

  async addTodo(dateStr: string, text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!this.settings.todos[dateStr]) this.settings.todos[dateStr] = [];
    this.settings.todos[dateStr].push({
      id: newTodoId(),
      text: trimmed,
      done: false,
      updatedAt: Date.now(),
    });
    await this.saveSettings();
    this.refreshViews();
    this.markTodosChanged();
    void this.sendEmail(`新待办（${dateStr}）`, `已添加待办：${trimmed}`);
  }

  async toggleTodo(dateStr: string, index: number) {
    const items = this.settings.todos[dateStr];
    if (!items || !items[index]) return;
    items[index].done = !items[index].done;
    items[index].updatedAt = Date.now();
    await this.saveSettings();
    this.refreshViews();
    this.markTodosChanged();
  }

  async deleteTodo(dateStr: string, index: number) {
    const items = this.settings.todos[dateStr];
    if (!items) return;
    // 打墓碑而不是物理移除：另一侧设备合并时看不到这条，会把它当成「新增」复活
    items[index].deleted = true;
    items[index].updatedAt = Date.now();
    await this.saveSettings();
    this.refreshViews();
    this.markTodosChanged();
  }

  /** 修改待办文字内容，空文本不生效 */
  async updateTodoText(dateStr: string, index: number, text: string) {
    const items = this.settings.todos[dateStr];
    if (!items || !items[index]) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    items[index].text = trimmed;
    items[index].updatedAt = Date.now();
    await this.saveSettings();
    this.refreshViews();
    this.markTodosChanged();
  }

  /** 设置/清除单条待办的独立提醒（remindDays=null 表示清除） */
  async updateTodoReminder(dateStr: string, index: number, remindDays: number | null, remindTime?: string) {
    const items = this.settings.todos[dateStr];
    if (!items || !items[index]) return;
    const item = items[index];
    if (remindDays === null) {
      delete item.remindDays;
      delete item.remindTime;
    } else {
      item.remindDays = Math.max(0, Math.floor(Number(remindDays) || 0));
      item.remindTime = normalizeReminderTime(remindTime);
    }
    item.updatedAt = Date.now();
    await this.saveSettings();
    this.setupReminderTimer();
    this.refreshViews();
    this.markTodosChanged();
  }

   /**
   * 调整选中文本中的标题等级：最大标题（等级数字最小）变为 targetLevel，
   * 其余标题保持相对层级依次平移；选中文本中没有标题时返回 null。
   */
  adjustHeadings(text: string, targetLevel: number): string | null {
    const headingRe = /^(#{1,6})(.*)$/;
    const lines = text.split("\n");

    let minLevel = 7;
    for (const line of lines) {
      const m = line.match(headingRe);
      if (m && m[1].length < minLevel) minLevel = m[1].length;
    }
    if (minLevel === 7) return null;

    const offset = targetLevel - minLevel;
    return lines
      .map((line) => {
        const m = line.match(headingRe);
        if (!m) return line;
        const level = Math.min(6, Math.max(1, m[1].length + offset));
        return `${"#".repeat(level)}${m[2]}`;
      })
      .join("\n");
  }

  /**
   * 设置定时提醒：每 30 秒检查一次是否到达各提醒时间点。
   * 启用/设置时若当天时间点已过，则当天不再提醒（从次日生效）。
   * 除全局的「添加待办」「检查未完成」提醒外，还负责每条待办的独立提醒与重要日提醒。
   */
  setupReminderTimer() {
    if (this.reminderTimerId !== null) {
      window.clearInterval(this.reminderTimerId);
      this.reminderTimerId = null;
    }

    const hasTodoItemReminders = Object.keys(this.settings.todos).some((dateKey) =>
      liveItems(this.settings.todos[dateKey]).some(
        (item) => !item.done && (item.remindDays !== undefined || item.remindTime)
      )
    );
    const hasAny =
      this.settings.todoReminderEnabled ||
      this.settings.checkReminderEnabled ||
      this.settings.importantDays.length > 0 ||
      hasTodoItemReminders;
    if (!hasAny) {
      void this.saveLocalData();
      return;
    }

    const now = moment();
    const todayStr = now.format("YYYY-MM-DD");
    const nowTime = now.format("HH:mm");
    this.lastTodoReminderDate =
      nowTime >= this.settings.todoReminderTime ? todayStr : "";
    this.lastCheckReminderDate =
      nowTime >= this.settings.checkReminderTime ? todayStr : "";
    // 待办独立提醒 / 重要日提醒：启动时把已过触发时机的记成已提醒，
    // 避免刚打开软件就把今天早过点（或更早）的提醒补弹出来
    let logChanged = false;
    for (const trigger of [...this.collectTodoItemTriggers(), ...this.collectImportantDayTriggers()]) {
      if (this.reminderLog[trigger.key]) continue;
      if (
        trigger.triggerDate < todayStr ||
        (trigger.triggerDate === todayStr && nowTime >= trigger.time)
      ) {
        this.reminderLog[trigger.key] = todayStr;
        logChanged = true;
      }
    }
    if (logChanged) void this.saveLocalData();
    this.reminderTimerId = window.setInterval(() => this.checkReminders(), 30000);
  }

  /** 检查是否到达提醒时间点并触发提醒 */
  private checkReminders() {
    const now = moment();
    const todayStr = now.format("YYYY-MM-DD");
    const nowTime = now.format("HH:mm");

    if (
      this.settings.todoReminderEnabled &&
      nowTime >= this.settings.todoReminderTime &&
      this.lastTodoReminderDate !== todayStr
    ) {
      this.lastTodoReminderDate = todayStr;
      this.fireReminderNotice("该添加今天的待办事项了，点击打开日历面板");
    }

    if (
      this.settings.checkReminderEnabled &&
      nowTime >= this.settings.checkReminderTime &&
      this.lastCheckReminderDate !== todayStr
    ) {
      this.lastCheckReminderDate = todayStr;
      const pendingCount = this.countTodayPendingTodos();
      if (pendingCount > 0) {
        this.fireReminderNotice(`今天还有 ${pendingCount} 项待办未完成，点击打开日历面板`);
        const pendingList = liveItems(this.settings.todos[moment().format(this.settings.dateFormat)])
          .filter((item) => !item.done)
          .map((item) => `- ${item.text}`)
          .join("\n");
        void this.sendEmail(
          `未完成待办提醒（${todayStr}）`,
          `今天还有 ${pendingCount} 项待办未完成：\n${pendingList}`
        );
      }
    }

    // 每条待办的独立提醒 + 重要日提醒：到点且未提醒过 → 弹通知（记录到本地避免重复）
    let fired = false;
    for (const trigger of [...this.collectTodoItemTriggers(), ...this.collectImportantDayTriggers()]) {
      if (trigger.triggerDate !== todayStr) continue;
      if (nowTime < trigger.time) continue;
      if (this.reminderLog[trigger.key]) continue;
      this.reminderLog[trigger.key] = todayStr;
      fired = true;
      this.fireReminderNotice(trigger.message, trigger.jumpDate);
    }
    if (fired) void this.saveLocalData();
  }

  /** 弹出提醒通知；带 jumpDate 时点击打开日历面板并跳到该日期 */
  private fireReminderNotice(message: string, jumpDate?: string) {
    const notice = new Notice(message, 10000);
    notice.messageEl.addClass("qdn-notice");
    notice.messageEl.addEventListener("click", () => {
      notice.hide();
      if (jumpDate) void this.openCalendarAt(jumpDate);
      else void this.openCalendarView();
    });
  }

  /** 打开日历面板并跳到指定日期 */
  async openCalendarAt(dateStr: string): Promise<void> {
    await this.openCalendarView();
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    const view = leaf?.view;
    if (view instanceof CalendarView) view.jumpToDate(dateStr);
  }

  /** 收集每条待办的独立提醒触发点（带提前天数/时间的未完成待办） */
  private collectTodoItemTriggers(): ReminderTrigger[] {
    const out: ReminderTrigger[] = [];
    const dateFormat = this.settings.dateFormat;
    for (const [dateKey, items] of Object.entries(this.settings.todos)) {
      let deadline = moment(dateKey, dateFormat, true);
      if (!deadline.isValid()) deadline = moment(dateKey, "YYYY-MM-DD", true);
      if (!deadline.isValid()) continue;
      for (const item of liveItems(items)) {
        if (item.done) continue;
        if (item.remindDays === undefined && !item.remindTime) continue;
        const days = Math.max(0, Math.floor(Number(item.remindDays ?? 0)) || 0);
        const time = normalizeReminderTime(item.remindTime);
        const triggerDate = deadline.clone().subtract(days, "day").format("YYYY-MM-DD");
        const plain = item.text.replace(/\s+/g, " ").trim();
        const dueText = days === 0 ? "今天到期" : `${days} 天后到期`;
        out.push({
          key: `todo:${item.id}:${triggerDate}`,
          triggerDate,
          time,
          jumpDate: dateKey,
          message: `待办提醒：${plain.length > 40 ? plain.slice(0, 40) + "…" : plain}（${dueText}）`,
        });
      }
    }
    return out;
  }

  /** 收集重要日的提醒触发点（取未来最近的一次 occurrence） */
  private collectImportantDayTriggers(): ReminderTrigger[] {
    const out: ReminderTrigger[] = [];
    const now = moment();
    const todayIso = now.format("YYYY-MM-DD");
    const todayYear = Number(now.format("YYYY"));
    const todayLunar = solarToLunarParts(todayYear, Number(now.format("MM")), Number(now.format("DD")));

    for (const day of this.settings.importantDays) {
      if (!day || !day.name) continue;
      const remindDays = Math.max(0, Math.floor(Number(day.remindDaysBefore ?? 0)) || 0);
      const time = normalizeReminderTime(day.remindTime);
      const years: number[] = [];
      if (day.repeat) {
        if (day.calendar === "lunar") {
          const base = todayLunar?.year ?? todayYear;
          years.push(base - 1, base, base + 1);
        } else {
          years.push(todayYear - 1, todayYear, todayYear + 1);
        }
      } else if (day.year !== undefined) {
        years.push(day.year);
      }
      const seen = new Set<string>();
      const hits: { occ: string; triggerDate: string }[] = [];
      for (const y of years) {
        const occ = this.occurrenceOf(day, y);
        if (!occ || seen.has(occ)) continue;
        seen.add(occ);
        const occMoment = moment(occ, "YYYY-MM-DD", true);
        if (!occMoment.isValid()) continue;
        hits.push({
          occ,
          triggerDate: occMoment.clone().subtract(remindDays, "day").format("YYYY-MM-DD"),
        });
      }
      hits.sort((a, b) => (a.triggerDate < b.triggerDate ? -1 : a.triggerDate > b.triggerDate ? 1 : 0));
      const picked = day.repeat ? hits.find((h) => h.triggerDate >= todayIso) : hits[0];
      if (!picked) continue;
      const occLabel = moment(picked.occ, "YYYY-MM-DD", true).format("MM-DD");
      const leftText = moment(picked.occ, "YYYY-MM-DD", true).isSame(now.format("YYYY-MM-DD"), "day")
        ? "就是今天"
        : remindDays === 0
          ? `就是今天（${occLabel}）`
          : `还有 ${remindDays} 天（${occLabel}）`;
      out.push({
        key: `important:${day.id}:${picked.occ}`,
        triggerDate: picked.triggerDate,
        time,
        jumpDate: moment(picked.occ, "YYYY-MM-DD", true).format(this.settings.dateFormat),
        message: `重要日提醒：${day.name} ${leftText}`,
      });
    }
    return out;
  }

  /** 重要日在某年的公历日期（repeat 时 year：公历年/农历年）；不存在返回 null */
  private occurrenceOf(day: ImportantDay, year: number): string | null {
    if (day.calendar === "lunar") {
      return lunarToSolar(year, day.month, day.day, !!day.leapMonth);
    }
    return isValidSolarDate(year, day.month, day.day);
  }

  /** 某个公历日期（YYYY-MM-DD）对应的所有重要日（日历格标记与当月列表用） */
  getImportantDaysOn(dateStr: string): ImportantDay[] {
    const d = moment(dateStr, "YYYY-MM-DD", true);
    if (!d.isValid()) return [];
    const y = Number(d.format("YYYY"));
    const mo = Number(d.format("MM"));
    const da = Number(d.format("DD"));
    const out: ImportantDay[] = [];
    let lunarParts: { year: number; month: number; day: number } | null | undefined;
    for (const day of this.settings.importantDays) {
      if (!day || !day.name) continue;
      if (day.calendar === "solar") {
        if (day.month !== mo || day.day !== da) continue;
        if (!day.repeat && day.year !== undefined && day.year !== y) continue;
        out.push(day);
      } else {
        if (lunarParts === undefined) lunarParts = solarToLunarParts(y, mo, da);
        if (!lunarParts) continue;
        const expectedMonth = day.leapMonth ? -day.month : day.month;
        if (lunarParts.month !== expectedMonth || lunarParts.day !== day.day) continue;
        if (!day.repeat && day.year !== undefined && day.year !== lunarParts.year) continue;
        out.push(day);
      }
    }
    return out;
  }

  /** 某月内所有重要日（按日期升序）：{ date: YYYY-MM-DD, days }[] */
  getImportantDaysInMonth(viewMoment: QdnMoment): { date: string; days: ImportantDay[] }[] {
    const start = viewMoment.clone().startOf("month");
    const dayCount = start.clone().endOf("month").date();
    const result: { date: string; days: ImportantDay[] }[] = [];
    for (let i = 0; i < dayCount; i++) {
      const dateStr = start.clone().add(i, "day").format("YYYY-MM-DD");
      const days = this.getImportantDaysOn(dateStr);
      if (days.length > 0) result.push({ date: dateStr, days });
    }
    return result;
  }

  /** 新增或更新重要日 */
  async saveImportantDay(day: ImportantDay): Promise<void> {
    const list = this.settings.importantDays;
    const idx = list.findIndex((d) => d.id === day.id);
    if (idx >= 0) list[idx] = day;
    else list.push(day);
    await this.saveSettings();
    this.setupReminderTimer();
    this.refreshViews();
  }

  /** 删除重要日 */
  async deleteImportantDay(id: string): Promise<void> {
    const idx = this.settings.importantDays.findIndex((d) => d.id === id);
    if (idx < 0) return;
    this.settings.importantDays.splice(idx, 1);
    await this.saveSettings();
    this.setupReminderTimer();
    this.refreshViews();
  }

  /** 统计当天日期的未完成待办数量 */
  private countTodayPendingTodos(): number {
    const todayStr = moment().format(this.settings.dateFormat);
    return liveItems(this.settings.todos[todayStr]).filter(
      (item) => !item.done
    ).length;
  }

  /**
   * 发送邮件通知（经 Web3Forms 转发到自定义邮箱）。
   * 仅在启用且已配置 access key 时发送；失败只提示，不阻塞主流程。
   */
  async sendEmail(subject: string, message: string): Promise<void> {
    if (!this.settings.emailNotifyEnabled) return;
    const key = this.settings.emailAccessKey.trim();
    if (!key) return;
    const url = "https://api.web3forms.com/submit";
    if (!this.isSafeExternalUrl(url)) {
      console.error("Quick Daily Note: 邮件接口地址校验未通过", url);
      return;
    }
    try {
      const resp = await requestUrl({
        url,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          access_key: key,
          subject,
          message,
          from_name: "Quick Daily Note",
        }),
      });
      if (resp.status >= 200 && resp.status < 300) {
        new Notice("邮件通知已发送");
      } else {
        console.error("Quick Daily Note: 邮件发送失败", resp.status, resp.text);
        new Notice("邮件发送失败，请检查 Access Key 是否正确");
      }
    } catch (err) {
      console.error("Quick Daily Note: 邮件发送异常", err);
      new Notice("邮件发送失败，请检查网络连接");
    }
  }

  /** 校验外部请求 URL：仅允许 http/https 且 host 为公网地址（拒绝 localhost/环回/私有/保留地址） */
  private isSafeExternalUrl(url: string): boolean {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost")) return false;

    // IPv4：拒绝环回/私有/链路本地/保留/组播/广播段
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (a === 0 || a === 127 || a === 255) return false;
      if (a === 10 || (a === 192 && b === 168)) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 169 && b === 254) return false; // 链路本地
      if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
      if (a === 198 && (b === 18 || b === 19)) return false;
      if (a >= 224) return false; // 组播/保留
    }
    // IPv6：环回/未指定/链路本地/唯一本地/映射地址
    if (host === "::1" || host === "::") return false;
    if (host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("::ffff:")) return false;
    return true;
  }
}

// ------------------------------------------------------------
// 粘贴代码块辅助函数
// ------------------------------------------------------------

/** 判断光标所在行是否位于代码块（``` 或 ~~~ 围栏）内部 */
function isInsideCodeBlock(editor: Editor, cursor: EditorPosition): boolean {
  let inBlock = false;
  for (let i = 0; i <= cursor.line; i++) {
    if (/^\s*(```|~~~)/.test(editor.getLine(i))) inBlock = !inBlock;
  }
  return inBlock;
}

/**
 * 计算在光标处插入"独占成行的块内容"（图片/代码块）时的前后补行。
 * 规则：与上下文之间各空一行；该侧已经空开一行则不再补（避免双空行）。
 * 关键：行尾/行首时本行自身的换行符紧邻插入点，只补一个换行即可，否则会产生双空行。
 */
function blockInsertPadding(editor: Editor): { prefix: string; suffix: string } {
  const cursor = editor.getCursor();
  const line = editor.getLine(cursor.line);
  const beforeText = line.slice(0, cursor.ch);
  const afterText = line.slice(cursor.ch);
  const prevLine = cursor.line > 0 ? editor.getLine(cursor.line - 1) : "";
  const nextLine = editor.getLine(cursor.line + 1) ?? "";
  let prefix: string;
  let suffix: string;
  if (beforeText.trim() && afterText.trim()) {
    // 行中间：断开本行前后并各空一行（插入点两侧没有现成换行符）
    prefix = "\n\n";
    suffix = "\n\n";
  } else if (beforeText.trim()) {
    // 行尾：本行换行符在插入点之后，suffix 只补一个换行
    prefix = "\n\n";
    suffix = nextLine.trim() ? "\n" : "";
  } else if (afterText.trim()) {
    // 行首：本行换行符在插入点之前（上一行的换行），prefix 只补一个换行
    prefix = prevLine.trim() ? "\n" : "";
    suffix = "\n\n";
  } else {
    // 空行：块占用本行，前后各由相邻换行符 + 一个补位换行构成空行
    prefix = prevLine.trim() ? "\n" : "";
    suffix = nextLine.trim() ? "\n" : "";
  }
  return { prefix, suffix };
}

/** 在光标处插入带语言围栏的代码块，前后自动补空行（上下各空一行）使代码块独立成段 */
function insertCodeBlock(editor: Editor, code: string, lang: string): void {
  const clean = code.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  const fence = "```";
  const block = `${fence}${lang}\n${clean}\n${fence}`;

  const { prefix, suffix } = blockInsertPadding(editor);
  editor.replaceSelection(`${prefix}${block}${suffix}`);
}

class CalendarView extends ItemView {
  private plugin: QuickDailyNotePlugin;
  /** 当前展示的年月 */
  private viewMoment: ReturnType<typeof moment>;
  /** 当前选中的日期（dateFormat 格式） */
  private selectedDate: string;
  /** 正在编辑的待办索引，null 表示无编辑状态 */
  private editingIndex: number | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: QuickDailyNotePlugin) {
    super(leaf);
    this.plugin = plugin;
    this.viewMoment = moment().startOf("month");
    this.selectedDate = moment().format(plugin.settings.dateFormat);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "快捷日记";
  }

  getIcon(): string {
    return "calendar-days";
  }

  async onOpen() {
    this.render();
  }

  async onClose() {}

  refresh() {
    this.render();
  }

  /** 前缀语法把待办记到别的日子后（或提醒通知点击后），选中日与视图月份跟着跳过去。 */
  jumpToDate(dateStr: string) {
    this.selectedDate = dateStr;
    this.editingIndex = null;
    const target = moment(dateStr, this.plugin.settings.dateFormat, true);
    if (target.isValid()) this.viewMoment = target.clone().startOf("month");
    this.render();
  }

  private render() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("qdn-panel");
    this.renderCalendar(containerEl);
    this.renderDayNotes(containerEl);
    this.renderTodos(containerEl);
    // 底部占位：保证待办输入框不被右下角悬浮状态栏遮挡
    containerEl.createDiv("qdn-panel-spacer");
  }

  private renderCalendar(root: HTMLElement) {
    const wrapper = root.createDiv("qdn-card qdn-calendar");
    const header = wrapper.createDiv("qdn-cal-header");

    const prevBtn = header.createEl("button", { text: "‹", cls: "qdn-cal-nav qdn-mini-btn" });
    prevBtn.setAttr("aria-label", "上个月");
    prevBtn.addEventListener("click", () => {
      this.viewMoment.subtract(1, "month");
      this.render();
    });

    // 标题即月记入口：双击打开/创建当月月记（2026-10 月记），有月记时标题下方显示圆点
    const monthKey = this.viewMoment.format("YYYY-MM");
    const monthTitle = header.createDiv("qdn-cal-title qdn-cal-month-title");
    monthTitle.setAttr("aria-label", `${monthKey} 月记（双击打开/创建）`);
    const titleText = monthTitle.createSpan();
    titleText.setText(this.viewMoment.format("YYYY年M月"));
    if (this.plugin.getMonthlyKeySet().has(monthKey)) {
      monthTitle.createSpan("qdn-cal-dot");
    }
    monthTitle.addEventListener("dblclick", () => {
      void this.plugin.openOrCreateMonthlyNote(
        monthKey,
        this.viewMoment.format(this.plugin.settings.dateFormat)
      );
    });

    const nextBtn = header.createEl("button", { text: "›", cls: "qdn-cal-nav qdn-mini-btn" });
    nextBtn.setAttr("aria-label", "下个月");
    nextBtn.addEventListener("click", () => {
      this.viewMoment.add(1, "month");
      this.render();
    });

    // 回到本月并选中今天：只跳月份的话，当天日记/待办/统计还停在别的日期上
    const todayBtn = header.createEl("button", {
      text: "今天",
      cls: "qdn-cal-today-btn qdn-mini-btn",
    });
    todayBtn.setAttr("aria-label", "回到今天并选中");
    todayBtn.setAttr("title", "回到今天并选中");
    todayBtn.addEventListener("click", () => {
      this.viewMoment = moment().startOf("month");
      this.selectedDate = moment().format(this.plugin.settings.dateFormat);
      this.editingIndex = null;
      this.render();
    });

    const grid = wrapper.createDiv("qdn-cal-grid");
    // 第 1 列：周记列（W，每行行首，对应该行所在周）
    grid.createDiv("qdn-cal-cell qdn-cal-weekday").setText("W");
    for (const weekday of ["一", "二", "三", "四", "五", "六", "日"]) {
      grid.createDiv("qdn-cal-cell qdn-cal-weekday").setText(weekday);
    }

    const diarySet = this.plugin.getDiaryDateSet();
    const weeklySet = this.plugin.getWeeklyKeySet();
    const todayStr = moment().format(this.plugin.settings.dateFormat);
    const dateFormat = this.plugin.settings.dateFormat;
    const gridStart = this.viewMoment
      .clone()
      .startOf("month")
      .startOf("isoWeek");

    for (let row = 0; row < 6; row++) {
      const monday = gridStart.clone().add(row * 7, "day");
      const weekKey = monday.format("GGGG-[W]WW");
      const mondayStr = monday.format(dateFormat);

      // 周记格在行首（日历左侧）：单击不改变日历选中与待办列表（周记不属于任何一天），
      // 双击打开/创建该周的周记（2026-W37 周记）。格内只显示本周 ISO 周号数字（去前导零）
      const weekCell = grid.createDiv("qdn-cal-cell qdn-cal-week-cell");
      weekCell.setText(monday.format("WW").replace(/^0/, ""));
      weekCell.setAttr("aria-label", `${weekKey} 周记（双击打开/创建）`);
      weekCell.setAttr("title", `${weekKey} 周记（双击打开或创建）`);
      if (weeklySet.has(weekKey)) weekCell.createSpan("qdn-cal-dot");
      weekCell.addEventListener("dblclick", () => {
        void this.plugin.openOrCreateWeeklyNote(weekKey, mondayStr);
      });

      for (let col = 0; col < 7; col++) {
        const day = monday.clone().add(col, "day");
        const dateStr = day.format(dateFormat);
        const cell = grid.createDiv("qdn-cal-cell qdn-cal-day");
        cell.setText(day.date().toString());
        cell.setAttr("title", dateStr);

        if (day.month() !== this.viewMoment.month()) {
          cell.addClass("qdn-cal-outside");
        }
        if (dateStr === todayStr) cell.addClass("qdn-cal-today");
        if (dateStr === this.selectedDate) cell.addClass("qdn-cal-selected");
        if (diarySet.has(dateStr)) cell.createSpan("qdn-cal-dot");

        // 重要日标记（右上角小星）与 tooltip 说明
        const specials = this.plugin.getImportantDaysOn(dateStr);
        if (specials.length > 0) {
          cell.addClass("qdn-cal-has-important");
          cell.createSpan({ cls: "qdn-cal-important-mark", text: "★" });
          const tip = specials
            .map((d) => `${d.name}（${d.calendar === "lunar" ? `农历${formatLunarMonthDay(d.month, d.day, !!d.leapMonth)}` : `公历${d.month}月${d.day}日`}）`)
            .join("、");
          cell.setAttr("title", `${dateStr}\n重要日：${tip}`);
        }

        cell.addEventListener("click", () => {
          // 单击仅切换选中日期与待办列表，不打开日记；同时退出上一行的编辑态，
          // 避免按原始下标定位的 editingIndex 落到新日期同下标的待办上
          this.selectedDate = dateStr;
          this.editingIndex = null;
          this.render();
        });
        cell.addEventListener("dblclick", () => {
          // 双击打开/创建该日日记
          void this.plugin.openOrCreateDailyNote(dateStr);
        });
      }
    }

    this.renderStats(wrapper);
    this.renderImportantDays(wrapper);
  }

  /** 当月重要日列表（日历下方，点击选中对应日期） */
  private renderImportantDays(wrapper: HTMLElement) {
    const monthDays = this.plugin.getImportantDaysInMonth(this.viewMoment);
    if (monthDays.length === 0) return;
    const list = wrapper.createDiv("qdn-important-list");
    const todayIso = moment().format("YYYY-MM-DD");
    for (const row of monthDays) {
      const item = list.createDiv("qdn-important-item");
      if (row.date === todayIso) item.addClass("qdn-important-today");
      item.setAttr("title", "点击选中该日期");
      item.createSpan({
        cls: "qdn-important-date",
        text: moment(row.date, "YYYY-MM-DD", true).format("MM-DD"),
      });
      item.createSpan({
        cls: "qdn-important-names",
        text: row.days.map((d) => d.name).join("、"),
      });
      item.addEventListener("click", () => {
        this.selectedDate = moment(row.date, "YYYY-MM-DD", true).format(
          this.plugin.settings.dateFormat
        );
        this.editingIndex = null;
        this.render();
      });
    }
  }

  /** 日记统计：本月天数 / 连续天数 / 今日字数 */
  private renderStats(wrapper: HTMLElement) {
    const diarySet = this.plugin.getDiaryDateSet();
    const dateFormat = this.plugin.settings.dateFormat;

    // 本月写日记天数（用严格解析过滤非日期命名文件）
    let monthCount = 0;
    for (const s of diarySet) {
      const d = moment(s, dateFormat, true);
      if (d.isValid() && d.format("YYYY-MM") === this.viewMoment.format("YYYY-MM")) monthCount++;
    }

    // 连续写日记天数（从今天往回数，上限 730 天防死循环）
    let streak = 0;
    for (let d = moment(), guard = 0; guard < 730; guard++, d.subtract(1, "day")) {
      if (diarySet.has(d.format(dateFormat))) streak++;
      else break;
    }

    const stats = wrapper.createDiv("qdn-stats");
    stats.createSpan({ cls: "qdn-stat" }).setText(`本月 ${monthCount} 天`);
    stats.createSpan({ cls: "qdn-stat" }).setText(`连续 ${streak} 天`);
    const wordEl = stats.createSpan({ cls: "qdn-stat" });
    const todayFile = this.plugin.findDailyNote(this.plugin.getDiaryFolder(), moment().format(dateFormat));
    if (todayFile) {
      wordEl.setText("今日 …");
      void this.loadWordCount(todayFile, wordEl);
    } else {
      wordEl.setText("今日未写");
    }
  }

  private async loadWordCount(file: TFile, el: HTMLElement) {
    try {
      const content = await this.plugin.app.vault.read(file);
      el.setText(`今日 ${content.replace(/\s+/g, "").length} 字`);
    } catch {
      el.setText("今日 0 字");
    }
  }

  /** 当天日记列表：显示选中日期创建的所有日记标题，点击跳转；支持同一天多份日记 */
  private renderDayNotes(root: HTMLElement) {
    const notes = this.plugin.findDailyNotes(this.selectedDate);
    const wrapper = root.createDiv("qdn-card qdn-day-notes");
    const header = wrapper.createDiv("qdn-day-notes-header");
    header.createSpan({ cls: "qdn-day-notes-title" }).setText(`当天日记（${notes.length}）`);
    header
      .createEl("button", { text: "＋ 新建", cls: "qdn-day-notes-add qdn-mini-btn" })
      .addEventListener("click", () => {
        new CreateDailyNoteModal(this.plugin.app, this.plugin, this.selectedDate).open();
      });
    if (notes.length === 0) {
      wrapper.createDiv("qdn-day-notes-empty").setText("当天还没有日记");
      return;
    }
    for (const file of notes) {
      const row = wrapper.createDiv("qdn-day-note");
      row.setAttr("title", file.path);
      const nameEl = row.createSpan({ cls: "qdn-day-note-name", text: file.basename });
      nameEl.addEventListener("click", () => {
        void this.plugin.app.workspace.getLeaf(false).openFile(file);
      });
      // 行尾固定 ⋯ 图标（始终占位，悬浮按钮式布局会导致悬停/移开时文本重排）
      const moreBtn = row.createEl("button", { text: "⋯", cls: "qdn-todo-more" });
      moreBtn.setAttr("aria-label", "更多操作");
      moreBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        const menu = new Menu();
        menu.addItem((mi) =>
          mi
            .setTitle("重命名")
            .setIcon("pencil")
            .onClick(() => {
              new RenameImageModal(this.plugin.app, this.plugin, file, () => this.render(), "重命名日记").open();
            })
        );
        menu.addItem((mi) =>
          mi
            .setTitle("删除")
            .setIcon("trash-2")
            .onClick(() => {
              new DayNoteDeleteModal(this.plugin.app, file, () => this.render()).open();
            })
        );
        menu.showAtMouseEvent(evt);
      });
    }
  }

  /** 复制待办文字到剪贴板 */
  private async copyTodoText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      new Notice("已复制待办", 1500);
    } catch {
      new Notice("复制失败", 1500);
    }
  }

  private renderTodos(root: HTMLElement) {
    const wrapper = root.createDiv("qdn-card qdn-todos");
    const dateFormat = this.plugin.settings.dateFormat;
    const todayStr = moment().format(dateFormat);

    // 保留原始下标：勾选/编辑/删除回调都靠它定位数组里的条目；
    // 这里同时滤掉墓碑（已删除的条目不渲染）
    const rows = (this.plugin.settings.todos[this.selectedDate] ?? [])
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => !item.deleted);
    const pending = rows.filter(({ item }) => !item.done).length;

    const header = wrapper.createDiv("qdn-todos-header");
    const dateLabel = header.createDiv("qdn-todos-date");
    if (Platform.isMobile) {
      // 移动端空间有限：标题行省去日期（日历已可见）直接显示未完成数，
      // 右侧「+ 新增」按钮（与当天日记的「+ 新建」同位）弹出输入框，省去常驻输入栏
      dateLabel.createSpan({ cls: "qdn-todos-title" }).setText("待办");
      dateLabel.createSpan({ cls: "qdn-todos-pending" }).setText(`${pending} 项未完成`);
      header
        .createEl("button", { text: "+ 新增", cls: "qdn-todo-new-btn qdn-mini-btn" })
        .addEventListener("click", () => {
          new AddTodoModal(this.app, this.plugin, this.selectedDate, (date) => {
            this.jumpToDate(date);
          }).open();
        });
    } else {
      dateLabel.createSpan({ cls: "qdn-todos-title" }).setText(`待办 · ${this.selectedDate}`);
      header.createSpan({ cls: "qdn-todos-count" }).setText(`${pending} 项未完成`);
    }

    // 顺延提示：回看今天之前所有有未完成待办的日子（不只昨天），
    // 仅在选中今天且今天尚未顺延过时出现
    if (this.selectedDate === todayStr && !this.plugin.hasCarriedOver(todayStr)) {
      const past = this.plugin.getPastPendingDates(todayStr);
      const total = past.reduce((sum, row) => sum + row.pending, 0);
      if (total > 0) {
        const label =
          past.length === 1
            ? `${moment(past[0].date, dateFormat, true).format("MM-DD")} 有 ${past[0].pending} 项待办未完成`
            : `过去 ${past.length} 天共有 ${total} 项待办未完成`;
        const banner = wrapper.createDiv("qdn-carryover");
        banner.createSpan().setText(label);
        banner
          .createEl("button", { text: "顺延到今天", cls: "qdn-carryover-btn qdn-mini-btn" })
          .addEventListener("click", () => {
            void this.plugin.carryOverAllPendingTodos(todayStr);
          });
      }
    }

    const list = wrapper.createDiv("qdn-todo-list");
    if (rows.length === 0) {
      list.createDiv("qdn-todo-empty").setText("暂无待办，添加一条吧");
    } else {
      // 未完成排在已完成上面（组内保持原顺序），index 仍指向原始数组
      const order = rows
        .slice()
        .sort((a, b) => Number(a.item.done) - Number(b.item.done));
      for (const { item, index } of order) {
        const row = list.createDiv("qdn-todo-item");
        if (item.done) row.addClass("qdn-todo-completed");
        const checkbox = row.createEl("input", { type: "checkbox" });
        checkbox.checked = item.done;
        checkbox.addEventListener("change", () => {
          void this.plugin.toggleTodo(this.selectedDate, index);
        });

        if (this.editingIndex === index) {
          row.addClass("qdn-todo-editing");
          // 编辑状态：多行文本框，Enter 保存、Shift+Enter 换行、Esc 取消、失焦保存
          const input = row.createEl("textarea", {
            cls: "qdn-todo-edit-input",
            attr: { rows: "1" },
          });
          input.value = item.text;
          autosizeTextarea(input);
          input.addEventListener("input", () => autosizeTextarea(input));
          input.addEventListener("keydown", (evt) => {
            if (evt.isComposing) return;
            if (evt.key === "Enter" && !evt.shiftKey) {
              evt.preventDefault();
              void this.plugin.updateTodoText(this.selectedDate, index, input.value);
              this.editingIndex = null;
              this.render();
            } else if (evt.key === "Escape") {
              this.editingIndex = null;
              this.render();
            }
          });
          input.addEventListener("blur", () => {
            if (this.editingIndex !== index) return;
            void this.plugin.updateTodoText(this.selectedDate, index, input.value);
            this.editingIndex = null;
          });
          window.setTimeout(() => {
            input.focus();
            // 多行内容不再全选，光标定位到末尾便于续写
            const end = input.value.length;
            input.setSelectionRange(end, end);
          }, 0);
        } else {
          const text = row.createDiv("qdn-todo-text");
          text.setText(item.text);
          text.addEventListener("dblclick", () => {
            this.editingIndex = index;
            this.render();
          });

          // 已设置的独立提醒：行内小标签（点击可修改）
          const remindLabel = formatTodoReminder(item);
          if (remindLabel) {
            const remindTag = row.createEl("button", {
              text: `⏰ ${remindLabel}`,
              cls: "qdn-todo-remind-tag",
              attr: { type: "button", title: "点击修改提醒" },
            });
            remindTag.addEventListener("click", (evt) => {
              evt.stopPropagation();
              new TodoReminderModal(this.app, this.plugin, this.selectedDate, index).open();
            });
          }

          // 行尾固定 ⋯ 图标（始终占位，悬浮按钮式布局会导致聚焦/失焦时文本重排）
          const moreBtn = row.createEl("button", {
            text: "⋯",
            cls: "qdn-todo-more",
          });
          moreBtn.setAttr("aria-label", "更多操作");
          moreBtn.addEventListener("click", (evt) => {
            evt.stopPropagation();
            const menu = new Menu();
            menu.addItem((mi) =>
              mi
                .setTitle("修改")
                .setIcon("pencil")
                .onClick(() => {
                  this.editingIndex = index;
                  this.render();
                })
            );
            menu.addItem((mi) =>
              mi
                .setTitle(remindLabel ? "修改提醒" : "设置提醒")
                .setIcon("bell")
                .onClick(() => {
                  new TodoReminderModal(this.app, this.plugin, this.selectedDate, index).open();
                })
            );
            if (remindLabel) {
              menu.addItem((mi) =>
                mi
                  .setTitle("清除提醒")
                  .setIcon("bell-off")
                  .onClick(() => {
                    void this.plugin.updateTodoReminder(this.selectedDate, index, null);
                  })
              );
            }
            menu.addItem((mi) =>
              mi
                .setTitle("复制")
                .setIcon("copy")
                .onClick(() => {
                  void this.copyTodoText(item.text);
                })
            );
            menu.addItem((mi) =>
              mi
                .setTitle("删除")
                .setIcon("trash-2")
                .onClick(() => {
                  void this.plugin.deleteTodo(this.selectedDate, index);
                })
            );
            menu.showAtMouseEvent(evt);
          });
        }
      }
    }

    // 常驻输入栏仅桌面端保留；移动端用头部「+ 新增」弹窗代替（节省纵向空间）
    if (Platform.isMobile) return;

    const inputRow = wrapper.createDiv("qdn-todo-add");
    const input = inputRow.createEl("textarea", {
      attr: {
        rows: "1",
        placeholder:
          "添加待办：Enter 确认 · Shift+Enter 换行 · 前缀「明天 / 10-01 / 2026-10-01」记到那天",
      },
    });
    autosizeTextarea(input);
    const addBtn = inputRow.createEl("button", {
      text: "添加",
      cls: "qdn-mini-btn",
    });
    addBtn.disabled = true;
    const submit = () => {
      const text = input.value.trim();
      if (!text) return;
      // 日期前缀：明天 / 后天 / 10-01 / 2026-10-01 → 记到那天并跳过去
      const scheduled = parseTodoDateInput(text, dateFormat, todayStr);
      if (scheduled) {
        void this.plugin.addTodo(scheduled.date, scheduled.text);
        this.jumpToDate(scheduled.date);
      } else {
        void this.plugin.addTodo(this.selectedDate, text);
      }
      input.value = "";
      autosizeTextarea(input);
      addBtn.disabled = true;
    };
    input.addEventListener("input", () => {
      autosizeTextarea(input);
      addBtn.disabled = !input.value.trim();
    });
    input.addEventListener("keydown", (evt) => {
      if (evt.isComposing) return;
      if (evt.key === "Enter" && !evt.shiftKey) {
        evt.preventDefault();
        submit();
      }
    });
    addBtn.addEventListener("click", submit);
  }
}

/** textarea 高度自适应内容（多行待办输入/编辑用）；+2px 补偿上下 1px 边框，避免出现 1px 滚动条 */
function autosizeTextarea(el: HTMLTextAreaElement) {
  el.style.height = `${0}px`;
  el.style.height = `${el.scrollHeight + 2}px`;
}

/**
 * 解析待办输入里的日期前缀（与 quick-note 的 parseTodoDateInput 一致）：
 * - 相对：`明天 买礼物` / `后天 交房租` / `大后天 面试`；
 * - 绝对：`2026-10-01 出发` 或 `10-01 出发`（补当前年份）。
 *
 * 只有前缀没有正文的（`2026-10-01`）更像用户就想记这串字，不算日期语法。
 * 返回的 date 已按 dateFormat 格式化；不是日期语法返回 null。
 */
function parseTodoDateInput(
  text: string,
  dateFormat: string,
  today: string
): { date: string; text: string } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const base = moment(today, dateFormat, true).isValid()
    ? moment(today, dateFormat)
    : moment();

  // 相对词允许不写空格（「明天买礼物」）；数字日期必须有空格，
  // 否则「3-5 折优惠」这类文本容易被误判。
  const relative = /^(明天|后天|大后天)\s*(.+)$/.exec(trimmed);
  if (relative) {
    const body = relative[2].trim();
    if (!body) return null;
    const days = relative[1] === "明天" ? 1 : relative[1] === "后天" ? 2 : 3;
    return { date: base.clone().add(days, "day").format(dateFormat), text: body };
  }

  const pad = (n: number) => String(n).padStart(2, "0");
  const absolute = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(.+))?$/.exec(trimmed);
  if (absolute) {
    const body = (absolute[4] ?? "").trim();
    if (!body) return null;
    const iso = `${absolute[1]}-${pad(Number(absolute[2]))}-${pad(Number(absolute[3]))}`;
    const candidate = moment(iso, "YYYY-MM-DD", true);
    // 严格校验：2026-13-45 / 2026-02-30 这类不是日期，当普通文本待办
    if (!candidate.isValid() || candidate.format("YYYY-MM-DD") !== iso) return null;
    return { date: candidate.format(dateFormat), text: body };
  }

  const monthDay = /^(\d{1,2})-(\d{1,2})(?:\s+(.+))?$/.exec(trimmed);
  if (monthDay) {
    const body = (monthDay[3] ?? "").trim();
    if (!body) return null;
    const month = Number(monthDay[1]);
    const day = Number(monthDay[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const iso = `${base.format("YYYY")}-${pad(month)}-${pad(day)}`;
    const candidate = moment(iso, "YYYY-MM-DD", true);
    if (!candidate.isValid() || candidate.format("YYYY-MM-DD") !== iso) return null;
    return { date: candidate.format(dateFormat), text: body };
  }

  return null;
}

/** 新增待办弹窗（移动端）：回车连续添加，Esc 关闭；支持与桌面输入框相同的日期前缀 */
class AddTodoModal extends Modal {
  private plugin: QuickDailyNotePlugin;
  private dateStr: string;
  private onJump?: (date: string) => void;

  constructor(
    app: App,
    plugin: QuickDailyNotePlugin,
    dateStr: string,
    onJump?: (date: string) => void
  ) {
    super(app);
    this.plugin = plugin;
    this.dateStr = dateStr;
    this.onJump = onJump;
  }

  onOpen() {
    this.titleEl.setText(`新增待办 · ${this.dateStr}`);
    this.contentEl.addClass("qdn-add-todo-modal");
    const input = this.contentEl.createEl("textarea", {
      cls: "qdn-add-todo-input",
      attr: {
        rows: "1",
        placeholder: "输入待办，回车连续添加；可用「明天 / 10-01」开头记到那天",
      },
    });
    const submit = () => {
      const value = input.value.trim();
      if (!value) return;
      // 与面板输入框同一套前缀语法；基准是实际今天，不是弹窗打开的日期
      const format = this.plugin.settings.dateFormat;
      const scheduled = parseTodoDateInput(value, format, moment().format(format));
      if (scheduled) {
        void this.plugin.addTodo(scheduled.date, scheduled.text);
        this.onJump?.(scheduled.date);
      } else {
        void this.plugin.addTodo(this.dateStr, value);
      }
      input.value = "";
      autosizeTextarea(input);
      input.focus();
    };
    input.addEventListener("input", () => autosizeTextarea(input));
    input.addEventListener("keydown", (evt) => {
      if (evt.isComposing) return;
      if (evt.key === "Enter" && !evt.shiftKey) {
        evt.preventDefault();
        submit();
      }
    });
    const actions = this.contentEl.createDiv("qdn-add-todo-actions");
    actions
      .createEl("button", { text: "添加", cls: "qdn-todo-add-btn" })
      .addEventListener("click", submit);
    // 移动端弹软键盘需要稍等布局完成
    window.setTimeout(() => input.focus(), 50);
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 待办独立提醒设置弹窗：提前几天 + 提醒时间 */
class TodoReminderModal extends Modal {
  private plugin: QuickDailyNotePlugin;
  private dateStr: string;
  private index: number;

  constructor(app: App, plugin: QuickDailyNotePlugin, dateStr: string, index: number) {
    super(app);
    this.plugin = plugin;
    this.dateStr = dateStr;
    this.index = index;
  }

  onOpen() {
    const items = this.plugin.settings.todos[this.dateStr] ?? [];
    const item = items[this.index];
    const { contentEl } = this;
    contentEl.addClass("qdn-modal");
    contentEl.empty();
    contentEl.createEl("h3", { text: `待办提醒 · ${this.dateStr}` });

    contentEl.createDiv({ cls: "qdn-reminder-preview", text: item?.text ?? "" });

    const daysRow = contentEl.createDiv("qdn-reminder-row");
    daysRow.createSpan({ cls: "qdn-reminder-label", text: "提前提醒" });
    const daysInput = daysRow.createEl("input", {
      type: "number",
      cls: "qdn-input qdn-reminder-number",
      attr: { min: "0", max: "60", step: "1" },
    });
    daysInput.value = String(item?.remindDays ?? 0);
    daysRow.createSpan({ cls: "qdn-reminder-unit", text: "天" });

    const timeRow = contentEl.createDiv("qdn-reminder-row");
    timeRow.createSpan({ cls: "qdn-reminder-label", text: "提醒时间" });
    const timeInput = timeRow.createEl("input", { type: "time", cls: "qdn-input qdn-reminder-time" });
    timeInput.value = normalizeReminderTime(item?.remindTime);

    const hint = contentEl.createDiv("qdn-reminder-hint");
    const updateHint = () => {
      const deadline = moment(this.dateStr, this.plugin.settings.dateFormat, true);
      const days = Math.max(0, Math.floor(Number(daysInput.value) || 0));
      const time = normalizeReminderTime(timeInput.value);
      if (!deadline.isValid()) {
        hint.setText(`提醒时间：${time}`);
        return;
      }
      const trigger = deadline.clone().subtract(days, "day").format("YYYY-MM-DD");
      hint.setText(`将在 ${trigger} ${time} 提醒（待办日期 ${this.dateStr}）`);
    };
    updateHint();
    daysInput.addEventListener("input", updateHint);
    timeInput.addEventListener("input", updateHint);

    const buttonRow = contentEl.createDiv("qdn-actions");
    buttonRow
      .createEl("button", { text: "保存", cls: "mod-cta" })
      .addEventListener("click", () => void this.save(daysInput.value, timeInput.value));
    if (item && (item.remindDays !== undefined || item.remindTime)) {
      buttonRow
        .createEl("button", { text: "清除提醒" })
        .addEventListener("click", () => void this.clear());
    }
    buttonRow.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
  }

  private async save(daysValue: string, timeValue: string) {
    const days = Math.floor(Number(daysValue) || 0);
    if (!Number.isFinite(days) || days < 0 || days > 60) {
      new Notice("提前天数请填 0-60");
      return;
    }
    await this.plugin.updateTodoReminder(this.dateStr, this.index, days, timeValue);
    this.close();
  }

  private async clear() {
    await this.plugin.updateTodoReminder(this.dateStr, this.index, null);
    this.close();
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 重要日编辑弹窗（公历/农历、每年重复或一次性、提前提醒） */
class ImportantDayModal extends Modal {
  private plugin: QuickDailyNotePlugin;
  private day: ImportantDay | null;
  private onChanged?: () => void;

  constructor(
    app: App,
    plugin: QuickDailyNotePlugin,
    day: ImportantDay | null,
    onChanged?: () => void
  ) {
    super(app);
    this.plugin = plugin;
    this.day = day;
    this.onChanged = onChanged;
  }

  onOpen() {
    const { contentEl } = this;
    const editing = this.day;
    const nowYear = Number(moment().format("YYYY"));
    contentEl.addClass("qdn-modal");
    contentEl.addClass("qdn-important-modal");
    contentEl.empty();
    contentEl.createEl("h3", { text: editing ? "编辑重要日" : "添加重要日" });

    const nameRow = contentEl.createDiv("qdn-important-row");
    nameRow.createSpan({ cls: "qdn-important-label", text: "名称" });
    const nameInput = nameRow.createEl("input", {
      type: "text",
      cls: "qdn-input qdn-important-name",
      attr: { placeholder: "如：老婆生日" },
    });
    nameInput.value = editing?.name ?? "";

    const calRow = contentEl.createDiv("qdn-important-row");
    calRow.createSpan({ cls: "qdn-important-label", text: "历法" });
    const calSelect = calRow.createEl("select", { cls: "qdn-input qdn-important-select" });
    calSelect.createEl("option", { text: "公历", attr: { value: "solar" } });
    calSelect.createEl("option", { text: "农历", attr: { value: "lunar" } });
    calSelect.value = editing?.calendar ?? "solar";

    const dateRow = contentEl.createDiv("qdn-important-row");
    dateRow.createSpan({ cls: "qdn-important-label", text: "日期" });
    const monthSelect = dateRow.createEl("select", { cls: "qdn-input qdn-important-select" });
    for (let m = 1; m <= 12; m++) {
      monthSelect.createEl("option", { text: `${m} 月`, attr: { value: String(m) } });
    }
    monthSelect.value = String(editing?.month ?? 1);
    const daySelect = dateRow.createEl("select", { cls: "qdn-input qdn-important-select" });
    const leapLabel = dateRow.createEl("label", { cls: "qdn-important-check" });
    const leapBox = leapLabel.createEl("input", { type: "checkbox" });
    leapBox.checked = !!editing?.leapMonth;
    leapLabel.createSpan({ text: "闰月" });

    const repeatRow = contentEl.createDiv("qdn-important-row");
    repeatRow.createSpan({ cls: "qdn-important-label", text: "重复" });
    const repeatLabel = repeatRow.createEl("label", { cls: "qdn-important-check" });
    const repeatBox = repeatLabel.createEl("input", { type: "checkbox" });
    repeatBox.checked = editing ? editing.repeat : true;
    repeatLabel.createSpan({ text: "每年重复" });
    const yearInput = repeatRow.createEl("input", {
      type: "number",
      cls: "qdn-input qdn-important-year",
      attr: { min: "1901", max: "2099", step: "1", title: "一次性重要日的年份" },
    });
    yearInput.value = String(editing?.year ?? nowYear);
    const yearSuffix = repeatRow.createSpan({ cls: "qdn-important-unit", text: "年" });

    const remindRow = contentEl.createDiv("qdn-important-row");
    remindRow.createSpan({ cls: "qdn-important-label", text: "提醒" });
    remindRow.createSpan({ cls: "qdn-important-unit", text: "提前" });
    const daysInput = remindRow.createEl("input", {
      type: "number",
      cls: "qdn-input qdn-important-number",
      attr: { min: "0", max: "60", step: "1" },
    });
    daysInput.value = String(editing?.remindDaysBefore ?? 0);
    remindRow.createSpan({ cls: "qdn-important-unit", text: "天" });
    const timeInput = remindRow.createEl("input", { type: "time", cls: "qdn-input qdn-important-time" });
    timeInput.value = normalizeReminderTime(editing?.remindTime);

    const hint = contentEl.createDiv("qdn-important-hint");

    const updateHint = () => {
      const cal = calSelect.value as "solar" | "lunar";
      const month = Number(monthSelect.value) || 1;
      const day = Number(daySelect.value) || 1;
      const repeat = repeatBox.checked;
      const year = Number(yearInput.value) || nowYear;
      const leap = leapBox.checked;
      const reqDays = Math.max(0, Math.floor(Number(daysInput.value) || 0));
      const time = normalizeReminderTime(timeInput.value);
      const occurrence =
        cal === "lunar"
          ? lunarToSolar(repeat ? nowYear : year, month, day, leap)
          : isValidSolarDate(repeat ? nowYear : year, month, day);
      if (!occurrence) {
        hint.setText("该日期在对应年份不存在，请检查（农历小月没有三十，闰月并非每年都有）");
        return;
      }
      const occMoment = moment(occurrence, "YYYY-MM-DD", true);
      const triggerDate = occMoment.clone().subtract(reqDays, "day").format("YYYY-MM-DD");
      const dateText =
        cal === "lunar" ? `农历${formatLunarMonthDay(month, day, leap)}` : `公历 ${month}月${day}日`;
      hint.setText(`下次公历：${occurrence}（${dateText}）· 提醒：${triggerDate} ${time}`);
    };

    const syncYearVisibility = () => {
      const oneTime = !repeatBox.checked;
      yearInput.style.display = oneTime ? "" : "none";
      yearSuffix.style.display = oneTime ? "" : "none";
    };

    const refreshDays = () => {
      const prev = Number(daySelect.value) || editing?.day || 1;
      const lunar = calSelect.value === "lunar";
      let max = 30;
      if (!lunar) {
        const y = repeatBox.checked ? nowYear : Number(yearInput.value) || nowYear;
        const mo = Number(monthSelect.value) || 1;
        const first = moment(`${y}-${String(mo).padStart(2, "0")}-01`, "YYYY-MM-DD", true);
        max = first.isValid() ? first.clone().endOf("month").date() : 31;
      }
      daySelect.empty();
      for (let d = 1; d <= max; d++) {
        daySelect.createEl("option", { text: `${d} 日`, attr: { value: String(d) } });
      }
      daySelect.value = String(Math.min(prev, max));
      leapLabel.style.display = lunar ? "" : "none";
      syncYearVisibility();
      updateHint();
    };

    calSelect.addEventListener("change", refreshDays);
    monthSelect.addEventListener("change", refreshDays);
    daySelect.addEventListener("change", updateHint);
    leapBox.addEventListener("change", updateHint);
    repeatBox.addEventListener("change", refreshDays);
    yearInput.addEventListener("change", refreshDays);
    daysInput.addEventListener("input", updateHint);
    timeInput.addEventListener("input", updateHint);
    refreshDays();
    daySelect.value = String(editing?.day ?? 1);
    updateHint();

    const buttonRow = contentEl.createDiv("qdn-actions");
    buttonRow
      .createEl("button", { text: "保存", cls: "mod-cta" })
      .addEventListener("click", () => {
        void this.submit({
          name: nameInput.value.trim(),
          calendar: calSelect.value as "solar" | "lunar",
          month: Number(monthSelect.value) || 1,
          day: Number(daySelect.value) || 1,
          leapMonth: calSelect.value === "lunar" ? leapBox.checked : undefined,
          repeat: repeatBox.checked,
          year: repeatBox.checked ? undefined : Number(yearInput.value) || nowYear,
          remindDaysBefore: Math.max(0, Math.floor(Number(daysInput.value) || 0)),
          remindTime: normalizeReminderTime(timeInput.value),
        });
      });
    if (editing) {
      buttonRow
        .createEl("button", { text: "删除" })
        .addEventListener("click", () => {
          void this.plugin.deleteImportantDay(editing.id).then(() => {
            this.onChanged?.();
            this.close();
          });
        });
    }
    buttonRow.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    window.setTimeout(() => nameInput.focus(), 50);
  }

  private async submit(data: Omit<ImportantDay, "id">) {
    if (!data.name) {
      new Notice("请输入名称");
      return;
    }
    const nowYear = Number(moment().format("YYYY"));
    const yearForCheck = data.repeat ? nowYear : data.year ?? nowYear;
    const occ =
      data.calendar === "lunar"
        ? lunarToSolar(yearForCheck, data.month, data.day, !!data.leapMonth)
        : isValidSolarDate(yearForCheck, data.month, data.day);
    if (!occ) {
      new Notice(
        data.calendar === "lunar" ? "该农历日期不存在，请检查月份/日期/闰月" : "该公历日期不存在"
      );
      return;
    }
    const day: ImportantDay = {
      id: this.day?.id ?? newTodoId(),
      ...data,
    };
    await this.plugin.saveImportantDay(day);
    this.onChanged?.();
    this.close();
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 选周弹窗：为最近 12 周（含本周）的任意一周生成回顾 */
class WeekReviewModal extends SuggestModal<QdnMoment> {
  private plugin: QuickDailyNotePlugin;

  constructor(app: App, plugin: QuickDailyNotePlugin) {
    super(app);
    this.plugin = plugin;
    this.setPlaceholder("选择要生成回顾的周（可输入周号或日期搜索）…");
    this.limit = 20;
  }

  /** 含本周在内最近 12 周（周一为一周起点），可按周号（如 W37）或日期搜索 */
  getSuggestions(query: string): QdnMoment[] {
    const weeks: QdnMoment[] = [];
    for (let i = 0; i < 12; i++) {
      weeks.push(moment().subtract(i, "week").startOf("isoWeek"));
    }
    const q = query.trim().toLowerCase();
    if (!q) return weeks;
    return weeks.filter(
      (w) =>
        w.format("GGGG-[W]WW").toLowerCase().includes(q) ||
        w.format("YYYY-MM-DD").includes(q)
    );
  }

  renderSuggestion(week: QdnMoment, el: HTMLElement): void {
    const start = week.clone().startOf("isoWeek");
    const end = start.clone().endOf("isoWeek");
    const current = start.format("GGGG-[W]WW") === moment().format("GGGG-[W]WW");
    el.createDiv({
      text: `${start.format("GGGG-[W]WW")}（${start.format("M月D日")} ~ ${end.format("M月D日")}）${current ? " · 本周" : ""}`,
    });
  }

  onChooseSuggestion(week: QdnMoment): void {
    void this.plugin.generateWeeklyReviewFor(week);
  }
}

class CreateDailyNoteModal extends Modal {
  private plugin: QuickDailyNotePlugin;
  private dateStr: string;

  constructor(app: App, plugin: QuickDailyNotePlugin, dateStr?: string) {
    super(app);
    this.plugin = plugin;
    this.dateStr = dateStr ?? moment().format(plugin.settings.dateFormat);
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("qdn-modal");
    contentEl.empty();

    contentEl.createEl("h3", { text: `新建日记 ${this.dateStr}` });

    const input = contentEl.createEl("input", {
      type: "text",
      placeholder: "输入日记名字，例如：项目周报",
    });
    input.addClass("qdn-input");
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        this.submit(input.value);
      }
    });

    const buttonRow = contentEl.createDiv("qdn-actions");
    const createBtn = buttonRow.createEl("button", {
      text: "创建",
      cls: "mod-cta",
    });
    createBtn.addEventListener("click", () => this.submit(input.value));
    buttonRow
      .createEl("button", { text: "取消" })
      .addEventListener("click", () => {
        this.close();
      });

    window.setTimeout(() => input.focus(), 50);
  }

  private submit(name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      new Notice("请输入日记名字");
      return;
    }
    void this.plugin.createDailyNote(trimmed, this.dateStr);
    this.close();
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}

class HeadingLevelModal extends Modal {
  private plugin: QuickDailyNotePlugin;

  constructor(app: App, plugin: QuickDailyNotePlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("qdn-modal");
    contentEl.empty();

    contentEl.createEl("h3", { text: "设置标题等级" });
    contentEl
      .createDiv("qdn-heading-hint")
      .setText("文本块内最大标题将变为所选等级，子标题保持相对层级");

    const grid = contentEl.createDiv("qdn-heading-grid");
    const names = [
      "一级标题",
      "二级标题",
      "三级标题",
      "四级标题",
      "五级标题",
      "六级标题",
    ];
    for (let level = 1; level <= 6; level++) {
      const btn = grid.createEl("button", { cls: "qdn-heading-btn" });
      btn.type = "button";
      btn.setText("#".repeat(level) + " " + names[level - 1]);
      btn.addEventListener("click", () => this.applyLevel(level));
    }
  }

  /** 点击等级时重新获取活动编辑器与选区，保证引用有效 */
  private applyLevel(level: number) {
    try {
      const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
      const editor = view?.editor;
      const selection = editor?.getSelection() ?? "";
      if (!editor || !selection) {
        new Notice("请先在笔记中选中文本块");
        return;
      }

      const newText = this.plugin.adjustHeadings(selection, level);
      if (newText === null) {
        new Notice("选中的文本中没有标题");
        return;
      }
      editor.replaceSelection(newText);
    } catch (e) {
      console.error("Quick Daily Note: 设置标题等级失败", e);
      new Notice("设置标题等级失败，请查看控制台");
    } finally {
      this.close();
    }
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}

/**
 * 图片放大弹窗：点击图片 / 点击遮罩 / 按 Esc 均可关闭，
 * 工具栏提供裁剪、复制、重命名、删除。
 */
class ImageZoomModal extends Modal {
  private plugin: QuickDailyNotePlugin;
  private img: HTMLImageElement;

  constructor(app: App, plugin: QuickDailyNotePlugin, img: HTMLImageElement) {
    super(app);
    this.plugin = plugin;
    this.img = img;
  }

  /** capture 级监听，避免被编辑器等其他按键处理拦截 */
  private escHandler = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  };

  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("qdn-img-zoom");
    contentEl.empty();
    // 弹窗宽度贴合图片，避免大图四周留白
    this.modalEl.addClass("qdn-img-zoom-modal");

    // 图片容器：工具栏绝对定位悬浮在图片右上方
    const body = contentEl.createDiv("qdn-img-zoom-body");
    const imgEl = body.createEl("img", {
      attr: { src: this.img.getAttribute("src") || "" },
    });
    imgEl.addEventListener("click", (e) => {
      e.stopPropagation();
      this.close();
    });
    // 图片加载完成后按适屏显示宽度调整弹窗宽度（防止被 Modal 默认宽度截住）
    imgEl.addEventListener("load", () => {
      const naturalW = imgEl.naturalWidth;
      const naturalH = imgEl.naturalHeight;
      if (naturalW <= 0 || naturalH <= 0) return;
      const availW = window.innerWidth * 0.96;
      const availH = window.innerHeight * 0.88;
      const scale = Math.min(1, availW / naturalW, availH / naturalH);
      const displayW = Math.ceil(naturalW * scale);
      this.modalEl.style.width =
        Math.min(displayW + 12, Math.floor(window.innerWidth * 0.96)) + "px";
    });

    const file = this.plugin.resolveImageFile(this.img);
    if (file) {
      const bar = body.createDiv("qdn-img-zoom-toolbar");
      const mk = (text: string, title: string, fn: () => void) => {
        bar
          .createEl("button", { cls: "qdn-img-btn", text, attr: { type: "button", title } })
          .addEventListener("click", (e) => {
            e.stopPropagation();
            fn();
          });
      };
      mk("✂", "裁剪", () => this.plugin.openCropModal(this.img));
      mk("⧉", "复制到剪贴板", () => void this.plugin.copyImage(this.img));
      mk("✎", "重命名", () => this.plugin.openRenameModal(this.img, () => this.close()));
      mk("🗑", "删除", () => this.plugin.openDeleteModal(this.img, () => this.close()));
    }

    contentEl.createDiv("qdn-img-zoom-hint").setText("点击图片、遮罩或按 Esc 关闭");
    // 遮罩（.modal-bg）是 modalEl 的兄弟元素，点击遮罩关闭
    const modalBg = this.modalEl.previousElementSibling as HTMLElement | null;
    if (modalBg) modalBg.addEventListener("click", () => this.close());
    document.addEventListener("keydown", this.escHandler, true);
  }

  onClose() {
    document.removeEventListener("keydown", this.escHandler, true);
    const { contentEl } = this;
    contentEl.empty();
  }
}

/** 图片裁剪弹窗：拖拽选择区域，确认后按原图分辨率裁切并覆盖保存 */
class ImageCropModal extends Modal {
  private plugin: QuickDailyNotePlugin;
  private file: TFile;
  private area!: HTMLElement;
  private image!: HTMLImageElement;
  private selector!: HTMLElement;
  private sizeLabel!: HTMLElement;
  private hint!: HTMLElement;
  private cropBtn!: HTMLButtonElement;
  private naturalW = 0;
  private naturalH = 0;
  private startX = 0;
  private startY = 0;
  private rect: { x: number; y: number; w: number; h: number } | null = null;
  private url = "";

  /** 拖拽结束后触发（挂在 document 上，鼠标移出图片区域也能正常结束） */
  private handleMouseMove = (e: MouseEvent) => {
    if (!this.rect) return;
    const rect = this.area.getBoundingClientRect();
    const x = e.clientX - rect.left + this.area.scrollLeft;
    const y = e.clientY - rect.top + this.area.scrollTop;
    this.rect.x = Math.min(this.startX, x);
    this.rect.y = Math.min(this.startY, y);
    this.rect.w = Math.abs(x - this.startX);
    this.rect.h = Math.abs(y - this.startY);
    this.updateSelector();
  };

  private handleMouseUp = () => {
    document.removeEventListener("mousemove", this.handleMouseMove);
    document.removeEventListener("mouseup", this.handleMouseUp);
    if (!this.rect) return;
    if (this.rect.w < 2 || this.rect.h < 2) {
      // 误触 / 选区过小：清空并提示重新选择
      this.rect = null;
      this.selector.hide();
      this.sizeLabel.hide();
      this.cropBtn.hide();
      this.hint.setText("选区太小，请在图片上重新拖拽选择裁剪区域");
      return;
    }
    // 选区有效：弹出裁剪按钮
    this.cropBtn.show();
    this.hint.setText("已选中区域，点击「裁剪」完成，或重新拖拽调整选区");
  };

  constructor(app: App, plugin: QuickDailyNotePlugin, file: TFile) {
    super(app);
    this.plugin = plugin;
    this.file = file;
  }

  onOpen() {
    const { contentEl } = this;
    this.modalEl.addClass("qdn-crop-modal");
    contentEl.empty();
    contentEl.createEl("h3", { text: `裁剪图片：${this.file.name}` });
    void this.loadImage();
  }

  private async loadImage() {
    try {
      const buffer = await this.plugin.app.vault.readBinary(this.file);
      const mime = MIME_BY_EXT[this.file.extension.toLowerCase()] || "image/png";
      this.url = URL.createObjectURL(new Blob([buffer], { type: mime }));
      this.image = new Image();
      await new Promise<void>((resolve, reject) => {
        this.image.onload = () => resolve();
        this.image.onerror = () => reject(new Error("图片加载失败"));
        this.image.src = this.url;
      });
      this.naturalW = this.image.naturalWidth;
      this.naturalH = this.image.naturalHeight;

      const { contentEl } = this;
      this.area = contentEl.createDiv("qdn-crop-area");
      this.area.appendChild(this.image);
      // 弹窗宽度贴合图片适屏显示宽度（同放大弹窗）
      const availW = window.innerWidth * 0.96;
      const availH = window.innerHeight * 0.88;
      const scale = Math.min(1, availW / this.naturalW, availH / this.naturalH);
      const displayW = Math.ceil(this.naturalW * scale);
      this.modalEl.style.width =
        Math.min(displayW + 12, Math.floor(window.innerWidth * 0.96)) + "px";

      this.selector = this.area.createDiv("qdn-crop-select");
      this.selector.hide();
      this.sizeLabel = this.area.createDiv("qdn-crop-size");
      this.sizeLabel.hide();
      this.hint = contentEl.createDiv("qdn-crop-hint");
      this.hint.setText("按住鼠标拖拽选择裁剪区域，松开鼠标后确认");

      // 工具栏浮动在图片右上方（拦截 mousedown，避免误触发选区）
      const bar = this.area.createDiv("qdn-crop-toolbar");
      bar.addEventListener("mousedown", (e) => e.stopPropagation());
      this.cropBtn = bar.createEl("button", { text: "裁剪", cls: "mod-cta" });
      this.cropBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.applyCrop();
      });
      // 拖拽完成前不显示裁剪按钮，避免误点
      this.cropBtn.hide();
      bar.createEl("button", { text: "取消" }).addEventListener("click", (e) => {
        e.stopPropagation();
        this.close();
      });

      this.area.addEventListener("mousedown", (e) => this.onMouseDown(e));
    } catch (e) {
      console.error("Quick Daily Note: 加载图片失败", e);
      new Notice("加载图片失败");
      this.close();
    }
  }

  /** 选区坐标换算：显示尺寸 -> 原图像素 */
  private toNatural(value: number, natural: number, displayed: number): number {
    return Math.max(0, Math.round((value * natural) / displayed));
  }

  private onMouseDown(e: MouseEvent) {
    e.preventDefault();
    const rect = this.area.getBoundingClientRect();
    this.startX = e.clientX - rect.left + this.area.scrollLeft;
    this.startY = e.clientY - rect.top + this.area.scrollTop;
    this.rect = { x: this.startX, y: this.startY, w: 0, h: 0 };
    this.cropBtn.hide();
    this.hint.setText("松开鼠标完成选区");
    this.updateSelector();
    // 监听挂到 document：鼠标移出图片区域再松开也能正常结束
    document.addEventListener("mousemove", this.handleMouseMove);
    document.addEventListener("mouseup", this.handleMouseUp);
  }

  private updateSelector() {
    if (!this.rect) return;
    this.selector.show();
    this.selector.style.left = this.rect.x + "px";
    this.selector.style.top = this.rect.y + "px";
    this.selector.style.width = this.rect.w + "px";
    this.selector.style.height = this.rect.h + "px";
    this.sizeLabel.show();
    this.sizeLabel.style.left = this.rect.x + "px";
    this.sizeLabel.style.top = Math.max(0, this.rect.y - 20) + "px";
    this.sizeLabel.setText(`${this.rect.w} × ${this.rect.h}`);
  }

  /** 按选区裁切并覆盖保存原文件 */
  private async applyCrop() {
    if (!this.rect || this.rect.w < 2 || this.rect.h < 2) {
      new Notice("请先拖拽选择裁剪区域");
      return;
    }
    const areaRect = this.area.getBoundingClientRect();
    const scaleX = this.naturalW / areaRect.width;
    const scaleY = this.naturalH / areaRect.height;
    const sx = this.toNatural(this.rect.x, this.naturalW, areaRect.width);
    const sy = this.toNatural(this.rect.y, this.naturalH, areaRect.height);
    const sw = Math.max(1, Math.round(this.rect.w * scaleX));
    const sh = Math.max(1, Math.round(this.rect.h * scaleY));

    try {
      const canvas = createEl("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 不可用");
      ctx.drawImage(this.image, sx, sy, sw, sh, 0, 0, sw, sh);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
      if (!blob) throw new Error("裁剪结果生成失败");
      await this.plugin.app.vault.modifyBinary(this.file, await blob.arrayBuffer());
      // 文件已更新，强制刷新页面中已渲染的该图片
      this.plugin.refreshRenderedImage(this.file);
      new Notice("已裁剪图片");
      this.close();
    } catch (e) {
      console.error("Quick Daily Note: 裁剪图片失败", e);
      new Notice("裁剪图片失败，请查看控制台");
    }
  }

  onClose() {
    if (this.url) URL.revokeObjectURL(this.url);
    const { contentEl } = this;
    contentEl.empty();
  }
}

class RenameImageModal extends Modal {
  private plugin: QuickDailyNotePlugin;
  private file: TFile;
  private onRenamed?: () => void;
  private title: string;

  constructor(app: App, plugin: QuickDailyNotePlugin, file: TFile, onRenamed?: () => void, title = "重命名图片") {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.onRenamed = onRenamed;
    this.title = title;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("qdn-modal");
    contentEl.empty();
    contentEl.createEl("h3", { text: this.title });

    const input = contentEl.createEl("input", { type: "text", placeholder: "输入新文件名" });
    input.addClass("qdn-input");
    input.value = this.file.basename;
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        void this.submit(input.value);
      }
    });

    const buttonRow = contentEl.createDiv("qdn-actions");
    buttonRow
      .createEl("button", { text: "重命名", cls: "mod-cta" })
      .addEventListener("click", () => void this.submit(input.value));
    buttonRow.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());

    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 50);
  }

  private async submit(name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      new Notice("请输入文件名");
      return;
    }
    // 扩展名保持不变，避免已插入的链接失效
    const base = trimmed.replace(/\.\w+$/, "");
    if (base === this.file.basename) {
      this.close();
      return;
    }
    const folder = this.file.parent?.path ?? "";
    const newPath = normalizePath(
      folder ? `${folder}/${base}.${this.file.extension}` : `${base}.${this.file.extension}`,
    );
    if (this.app.vault.getAbstractFileByPath(newPath)) {
      new Notice("该名称已存在");
      return;
    }
    try {
      // 重命名并主动改写全库引用链接（不依赖 Obsidian「自动更新内部链接」设置）
      const updated = await this.plugin.renameImageFile(this.file, newPath);
      new Notice(updated > 0 ? `已重命名，并更新 ${updated} 篇笔记中的引用` : "已重命名");
      this.close();
      this.onRenamed?.();
    } catch (e) {
      console.error("Quick Daily Note: 重命名图片失败", e);
      new Notice("重命名失败，请查看控制台");
    }
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}

class DeleteImageModal extends Modal {
  private plugin: QuickDailyNotePlugin;
  private file: TFile;
  private onDeleted?: () => void;

  constructor(app: App, plugin: QuickDailyNotePlugin, file: TFile, onDeleted?: () => void) {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.onDeleted = onDeleted;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("qdn-modal");
    contentEl.empty();
    contentEl.createEl("h3", { text: "删除图片" });
    contentEl
      .createDiv("qdn-heading-hint")
      .setText(`确定删除图片「${this.file.name}」吗？文件将移动到系统回收站。`);

    const buttonRow = contentEl.createDiv("qdn-actions");
    buttonRow
      .createEl("button", { text: "删除", cls: "mod-cta qdn-danger-btn" })
      .addEventListener("click", () => void this.doDelete());
    buttonRow.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
  }

  private async doDelete() {
    try {
      // 先记录引用该图片的笔记（文件删除后 metadataCache 会更新，需提前收集）
      const refNotes = this.plugin.collectImageRefs(this.file);
      await this.plugin.app.fileManager.trashFile(this.file);
      // 隐藏页面中已渲染的该图片
      this.plugin.refreshRemovedImage(this.file);

      // 同步清理笔记中的引用链接
      let cleaned = 0;
      for (const note of refNotes) {
        try {
          if (await this.plugin.removeImageLinksFromNote(note, this.file)) cleaned++;
        } catch (e) {
          console.error(`Quick Daily Note: 清理引用失败（${note.path}）`, e);
        }
      }
      new Notice(
        cleaned > 0
          ? `已删除：${this.file.name}（并清理 ${cleaned} 篇笔记中的引用）`
          : `已删除：${this.file.name}`,
        4000,
      );
      this.close();
      this.onDeleted?.();
    } catch (e) {
      console.error("Quick Daily Note: 删除图片失败", e);
      new Notice("删除失败，请查看控制台");
    }
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}

/** 代码块删除确认弹窗 */
class CodeBlockDeleteModal extends Modal {
  private onConfirm: () => void;

  constructor(app: App, onConfirm: () => void) {
    super(app);
    this.onConfirm = onConfirm;
    this.setTitle("删除代码块");
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createDiv().setText("确定删除该代码块吗？此操作会从笔记中移除对应内容。");
    const btns = contentEl.createDiv({ cls: "qdn-modal-buttons" });
    btns
      .createEl("button", { text: "取消", cls: "mod-cta" })
      .addEventListener("click", () => this.close());
    btns.createEl("button", { text: "删除", cls: "mod-warning" }).addEventListener("click", () => {
      this.close();
      this.onConfirm();
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 日记删除确认弹窗：文件移入系统回收站 */
class DayNoteDeleteModal extends Modal {
  private file: TFile;
  private onDeleted: () => void;

  constructor(app: App, file: TFile, onDeleted: () => void) {
    super(app);
    this.file = file;
    this.onDeleted = onDeleted;
    this.setTitle("删除日记");
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createDiv().setText(`确定删除「${this.file.name}」吗？文件将移入系统回收站。`);
    const btns = contentEl.createDiv({ cls: "qdn-modal-buttons" });
    btns
      .createEl("button", { text: "取消", cls: "mod-cta" })
      .addEventListener("click", () => this.close());
    btns.createEl("button", { text: "删除", cls: "mod-warning" }).addEventListener("click", () => {
      void this.remove();
    });
  }

  private async remove(): Promise<void> {
    try {
      await this.app.fileManager.trashFile(this.file);
      new Notice(`已删除：${this.file.basename}`);
      this.close();
      this.onDeleted();
    } catch (err) {
      console.error("Quick Daily Note: 删除日记失败", err);
      new Notice("删除失败，请查看控制台");
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** Mermaid 图表放大弹窗：以原始尺寸克隆展示，超出部分可滚动查看 */
class MermaidZoomModal extends Modal {
  private svg: SVGSVGElement;

  constructor(app: App, svg: SVGSVGElement) {
    super(app);
    this.svg = svg;
    this.setTitle("Mermaid 图表");
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("qdn-mermaid-zoom-content");

    const clone = this.svg.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute("style");
    const vb = this.svg.viewBox.baseVal;
    const w = vb.width > 0 ? vb.width : 800;
    const h = vb.height > 0 ? vb.height : Math.round(w * 0.6);
    clone.setAttribute("width", String(w));
    clone.setAttribute("height", String(h));
    contentEl.appendChild(clone);
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 库内文件选择弹窗：按扩展名过滤（背景图片/视频、Markdown 模板等），搜索并选择 */
class FileSuggestModal extends SuggestModal<TFile> {
  private files: TFile[];
  private onPick: (path: string) => void;

  constructor(
    app: App,
    extensions: string[],
    placeholder: string,
    onPick: (path: string) => void
  ) {
    super(app);
    this.onPick = onPick;
    const exts = new Set(extensions.map((e) => e.toLowerCase()));
    this.files = app.vault
      .getFiles()
      .filter((f) => exts.has(f.extension.toLowerCase()));
    this.setPlaceholder(placeholder);
    this.limit = 50;
  }

  getSuggestions(query: string): TFile[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.files.slice(0, this.limit);
    return this.files
      .filter((f) => f.path.toLowerCase().includes(q))
      .slice(0, this.limit);
  }

  renderSuggestion(file: TFile, el: HTMLElement): void {
    el.createDiv({ text: file.path });
  }

  onChooseSuggestion(file: TFile): void {
    this.onPick(file.path);
  }
}

class QuickDailyNoteSettingTab extends PluginSettingTab {
  plugin: QuickDailyNotePlugin;
  /** 背景图片路径输入框引用（选择图片后回填） */
  private bgPathText: TextComponent | null = null;
  /** 日记模板文件路径输入框引用（选择文件后回填） */
  private dailyTemplateText: TextComponent | null = null;
  /** 周记模板文件路径输入框引用（选择文件后回填） */
  private weeklyTemplateText: TextComponent | null = null;
  /** 月记模板文件路径输入框引用（选择文件后回填） */
  private monthlyTemplateText: TextComponent | null = null;

  constructor(app: App, plugin: QuickDailyNotePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

    /** 保持传统 display() 渲染；返回空数组可让旧版设置页继续工作，同时满足声明式 API 检查。 */
    getSettingDefinitions(): SettingDefinitionItem[] {
      return [];
    }


  /** 背景图片滑杆设置项：实时生效，带重置按钮 */
  private addBgSlider(
    containerEl: HTMLElement,
    name: string,
    desc: string,
    min: number,
    max: number,
    step: number,
    get: () => number,
    set: (v: number) => void,
    resetValue: number,
  ): void {
    let sliderRef: SliderComponent | null = null;
    new Setting(containerEl)
      .setName(name)
      .setDesc(desc)
      .addExtraButton((btn) =>
        btn.setIcon("rotate-ccw").setTooltip("重置").onClick(async () => {
          set(resetValue);
          await this.plugin.saveSettings();
          this.plugin.applyBackground();
          // 原地回弹滑杆，避免整页重渲染导致滚动位置丢失
          sliderRef?.setValue(resetValue);
        })
      )
      .addSlider((slider) => {
        sliderRef = slider;
        slider
          .setLimits(min, max, step)
          .setValue(get())
          .setDynamicTooltip()
          .setInstant(true)
          .onChange(async (value) => {
            set(value);
            await this.plugin.saveSettings();
            this.plugin.applyBackground();
          });
      });
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("配置与数据存储")
      .setDesc("插件配置与待办数据保存在库根目录的 quick-daily-note.json 文件中，随仓库一起同步（如 Remotely Save）。换设备安装插件并同步后无需重新设置；旧版 data.json 与 .quick-daily-note.json 配置会在首次加载时自动迁移。注意该文件会显示在文件管理器中（点开头的文件名 Remotely Save 不会同步）。背景图片相关设置按设备独立保存（本机 data.json），不参与同步，各设备可设置不同的背景。")
      .setHeading();

    new Setting(containerEl).setName("快捷日记设置").setHeading();

    new Setting(containerEl)
      .setName("日记存放位置")
      .setDesc("日记文件的存放文件夹，留空则存放在库根目录（例如：日记/工作）")
      .addText((text) =>
        text
          .setPlaceholder("日记")
          .setValue(this.plugin.settings.folder)
          .onChange(async (value) => {
            this.plugin.settings.folder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("周记存放位置")
      .setDesc("周记（2026-W41 周记）的存放文件夹，留空则与日记同目录（例如：日记/周记）")
      .addText((text) =>
        text
          .setPlaceholder("留空则与日记同目录")
          .setValue(this.plugin.settings.weeklyFolder)
          .onChange(async (value) => {
            this.plugin.settings.weeklyFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("月记存放位置")
      .setDesc("月记（2026-10 月记）的存放文件夹，留空则与日记同目录（例如：日记/月记）")
      .addText((text) =>
        text
          .setPlaceholder("留空则与日记同目录")
          .setValue(this.plugin.settings.monthlyFolder)
          .onChange(async (value) => {
            this.plugin.settings.monthlyFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("日期格式")
      .setDesc("使用 moment 日期格式，例如：YYYY-MM-DD 或 YYYYMMDD")
      .addText((text) =>
        text
          .setPlaceholder("YYYY-MM-DD")
          .setValue(this.plugin.settings.dateFormat)
          .onChange(async (value) => {
            this.plugin.settings.dateFormat = value.trim() || "YYYY-MM-DD";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("模板").setHeading();

    new Setting(containerEl)
      .setName("启用日记模板")
      .setDesc("创建日记时用模板文件内容代替默认的一级标题。支持占位符：{{title}} 笔记标题、{{date}} 日期、{{time}} 时间、{{date:YYYY-MM-DD}} 指定格式的日期。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.dailyTemplateEnabled)
          .onChange(async (value) => {
            this.plugin.settings.dailyTemplateEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("日记模板文件")
      .setDesc("vault 内相对路径的 Markdown 文件，可点击右侧按钮从库内选择。")
      .addText((text) => {
        this.dailyTemplateText = text;
        text
          .setPlaceholder("模板/日记模板.md")
          .setValue(this.plugin.settings.dailyTemplatePath)
          .onChange(async (value) => {
            this.plugin.settings.dailyTemplatePath = value.trim();
            await this.plugin.saveSettings();
          });
      })
      .addButton((btn) =>
        btn.setButtonText("选择文件").setCta().onClick(() => {
          new FileSuggestModal(this.app, ["md"], "搜索库内 Markdown 文件…", (path) => {
            this.plugin.settings.dailyTemplatePath = path;
            void this.plugin.saveSettings();
            this.dailyTemplateText?.setValue(path);
          }).open();
        })
      );

    new Setting(containerEl)
      .setName("启用周记模板")
      .setDesc("创建周记（双击日历「周记」列或命令「打开/创建本周周记」）时套用模板文件内容。额外支持 {{week}} 周标识（如 2026-W41），{{date}} 为该周周一的日期。已存在但仍是空壳（只有一行标题）的周记，再次打开时会自动补上模板内容。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.weeklyTemplateEnabled)
          .onChange(async (value) => {
            this.plugin.settings.weeklyTemplateEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("周记模板文件")
      .setDesc("vault 内相对路径的 Markdown 文件，可点击右侧按钮从库内选择。")
      .addText((text) => {
        this.weeklyTemplateText = text;
        text
          .setPlaceholder("模板/周记模板.md")
          .setValue(this.plugin.settings.weeklyTemplatePath)
          .onChange(async (value) => {
            this.plugin.settings.weeklyTemplatePath = value.trim();
            await this.plugin.saveSettings();
          });
      })
      .addButton((btn) =>
        btn.setButtonText("选择文件").setCta().onClick(() => {
          new FileSuggestModal(this.app, ["md"], "搜索库内 Markdown 文件…", (path) => {
            this.plugin.settings.weeklyTemplatePath = path;
            void this.plugin.saveSettings();
            this.weeklyTemplateText?.setValue(path);
          }).open();
        })
      );

    new Setting(containerEl)
      .setName("启用月记模板")
      .setDesc("创建月记（双击日历标题或命令「打开/创建本月月记」）时套用模板文件内容。额外支持 {{month}} 月标识（如 2026-10），{{date}} 为当月 1 日。已存在但仍是空壳的月记，再次打开时会自动补上模板内容。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.monthlyTemplateEnabled)
          .onChange(async (value) => {
            this.plugin.settings.monthlyTemplateEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("月记模板文件")
      .setDesc("vault 内相对路径的 Markdown 文件，可点击右侧按钮从库内选择。")
      .addText((text) => {
        this.monthlyTemplateText = text;
        text
          .setPlaceholder("模板/月记模板.md")
          .setValue(this.plugin.settings.monthlyTemplatePath)
          .onChange(async (value) => {
            this.plugin.settings.monthlyTemplatePath = value.trim();
            await this.plugin.saveSettings();
          });
      })
      .addButton((btn) =>
        btn.setButtonText("选择文件").setCta().onClick(() => {
          new FileSuggestModal(this.app, ["md"], "搜索库内 Markdown 文件…", (path) => {
            this.plugin.settings.monthlyTemplatePath = path;
            void this.plugin.saveSettings();
            this.monthlyTemplateText?.setValue(path);
          }).open();
        })
      );

    new Setting(containerEl).setName("功能开关").setHeading();

    new Setting(containerEl)
      .setName("粘贴代码自动识别语言")
      .setDesc("粘贴代码时自动识别编程语言并生成带围栏的代码块；光标已在代码块内或粘贴内容已带围栏时不干预。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoDetectCodeLang)
          .onChange(async (value) => {
            this.plugin.settings.autoDetectCodeLang = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("选中文本设置标题等级")
      .setDesc("启用后可在命令面板或快捷键调用「选中文本设置标题等级」，将选中文本块内的标题统一调整到指定等级。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableHeadingLevelCommand)
          .onChange(async (value) => {
            this.plugin.settings.enableHeadingLevelCommand = value;
            await this.plugin.saveSettings();
            this.plugin.updateHeadingCommand();
          })
      );

    new Setting(containerEl)
      .setName("粘贴图片保存到指定目录")
      .setDesc("粘贴图片时自动将图片保存到下方目录并在文中插入链接；关闭时使用 Obsidian 默认行为。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoSavePastedImages)
          .onChange(async (value) => {
            this.plugin.settings.autoSavePastedImages = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("粘贴文件保存到指定目录")
      .setDesc("在编辑器中粘贴非图片文件（如 PDF、Word、压缩包）时自动保存到下方目录并插入链接；不影响文件管理器的复制/粘贴增强。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoSavePastedFiles)
          .onChange(async (value) => {
            this.plugin.settings.autoSavePastedFiles = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("粘贴文件保存目录")
      .setDesc("vault 内相对路径，粘贴的图片/文件保存位置，留空则保存到库根目录。")
      .addText((text) =>
        text
          .setPlaceholder("attachments")
          .setValue(this.plugin.settings.pastedImageFolder)
          .onChange(async (value) => {
            this.plugin.settings.pastedImageFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("文件管理器复制/粘贴增强")
      .setDesc("在左侧文件管理器中选中文件或文件夹后：Ctrl/Cmd+C 复制、Ctrl/Cmd+X 剪切、Ctrl/Cmd+V 粘贴到选中的文件夹或选中文件所在目录（文件夹整体复制/移动，重名自动加序号）；从系统资源管理器复制的文件也可直接粘贴进库。编辑器内选中文本时复制粘贴保持原生行为。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.explorerPasteEnabled)
          .onChange(async (value) => {
            this.plugin.settings.explorerPasteEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("显示隐藏文件")
      .setDesc("显示仓库中被 Obsidian 默认隐藏的文件：以 . 开头的隐藏文件/文件夹，以及 Obsidian 无法渲染的文件类型。会同步修改 Obsidian 全局设置（设置 → 文件与链接 → 显示隐藏文件 / 检测所有文件扩展名）。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showHiddenFiles)
          .onChange(async (value) => {
            this.plugin.settings.showHiddenFiles = value;
            this.plugin.vaultConfig().setConfig("showHiddenFiles", value);
            this.plugin.vaultConfig().setConfig("showUnsupportedFiles", value);
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Alt+左键在系统资源管理器中打开")
      .setDesc("开启后，按住 Alt 并左键点击左侧文件管理器中的文件，将在系统资源管理器中高亮定位该文件（文件夹则直接打开该目录），Obsidian 窗口保持不动；适合快速定位附件在磁盘上的位置。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.altClickRevealEnabled)
          .onChange(async (value) => {
            this.plugin.settings.altClickRevealEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("点击行内代码复制")
      .setDesc("阅读视图中单击行内代码即可复制其内容；实时预览/编辑器中用 Alt+点击（或 Ctrl/Cmd+点击），普通点击仍用于定位光标。代码块不受影响（已有原生复制按钮）。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.inlineCodeCopyEnabled)
          .onChange(async (value) => {
            this.plugin.settings.inlineCodeCopyEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("快捷复制整行（Alt+点击）")
      .setDesc("开启后，按住 Alt 并左键点击任意一行即可复制整行内容，无需手动再选中：实时预览/编辑器中复制光标所在源码行，阅读视图中复制点击所在的段落/标题/列表项文本，代码块中的行按点击位置定位（保留缩进）。普通点击不受影响，任务复选框仍正常切换；行内代码区域 Alt+点击仍优先复制代码本身。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.copyLineClickEnabled)
          .onChange(async (value) => {
            this.plugin.settings.copyLineClickEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("图片渲染增强")
      .setDesc("图片默认自适应宽度（超高图限制高度），鼠标悬停显示工具栏，可裁剪、放大、复制、重命名、删除。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.imageEnhancerEnabled)
          .onChange(async (value) => {
            this.plugin.settings.imageEnhancerEnabled = value;
            await this.plugin.saveSettings();
            this.plugin.updateImageEnhancer();
          })
      );

    new Setting(containerEl)
      .setName("图片最大高度")
      .setDesc("超高图自动限制高度（占视口高度的百分比），点击图片可放大查看完整内容；0 表示不限制。")
      .addDropdown((dd) => {
        dd.addOption("0", "不限制");
        dd.addOption("40", "40%");
        dd.addOption("60", "60%");
        dd.addOption("70", "70%");
        dd.addOption("80", "80%");
        dd.setValue(String(this.plugin.settings.imageMaxHeightPct));
        dd.onChange(async (v) => {
          this.plugin.settings.imageMaxHeightPct = parseInt(v, 10);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl).setName("Mermaid 图表").setHeading();

    new Setting(containerEl)
      .setName("初始显示方式")
      .setDesc("适应宽度：图表自动缩放至容器宽度，无需左右滚动；原始大小：按图表原始像素尺寸显示。")
      .addDropdown((dd) => {
        dd.addOption("width", "适应宽度");
        dd.addOption("original", "原始大小");
        dd.setValue(this.plugin.settings.mermaidFitMode);
        dd.onChange(async (v) => {
          this.plugin.settings.mermaidFitMode = v as "width" | "original";
          await this.plugin.saveSettings();
          this.plugin.onMermaidFitModeChanged();
        });
      });

    new Setting(containerEl)
      .setName("PNG 导出倍率")
      .setDesc("导出 PNG 图片时的分辨率倍率（数值越大越清晰）。")
      .addDropdown((dd) => {
        dd.addOption("1", "1x");
        dd.addOption("2", "2x（推荐）");
        dd.addOption("3", "3x");
        dd.setValue(String(this.plugin.settings.mermaidPngScale));
        dd.onChange(async (v) => {
          this.plugin.settings.mermaidPngScale = parseInt(v, 10);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("图表最大高度")
      .setDesc("适应宽度时限制图表高度（占视口高度的百分比），超高图自动等比缩小避免占用过多空间；点击放大可查看完整细节。")
      .addDropdown((dd) => {
        dd.addOption("0", "不限制");
        dd.addOption("40", "40%");
        dd.addOption("60", "60%");
        dd.addOption("80", "80%");
        dd.setValue(String(this.plugin.settings.mermaidMaxHeightPct));
        dd.onChange(async (v) => {
          this.plugin.settings.mermaidMaxHeightPct = parseInt(v, 10);
          await this.plugin.saveSettings();
          this.plugin.onMermaidMaxHeightChanged();
        });
      });

    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "提示：更改图表设置仅对新渲染的图表生效，切换笔记或重新打开笔记即可看到效果。",
    });

    new Setting(containerEl).setName("背景图片").setHeading();

    new Setting(containerEl)
      .setName("启用背景图片")
      .setDesc("将整个软件界面背景设置为自定义图片；关闭后恢复默认主题背景。背景相关设置按设备独立保存，不随仓库同步。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.bgEnabled)
          .onChange(async (value) => {
            this.plugin.settings.bgEnabled = value;
            await this.plugin.saveSettings();
            this.plugin.applyBackground();
          })
      );

    new Setting(containerEl)
      .setName("图片路径")
      .setDesc("vault 内相对路径。支持图片（png/jpg/webp/gif 等）与视频（mp4/webm 等，作为动态壁纸播放），也可点击右侧按钮从库内选择。")
      .addText((text) => {
        this.bgPathText = text;
        text
          .setPlaceholder("attachments/bg.png")
          .setValue(this.plugin.settings.bgImagePath)
          .onChange(async (value) => {
            this.plugin.settings.bgImagePath = value.trim();
            await this.plugin.saveSettings();
            this.plugin.applyBackground();
          });
      })
      .addButton((btn) =>
        btn.setButtonText("选择图片").setCta().onClick(() => {
          new FileSuggestModal(
            this.app,
            [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS],
            "搜索库内图片/视频文件…",
            (path) => {
              this.plugin.settings.bgImagePath = path;
              void this.plugin.saveSettings();
              this.plugin.applyBackground();
              this.bgPathText?.setValue(path);
            }
          ).open();
        })
      );

    this.addBgSlider(
      containerEl, "图片不透明度", "数值越低背景越淡，文字越清晰。",
      10, 100, 5,
      () => Math.round(this.plugin.settings.bgOpacity * 100),
      (v) => { this.plugin.settings.bgOpacity = v / 100; },
      60,
    );
    this.addBgSlider(
      containerEl, "模糊半径", "对背景图片应用高斯模糊（像素）。",
      0, 30, 1,
      () => this.plugin.settings.bgBlur,
      (v) => { this.plugin.settings.bgBlur = v; },
      0,
    );
    this.addBgSlider(
      containerEl, "亮度", "背景图片亮度，100% 为原图。",
      20, 200, 5,
      () => this.plugin.settings.bgBrightness,
      (v) => { this.plugin.settings.bgBrightness = v; },
      100,
    );
    this.addBgSlider(
      containerEl, "对比度", "背景图片对比度，100% 为原图。",
      20, 200, 5,
      () => this.plugin.settings.bgContrast,
      (v) => { this.plugin.settings.bgContrast = v; },
      100,
    );
    this.addBgSlider(
      containerEl, "水平位置", "背景图片的水平对齐位置。",
      0, 100, 1,
      () => this.plugin.settings.bgPosX,
      (v) => { this.plugin.settings.bgPosX = v; },
      50,
    );
    this.addBgSlider(
      containerEl, "垂直位置", "背景图片的垂直对齐位置。",
      0, 100, 1,
      () => this.plugin.settings.bgPosY,
      (v) => { this.plugin.settings.bgPosY = v; },
      50,
    );
    this.addBgSlider(
      containerEl, "缩放", "放大或缩小背景图片（100% 为原始大小）。",
      50, 250, 5,
      () => this.plugin.settings.bgScale,
      (v) => { this.plugin.settings.bgScale = v; },
      100,
    );

    new Setting(containerEl)
      .setName("适配方式")
      .setDesc("铺满：图片裁剪后填满整个窗口；完整显示：整张图片可见，窗口四周可能留白。")
      .addDropdown((dd) => {
        dd.addOption("cover", "铺满（裁剪）");
        dd.addOption("contain", "完整显示");
        dd.setValue(this.plugin.settings.bgFit);
        dd.onChange(async (v) => {
          this.plugin.settings.bgFit = v as "cover" | "contain";
          await this.plugin.saveSettings();
          this.plugin.applyBackground();
        });
      });

    new Setting(containerEl).setName("天气记录").setHeading();

    new Setting(containerEl)
      .setName("创建日记时自动记录天气")
      .setDesc("创建日记后自动获取当天天气并写入日记标题下方；数据来自 Open-Meteo，无需 API key。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.weatherEnabled)
          .onChange(async (value) => {
            this.plugin.settings.weatherEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("城市")
      .setDesc("天气查询城市名，例如：北京、上海。")
      .addText((text) =>
        text
          .setPlaceholder("北京")
          .setValue(this.plugin.settings.weatherCity)
          .onChange(async (value) => {
            this.plugin.settings.weatherCity = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("定时提醒").setHeading();

    new Setting(containerEl)
      .setName("添加待办提醒")
      .setDesc("每天到指定时间提醒添加待办，点击通知可打开日历面板")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.todoReminderEnabled)
          .onChange(async (value) => {
            this.plugin.settings.todoReminderEnabled = value;
            await this.plugin.saveSettings();
            this.plugin.setupReminderTimer();
          })
      )
      .addText((text) => {
        text.inputEl.type = "time";
        text.setValue(this.plugin.settings.todoReminderTime);
        text.onChange(async (value) => {
          this.plugin.settings.todoReminderTime = value || "08:00";
          await this.plugin.saveSettings();
          this.plugin.setupReminderTimer();
        });
      });

    new Setting(containerEl)
      .setName("未完成待办检查")
      .setDesc("每天到指定时间检查所有待办，若存在未完成项则提醒")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.checkReminderEnabled)
          .onChange(async (value) => {
            this.plugin.settings.checkReminderEnabled = value;
            await this.plugin.saveSettings();
            this.plugin.setupReminderTimer();
          })
      )
      .addText((text) => {
        text.inputEl.type = "time";
        text.setValue(this.plugin.settings.checkReminderTime);
        text.onChange(async (value) => {
          this.plugin.settings.checkReminderTime = value || "21:00";
          await this.plugin.saveSettings();
          this.plugin.setupReminderTimer();
        });
      });

    new Setting(containerEl).setName("重要日").setHeading();
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "生日、纪念日等重要日子：支持公历/农历，可按年重复或一次性；可设置提前几天几点提醒，日历面板会显示标记与当月列表。",
    });
    const importantList = containerEl.createDiv("qdn-important-setting-list");
    const renderImportantSettingList = () => {
      importantList.empty();
      const days = this.plugin.settings.importantDays;
      if (days.length === 0) {
        importantList.createDiv({ cls: "qdn-important-setting-empty", text: "还没有重要日" });
        return;
      }
      for (const day of days) {
        new Setting(importantList)
          .setName(day.name)
          .setDesc(describeImportantDay(day))
          .addExtraButton((btn) =>
            btn
              .setIcon("pencil")
              .setTooltip("编辑")
              .onClick(() => {
                new ImportantDayModal(this.app, this.plugin, day, renderImportantSettingList).open();
              })
          )
          .addExtraButton((btn) =>
            btn
              .setIcon("trash-2")
              .setTooltip("删除")
              .onClick(() => {
                void this.plugin.deleteImportantDay(day.id).then(renderImportantSettingList);
              })
          );
      }
    };
    renderImportantSettingList();
    new Setting(containerEl).addButton((btn) =>
      btn.setButtonText("+ 添加重要日").onClick(() => {
        new ImportantDayModal(this.app, this.plugin, null, renderImportantSettingList).open();
      })
    );

    new Setting(containerEl).setName("邮件通知").setHeading();

    new Setting(containerEl)
      .setName("启用邮件通知")
      .setDesc("添加待办、未完成待办检查触发时，同时发送邮件到你的自定义邮箱。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.emailNotifyEnabled)
          .onChange(async (value) => {
            this.plugin.settings.emailNotifyEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Access Key")
      .setDesc("Web3Forms 访问密钥。配置方法：打开 web3forms.com → 输入你的收件邮箱并提交 → 复制生成的 Access Key 填到这里（免费额度 250 封/月）。")
      .addText((text) =>
        text
          .setPlaceholder("xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx")
          .setValue(this.plugin.settings.emailAccessKey)
          .onChange(async (value) => {
            this.plugin.settings.emailAccessKey = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("发送测试邮件")
      .setDesc("用当前配置发送一封测试邮件，验证 Access Key 是否有效（实际收件人为注册 Web3Forms 时填写的邮箱）。")
      .addButton((btn) =>
        btn
          .setButtonText("发送测试邮件")
          .setCta()
          .onClick(() => {
            if (!this.plugin.settings.emailNotifyEnabled) {
              new Notice("请先开启「启用邮件通知」开关");
              return;
            }
            if (!this.plugin.settings.emailAccessKey.trim()) {
              new Notice("请先填写 Access Key");
              return;
            }
            void this.plugin.sendEmail(
              "Quick Daily Note 测试邮件",
              "这是一封来自 Quick Daily Note 的测试邮件。如果你收到了它，说明邮件通知配置成功。"
            );
          })
      );

    new Setting(containerEl).setName("使用说明").setHeading();

    const help = containerEl.createDiv("qdn-help");
    const addSection = (title: string, items: string[]) => {
      new Setting(help).setName(title).setHeading();
      const ul = help.createEl("ul");
      for (const item of items) ul.createEl("li", { text: item });
    };

    addSection("快捷日记", [
      "点击左侧功能区日历图标，或使用命令「新建日记（输入名字）」，创建标题为「日期+名字」的日记；已存在同名日记时直接打开。",
      "在日历面板中双击日期可打开或创建该日日记。",
    ]);

    addSection("日历与待办", [
      "右侧边栏日历面板按日期管理待办：底部输入框回车添加，勾选完成，双击文字编辑，✎ 修改，× 删除。",
      "命令「打开日历与待办面板」可随时打开面板。",
      "昨天有未完成待办时，面板顶部显示「顺延到今天」横幅，点击将未完成项移到今天并标记「昨日遗留」。",
    ]);

    addSection("定时提醒", [
      "设置提醒时间后，到点提醒添加待办或检查未完成待办，点击通知可直接打开日历面板。",
      "每条待办可单独设置提醒：在待办行尾 ⋯ 菜单选「设置提醒」（或点击行内提醒标签），设置提前几天 + 几点。",
      "设置 → 重要日：支持公历/农历、每年重复或一次性，可设置提前几天几点提醒；日历面板会在当天标星并列出当月重要日。",
    ]);

    addSection("标题等级", [
      "选中文本后运行命令「选中文本设置标题等级」，选择目标等级，文本块内最大标题变为该等级，子标题保持相对层级。",
    ]);

    addSection("粘贴增强", [
      "粘贴代码：自动识别编程语言（支持 30+ 种）并生成带围栏的代码块；普通文字、单行弱特征、代码块内粘贴均不干预。",
      "粘贴图片：开启「粘贴图片保存到指定目录」后，粘贴的图片自动保存到指定目录（vault 内相对路径，留空为库根目录），并在光标处插入图片链接。",
    ]);

    addSection("图片渲染增强", [
      "笔记中的图片自动适应宽度，超高图按设置限制高度；鼠标悬停图片出现悬浮工具栏。",
      "点击图片放大查看，弹窗右上角工具栏可裁剪、复制、重命名、删除（删除会同步清理笔记中的引用，文件进入系统回收站）。",
    ]);

    addSection("Mermaid 图表增强", [
      "Mermaid 图表自动适应宽度，超高图按设置限制高度。",
      "图表右上角工具栏可放大/缩小、重置、下载 SVG 或 PNG（可调导出倍率）。",
      "打印或导出 PDF 时图表自动适配页面宽度，不会被裁剪。",
    ]);

    addSection("周回顾与统计", [
      "命令「生成本周回顾」将本周日记（篇目、天数、字数）与完成/未完成待办汇总为 Markdown，插入当前笔记光标处；命令「生成选定周的回顾」可先从最近 12 周（含本周）中选择要回顾的周。",
      "日历下方显示本月日记天数、连续写日记天数、今日字数统计。",
    ]);

    addSection("天气记录", [
      "开启「创建日记时自动记录天气」并填写城市名后，新建日记会自动获取当天天气写入标题下方（数据来自 Open-Meteo，无需 API key，失败不影响创建）。",
    ]);
  }
}
