/* DisciplineOS — Personal Tracker SPA
 * Zero build step: Vanilla JS + Tailwind CDN + Chart.js CDN + Lucide Icons CDN
 */
"use strict";

const API_BASE = (window.API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");

const WORKOUT_SPLITS = [
  "Push",
  "Pull",
  "Legs",
  "Upper",
  "Lower",
  "Cardio",
  "Rest Day",
  "Missed",
];

const NAV_ITEMS = [
  { id: "today", label: "Today", icon: "layout-dashboard", subtitle: "Daily command center & quick summary" },
  { id: "planner", label: "Planner", icon: "list-checks", subtitle: "Today & Tomorrow Top 3 + Carry Over" },
  { id: "habits", label: "Habits", icon: "grid-3x3", subtitle: "Long-term day-by-day checklist matrix" },
  { id: "gym", label: "Gym", icon: "dumbbell", subtitle: "Workout splits & 180-day heatmap" },
  { id: "weight", label: "Weight", icon: "scale", subtitle: "Weight trend, 7-day average & BMI" },
  { id: "bad-habits", label: "Bad Habits", icon: "shield-alert", subtitle: "Time leaks & daily penalty scoring" },
  { id: "attendance", label: "Attendance", icon: "graduation-cap", subtitle: "Weighted subjects & bunk math" },
  { id: "shutdown", label: "Shutdown", icon: "moon", subtitle: "Quick 2-minute evening daily log" },
  { id: "weekly", label: "Weekly", icon: "bar-chart-3", subtitle: "Sunday Review 7-day report card" },
  { id: "settings", label: "Settings", icon: "settings", subtitle: "Reminders, defaults, penalties & backups" },
];

const state = {
  view: "today",
  plannerMode: "today", // "today" | "tomorrow"
  habitDays: 14, // 14 | 30
  workoutWindow: 180, // 90 | 180
  settings: null,
  dashboard: null,
  habits: [],
  subjects: [],
  badHabits: [],
  charts: {},
  dbBackend: "connecting",
  expandedSubjectLogs: {},
  shutdownBadDraft: [], // queued bad habits to add on shutdown save
};

// ---------------------------------------------------------------------------
// Date & Formatting Utilities
// ---------------------------------------------------------------------------
function localDateStr(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDaysStr(isoDate, delta) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return localDateStr(dt);
}

function formatShortDate(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatPrettyDate(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function calcSleepHoursClient(bed, wake) {
  if (!bed || !wake) return null;
  const [bh, bm] = bed.split(":").map(Number);
  const [wh, wm] = wake.split(":").map(Number);
  if ([bh, bm, wh, wm].some(Number.isNaN)) return null;
  let diff = (wh * 60 + wm) - (bh * 60 + bm);
  if (diff <= 0) diff += 24 * 60;
  return +(diff / 60).toFixed(2);
}

function scoreColorHex(score) {
  if (score >= 85) return "#10b981"; // emerald
  if (score >= 65) return "#f59e0b"; // amber
  return "#f43f5e"; // rose
}

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

function destroyChart(key) {
  if (state.charts[key]) {
    state.charts[key].destroy();
    delete state.charts[key];
  }
}

function destroyAllCharts() {
  Object.keys(state.charts).forEach(destroyChart);
}

// ---------------------------------------------------------------------------
// API Helper, Toast & Modal
// ---------------------------------------------------------------------------
async function api(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const headers = { ...(options.headers || {}) };
  if (options.body && typeof options.body !== "string") {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errData = await res.json();
      if (errData.detail) message = errData.detail;
    } catch (_) {
      // keep default message
    }
    throw new Error(message);
  }
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) return res.json();
  return res.text();
}

function toast(message, type = "success") {
  const container = document.getElementById("toast-container");
  const styles = {
    success: "bg-emerald-950/95 border-emerald-500/40 text-emerald-100",
    error: "bg-rose-950/95 border-rose-500/40 text-rose-100",
    info: "bg-panel/95 border-sky-500/40 text-sky-100",
    warning: "bg-amber-950/95 border-amber-500/40 text-amber-100",
  };
  const el = document.createElement("div");
  el.className = `pointer-events-auto border rounded-xl px-4 py-3 text-sm font-medium shadow-xl backdrop-blur-md transition-all duration-200 ${styles[type] || styles.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(-6px)";
    setTimeout(() => el.remove(), 220);
  }, 3000);
}

function openModal(title, bodyHtml) {
  document.getElementById("modal-title").textContent = title;
  document.getElementById("modal-body").innerHTML = bodyHtml;
  document.getElementById("modal-root").classList.remove("hidden");
  refreshIcons();
}

function closeModal() {
  document.getElementById("modal-root").classList.add("hidden");
  document.getElementById("modal-body").innerHTML = "";
}

function setApiError(visible, text = "") {
  const banner = document.getElementById("api-error-banner");
  if (visible) {
    banner.classList.remove("hidden");
    if (text) document.getElementById("api-error-text").textContent = text;
  } else {
    banner.classList.add("hidden");
  }
}

// ---------------------------------------------------------------------------
// Navigation & Header Shell
// ---------------------------------------------------------------------------
function renderNav() {
  const desktopNav = document.getElementById("desktop-nav");
  desktopNav.innerHTML = NAV_ITEMS.map((item) => {
    const active = state.view === item.id;
    return `
      <button onclick="navigate('${item.id}')"
        class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
          active
            ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
            : "text-slate-400 hover:text-slate-100 hover:bg-white/5 border border-transparent"
        }">
        <i data-lucide="${item.icon}" class="w-4 h-4 shrink-0"></i>
        <span>${item.label}</span>
      </button>`;
  }).join("");

  const mobileTabs = [
    { id: "today", label: "Today", icon: "layout-dashboard" },
    { id: "planner", label: "Planner", icon: "list-checks" },
    { id: "shutdown", label: "Shutdown", icon: "moon" },
    { id: "attendance", label: "Attend", icon: "graduation-cap" },
  ];
  const moreIds = ["habits", "gym", "weight", "bad-habits", "weekly", "settings"];
  const isMoreActive = moreIds.includes(state.view);

  const mobileNav = document.getElementById("mobile-nav");
  mobileNav.innerHTML =
    mobileTabs
      .map((t) => {
        const active = state.view === t.id;
        return `
        <button onclick="navigate('${t.id}')" class="flex flex-col items-center gap-1 py-1 px-3 rounded-xl transition ${active ? "text-emerald-400" : "text-slate-400"}">
          <i data-lucide="${t.icon}" class="w-5 h-5"></i>
          <span class="text-[10px] font-semibold">${t.label}</span>
        </button>`;
      })
      .join("") +
    `
      <button onclick="openMoreDrawer()" class="flex flex-col items-center gap-1 py-1 px-3 rounded-xl transition ${isMoreActive ? "text-emerald-400" : "text-slate-400"}">
        <i data-lucide="menu" class="w-5 h-5"></i>
        <span class="text-[10px] font-semibold">More</span>
      </button>`;

  const moreItems = document.getElementById("mobile-more-items");
  moreItems.innerHTML = NAV_ITEMS.filter((i) => moreIds.includes(i.id))
    .map((item) => {
      const active = state.view === item.id;
      return `
        <button onclick="closeMoreDrawer(); navigate('${item.id}')"
          class="flex flex-col items-center justify-center gap-2 p-3 rounded-2xl border transition ${
            active
              ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
              : "bg-card border-borderline text-slate-300 hover:text-white"
          }">
          <i data-lucide="${item.icon}" class="w-5 h-5"></i>
          <span class="text-xs font-semibold">${item.label}</span>
        </button>`;
    })
    .join("");

  refreshIcons();
}

function openMoreDrawer() {
  document.getElementById("mobile-more-drawer").classList.remove("hidden");
  refreshIcons();
}

function closeMoreDrawer() {
  document.getElementById("mobile-more-drawer").classList.add("hidden");
}

async function refreshHeader() {
  const today = localDateStr();
  document.getElementById("header-date").textContent = formatPrettyDate(today);

  try {
    const dash = await api(`/api/dashboard/today?date=${today}`);
    state.dashboard = dash;
    setApiError(false);

    // Banner reminders
    const remindersEl = document.getElementById("banner-reminders");
    const list = dash.banner_reminders && dash.banner_reminders.length
      ? dash.banner_reminders
      : ["Never waste time.", "Show up daily."];
    remindersEl.innerHTML = list
      .map((r) => `<span class="inline-flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-amber-400"></span>${esc(r)}</span>`)
      .join('<span class="text-slate-600">•</span>');

    // Score widget
    const sc = dash.score;
    const scoreVal = sc.score;
    const clampedPct = Math.max(0, Math.min(100, scoreVal));
    const circumference = 94.25;
    const offset = circumference - (clampedPct / 100) * circumference;
    const color = scoreColorHex(scoreVal);

    const ring = document.getElementById("header-score-ring");
    ring.setAttribute("stroke", color);
    ring.setAttribute("stroke-dashoffset", offset.toFixed(2));
    document.getElementById("header-score-num").textContent = scoreVal;

    const meta = document.getElementById("header-score-meta");
    const parts = [];
    if (sc.total_penalty > 0) parts.push(`-${sc.total_penalty}`);
    if (sc.total_bonus > 0) parts.push(`+${sc.total_bonus}`);
    meta.textContent = parts.length ? `${scoreVal}/100 (${parts.join(" ")})` : `${scoreVal} / 100`;
    meta.style.color = color;
  } catch (err) {
    setApiError(true, `Cannot reach API at ${API_BASE}. (${err.message})`);
  }
}

async function checkHealth() {
  const statusEl = document.getElementById("sidebar-db-status");
  try {
    const h = await api("/api/health");
    state.dbBackend = h.database;
    const label = h.database === "postgresql" ? "Supabase Postgres" : "Local SQLite";
    statusEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>${label}`;
    setApiError(false);
  } catch (err) {
    state.dbBackend = "offline";
    statusEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>API Offline`;
    setApiError(true, `Cannot reach backend at ${API_BASE}. Start FastAPI or update config.js.`);
  }
}

async function navigate(viewId) {
  state.view = viewId;
  destroyAllCharts();
  const item = NAV_ITEMS.find((n) => n.id === viewId) || NAV_ITEMS[0];
  document.getElementById("page-title").textContent = item.label;
  document.getElementById("page-subtitle").textContent = item.subtitle;
  renderNav();

  const container = document.getElementById("app-view");
  container.innerHTML = `<div class="flex items-center justify-center py-20 text-slate-400 text-sm gap-2"><i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Loading ${item.label}...</div>`;
  refreshIcons();

  try {
    switch (viewId) {
      case "today": await renderTodayView(container); break;
      case "planner": await renderPlannerView(container); break;
      case "habits": await renderHabitsView(container); break;
      case "gym": await renderGymView(container); break;
      case "weight": await renderWeightView(container); break;
      case "bad-habits": await renderBadHabitsView(container); break;
      case "attendance": await renderAttendanceView(container); break;
      case "shutdown": await renderShutdownView(container); break;
      case "weekly": await renderWeeklyView(container); break;
      case "settings": await renderSettingsView(container); break;
    }
  } catch (err) {
    container.innerHTML = `
      <div class="bg-rose-950/30 border border-rose-500/30 rounded-2xl p-6 text-center max-w-lg mx-auto my-8">
        <i data-lucide="alert-triangle" class="w-8 h-8 text-rose-400 mx-auto mb-2"></i>
        <div class="font-bold text-rose-200 mb-1">Could not load ${esc(item.label)}</div>
        <div class="text-sm text-rose-300/80 mb-4">${esc(err.message)}</div>
        <button onclick="navigate('${viewId}')" class="px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-sm font-semibold text-white transition">Try Again</button>
      </div>`;
  }
  refreshIcons();
}

// ---------------------------------------------------------------------------
// 1. TODAY COMMAND CENTER
// ---------------------------------------------------------------------------
async function renderTodayView(el) {
  const today = localDateStr();
  await refreshHeader();
  const [dash, tasks, subjects] = await Promise.all([
    api(`/api/dashboard/today?date=${today}`),
    api(`/api/tasks?task_date=${today}`),
    api("/api/subjects"),
  ]);
  const sc = dash.score;
  const top3 = tasks.filter((t) => t.is_top3);
  const scoreColor = scoreColorHex(sc.score);
  const lowSubjects = subjects.filter((s) => s.total_weighted > 0 && s.percentage + 1e-9 < s.target_pct);

  el.innerHTML = `
    <div class="space-y-5">
      <!-- KPI Grid -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-medium text-slate-400">Daily Score</span>
            <i data-lucide="shield" class="w-4 h-4" style="color:${scoreColor}"></i>
          </div>
          <div class="text-2xl sm:text-3xl font-extrabold" style="color:${scoreColor}">${sc.score}<span class="text-sm font-semibold text-slate-500"> /100</span></div>
          <div class="text-[11px] text-slate-400 mt-1">Penalties: -${sc.total_penalty}${sc.bonus_enabled ? ` · Bonus: +${sc.total_bonus}` : ""}</div>
        </div>

        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-medium text-slate-400">Gym Streak</span>
            <i data-lucide="flame" class="w-4 h-4 text-emerald-400"></i>
          </div>
          <div class="text-2xl sm:text-3xl font-extrabold text-white">${dash.workout_streak}<span class="text-sm font-semibold text-slate-500"> days</span></div>
          <div class="text-[11px] text-slate-400 mt-1">${sc.workout_split ? `Today: ${esc(sc.workout_split)}` : "Not logged today"}</div>
        </div>

        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-medium text-slate-400">Current Weight</span>
            <i data-lucide="scale" class="w-4 h-4 text-sky-400"></i>
          </div>
          <div class="text-2xl sm:text-3xl font-extrabold text-white">${dash.latest_weight_kg !== null ? dash.latest_weight_kg.toFixed(1) : "—"}<span class="text-sm font-semibold text-slate-500"> kg</span></div>
          <div class="text-[11px] text-slate-400 mt-1">Target: ${dash.target_weight_kg.toFixed(1)} kg</div>
        </div>

        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-medium text-slate-400">Time Lost (7d)</span>
            <i data-lucide="hourglass" class="w-4 h-4 ${dash.weekly_hours_wasted > 5 ? "text-rose-400" : "text-amber-400"}"></i>
          </div>
          <div class="text-2xl sm:text-3xl font-extrabold text-white">${dash.weekly_hours_wasted.toFixed(1)}<span class="text-sm font-semibold text-slate-500"> hrs</span></div>
          <div class="text-[11px] text-slate-400 mt-1">${dash.sleep_today_hours !== null ? `Sleep: ${dash.sleep_today_hours}h` : "Sleep not logged"}</div>
        </div>
      </div>

      ${dash.pending_carryover_count > 0 ? `
        <div class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="w-9 h-9 rounded-xl bg-amber-500/20 flex items-center justify-center shrink-0">
              <i data-lucide="alert-circle" class="w-5 h-5 text-amber-300"></i>
            </div>
            <div>
              <div class="text-sm font-bold text-amber-200">${dash.pending_carryover_count} unfinished task${dash.pending_carryover_count > 1 ? "s" : ""} from previous days</div>
              <div class="text-xs text-amber-200/75">Bring them into Today and finish what you started.</div>
            </div>
          </div>
          <button onclick="carryOverTasksNow(true)" class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition">
            Carry Over to Today
          </button>
        </div>
      ` : ""}

      ${lowSubjects.length > 0 ? `
        <div class="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <i data-lucide="triangle-alert" class="w-5 h-5 text-rose-400 shrink-0"></i>
            <div class="text-sm text-rose-200">
              <span class="font-bold">Attendance Alert:</span>
              ${lowSubjects.map((s) => `${esc(s.name)} (${s.percentage.toFixed(1)}%)`).join(", ")}
            </div>
          </div>
          <button onclick="navigate('attendance')" class="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-semibold text-rose-100 transition">
            View Math
          </button>
        </div>
      ` : ""}

      <div class="grid lg:grid-cols-2 gap-5">
        <!-- Today's Top 3 -->
        <div class="bg-panel border border-borderline rounded-2xl p-5">
          <div class="flex items-center justify-between mb-4">
            <div class="flex items-center gap-2">
              <i data-lucide="target" class="w-4 h-4 text-emerald-400"></i>
              <h2 class="text-sm font-bold text-white uppercase tracking-wide">Today's Top 3 Non-Negotiables</h2>
            </div>
            <button onclick="navigate('planner')" class="text-xs font-semibold text-emerald-400 hover:text-emerald-300">Open Planner →</button>
          </div>
          ${top3.length === 0 ? `
            <div class="text-sm text-slate-400 py-6 text-center bg-card/50 rounded-xl border border-dashed border-borderline">
              No Top 3 set for today yet. Lock them in using Planner or Evening Shutdown.
            </div>
          ` : `
            <div class="space-y-2.5">
              ${top3.map((t) => `
                <button onclick="toggleTaskComplete(${t.id}, ${!t.completed}, 'today')"
                  class="w-full flex items-center gap-3 p-3 rounded-xl bg-card border border-borderline hover:border-slate-500 text-left transition">
                  <span class="w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${t.completed ? "bg-emerald-500 border-emerald-500 text-slate-950" : "border-slate-500"}">
                    ${t.completed ? '<i data-lucide="check" class="w-3.5 h-3.5"></i>' : ""}
                  </span>
                  <span class="flex-1 text-sm font-medium ${t.completed ? "line-through text-slate-500" : "text-slate-100"}">${esc(t.title)}</span>
                  ${t.carried_over ? '<span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">Carried Over</span>' : ""}
                </button>
              `).join("")}
            </div>
          `}
        </div>

        <!-- Quick Actions -->
        <div class="bg-panel border border-borderline rounded-2xl p-5">
          <h2 class="text-sm font-bold text-white uppercase tracking-wide mb-4 flex items-center gap-2">
            <i data-lucide="zap" class="w-4 h-4 text-sky-400"></i>
            Quick Actions
          </h2>
          <div class="grid grid-cols-2 gap-3">
            <button onclick="navigate('shutdown')" class="flex items-center gap-3 p-3.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-left transition">
              <i data-lucide="moon" class="w-5 h-5 text-violet-300 shrink-0"></i>
              <div>
                <div class="text-sm font-bold text-white">Evening Shutdown</div>
                <div class="text-[11px] text-violet-200/75">2-min daily close</div>
              </div>
            </button>
            <button onclick="navigate('bad-habits')" class="flex items-center gap-3 p-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-left transition">
              <i data-lucide="shield-alert" class="w-5 h-5 text-rose-300 shrink-0"></i>
              <div>
                <div class="text-sm font-bold text-white">Log Penalty</div>
                <div class="text-[11px] text-rose-200/75">Track bad habit</div>
              </div>
            </button>
            <button onclick="navigate('gym')" class="flex items-center gap-3 p-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-left transition">
              <i data-lucide="dumbbell" class="w-5 h-5 text-emerald-300 shrink-0"></i>
              <div>
                <div class="text-sm font-bold text-white">Log Workout</div>
                <div class="text-[11px] text-emerald-200/75">Split & PR notes</div>
              </div>
            </button>
            <button onclick="navigate('weekly')" class="flex items-center gap-3 p-3.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-left transition">
              <i data-lucide="bar-chart-3" class="w-5 h-5 text-sky-300 shrink-0"></i>
              <div>
                <div class="text-sm font-bold text-white">Weekly Report</div>
                <div class="text-[11px] text-sky-200/75">Sunday review</div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ---------------------------------------------------------------------------
// 2. NEXT-DAY PLANNER & DAILY CHECKLIST
// ---------------------------------------------------------------------------
async function renderPlannerView(el) {
  const today = localDateStr();
  const tomorrow = addDaysStr(today, 1);
  const activeDate = state.plannerMode === "tomorrow" ? tomorrow : today;

  const [tasks, unfinishedBefore] = await Promise.all([
    api(`/api/tasks?task_date=${activeDate}`),
    api(`/api/tasks/unfinished-before?before_date=${today}`),
  ]);

  const top3 = tasks.filter((t) => t.is_top3);
  const regular = tasks.filter((t) => !t.is_top3);

  const renderTaskRow = (t) => `
    <div class="flex items-center gap-3 p-3.5 rounded-xl bg-card border ${t.carried_over && !t.completed ? "border-amber-500/40" : "border-borderline"} transition">
      <button onclick="toggleTaskComplete(${t.id}, ${!t.completed}, 'planner')"
        class="w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${t.completed ? "bg-emerald-500 border-emerald-500 text-slate-950" : "border-slate-500 hover:border-emerald-400"}">
        ${t.completed ? '<i data-lucide="check" class="w-3.5 h-3.5"></i>' : ""}
      </button>
      <div class="flex-1 min-w-0">
        <div class="text-sm font-medium ${t.completed ? "line-through text-slate-500" : "text-slate-100"} break-words">${esc(t.title)}</div>
        ${t.carried_over ? `<div class="mt-1 flex items-center gap-1.5"><span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">Carried Over</span>${t.original_date ? `<span class="text-[10px] text-rose-300/90">from ${formatShortDate(t.original_date)}</span>` : ""}</div>` : ""}
      </div>
      <button onclick="toggleTaskPriority(${t.id}, ${!t.is_top3})" title="${t.is_top3 ? "Move to Checklist" : "Promote to Top 3"}"
        class="p-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-white/5 transition">
        <i data-lucide="star" class="w-4 h-4 ${t.is_top3 ? "fill-amber-400 text-amber-400" : ""}"></i>
      </button>
      <button onclick="deleteTask(${t.id})" title="Delete task"
        class="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-white/5 transition">
        <i data-lucide="trash-2" class="w-4 h-4"></i>
      </button>
    </div>`;

  el.innerHTML = `
    <div class="space-y-5">
      <!-- Switch Today / Tomorrow + Carry Over Button -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="inline-flex bg-panel border border-borderline p-1 rounded-xl">
          <button onclick="state.plannerMode='today'; navigate('planner')"
            class="px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition ${state.plannerMode === "today" ? "bg-emerald-500 text-slate-950" : "text-slate-400 hover:text-white"}">
            Today (${formatShortDate(today)})
          </button>
          <button onclick="state.plannerMode='tomorrow'; navigate('planner')"
            class="px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition ${state.plannerMode === "tomorrow" ? "bg-emerald-500 text-slate-950" : "text-slate-400 hover:text-white"}">
            Tomorrow (${formatShortDate(tomorrow)})
          </button>
        </div>

        <button onclick="carryOverTasksNow(false)"
          class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition border ${
            unfinishedBefore.count > 0
              ? "bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/40 text-amber-200"
              : "bg-panel border-borderline text-slate-400 hover:text-white"
          }">
          <i data-lucide="corner-down-right" class="w-4 h-4"></i>
          Carry Over Unfinished Tasks to Today
          ${unfinishedBefore.count > 0 ? `<span class="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-400 text-slate-950">${unfinishedBefore.count}</span>` : ""}
        </button>
      </div>

      <!-- Add Task Bar -->
      <form onsubmit="submitNewTask(event, '${activeDate}')" class="bg-panel border border-borderline rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
        <input id="new-task-title" type="text" required placeholder="Add a task for ${state.plannerMode === "tomorrow" ? "tomorrow" : "today"}..."
          class="flex-1 bg-card border border-borderline focus:border-emerald-500 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none" />
        <label class="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-300 px-3 py-2 rounded-xl bg-card border border-borderline cursor-pointer select-none">
          <input id="new-task-top3" type="checkbox" class="accent-amber-400 w-4 h-4" />
          <span class="font-semibold text-amber-300">Top 3</span>
        </label>
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-bold transition shrink-0">
          Add Task
        </button>
      </form>

      <div class="grid lg:grid-cols-2 gap-5">
        <!-- Top 3 Non-Negotiables -->
        <div class="bg-panel border border-borderline rounded-2xl p-5">
          <div class="flex items-center justify-between mb-4">
            <h2 class="text-sm font-bold uppercase tracking-wide text-amber-300 flex items-center gap-2">
              <i data-lucide="star" class="w-4 h-4 fill-amber-400 text-amber-400"></i>
              Top 3 Non-Negotiables
            </h2>
            <span class="text-xs font-semibold text-slate-400">${top3.filter((t) => t.completed).length}/${top3.length} done</span>
          </div>
          <div class="space-y-2.5">
            ${top3.length ? top3.map(renderTaskRow).join("") : `<div class="text-sm text-slate-500 py-8 text-center border border-dashed border-borderline rounded-xl">No Top 3 tasks added yet.</div>`}
          </div>
        </div>

        <!-- Standard Checklist -->
        <div class="bg-panel border border-borderline rounded-2xl p-5">
          <div class="flex items-center justify-between mb-4">
            <h2 class="text-sm font-bold uppercase tracking-wide text-slate-200 flex items-center gap-2">
              <i data-lucide="check-square" class="w-4 h-4 text-sky-400"></i>
              Standard Checklist
            </h2>
            <span class="text-xs font-semibold text-slate-400">${regular.filter((t) => t.completed).length}/${regular.length} done</span>
          </div>
          <div class="space-y-2.5">
            ${regular.length ? regular.map(renderTaskRow).join("") : `<div class="text-sm text-slate-500 py-8 text-center border border-dashed border-borderline rounded-xl">No regular tasks added yet.</div>`}
          </div>
        </div>
      </div>
    </div>
  `;
}

async function submitNewTask(e, taskDate) {
  e.preventDefault();
  const title = document.getElementById("new-task-title").value.trim();
  const isTop3 = document.getElementById("new-task-top3").checked;
  if (!title) return;
  try {
    await api("/api/tasks", { method: "POST", body: { task_date: taskDate, title, is_top3: isTop3 } });
    toast("Task added.");
    await refreshHeader();
    navigate("planner");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function toggleTaskComplete(id, completed, returnView) {
  try {
    await api(`/api/tasks/${id}`, { method: "PUT", body: { completed } });
    await refreshHeader();
    navigate(returnView);
  } catch (err) {
    toast(err.message, "error");
  }
}

async function toggleTaskPriority(id, isTop3) {
  try {
    await api(`/api/tasks/${id}`, { method: "PUT", body: { is_top3: isTop3 } });
    await refreshHeader();
    navigate("planner");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function deleteTask(id) {
  try {
    await api(`/api/tasks/${id}`, { method: "DELETE" });
    toast("Task deleted.", "info");
    await refreshHeader();
    navigate("planner");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function carryOverTasksNow(goToPlanner) {
  const today = localDateStr();
  try {
    const res = await api("/api/tasks/carry-over", { method: "POST", body: { to_date: today } });
    if (res.carried_over_count > 0) {
      toast(`Carried over ${res.carried_over_count} task(s) to Today.`, "warning");
    } else {
      toast("No unfinished tasks from earlier days.", "info");
    }
    state.plannerMode = "today";
    await refreshHeader();
    navigate(goToPlanner ? "planner" : state.view);
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// 3. LONG-TERM DAY-BY-DAY HABIT MATRIX
// ---------------------------------------------------------------------------
async function renderHabitsView(el) {
  const today = localDateStr();
  const habits = await api(`/api/habits?days=${state.habitDays}&date=${today}`);
  state.habits = habits;

  const dates = [];
  for (let i = state.habitDays - 1; i >= 0; i--) {
    dates.push(addDaysStr(today, -i));
  }

  el.innerHTML = `
    <div class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="inline-flex bg-panel border border-borderline p-1 rounded-xl">
          <button onclick="state.habitDays=14; navigate('habits')"
            class="px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${state.habitDays === 14 ? "bg-emerald-500 text-slate-950" : "text-slate-400 hover:text-white"}">14 Days</button>
          <button onclick="state.habitDays=30; navigate('habits')"
            class="px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${state.habitDays === 30 ? "bg-emerald-500 text-slate-950" : "text-slate-400 hover:text-white"}">30 Days</button>
        </div>

        <form onsubmit="submitNewHabit(event)" class="flex flex-wrap items-center gap-2">
          <input id="new-habit-name" type="text" required placeholder="New long-term habit..."
            class="bg-panel border border-borderline focus:border-emerald-500 rounded-xl px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none w-48 sm:w-56" />
          <input id="new-habit-category" type="text" placeholder="Category"
            class="bg-panel border border-borderline focus:border-emerald-500 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-500 outline-none w-28" />
          <button type="submit" class="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-bold transition">+ Add</button>
        </form>
      </div>

      ${habits.length === 0 ? `
        <div class="bg-panel border border-dashed border-borderline rounded-2xl p-10 text-center text-slate-400 text-sm">
          No habits created yet. Add one above to start tracking your day-by-day streak matrix.
        </div>
      ` : `
        <div class="bg-panel border border-borderline rounded-2xl overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-borderline bg-card/60">
                  <th class="sticky left-0 z-10 bg-card px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-300 min-w-[200px]">Habit</th>
                  ${dates.map((d) => {
                    const dayNum = d.slice(8);
                    const isToday = d === today;
                    return `<th class="px-1.5 py-2.5 text-center text-[10px] font-semibold ${isToday ? "text-emerald-400" : "text-slate-400"}" title="${d}">${dayNum}</th>`;
                  }).join("")}
                  <th class="px-3 py-3 text-center text-[10px] font-bold uppercase text-slate-400">Streak</th>
                  <th class="px-3 py-3 text-center text-[10px] font-bold uppercase text-slate-400">Best</th>
                  <th class="px-3 py-3 text-center text-[10px] font-bold uppercase text-slate-400">Rate</th>
                  <th class="px-3 py-3 text-right text-[10px] font-bold uppercase text-slate-400">Edit</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-borderline/70">
                ${habits.map((h) => {
                  const doneSet = new Set(h.completed_dates);
                  return `
                    <tr class="hover:bg-white/[0.02] transition">
                      <td class="sticky left-0 z-10 bg-panel px-4 py-3 border-r border-borderline/60">
                        <div class="text-sm font-semibold text-white">${esc(h.name)}</div>
                        <div class="text-[11px] text-slate-400">${esc(h.category)}</div>
                      </td>
                      ${dates.map((d) => {
                        const checked = doneSet.has(d);
                        return `
                          <td class="px-1 py-2 text-center">
                            <button onclick="toggleHabitCell(${h.id}, '${d}')" title="${esc(h.name)} — ${d}"
                              class="w-6 h-6 rounded-md border inline-flex items-center justify-center transition ${
                                checked
                                  ? "bg-emerald-500 border-emerald-400 text-slate-950"
                                  : "bg-card border-borderline hover:border-slate-500 text-transparent"
                              }">
                              <i data-lucide="check" class="w-3.5 h-3.5"></i>
                            </button>
                          </td>`;
                      }).join("")}
                      <td class="px-3 py-2 text-center text-xs font-bold text-emerald-400">${h.current_streak}d</td>
                      <td class="px-3 py-2 text-center text-xs font-semibold text-slate-300">${h.longest_streak}d</td>
                      <td class="px-3 py-2 text-center">
                        <span class="text-xs font-bold ${h.completion_pct >= 75 ? "text-emerald-400" : h.completion_pct >= 40 ? "text-amber-300" : "text-slate-400"}">${h.completion_pct.toFixed(0)}%</span>
                      </td>
                      <td class="px-3 py-2 text-right whitespace-nowrap">
                        <button onclick="openEditHabitModal(${h.id})" class="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5">
                          <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                        </button>
                        <button onclick="deleteHabit(${h.id})" class="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-white/5">
                          <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                        </button>
                      </td>
                    </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `}
    </div>
  `;
}

async function submitNewHabit(e) {
  e.preventDefault();
  const name = document.getElementById("new-habit-name").value.trim();
  const category = document.getElementById("new-habit-category").value.trim() || "General";
  try {
    await api("/api/habits", { method: "POST", body: { name, category } });
    toast("Habit created.");
    navigate("habits");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function toggleHabitCell(habitId, logDate) {
  try {
    await api(`/api/habits/${habitId}/toggle`, { method: "POST", body: { log_date: logDate } });
    navigate("habits");
  } catch (err) {
    toast(err.message, "error");
  }
}

function openEditHabitModal(id) {
  const habit = state.habits.find((h) => h.id === id);
  if (!habit) return;
  openModal("Edit Habit", `
    <form onsubmit="saveHabitEdit(event, ${id})" class="space-y-4">
      <div>
        <label class="block text-xs font-semibold text-slate-300 mb-1.5">Habit Name</label>
        <input id="edit-habit-name" type="text" required value="${esc(habit.name)}" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500" />
      </div>
      <div>
        <label class="block text-xs font-semibold text-slate-300 mb-1.5">Category</label>
        <input id="edit-habit-cat" type="text" value="${esc(habit.category)}" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500" />
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-card border border-borderline text-sm text-slate-300">Cancel</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-bold">Save</button>
      </div>
    </form>
  `);
}

async function saveHabitEdit(e, id) {
  e.preventDefault();
  try {
    await api(`/api/habits/${id}`, {
      method: "PUT",
      body: {
        name: document.getElementById("edit-habit-name").value.trim(),
        category: document.getElementById("edit-habit-cat").value.trim() || "General",
      },
    });
    closeModal();
    toast("Habit updated.");
    navigate("habits");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function deleteHabit(id) {
  const habit = state.habits.find((h) => h.id === id);
  const label = habit ? habit.name : "this habit";
  if (!confirm(`Delete habit "${label}" and its check-in history?`)) return;
  try {
    await api(`/api/habits/${id}`, { method: "DELETE" });
    toast("Habit deleted.", "info");
    navigate("habits");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// 4. GYM & WORKOUT CONSISTENCY TRACKER (GitHub-style Heatmap)
// ---------------------------------------------------------------------------
async function renderGymView(el) {
  const today = localDateStr();
  const data = await api(`/api/workouts?days=${state.workoutWindow}&date=${today}`);
  const logMap = {};
  data.logs.forEach((l) => { logMap[l.log_date] = l; });

  // Build heatmap cells aligned by week columns (Sun..Sat)
  const start = addDaysStr(today, -(state.workoutWindow - 1));
  const [sy, sm, sd] = start.split("-").map(Number);
  const startDow = new Date(sy, sm - 1, sd).getDay();
  const paddedCells = [];
  for (let p = 0; p < startDow; p++) paddedCells.push(null);
  for (let i = state.workoutWindow - 1; i >= 0; i--) {
    paddedCells.push(addDaysStr(today, -i));
  }
  const weeks = [];
  for (let i = 0; i < paddedCells.length; i += 7) {
    weeks.push(paddedCells.slice(i, i + 7));
  }

  const cellColor = (iso) => {
    const entry = logMap[iso];
    if (!entry) return "bg-slate-800/80";
    if (entry.split_tag === "Rest Day") return "bg-sky-500/55";
    if (entry.split_tag === "Missed") return "bg-rose-500/80";
    return "bg-emerald-500";
  };

  el.innerHTML = `
    <div class="space-y-5">
      <!-- Stats -->
      <div class="grid grid-cols-3 gap-3.5">
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400 font-medium">Current Streak</div>
          <div class="text-2xl sm:text-3xl font-extrabold text-emerald-400 mt-1">${data.current_streak}<span class="text-xs text-slate-500 ml-1">days</span></div>
          <div class="text-[11px] text-slate-500 mt-1">Rest days preserve streak</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400 font-medium">This Month</div>
          <div class="text-2xl sm:text-3xl font-extrabold text-white mt-1">${data.workouts_this_month}<span class="text-xs text-slate-500 ml-1">sessions</span></div>
          <div class="text-[11px] text-slate-500 mt-1">${data.total_workouts_window} in last ${state.workoutWindow}d</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400 font-medium">Missed Days</div>
          <div class="text-2xl sm:text-3xl font-extrabold ${data.missed_days_total > 0 ? "text-rose-400" : "text-slate-200"} mt-1">${data.missed_days_total}</div>
          <div class="text-[11px] text-slate-500 mt-1">${data.rest_days_total} rest days logged</div>
        </div>
      </div>

      <!-- Log Workout Form -->
      <form onsubmit="submitWorkout(event)" class="bg-panel border border-borderline rounded-2xl p-5 space-y-4">
        <h2 class="text-sm font-bold text-white uppercase tracking-wide flex items-center gap-2">
          <i data-lucide="dumbbell" class="w-4 h-4 text-emerald-400"></i>
          Log Workout / Status
        </h2>
        <div class="grid sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs text-slate-400 mb-1">Date</label>
            <input id="wk-date" type="date" value="${today}" required class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500" />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Split / Status</label>
            <select id="wk-split" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500">
              ${WORKOUT_SPLITS.map((s) => `<option value="${s}">${s}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Notes (exercises, duration, PRs)</label>
            <input id="wk-note" type="text" placeholder="Bench 80kg x 5, 55 min..." class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500" />
          </div>
        </div>
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-bold transition">
          Save Workout Log
        </button>
      </form>

      <!-- Contribution Heatmap -->
      <div class="bg-panel border border-borderline rounded-2xl p-5">
        <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 class="text-sm font-bold text-white">Consistency Heatmap (Last ${state.workoutWindow} Days)</h2>
            <p class="text-xs text-slate-400">Hover any square for date & split details</p>
          </div>
          <div class="flex items-center gap-3">
            <div class="inline-flex bg-card border border-borderline p-0.5 rounded-lg text-xs">
              <button onclick="state.workoutWindow=90; navigate('gym')" class="px-2.5 py-1 rounded-md font-semibold ${state.workoutWindow === 90 ? "bg-emerald-500 text-slate-950" : "text-slate-400"}">90d</button>
              <button onclick="state.workoutWindow=180; navigate('gym')" class="px-2.5 py-1 rounded-md font-semibold ${state.workoutWindow === 180 ? "bg-emerald-500 text-slate-950" : "text-slate-400"}">180d</button>
            </div>
          </div>
        </div>

        <div class="overflow-x-auto pb-2">
          <div class="inline-flex gap-1">
            ${weeks.map((week) => `
              <div class="flex flex-col gap-1">
                ${week.map((iso) => {
                  if (!iso) return `<div class="w-3 h-3"></div>`;
                  const entry = logMap[iso];
                  const tip = entry ? `${iso}: ${entry.split_tag}${entry.note ? " — " + entry.note : ""}` : `${iso}: Not logged`;
                  return `<div class="heatmap-cell ${cellColor(iso)}" title="${esc(tip)}"></div>`;
                }).join("")}
              </div>
            `).join("")}
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-4 mt-3 text-[11px] text-slate-400">
          <span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-emerald-500"></span>Worked Out</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-sky-500/55"></span>Rest Day</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-rose-500/80"></span>Missed</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-slate-800"></span>Unlogged</span>
        </div>
      </div>

      <!-- Recent Logs -->
      <div class="bg-panel border border-borderline rounded-2xl p-5">
        <h3 class="text-sm font-bold text-white mb-3">Recent Workout Logs</h3>
        ${data.logs.length === 0 ? `<div class="text-sm text-slate-500 py-6 text-center">No workouts logged yet.</div>` : `
          <div class="space-y-2 max-h-80 overflow-y-auto pr-1">
            ${data.logs.slice(0, 25).map((l) => {
              const badge = l.split_tag === "Missed"
                ? "bg-rose-500/20 text-rose-300 border-rose-500/30"
                : l.split_tag === "Rest Day"
                ? "bg-sky-500/20 text-sky-300 border-sky-500/30"
                : "bg-emerald-500/20 text-emerald-300 border-emerald-500/30";
              return `
                <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-card border border-borderline">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="text-xs font-semibold text-slate-300">${formatPrettyDate(l.log_date)}</span>
                      <span class="text-[11px] font-bold px-2 py-0.5 rounded-full border ${badge}">${esc(l.split_tag)}</span>
                    </div>
                    ${l.note ? `<div class="text-xs text-slate-400 mt-1 truncate">${esc(l.note)}</div>` : ""}
                  </div>
                  <button onclick="deleteWorkout(${l.id})" class="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-white/5 shrink-0">
                    <i data-lucide="trash-2" class="w-4 h-4"></i>
                  </button>
                </div>`;
            }).join("")}
          </div>
        `}
      </div>
    </div>
  `;
}

async function submitWorkout(e) {
  e.preventDefault();
  try {
    await api("/api/workouts", {
      method: "POST",
      body: {
        log_date: document.getElementById("wk-date").value,
        split_tag: document.getElementById("wk-split").value,
        note: document.getElementById("wk-note").value.trim() || null,
      },
    });
    toast("Workout logged.");
    await refreshHeader();
    navigate("gym");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function deleteWorkout(id) {
  try {
    await api(`/api/workouts/${id}`, { method: "DELETE" });
    toast("Workout entry removed.", "info");
    await refreshHeader();
    navigate("gym");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// 5. WEIGHT & BODY TRACKER
// ---------------------------------------------------------------------------
async function renderWeightView(el) {
  const today = localDateStr();
  const data = await api(`/api/weights?date=${today}`);
  const distText = data.distance_to_goal === null
    ? "—"
    : `${data.distance_to_goal > 0 ? "+" : ""}${data.distance_to_goal.toFixed(1)} kg`;
  const deltaText = data.weekly_delta === null
    ? "—"
    : `${data.weekly_delta > 0 ? "+" : ""}${data.weekly_delta.toFixed(2)} kg`;

  el.innerHTML = `
    <div class="space-y-5">
      <!-- Summary Cards -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Current Weight</div>
          <div class="text-2xl font-extrabold text-white mt-1">${data.current_weight !== null ? data.current_weight.toFixed(1) : "—"}<span class="text-xs text-slate-500 ml-1">kg</span></div>
          <div class="text-[11px] text-slate-500 mt-1">Start: ${data.starting_weight.toFixed(1)} kg</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">BMI (${data.height_cm.toFixed(0)} cm)</div>
          <div class="text-2xl font-extrabold text-sky-400 mt-1">${data.bmi !== null ? data.bmi.toFixed(1) : "—"}</div>
          <div class="text-[11px] text-slate-500 mt-1">${data.bmi_category || "Log weight to compute"}</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Distance to Goal</div>
          <div class="text-2xl font-extrabold ${data.distance_to_goal !== null && Math.abs(data.distance_to_goal) <= 0.5 ? "text-emerald-400" : "text-white"} mt-1">${distText}</div>
          <div class="text-[11px] text-slate-500 mt-1">Target: ${data.target_weight.toFixed(1)} kg</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Weekly Delta</div>
          <div class="text-2xl font-extrabold text-white mt-1">${deltaText}</div>
          <div class="text-[11px] text-slate-500 mt-1">vs 7 days ago</div>
        </div>
      </div>

      <!-- Log Weight Form -->
      <form onsubmit="submitWeight(event)" class="bg-panel border border-borderline rounded-2xl p-5 grid sm:grid-cols-4 gap-3 items-end">
        <div>
          <label class="block text-xs text-slate-400 mb-1">Date</label>
          <input id="wt-date" type="date" value="${today}" required class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500" />
        </div>
        <div>
          <label class="block text-xs text-slate-400 mb-1">Weight (kg)</label>
          <input id="wt-val" type="number" step="0.1" min="25" max="350" required placeholder="72.4" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500" />
        </div>
        <div>
          <label class="block text-xs text-slate-400 mb-1">Note (optional)</label>
          <input id="wt-note" type="text" placeholder="Morning fasted" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-sky-500" />
        </div>
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-sm font-bold transition">Log Weight</button>
      </form>

      <!-- Chart -->
      <div class="bg-panel border border-borderline rounded-2xl p-5">
        <div class="flex items-center justify-between mb-4">
          <h2 class="text-sm font-bold text-white">Weight Trend & 7-Day Moving Average</h2>
          <span class="text-xs text-emerald-400 font-semibold">Goal: ${data.target_weight.toFixed(1)} kg</span>
        </div>
        ${data.logs.length === 0 ? `
          <div class="text-sm text-slate-500 py-14 text-center border border-dashed border-borderline rounded-xl">
            Log your first weight entry above to render the trend chart.
          </div>
        ` : `<div class="h-72 relative"><canvas id="weight-chart"></canvas></div>`}
      </div>

      <!-- History Table -->
      <div class="bg-panel border border-borderline rounded-2xl p-5">
        <h3 class="text-sm font-bold text-white mb-3">Entries</h3>
        ${data.logs.length === 0 ? `<div class="text-sm text-slate-500 py-4 text-center">No entries yet.</div>` : `
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-left">
              <thead class="text-xs uppercase text-slate-400 border-b border-borderline">
                <tr>
                  <th class="py-2 pr-4">Date</th>
                  <th class="py-2 pr-4">Weight</th>
                  <th class="py-2 pr-4">7-Day Avg</th>
                  <th class="py-2 pr-4">Note</th>
                  <th class="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-borderline/60">
                ${[...data.logs].reverse().map((r) => `
                  <tr>
                    <td class="py-2.5 pr-4 text-slate-300">${formatPrettyDate(r.log_date)}</td>
                    <td class="py-2.5 pr-4 font-bold text-white">${r.weight_kg.toFixed(1)} kg</td>
                    <td class="py-2.5 pr-4 text-amber-300">${r.moving_avg_7d !== null ? r.moving_avg_7d.toFixed(2) + " kg" : "—"}</td>
                    <td class="py-2.5 pr-4 text-slate-400">${esc(r.note || "—")}</td>
                    <td class="py-2.5 text-right">
                      <button onclick="deleteWeight(${r.id})" class="p-1 rounded-lg text-slate-500 hover:text-rose-400"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
                    </td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>
        `}
      </div>
    </div>
  `;

  if (data.logs.length > 0 && window.Chart) {
    const ctx = document.getElementById("weight-chart").getContext("2d");
    const labels = data.logs.map((r) => formatShortDate(r.log_date));
    const dailyVals = data.logs.map((r) => r.weight_kg);
    const avgVals = data.logs.map((r) => r.moving_avg_7d);
    const goalVals = data.logs.map(() => data.target_weight);

    state.charts.weight = new Chart(ctx, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Daily Weight (kg)",
            data: dailyVals,
            borderColor: "#38bdf8",
            backgroundColor: "rgba(56, 189, 248, 0.12)",
            borderWidth: 2,
            pointRadius: 4,
            pointBackgroundColor: "#38bdf8",
            tension: 0.25,
            fill: true,
          },
          {
            label: "7-Day Moving Avg",
            data: avgVals,
            borderColor: "#f59e0b",
            borderWidth: 2.5,
            pointRadius: 0,
            tension: 0.35,
          },
          {
            label: `Target (${data.target_weight.toFixed(1)} kg)`,
            data: goalVals,
            borderColor: "#10b981",
            borderWidth: 1.8,
            borderDash: [6, 6],
            pointRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { labels: { color: "#cbd5e1", boxWidth: 12, font: { size: 12 } } },
        },
        scales: {
          x: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(148,163,184,0.08)" } },
          y: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(148,163,184,0.08)" } },
        },
      },
    });
  }
}

async function submitWeight(e) {
  e.preventDefault();
  try {
    await api("/api/weights", {
      method: "POST",
      body: {
        log_date: document.getElementById("wt-date").value,
        weight_kg: parseFloat(document.getElementById("wt-val").value),
        note: document.getElementById("wt-note").value.trim() || null,
      },
    });
    toast("Weight saved.");
    await refreshHeader();
    navigate("weight");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function deleteWeight(id) {
  try {
    await api(`/api/weights/${id}`, { method: "DELETE" });
    toast("Weight entry deleted.", "info");
    await refreshHeader();
    navigate("weight");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// 6. ANTI-BAD-HABIT, TIME-LEAK & PENALTY SCORING
// ---------------------------------------------------------------------------
async function renderBadHabitsView(el) {
  const today = localDateStr();
  const [badHabits, logRes] = await Promise.all([
    api("/api/bad-habits"),
    api(`/api/bad-habit-logs?days=30&end_date=${today}`),
  ]);
  state.badHabits = badHabits;
  const wa = logRes.weekly_analytics;

  el.innerHTML = `
    <div class="space-y-5">
      <!-- Weekly Analytics Cards -->
      <div class="grid sm:grid-cols-3 gap-3.5">
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Weekly Time-Lost Total</div>
          <div class="text-2xl sm:text-3xl font-extrabold text-rose-400 mt-1">${wa.total_hours_wasted.toFixed(2)}<span class="text-xs text-slate-500 ml-1">hrs</span></div>
          <div class="text-[11px] text-slate-500 mt-1">${wa.total_minutes_wasted} min · -${wa.total_points_lost} pts (7d)</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Most Frequent Bad Habit (7d)</div>
          <div class="text-base font-bold text-white mt-1.5 leading-snug">${wa.most_frequent_bad_habit ? esc(wa.most_frequent_bad_habit.name) : "Clean week!"}</div>
          <div class="text-[11px] text-amber-300 mt-1">${wa.most_frequent_bad_habit ? `${wa.most_frequent_bad_habit.count}x · -${wa.most_frequent_bad_habit.points_lost} pts` : "Zero penalties logged"}</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Biggest Time Leak (7d)</div>
          <div class="text-base font-bold text-white mt-1.5 leading-snug">${wa.biggest_time_leak ? esc(wa.biggest_time_leak.name) : "No leaks logged"}</div>
          <div class="text-[11px] text-rose-300 mt-1">${wa.biggest_time_leak ? `${wa.biggest_time_leak.minutes_wasted} min (${wa.biggest_time_leak.hours_wasted} hrs)` : "Keep it up"}</div>
        </div>
      </div>

      <!-- Log Penalty Form -->
      <form onsubmit="submitBadHabitLog(event)" class="bg-panel border border-borderline rounded-2xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-bold uppercase tracking-wide text-rose-300 flex items-center gap-2">
            <i data-lucide="shield-alert" class="w-4 h-4"></i>
            Log Bad Habit / Time Leak
          </h2>
          <button type="button" onclick="navigate('settings')" class="text-xs text-slate-400 hover:text-white">Customize penalties →</button>
        </div>
        <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label class="block text-xs text-slate-400 mb-1">Bad Habit</label>
            <select id="bh-select" required class="w-full bg-card border border-borderline rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-rose-500">
              ${badHabits.map((b) => `<option value="${b.id}">${esc(b.name)} (-${b.penalty_points})</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Date</label>
            <input id="bh-date" type="date" value="${today}" required class="w-full bg-card border border-borderline rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-rose-500" />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Minutes Wasted (optional)</label>
            <input id="bh-mins" type="number" min="0" max="1440" value="0" class="w-full bg-card border border-borderline rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-rose-500" />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Trigger / Reason</label>
            <input id="bh-note" type="text" placeholder="YouTube rabbit hole, Reels..." class="w-full bg-card border border-borderline rounded-xl px-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-rose-500" />
          </div>
        </div>
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-sm font-bold transition">
          Apply Penalty & Log
        </button>
      </form>

      <!-- Weekly Breakdown + Recent Log History -->
      <div class="grid lg:grid-cols-5 gap-5">
        <div class="lg:col-span-2 bg-panel border border-borderline rounded-2xl p-5">
          <h3 class="text-sm font-bold text-white mb-3">7-Day Breakdown</h3>
          ${wa.breakdown.length === 0 ? `<div class="text-sm text-slate-500 py-6 text-center">No slips in the last 7 days.</div>` : `
            <div class="space-y-3">
              ${wa.breakdown.map((b) => `
                <div class="p-3 rounded-xl bg-card border border-borderline">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-sm font-semibold text-white">${esc(b.name)}</span>
                    <span class="text-xs font-bold text-rose-400">-${b.points_lost} pts</span>
                  </div>
                  <div class="text-[11px] text-slate-400 mt-1">${b.count} incident${b.count > 1 ? "s" : ""}${b.minutes_wasted > 0 ? ` · ${b.minutes_wasted} min wasted` : ""}</div>
                </div>
              `).join("")}
            </div>
          `}
        </div>

        <div class="lg:col-span-3 bg-panel border border-borderline rounded-2xl p-5">
          <h3 class="text-sm font-bold text-white mb-3">Recent Incidents (30d)</h3>
          ${logRes.logs.length === 0 ? `<div class="text-sm text-slate-500 py-6 text-center">No penalty logs recorded yet.</div>` : `
            <div class="space-y-2 max-h-96 overflow-y-auto pr-1">
              ${logRes.logs.map((l) => `
                <div class="flex items-start justify-between gap-3 p-3 rounded-xl bg-card border border-borderline">
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-sm font-semibold text-white">${esc(l.habit_name_snapshot)}</span>
                      <span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">-${l.penalty_points} pts</span>
                      ${l.minutes_wasted > 0 ? `<span class="text-[11px] text-amber-300">${l.minutes_wasted}m</span>` : ""}
                    </div>
                    <div class="text-xs text-slate-400 mt-1">${formatPrettyDate(l.log_date)}${l.trigger_note ? ` — ${esc(l.trigger_note)}` : ""}</div>
                  </div>
                  <button onclick="deleteBadHabitLog(${l.id})" title="Undo / delete" class="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 shrink-0">
                    <i data-lucide="trash-2" class="w-4 h-4"></i>
                  </button>
                </div>
              `).join("")}
            </div>
          `}
        </div>
      </div>
    </div>
  `;
}

async function submitBadHabitLog(e) {
  e.preventDefault();
  try {
    await api("/api/bad-habit-logs", {
      method: "POST",
      body: {
        bad_habit_id: parseInt(document.getElementById("bh-select").value, 10),
        log_date: document.getElementById("bh-date").value,
        minutes_wasted: parseInt(document.getElementById("bh-mins").value || "0", 10),
        trigger_note: document.getElementById("bh-note").value.trim() || null,
      },
    });
    toast("Penalty applied to Daily Score.", "warning");
    await refreshHeader();
    navigate("bad-habits");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function deleteBadHabitLog(id) {
  try {
    await api(`/api/bad-habit-logs/${id}`, { method: "DELETE" });
    toast("Incident removed and score restored.", "info");
    await refreshHeader();
    navigate("bad-habits");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// 7. SMART WEIGHTED ATTENDANCE CALCULATOR
// ---------------------------------------------------------------------------
async function renderAttendanceView(el) {
  const [subjects, badHabits] = await Promise.all([
    api("/api/subjects"),
    api("/api/bad-habits"),
  ]);
  state.subjects = subjects;
  state.badHabits = badHabits;
  const absenceRule = badHabits.find((b) => b.name === "Unnecessary Class Absence");
  const absencePts = absenceRule ? absenceRule.penalty_points : 10;
  const defaultTarget = state.settings ? state.settings.default_attendance_target : 75;
  const today = localDateStr();

  el.innerHTML = `
    <div class="space-y-5">
      <!-- Add Subject Form -->
      <form onsubmit="submitNewSubject(event)" class="bg-panel border border-borderline rounded-2xl p-5 flex flex-col lg:flex-row gap-3 items-stretch lg:items-end">
        <div class="flex-1">
          <label class="block text-xs text-slate-400 mb-1">Subject Name</label>
          <input id="sub-name" type="text" required placeholder="e.g., Operating Systems" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500" />
        </div>
        <div class="w-full lg:w-32">
          <label class="block text-xs text-slate-400 mb-1">Code (opt)</label>
          <input id="sub-code" type="text" placeholder="CS301" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500" />
        </div>
        <div class="w-full lg:w-32">
          <label class="block text-xs text-slate-400 mb-1">Target %</label>
          <input id="sub-target" type="number" step="0.5" min="1" max="100" value="${defaultTarget}" required class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500" />
        </div>
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-bold transition shrink-0">+ Add Subject</button>
      </form>

      ${subjects.length === 0 ? `
        <div class="bg-panel border border-dashed border-borderline rounded-2xl p-10 text-center text-slate-400 text-sm">
          No subjects yet. Add your first subject above to unlock weighted attendance tracking & exact bunk/recovery math.
        </div>
      ` : `
        <div class="grid md:grid-cols-2 gap-4">
          ${subjects.map((s) => {
            const isBelow = s.status === "below";
            const isNoClasses = s.status === "no_classes";
            const barColor = isNoClasses ? "bg-slate-600" : isBelow ? "bg-rose-500" : "bg-emerald-500";
            const pctColor = isNoClasses ? "text-slate-400" : isBelow ? "text-rose-400" : "text-emerald-400";
            const barWidth = Math.max(0, Math.min(100, s.percentage));
            const logsExpanded = !!state.expandedSubjectLogs[s.id];

            let mathText = "No weighted classes logged yet.";
            if (s.status === "safe") {
              mathText = `Safe to miss: <strong class="text-emerald-300">${s.safe_to_miss} more class${s.safe_to_miss === 1 ? "" : "es"}</strong>`;
            } else if (s.status === "below") {
              mathText = s.must_attend_next === null
                ? `<strong class="text-rose-300">Cannot reach 100% after missing a class</strong>`
                : `Must attend next: <strong class="text-rose-300">${s.must_attend_next} consecutive class${s.must_attend_next === 1 ? "" : "es"}</strong> to hit ${s.target_pct}%`;
            }

            return `
              <div class="bg-panel border ${isBelow ? "border-rose-500/40" : "border-borderline"} rounded-2xl p-5 flex flex-col gap-4">
                <!-- Header -->
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="flex items-center gap-2">
                      <h3 class="text-base font-bold text-white">${esc(s.name)}</h3>
                      ${s.code ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-card border border-borderline text-slate-400">${esc(s.code)}</span>` : ""}
                    </div>
                    <div class="text-xs text-slate-400 mt-0.5">${s.attended_weighted} / ${s.total_weighted} weighted classes · Target ${s.target_pct}%</div>
                  </div>
                  <div class="flex items-center gap-1">
                    <div class="text-xl font-extrabold ${pctColor} mr-1">${isNoClasses ? "—" : `${s.percentage.toFixed(1)}%`}</div>
                    <button onclick="openEditSubjectModal(${s.id})" class="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5">
                      <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                    </button>
                    <button onclick="deleteSubject(${s.id})" class="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-white/5">
                      <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                    </button>
                  </div>
                </div>

                <!-- Progress Bar -->
                <div>
                  <div class="relative w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                    <div class="h-full ${barColor} rounded-full transition-all duration-300" style="width:${isNoClasses ? 0 : barWidth}%"></div>
                    <div class="absolute top-0 bottom-0 w-0.5 bg-white/70" style="left:${s.target_pct}%" title="Target ${s.target_pct}%"></div>
                  </div>
                  <div class="mt-2 text-xs ${isBelow ? "text-rose-200 bg-rose-500/10 border-rose-500/30" : "text-slate-300 bg-card border-borderline"} border rounded-xl px-3 py-2">
                    ${mathText}
                  </div>
                </div>

                <!-- Quick Log Controls -->
                <div class="bg-card border border-borderline rounded-xl p-3 space-y-2.5">
                  <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <div>
                      <label class="block text-[10px] uppercase text-slate-400 mb-1">Date</label>
                      <input id="att-date-${s.id}" type="date" value="${today}" class="w-full bg-panel border border-borderline rounded-lg px-2 py-1.5 text-xs text-white outline-none" />
                    </div>
                    <div>
                      <label class="block text-[10px] uppercase text-slate-400 mb-1">Weight (x)</label>
                      <div class="flex gap-1">
                        <input id="att-weight-${s.id}" type="number" min="1" max="20" value="1" class="w-full bg-panel border border-borderline rounded-lg px-2 py-1.5 text-xs text-white outline-none" />
                        <button type="button" onclick="document.getElementById('att-weight-${s.id}').value=2" class="px-2 rounded-lg bg-panel border border-borderline hover:border-sky-400 text-[11px] font-bold text-sky-300" title="Double period">x2</button>
                      </div>
                    </div>
                    <div class="col-span-2 sm:col-span-1">
                      <label class="block text-[10px] uppercase text-slate-400 mb-1">Note (opt)</label>
                      <input id="att-note-${s.id}" type="text" placeholder="Lab / double" class="w-full bg-panel border border-borderline rounded-lg px-2 py-1.5 text-xs text-white placeholder-slate-500 outline-none" />
                    </div>
                  </div>
                  <label class="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
                    <input id="att-penalty-${s.id}" type="checkbox" class="accent-rose-500 w-3.5 h-3.5" />
                    If Absent, apply bad-habit penalty (-${absencePts}) to Daily Score
                  </label>
                  <div class="grid grid-cols-2 gap-2">
                    <button onclick="logAttendance(${s.id}, 'Present')" class="py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-bold transition">
                      + Present
                    </button>
                    <button onclick="logAttendance(${s.id}, 'Absent')" class="py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold transition">
                      − Absent
                    </button>
                  </div>
                </div>

                <!-- Recent Logs Toggle -->
                <div>
                  <button onclick="state.expandedSubjectLogs[${s.id}] = !state.expandedSubjectLogs[${s.id}]; navigate('attendance')"
                    class="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-1.5">
                    <i data-lucide="${logsExpanded ? "chevron-up" : "chevron-down"}" class="w-3.5 h-3.5"></i>
                    Recent Logs (${s.recent_logs.length})
                  </button>
                  ${logsExpanded ? `
                    <div class="mt-2 space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      ${s.recent_logs.length === 0 ? `<div class="text-xs text-slate-500 py-2">No logs yet.</div>` : s.recent_logs.map((l) => `
                        <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-card border border-borderline text-xs">
                          <div class="flex items-center gap-2 min-w-0">
                            <span class="font-bold ${l.status === "Present" ? "text-emerald-400" : "text-rose-400"}">${l.status}</span>
                            <span class="text-slate-300 font-semibold">x${l.weight}</span>
                            <span class="text-slate-400">${formatShortDate(l.log_date)}</span>
                            ${l.applied_penalty ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">Penalty</span>` : ""}
                            ${l.note ? `<span class="text-slate-500 truncate">${esc(l.note)}</span>` : ""}
                          </div>
                          <button onclick="undoAttendanceLog(${l.id})" title="Undo entry" class="text-slate-500 hover:text-rose-400 shrink-0">Undo</button>
                        </div>
                      `).join("")}
                    </div>
                  ` : ""}
                </div>
              </div>`;
          }).join("")}
        </div>
      `}
    </div>
  `;
}

async function submitNewSubject(e) {
  e.preventDefault();
  try {
    await api("/api/subjects", {
      method: "POST",
      body: {
        name: document.getElementById("sub-name").value.trim(),
        code: document.getElementById("sub-code").value.trim() || null,
        target_pct: parseFloat(document.getElementById("sub-target").value),
      },
    });
    toast("Subject added.");
    navigate("attendance");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function logAttendance(subjectId, status) {
  const logDate = document.getElementById(`att-date-${subjectId}`).value;
  const weight = parseInt(document.getElementById(`att-weight-${subjectId}`).value || "1", 10);
  const note = document.getElementById(`att-note-${subjectId}`).value.trim() || null;
  const applyPenalty = status === "Absent" && document.getElementById(`att-penalty-${subjectId}`).checked;

  if (!weight || weight < 1) {
    toast("Weight must be at least 1.", "error");
    return;
  }
  try {
    await api("/api/attendance-logs", {
      method: "POST",
      body: { subject_id: subjectId, log_date: logDate, status, weight, note, apply_penalty: applyPenalty },
    });
    toast(
      applyPenalty
        ? `Logged Absent (x${weight}) + penalty deducted from Daily Score.`
        : `Logged ${status} (x${weight}).`,
      status === "Absent" ? "warning" : "success"
    );
    await refreshHeader();
    navigate("attendance");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function undoAttendanceLog(logId) {
  try {
    await api(`/api/attendance-logs/${logId}`, { method: "DELETE" });
    toast("Attendance log undone.", "info");
    await refreshHeader();
    navigate("attendance");
  } catch (err) {
    toast(err.message, "error");
  }
}

function openEditSubjectModal(id) {
  const sub = state.subjects.find((s) => s.id === id);
  if (!sub) return;
  openModal("Edit Subject", `
    <form onsubmit="saveSubjectEdit(event, ${id})" class="space-y-4">
      <div>
        <label class="block text-xs font-semibold text-slate-300 mb-1.5">Subject Name</label>
        <input id="edit-sub-name" type="text" required value="${esc(sub.name)}" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500" />
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-300 mb-1.5">Code (opt)</label>
          <input id="edit-sub-code" type="text" value="${esc(sub.code || "")}" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-300 mb-1.5">Target %</label>
          <input id="edit-sub-target" type="number" step="0.5" min="1" max="100" required value="${sub.target_pct}" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500" />
        </div>
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-card border border-borderline text-sm text-slate-300">Cancel</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-bold">Save</button>
      </div>
    </form>
  `);
}

async function saveSubjectEdit(e, id) {
  e.preventDefault();
  try {
    await api(`/api/subjects/${id}`, {
      method: "PUT",
      body: {
        name: document.getElementById("edit-sub-name").value.trim(),
        code: document.getElementById("edit-sub-code").value.trim() || null,
        target_pct: parseFloat(document.getElementById("edit-sub-target").value),
      },
    });
    closeModal();
    toast("Subject updated.");
    navigate("attendance");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function deleteSubject(id) {
  const sub = state.subjects.find((s) => s.id === id);
  const label = sub ? sub.name : "this subject";
  if (!confirm(`Delete subject "${label}" and all its attendance logs?`)) return;
  try {
    await api(`/api/subjects/${id}`, { method: "DELETE" });
    toast("Subject deleted.", "info");
    await refreshHeader();
    navigate("attendance");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// 8. EVENING SHUTDOWN MODE (Quick 2-Minute Daily Log)
// ---------------------------------------------------------------------------
async function renderShutdownView(el) {
  const today = localDateStr();
  const [snap, badHabits] = await Promise.all([
    api(`/api/shutdown?date=${today}`),
    api("/api/bad-habits"),
  ]);
  state.badHabits = badHabits;
  state.shutdownBadDraft = [];

  const sleepBed = snap.sleep ? snap.sleep.bedtime : "23:30";
  const sleepWake = snap.sleep ? snap.sleep.wake_time : "07:00";
  const sleepEnergy = snap.sleep ? snap.sleep.energy_rating : 4;
  const estHours = calcSleepHoursClient(sleepBed, sleepWake);
  const top3Titles = [0, 1, 2].map((i) => (snap.tomorrow_top3[i] ? snap.tomorrow_top3[i].title : ""));

  el.innerHTML = `
    <form onsubmit="submitShutdown(event, '${today}')" class="max-w-3xl mx-auto space-y-5">
      <div class="bg-gradient-to-br from-violet-950/60 to-panel border border-violet-500/30 rounded-2xl p-5 flex items-center gap-4">
        <div class="w-12 h-12 rounded-2xl bg-violet-500/20 border border-violet-500/30 flex items-center justify-center shrink-0">
          <i data-lucide="moon" class="w-6 h-6 text-violet-300"></i>
        </div>
        <div>
          <h2 class="text-lg font-bold text-white">Evening Shutdown — ${formatPrettyDate(today)}</h2>
          <p class="text-xs text-violet-200/75">Close out today cleanly in under 2 minutes and lock in tomorrow's wins.</p>
        </div>
      </div>

      <!-- Weight & Gym -->
      <div class="grid sm:grid-cols-2 gap-4">
        <div class="bg-panel border border-borderline rounded-2xl p-4 space-y-3">
          <div class="text-xs font-bold uppercase tracking-wide text-sky-300 flex items-center gap-1.5"><i data-lucide="scale" class="w-3.5 h-3.5"></i> Today's Weight (kg)</div>
          <input id="sd-weight" type="number" step="0.1" min="25" max="350" value="${snap.weight ? snap.weight.weight_kg : ""}" placeholder="e.g., 72.4"
            class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-violet-400" />
          <input id="sd-weight-note" type="text" value="${snap.weight && snap.weight.note ? esc(snap.weight.note) : ""}" placeholder="Optional note"
            class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 outline-none" />
        </div>

        <div class="bg-panel border border-borderline rounded-2xl p-4 space-y-3">
          <div class="text-xs font-bold uppercase tracking-wide text-emerald-300 flex items-center gap-1.5"><i data-lucide="dumbbell" class="w-3.5 h-3.5"></i> Gym / Split</div>
          <select id="sd-split" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-violet-400">
            <option value="">— Skip / Unchanged —</option>
            ${WORKOUT_SPLITS.map((s) => `<option value="${s}" ${snap.workout && snap.workout.split_tag === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
          <input id="sd-wk-note" type="text" value="${snap.workout && snap.workout.note ? esc(snap.workout.note) : ""}" placeholder="PRs, exercises, duration"
            class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 outline-none" />
        </div>
      </div>

      <!-- Sleep Log -->
      <div class="bg-panel border border-borderline rounded-2xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <div class="text-xs font-bold uppercase tracking-wide text-violet-300 flex items-center gap-1.5"><i data-lucide="bed-double" class="w-3.5 h-3.5"></i> Sleep Log</div>
          <div id="sd-sleep-preview" class="text-xs font-bold text-violet-300 bg-violet-500/15 border border-violet-500/30 px-2.5 py-1 rounded-full">${estHours !== null ? `${estHours} hrs` : "—"}</div>
        </div>
        <div class="grid grid-cols-3 gap-3">
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Bedtime</label>
            <input id="sd-bed" type="time" value="${sleepBed}" oninput="updateSleepPreview()" class="w-full bg-card border border-borderline rounded-xl px-3 py-2 text-sm text-white outline-none" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Wake Time</label>
            <input id="sd-wake" type="time" value="${sleepWake}" oninput="updateSleepPreview()" class="w-full bg-card border border-borderline rounded-xl px-3 py-2 text-sm text-white outline-none" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Energy (1–5)</label>
            <select id="sd-energy" class="w-full bg-card border border-borderline rounded-xl px-3 py-2 text-sm text-white outline-none">
              ${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${sleepEnergy === n ? "selected" : ""}>${n} / 5</option>`).join("")}
            </select>
          </div>
        </div>
      </div>

      <!-- Bad Habits / Time Leaks -->
      <div class="bg-panel border border-borderline rounded-2xl p-5 space-y-3">
        <div class="text-xs font-bold uppercase tracking-wide text-rose-300 flex items-center gap-1.5"><i data-lucide="shield-alert" class="w-3.5 h-3.5"></i> Bad Habits / Wasted Minutes</div>
        ${snap.bad_habit_logs.length > 0 ? `
          <div class="text-[11px] text-slate-400">Already logged today: ${snap.bad_habit_logs.map((b) => `<span class="text-rose-300 font-semibold">${esc(b.habit_name_snapshot)} (-${b.penalty_points})</span>`).join(", ")}</div>
        ` : ""}
        <div class="grid sm:grid-cols-4 gap-2">
          <select id="sd-bh-select" class="sm:col-span-2 bg-card border border-borderline rounded-xl px-3 py-2 text-xs text-white outline-none">
            ${badHabits.map((b) => `<option value="${b.id}">${esc(b.name)} (-${b.penalty_points})</option>`).join("")}
          </select>
          <input id="sd-bh-mins" type="number" min="0" value="0" placeholder="Minutes" class="bg-card border border-borderline rounded-xl px-3 py-2 text-xs text-white outline-none" />
          <button type="button" onclick="queueShutdownBadHabit()" class="px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-bold text-rose-200 transition">+ Queue</button>
        </div>
        <div id="sd-bh-draft" class="space-y-1.5"></div>
      </div>

      <!-- One-line Reflection -->
      <div class="bg-panel border border-borderline rounded-2xl p-5 space-y-2.5">
        <div class="text-xs font-bold uppercase tracking-wide text-amber-300 flex items-center gap-1.5"><i data-lucide="pen-line" class="w-3.5 h-3.5"></i> Daily Reflection</div>
        <textarea id="sd-reflection" rows="3" placeholder="What went right today / what won't I repeat tomorrow?"
          class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-violet-400">${esc(snap.reflection)}</textarea>
      </div>

      <!-- Tomorrow's Top 3 -->
      <div class="bg-panel border border-borderline rounded-2xl p-5 space-y-3">
        <div class="text-xs font-bold uppercase tracking-wide text-emerald-300 flex items-center gap-1.5"><i data-lucide="target" class="w-3.5 h-3.5"></i> Tomorrow's Top 3 Non-Negotiables (${formatShortDate(snap.tomorrow_date)})</div>
        ${[0, 1, 2].map((i) => `
          <input id="sd-top3-${i}" type="text" value="${esc(top3Titles[i])}" placeholder="Priority #${i + 1} for tomorrow..."
            class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500" />
        `).join("")}
      </div>

      <button type="submit" class="w-full py-3.5 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-extrabold transition shadow-xl shadow-violet-950/50">
        Lock In Evening Shutdown
      </button>
    </form>
  `;
}

function updateSleepPreview() {
  const bed = document.getElementById("sd-bed").value;
  const wake = document.getElementById("sd-wake").value;
  const hrs = calcSleepHoursClient(bed, wake);
  document.getElementById("sd-sleep-preview").textContent = hrs !== null ? `${hrs} hrs` : "—";
}

function queueShutdownBadHabit() {
  const id = parseInt(document.getElementById("sd-bh-select").value, 10);
  const mins = parseInt(document.getElementById("sd-bh-mins").value || "0", 10);
  const habit = state.badHabits.find((b) => b.id === id);
  if (!habit) return;
  state.shutdownBadDraft.push({ bad_habit_id: id, name: habit.name, penalty: habit.penalty_points, minutes_wasted: mins });
  document.getElementById("sd-bh-mins").value = "0";
  renderShutdownBadDraft();
}

function removeShutdownBadDraft(idx) {
  state.shutdownBadDraft.splice(idx, 1);
  renderShutdownBadDraft();
}

function renderShutdownBadDraft() {
  const el = document.getElementById("sd-bh-draft");
  if (!el) return;
  el.innerHTML = state.shutdownBadDraft
    .map((item, idx) => `
      <div class="flex items-center justify-between px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs">
        <span class="text-rose-100 font-medium">${esc(item.name)} <span class="text-rose-300">(-${item.penalty} pts${item.minutes_wasted > 0 ? `, ${item.minutes_wasted}m` : ""})</span></span>
        <button type="button" onclick="removeShutdownBadDraft(${idx})" class="text-rose-300 hover:text-white">Remove</button>
      </div>`)
    .join("");
}

async function submitShutdown(e, logDate) {
  e.preventDefault();
  const weightRaw = document.getElementById("sd-weight").value;
  const split = document.getElementById("sd-split").value;
  const bed = document.getElementById("sd-bed").value;
  const wake = document.getElementById("sd-wake").value;
  const energy = parseInt(document.getElementById("sd-energy").value, 10);
  const reflection = document.getElementById("sd-reflection").value.trim();
  const top3 = [0, 1, 2].map((i) => document.getElementById(`sd-top3-${i}`).value.trim()).filter(Boolean);

  const body = {
    log_date: logDate,
    weight_kg: weightRaw ? parseFloat(weightRaw) : null,
    weight_note: document.getElementById("sd-weight-note").value.trim() || null,
    workout_split: split || null,
    workout_note: document.getElementById("sd-wk-note").value.trim() || null,
    sleep: bed && wake ? { bedtime: bed, wake_time: wake, energy_rating: energy } : null,
    bad_habits: state.shutdownBadDraft.map((d) => ({ bad_habit_id: d.bad_habit_id, minutes_wasted: d.minutes_wasted })),
    reflection_text: reflection || null,
    tomorrow_top3: top3,
  };

  try {
    const res = await api("/api/shutdown", { method: "POST", body });
    state.shutdownBadDraft = [];
    toast(`Day closed! Final score: ${res.score.score}/100`);
    await refreshHeader();
    navigate("today");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// 9. WEEKLY REPORT CARD (SUNDAY REVIEW)
// ---------------------------------------------------------------------------
async function renderWeeklyView(el) {
  const today = localDateStr();
  const r = await api(`/api/weekly-report?end_date=${today}`);
  const lowest = r.lowest_attendance_subject;
  const weightDeltaStr = r.weight_change_kg === null
    ? "—"
    : `${r.weight_change_kg > 0 ? "+" : ""}${r.weight_change_kg.toFixed(2)} kg`;
  const scoreColor = scoreColorHex(r.average_daily_score);

  el.innerHTML = `
    <div class="space-y-5">
      <div class="bg-panel border border-borderline rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-xs font-bold uppercase tracking-wider text-sky-400">Sunday Review · 7-Day Report Card</div>
          <h2 class="text-xl font-extrabold text-white mt-0.5">${formatShortDate(r.start_date)} — ${formatShortDate(r.end_date)}</h2>
        </div>
        <div class="text-right">
          <div class="text-xs text-slate-400">Average Daily Score</div>
          <div class="text-3xl font-extrabold" style="color:${scoreColor}">${r.average_daily_score}<span class="text-sm text-slate-500">/100</span></div>
        </div>
      </div>

      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Gym Days (7d)</div>
          <div class="text-2xl font-extrabold text-emerald-400 mt-1">${r.total_gym_days}</div>
          <div class="text-[11px] text-slate-500 mt-1">Streak: ${r.current_streak}d · Missed: ${r.missed_gym_days}</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Weight Change</div>
          <div class="text-2xl font-extrabold text-white mt-1">${weightDeltaStr}</div>
          <div class="text-[11px] text-slate-500 mt-1">${r.weight_basis === "vs_previous_week" ? "vs previous week" : r.weight_basis === "within_current_week" ? "within this week" : "Need more logs"}</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Hours Wasted</div>
          <div class="text-2xl font-extrabold ${r.total_hours_wasted > 5 ? "text-rose-400" : "text-amber-300"} mt-1">${r.total_hours_wasted.toFixed(2)}h</div>
          <div class="text-[11px] text-slate-500 mt-1">-${r.total_points_lost} penalty pts</div>
        </div>
        <div class="bg-panel border border-borderline rounded-2xl p-4">
          <div class="text-xs text-slate-400">Avg Sleep</div>
          <div class="text-2xl font-extrabold text-violet-300 mt-1">${r.average_sleep_hours !== null ? `${r.average_sleep_hours}h` : "—"}</div>
          <div class="text-[11px] text-slate-500 mt-1">${r.sleep_nights_logged} nights${r.average_energy ? ` · Energy ${r.average_energy}/5` : ""}</div>
        </div>
      </div>

      <div class="grid lg:grid-cols-3 gap-4">
        <div class="bg-panel border ${lowest && lowest.below_target ? "border-rose-500/40" : "border-borderline"} rounded-2xl p-5">
          <div class="text-xs font-bold uppercase text-slate-400 mb-2">Lowest Attendance Subject</div>
          ${lowest ? `
            <div class="text-lg font-bold text-white">${esc(lowest.name)}</div>
            <div class="flex items-center gap-2 mt-1.5">
              <span class="text-2xl font-extrabold ${lowest.below_target ? "text-rose-400" : lowest.near_target ? "text-amber-300" : "text-emerald-400"}">${lowest.percentage.toFixed(1)}%</span>
              ${lowest.below_target ? `<span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40">Below Target</span>` : lowest.near_target ? `<span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">Near Target</span>` : `<span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">Safe</span>`}
            </div>
            <div class="text-xs text-slate-400 mt-2">
              ${lowest.below_target ? (lowest.must_attend_next ? `Must attend next ${lowest.must_attend_next} classes.` : "Target 100% unreachable.") : `Safe to miss ${lowest.safe_to_miss} more classes.`}
            </div>
          ` : `<div class="text-sm text-slate-500 mt-2">No subjects with logged classes yet.</div>`}
        </div>

        <div class="bg-panel border border-borderline rounded-2xl p-5">
          <div class="text-xs font-bold uppercase text-slate-400 mb-2">#1 Bad Habit of the Week</div>
          ${r.top_bad_habit ? `
            <div class="text-lg font-bold text-white">${esc(r.top_bad_habit.name)}</div>
            <div class="text-sm text-rose-300 font-semibold mt-1">${r.top_bad_habit.count}x · -${r.top_bad_habit.points_lost} pts</div>
            ${r.biggest_time_leak ? `<div class="text-xs text-slate-400 mt-2">Biggest leak: ${esc(r.biggest_time_leak.name)} (${r.biggest_time_leak.minutes_wasted} min)</div>` : ""}
          ` : `<div class="text-sm text-emerald-400 font-semibold mt-2">Zero bad habits logged this week!</div>`}
        </div>

        <div class="bg-panel border border-borderline rounded-2xl p-5">
          <div class="text-xs font-bold uppercase text-slate-400 mb-2">Top 3 Execution</div>
          <div class="text-3xl font-extrabold text-amber-300">${r.top3_completed}<span class="text-base text-slate-500"> / ${r.top3_total}</span></div>
          <div class="text-xs text-slate-400 mt-2">${r.top3_total > 0 ? `${Math.round((r.top3_completed / r.top3_total) * 100)}% completion rate` : "No Top 3 tasks recorded this week."}</div>
        </div>
      </div>

      <!-- Daily Score Trend Chart -->
      <div class="bg-panel border border-borderline rounded-2xl p-5">
        <h3 class="text-sm font-bold text-white mb-4">7-Day Daily Score Trend</h3>
        <div class="h-64 relative"><canvas id="weekly-score-chart"></canvas></div>
      </div>
    </div>
  `;

  if (window.Chart) {
    const ctx = document.getElementById("weekly-score-chart").getContext("2d");
    state.charts.weekly = new Chart(ctx, {
      type: "bar",
      data: {
        labels: r.daily_scores.map((d) => formatShortDate(d.date)),
        datasets: [
          {
            label: "Daily Score",
            data: r.daily_scores.map((d) => d.score),
            backgroundColor: r.daily_scores.map((d) => scoreColorHex(d.score) + "cc"),
            borderRadius: 8,
            maxBarThickness: 48,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: "#94a3b8" }, grid: { display: false } },
          y: { min: 0, suggestedMax: 100, ticks: { color: "#94a3b8" }, grid: { color: "rgba(148,163,184,0.08)" } },
        },
      },
    });
  }
}

// ---------------------------------------------------------------------------
// 10. SETTINGS & DATA OWNERSHIP (JSON / CSV Export)
// ---------------------------------------------------------------------------
async function renderSettingsView(el) {
  const [settings, badHabits] = await Promise.all([
    api("/api/settings"),
    api("/api/bad-habits"),
  ]);
  state.settings = settings;
  state.badHabits = badHabits;

  el.innerHTML = `
    <div class="max-w-4xl space-y-5">
      <!-- Profile & Banner Settings -->
      <form onsubmit="saveSettingsForm(event)" class="bg-panel border border-borderline rounded-2xl p-5 space-y-5">
        <h2 class="text-sm font-bold uppercase tracking-wide text-white flex items-center gap-2">
          <i data-lucide="user-cog" class="w-4 h-4 text-emerald-400"></i>
          Profile, Reminders & Scoring Defaults
        </h2>

        <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label class="block text-xs text-slate-400 mb-1">Height (cm)</label>
            <input id="set-height" type="number" step="0.5" min="100" max="250" value="${settings.height_cm}" required class="w-full bg-card border border-borderline rounded-xl px-3 py-2 text-sm text-white outline-none" />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Starting Weight (kg)</label>
            <input id="set-start-wt" type="number" step="0.1" min="25" max="350" value="${settings.starting_weight_kg}" required class="w-full bg-card border border-borderline rounded-xl px-3 py-2 text-sm text-white outline-none" />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Target Weight (kg)</label>
            <input id="set-target-wt" type="number" step="0.1" min="25" max="350" value="${settings.target_weight_kg}" required class="w-full bg-card border border-borderline rounded-xl px-3 py-2 text-sm text-white outline-none" />
          </div>
          <div>
            <label class="block text-xs text-slate-400 mb-1">Default Attendance %</label>
            <input id="set-att-target" type="number" step="0.5" min="1" max="100" value="${settings.default_attendance_target}" required class="w-full bg-card border border-borderline rounded-xl px-3 py-2 text-sm text-white outline-none" />
          </div>
        </div>

        <div>
          <label class="block text-xs text-slate-400 mb-1">"Always Remember" Banner Reminders (one per line)</label>
          <textarea id="set-reminders" rows="3" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500">${esc(settings.banner_reminders.join("\n"))}</textarea>
        </div>

        <div class="bg-card border border-borderline rounded-xl p-4 space-y-3">
          <label class="flex items-center gap-3 cursor-pointer select-none">
            <input id="set-bonus-enabled" type="checkbox" ${settings.enable_bonus_points ? "checked" : ""} class="accent-emerald-500 w-4 h-4" />
            <div>
              <div class="text-sm font-semibold text-white">Enable Positive Bonus Points</div>
              <div class="text-xs text-slate-400">Award bonus points on Daily Score for gym workouts and completing all Top 3 tasks.</div>
            </div>
          </label>
          <div class="grid grid-cols-2 gap-3 max-w-sm">
            <div>
              <label class="block text-[11px] text-slate-400 mb-1">Gym Bonus (+pts)</label>
              <input id="set-bonus-gym" type="number" min="0" max="50" value="${settings.bonus_gym_points}" class="w-full bg-panel border border-borderline rounded-lg px-3 py-1.5 text-sm text-white outline-none" />
            </div>
            <div>
              <label class="block text-[11px] text-slate-400 mb-1">Top 3 Bonus (+pts)</label>
              <input id="set-bonus-top3" type="number" min="0" max="50" value="${settings.bonus_top3_points}" class="w-full bg-panel border border-borderline rounded-lg px-3 py-1.5 text-sm text-white outline-none" />
            </div>
          </div>
        </div>

        <button type="submit" class="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-bold transition">Save Settings</button>
      </form>

      <!-- Customizable Bad Habit Penalties -->
      <div class="bg-panel border border-borderline rounded-2xl p-5 space-y-4">
        <h2 class="text-sm font-bold uppercase tracking-wide text-rose-300 flex items-center gap-2">
          <i data-lucide="shield-alert" class="w-4 h-4"></i>
          Bad Habit Penalty Rules
        </h2>
        <div class="space-y-2">
          ${badHabits.map((b) => `
            <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-card border border-borderline">
              <div class="flex items-center gap-2">
                <span class="text-sm font-semibold text-white">${esc(b.name)}</span>
                <span class="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300">-${b.penalty_points} pts</span>
              </div>
              <div class="flex items-center gap-1">
                <button onclick="openEditBadHabitModal(${b.id})" class="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                <button onclick="deleteBadHabit(${b.id})" class="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-white/5"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
              </div>
            </div>
          `).join("")}
        </div>
        <form onsubmit="submitNewBadHabit(event)" class="flex flex-col sm:flex-row gap-2 pt-2">
          <input id="new-bh-name" type="text" required placeholder="Add custom bad habit..." class="flex-1 bg-card border border-borderline rounded-xl px-3.5 py-2 text-sm text-white outline-none" />
          <input id="new-bh-pts" type="number" min="1" max="100" value="10" required class="w-28 bg-card border border-borderline rounded-xl px-3 py-2 text-sm text-white outline-none" />
          <button type="submit" class="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-sm font-bold transition">+ Add</button>
        </form>
      </div>

      <!-- Data Ownership & Backup -->
      <div class="bg-panel border border-borderline rounded-2xl p-5 space-y-4">
        <div>
          <h2 class="text-sm font-bold uppercase tracking-wide text-sky-300 flex items-center gap-2">
            <i data-lucide="download" class="w-4 h-4"></i>
            Data Ownership & Backups
          </h2>
          <p class="text-xs text-slate-400 mt-1">Export your entire database anytime — zero lock-in. Backend: <strong class="text-slate-200">${esc(state.dbBackend)}</strong></p>
        </div>
        <div class="flex flex-wrap gap-3">
          <a href="${API_BASE}/api/export/json" download class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-sm font-bold transition">
            <i data-lucide="file-json" class="w-4 h-4"></i>
            Export All Data (JSON)
          </a>
          <a href="${API_BASE}/api/export/csv" download class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-sm font-bold transition">
            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
            Export Logs (CSV)
          </a>
        </div>
      </div>
    </div>
  `;
}

async function saveSettingsForm(e) {
  e.preventDefault();
  const reminders = document.getElementById("set-reminders").value
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

  try {
    state.settings = await api("/api/settings", {
      method: "PUT",
      body: {
        height_cm: parseFloat(document.getElementById("set-height").value),
        starting_weight_kg: parseFloat(document.getElementById("set-start-wt").value),
        target_weight_kg: parseFloat(document.getElementById("set-target-wt").value),
        default_attendance_target: parseFloat(document.getElementById("set-att-target").value),
        banner_reminders: reminders,
        enable_bonus_points: document.getElementById("set-bonus-enabled").checked,
        bonus_gym_points: parseInt(document.getElementById("set-bonus-gym").value || "0", 10),
        bonus_top3_points: parseInt(document.getElementById("set-bonus-top3").value || "0", 10),
      },
    });
    toast("Settings saved.");
    await refreshHeader();
  } catch (err) {
    toast(err.message, "error");
  }
}

async function submitNewBadHabit(e) {
  e.preventDefault();
  try {
    await api("/api/bad-habits", {
      method: "POST",
      body: {
        name: document.getElementById("new-bh-name").value.trim(),
        penalty_points: parseInt(document.getElementById("new-bh-pts").value, 10),
      },
    });
    toast("Bad habit rule added.");
    navigate("settings");
  } catch (err) {
    toast(err.message, "error");
  }
}

function openEditBadHabitModal(id) {
  const bh = state.badHabits.find((b) => b.id === id);
  if (!bh) return;
  openModal("Edit Penalty Rule", `
    <form onsubmit="saveBadHabitEdit(event, ${id})" class="space-y-4">
      <div>
        <label class="block text-xs font-semibold text-slate-300 mb-1.5">Name</label>
        <input id="edit-bh-name" type="text" required value="${esc(bh.name)}" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none" />
      </div>
      <div>
        <label class="block text-xs font-semibold text-slate-300 mb-1.5">Penalty Points (deducted)</label>
        <input id="edit-bh-pts" type="number" min="1" max="100" required value="${bh.penalty_points}" class="w-full bg-card border border-borderline rounded-xl px-3.5 py-2.5 text-sm text-white outline-none" />
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-card border border-borderline text-sm text-slate-300">Cancel</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-sm font-bold">Save</button>
      </div>
    </form>
  `);
}

async function saveBadHabitEdit(e, id) {
  e.preventDefault();
  try {
    await api(`/api/bad-habits/${id}`, {
      method: "PUT",
      body: {
        name: document.getElementById("edit-bh-name").value.trim(),
        penalty_points: parseInt(document.getElementById("edit-bh-pts").value, 10),
      },
    });
    closeModal();
    toast("Penalty rule updated.");
    navigate("settings");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function deleteBadHabit(id) {
  const bh = state.badHabits.find((b) => b.id === id);
  const label = bh ? bh.name : "this rule";
  if (!confirm(`Delete bad habit rule "${label}"? Past logs keep their snapshot.`)) return;
  try {
    await api(`/api/bad-habits/${id}`, { method: "DELETE" });
    toast("Penalty rule deleted.", "info");
    navigate("settings");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
async function retryBootstrap() {
  await checkHealth();
  try {
    state.settings = await api("/api/settings");
  } catch (_) {
    // banner already shows error
  }
  await refreshHeader();
  await navigate(state.view);
}

window.addEventListener("DOMContentLoaded", async () => {
  renderNav();
  await checkHealth();
  try {
    state.settings = await api("/api/settings");
  } catch (_) {
    // handled by error banner
  }
  await refreshHeader();
  await navigate("today");
});
