import { readFileSync, statSync } from "node:fs";

const required = [
  "package.json",
  "src/main.tsx",
  "src/app/App.tsx",
  "src/app/routes.tsx",
  "src/services/appa.ts",
  "src-tauri/Cargo.toml",
  "src-tauri/tauri.conf.json",
  "src-tauri/src/lib.rs",
  "src-tauri/src/database/mod.rs",
  "src-tauri/src/jarvis_bridge.rs"
];

const missing = required.filter((path) => {
  try {
    return !statSync(path).isFile();
  } catch {
    return true;
  }
});

if (missing.length) {
  console.error(`Faltan archivos requeridos:\n${missing.join("\n")}`);
  process.exit(1);
}

const routes = readFileSync("src/app/routes.tsx", "utf8");
for (const route of ["dashboard", "activity", "projects", "calendar", "finance", "search", "documents", "tasks", "focus", "system", "news", "market", "jobs", "ai", "python", "settings"]) {
  if (!routes.includes(route)) {
    console.error(`Ruta no registrada: ${route}`);
    process.exit(1);
  }
}

const tauri = readFileSync("src-tauri/src/lib.rs", "utf8");
for (const command of ["get_tasks", "get_app_settings", "get_system_metrics", "run_python_code", "create_manual_backup", "universal_search", "get_documents", "get_jarvis_bridge_status", "get_recent_notifications"]) {
  if (!tauri.includes(command)) {
    console.error(`Comando Tauri no registrado: ${command}`);
    process.exit(1);
  }
}

const { shortDate, validDate } = await import("../src/utils/format.ts");
const { buildMonthGrid, calendarDateKey, groupItemsByDay, itemDateKeys } = await import("../src/features/calendar/calendar-model.ts");
const { localOllamaEndpoint } = await import("../src/utils/ollama.ts");
if (validDate("not-a-date") !== null || shortDate("not-a-date") !== "Fecha inválida") {
  console.error("Las fechas heredadas inválidas no se manejan de forma segura.");
  process.exit(1);
}
if (
  localOllamaEndpoint("http://localhost:11434/") !== "http://localhost:11434" ||
  localOllamaEndpoint("http://127.0.0.1:11434") !== "http://127.0.0.1:11434" ||
  localOllamaEndpoint("https://example.com:11434") !== null ||
  localOllamaEndpoint("http://user:secret@localhost:11434") !== null ||
  localOllamaEndpoint("http://localhost:11435") !== null
) {
  console.error("La validación del endpoint Ollama no coincide con la CSP local.");
  process.exit(1);
}
if (validDate("2026-08-11")?.getDate() !== 11 || !shortDate("2026-08-11").startsWith("11 ")) {
  console.error("Una fecha sin hora cambió de día en la zona horaria local.");
  process.exit(1);
}

const octoberGrid = buildMonthGrid(new Date(2026, 9, 16, 12));
if (
  octoberGrid.length !== 42 ||
  calendarDateKey(octoberGrid[0].date) !== "2026-09-28" ||
  calendarDateKey(octoberGrid[41].date) !== "2026-11-08" ||
  octoberGrid[0].date.getDay() !== 1
) {
  console.error("La cuadrícula mensual no conserva seis semanas de lunes a domingo.");
  process.exit(1);
}
const multiDay = {
  key: "google-test",
  id: "test",
  title: "Viaje",
  detail: "",
  at: "2026-10-16",
  endAt: "2026-10-19",
  allDay: true,
  source: "google"
};
if (itemDateKeys(multiDay).join(",") !== "2026-10-16,2026-10-17,2026-10-18") {
  console.error("Los eventos de todo el día no respetan el final exclusivo de Google Calendar.");
  process.exit(1);
}
const groupedCalendar = groupItemsByDay([
  multiDay,
  { ...multiDay, key: "timed-test", id: "timed", title: "Clase", at: "2026-10-16T15:00:00-05:00", endAt: null, allDay: false }
]);
if (groupedCalendar.get("2026-10-16")?.map((item) => item.key).join(",") !== "google-test,timed-test") {
  console.error("La agenda diaria no ordena los eventos de todo el día antes de los eventos con hora.");
  process.exit(1);
}

const tauriClient = readFileSync("src/services/tauri/client.ts", "utf8");
const desktopBranch = tauriClient.match(/if \(isDesktopRuntime\(\)\) \{([\s\S]*?)\n  \}/)?.[1] ?? "";
if (!desktopBranch.includes("nativeInvoke") || desktopBranch.includes("catch") || !tauriClient.includes("const response = await fetch")) {
  console.error("El cliente HTTP podría eludir el backend nativo dentro de Tauri.");
  process.exit(1);
}
const appaService = readFileSync("src/services/appa.ts", "utf8");
const appShell = readFileSync("src/components/layout/AppShell.tsx", "utf8");
if (!appaService.includes('nativeInvoke<ActivityEvent[]>("get_recent_notifications")') || !appShell.includes("activityApi.notifications()")) {
  console.error("El centro de notificaciones no usa su consulta dedicada de 24 horas.");
  process.exit(1);
}
if ((appaService.match(/localOllamaEndpoint\(/g) ?? []).length < 3) {
  console.error("Los flujos test/chat/stream no comparten la validación local de Ollama.");
  process.exit(1);
}

const tauriConfig = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const csp = tauriConfig?.app?.security?.csp;
if (typeof csp !== "string" || !csp.includes("connect-src") || !csp.includes("ipc:") || csp.includes("default-src *")) {
  console.error("La política CSP de producción no está configurada de forma segura.");
  process.exit(1);
}

const appRuntime = readFileSync("src/app/App.tsx", "utf8");
if (!appRuntime.includes('listen<AppaDataChanged>("appa-data-changed"') || !appRuntime.includes("APPA_DATA_CHANGED_EVENT")) {
  console.error("El runtime no está propagando las mutaciones del Jarvis Bridge.");
  process.exit(1);
}
for (const path of [
  "src/features/dashboard/DashboardPage.tsx",
  "src/features/activity/ActivityPage.tsx",
  "src/features/tasks/TasksPage.tsx",
  "src/features/projects/ProjectsPage.tsx",
  "src/features/calendar/CalendarPage.tsx",
  "src/features/focus/FocusPage.tsx",
  "src/hooks/useFocusSession.ts",
  "src/app/CommandCenter.tsx"
]) {
  if (!readFileSync(path, "utf8").includes("useAppaDataRefresh")) {
    console.error(`La vista no escucha cambios del bridge: ${path}`);
    process.exit(1);
  }
}
const settingsPage = readFileSync("src/features/settings/SettingsPage.tsx", "utf8");
if (!settingsPage.includes('new CustomEvent("appa-setting-changed"') || !appRuntime.includes('window.addEventListener("appa-setting-changed"')) {
  console.error("Los indicadores globales no reaccionan a cambios de ajustes.");
  process.exit(1);
}
const marketPage = readFileSync("src/features/market/MarketPage.tsx", "utf8");
if (!marketPage.includes("Yahoo Finance") || !marketPage.includes("5 * 60_000") || !appaService.includes("query1.finance.yahoo.com/v8/finance/chart")) {
  console.error("Mercado no conserva el proveedor funcional o el auto-refresh moderado.");
  process.exit(1);
}
const jobsPage = readFileSync("src/features/jobs/JobsPage.tsx", "utf8");
for (const requirement of ["Buscar ahora", "En seguimiento", "Postulaciones", "Analizar oferta", "Guardar búsqueda"]) {
  if (!jobsPage.includes(requirement)) {
    console.error(`El flujo intuitivo de Empleo perdió una acción esencial: ${requirement}`);
    process.exit(1);
  }
}
for (const path of [
  "src/app/CommandCenter.tsx",
  "src/features/tasks/TasksPage.tsx",
  "src/features/projects/ProjectsPage.tsx",
  "src/features/documents/DocumentsPage.tsx",
  "src/features/jobs/JobsPage.tsx",
  "src/features/market/MarketPage.tsx",
  "src/features/python/PythonPage.tsx"
]) {
  if (!readFileSync(path, "utf8").includes("ConfirmDialog")) {
    console.error(`Falta confirmación consistente para una eliminación: ${path}`);
    process.exit(1);
  }
}
const focusSource = readFileSync("src/hooks/useFocusSession.ts", "utf8");
if (!focusSource.includes("Math.max(5") || !focusSource.includes('useAppaDataRefresh(["focus"]')) {
  console.error("Focus no respeta el mínimo del backend o no sincroniza cambios externos.");
  process.exit(1);
}
const metricsSource = readFileSync("src/hooks/usePremiumSystemMetrics.ts", "utf8");
if (!metricsSource.includes('document.addEventListener("visibilitychange"') || metricsSource.includes("setInterval")) {
  console.error("Las métricas premium no se pausan correctamente al ocultar la app.");
  process.exit(1);
}
const dashboardSource = readFileSync("src/features/dashboard/DashboardPage.tsx", "utf8");
if (
  !dashboardSource.includes("shellApi.openUrl") ||
  !dashboardSource.includes("newsApi.updateState") ||
  !dashboardSource.includes("jobsApi.externalUrl")
) {
  console.error("Noticias y empleos del dashboard deben conservar navegación segura y accionable.");
  process.exit(1);
}
for (const field of ["host_name", "os_name", "cpu_name", "cpu_cores", "uptime_seconds", "process_count"]) {
  if (!dashboardSource.includes(field)) {
    console.error(`Falta información de PC en el dashboard: ${field}`);
    process.exit(1);
  }
}
const widgetShellSource = readFileSync("src/features/dashboard/WidgetShell.tsx", "utf8");
if (widgetShellSource.includes("max-h-[") || !widgetShellSource.includes('size === "wide" && "col-span-8')) {
  console.error("El layout del dashboard puede recortar contenido o dejar huecos estructurales.");
  process.exit(1);
}

console.log("Smoke tests OK.");
