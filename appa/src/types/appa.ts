export type RouteId =
  | "today"
  | "mail"
  | "finance"
  | "dashboard"
  | "activity"
  | "projects"
  | "calendar"
  | "search"
  | "documents"
  | "tasks"
  | "focus"
  | "system"
  | "news"
  | "market"
  | "jobs"
  | "ai"
  | "python"
  | "settings";

export type Priority = "baja" | "media" | "alta";
export type TaskCategory = "universidad" | "personal" | "trabajo" | "finanzas" | "salud" | "otros";

export interface AppSetting {
  key: string;
  value: string;
}

export interface BackupRecord {
  path: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
}

export interface DataExportResult {
  path: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ServiceHealth {
  name: string;
  status: "ok" | "warning" | "error";
  message: string;
  latencyMs?: number | null;
  updatedAt: string;
}

export interface JarvisBridgeStatus {
  running: boolean;
  host: string;
  port: number;
  apiVersion: string;
  capabilities: string[];
  detail: string;
}

export interface SearchResult {
  id: string;
  title: string;
  snippet: string;
  kind: string;
  route: RouteId;
  updatedAt: string;
}

export interface LocalDocument {
  id: string;
  title: string;
  fileName: string;
  fileType: string;
  content: string;
  notes?: string | null;
  pageCount?: number | null;
  metadata?: string | null;
  projectId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LocalDocumentInput {
  title: string;
  fileName: string;
  fileType: string;
  content: string;
  notes?: string | null;
  pageCount?: number | null;
  metadata?: string | null;
  projectId?: string | null;
}

export interface DocumentImportResult {
  fileName: string;
  fileType: string;
  content: string;
  pageCount?: number | null;
  metadata?: string | null;
  warning?: string | null;
}

export interface InboxItem {
  id: string;
  text: string;
  source: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityEvent {
  id: string;
  category: string;
  title: string;
  message?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  severity: "info" | "success" | "warning" | "error";
  read: boolean;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  description?: string | null;
  status: "active" | "paused" | "completed" | "archived";
  targetDate?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectInput {
  name: string;
  description?: string | null;
  status?: Project["status"];
  targetDate?: string | null;
}

export interface CalendarEvent {
  id: string;
  title: string;
  description?: string | null;
  startAt: string;
  endAt?: string | null;
  sourceType: "manual" | "task" | "focus" | "job" | "project";
  sourceId?: string | null;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEventInput {
  title: string;
  description?: string | null;
  startAt: string;
  endAt?: string | null;
}

export interface Task {
  id: string;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  reminderAt?: string | null;
  projectId?: string | null;
  priority: Priority;
  category: TaskCategory;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TaskInput {
  title: string;
  description?: string | null;
  dueDate?: string | null;
  reminderAt?: string | null;
  projectId?: string | null;
  priority: Priority;
  category: TaskCategory;
}

export interface FocusSession {
  id: string;
  taskId?: string | null;
  taskTitle?: string | null;
  durationMinutes: number;
  remainingSeconds: number;
  status: "active" | "paused" | "stopped" | "completed";
  startedAt: string;
  plannedEndAt?: string | null;
  pausedAt?: string | null;
  pausedSeconds: number;
  endedAt?: string | null;
  completed: boolean;
}

export type WidgetSize = "compact" | "medium" | "wide" | "tall" | "large";

export interface DashboardWidgetLayout {
  widgetId: string;
  position: number;
  visible: boolean;
  size: WidgetSize;
  expanded: boolean;
}

export interface NewsSource {
  id: string;
  name: string;
  url: string;
  category: string;
  enabled: boolean;
}

export interface NewsArticle {
  id: string;
  title: string;
  source: string;
  category: string;
  summary: string;
  url: string;
  publishedAt: string;
  queriedAt: string;
  read: boolean;
  favorite: boolean;
}

export interface MarketHistoryPoint {
  label: string;
  value: number;
}

export interface MarketAsset {
  symbol: string;
  name: string;
  assetType: "stock" | "index" | "metal" | "crypto";
  enabled: boolean;
  price?: number | null;
  changePercent?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  volume?: number | null;
  currency: string;
  provider: string;
  status: "updated" | "pending" | "cache" | "error" | "no-provider";
  dataQuality: "realtime" | "delayed" | "delayed_or_daily" | "daily" | "cache" | string;
  error?: string | null;
  lastUpdated?: string | null;
  history: MarketHistoryPoint[];
}

export interface JobSearch {
  id: string;
  title: string;
  location?: string | null;
  mode: "remoto" | "hibrido" | "presencial" | "cualquiera";
  level: "pasantia" | "junior" | "medio" | "senior" | "cualquiera";
  source?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobListing {
  id: string;
  title: string;
  company: string;
  location?: string | null;
  mode?: "remoto" | "hibrido" | "presencial" | null;
  level?: "pasantia" | "junior" | "medio" | "senior" | null;
  source?: string | null;
  url?: string | null;
  description?: string | null;
  notes?: string | null;
  score?: number | null;
  matches?: string | null;
  gaps?: string | null;
  checklist?: string | null;
  status: "result" | "saved" | "interested" | "preparing" | "applied" | "interview" | "offer" | "rejected" | "discarded" | "closed";
  postedAt?: string | null;
  savedAt?: string | null;
  appliedAt?: string | null;
  updatedAt: string;
}

export interface AiConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id?: string;
  conversationId?: string;
  role: "system" | "user" | "assistant";
  content: string;
  createdAt?: string;
}

export interface PythonExercise {
  id: string;
  title: string;
  code: string;
  createdAt: string;
  updatedAt: string;
}

export interface PythonExecutionResult {
  id: string;
  exerciseId?: string | null;
  stdout: string;
  stderr: string;
  exitCode?: number | null;
  timedOut: boolean;
  durationMs: number;
  createdAt: string;
}

export interface PythonInterpreter {
  command: string;
  version: string;
  available: boolean;
}
