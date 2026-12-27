import { lazy } from "react";
import type { ComponentType, LazyExoticComponent } from "react";
import type { RouteId } from "../types/appa";

export const routes: Record<RouteId, LazyExoticComponent<ComponentType>> = {
  today: lazy(() => import("../features/today/TodayPage").then((module) => ({ default: module.TodayPage }))),
  mail: lazy(() => import("../features/mail/MailPage").then((module) => ({ default: module.MailPage }))),
  finance: lazy(() => import("../features/finance/FinancePage").then((module) => ({ default: module.FinancePage }))),
  dashboard: lazy(() => import("../features/dashboard/DashboardPage").then((module) => ({ default: module.DashboardPage }))),
  activity: lazy(() => import("../features/activity/ActivityPage").then((module) => ({ default: module.ActivityPage }))),
  projects: lazy(() => import("../features/projects/ProjectsPage").then((module) => ({ default: module.ProjectsPage }))),
  calendar: lazy(() => import("../features/calendar/CalendarPage").then((module) => ({ default: module.CalendarPage }))),
  search: lazy(() => import("../features/search/SearchPage").then((module) => ({ default: module.SearchPage }))),
  documents: lazy(() => import("../features/documents/DocumentsPage").then((module) => ({ default: module.DocumentsPage }))),
  tasks: lazy(() => import("../features/tasks/TasksPage").then((module) => ({ default: module.TasksPage }))),
  focus: lazy(() => import("../features/focus/FocusPage").then((module) => ({ default: module.FocusPage }))),
  system: lazy(() => import("../features/system/SystemPage").then((module) => ({ default: module.SystemPage }))),
  news: lazy(() => import("../features/news/NewsPage").then((module) => ({ default: module.NewsPage }))),
  market: lazy(() => import("../features/market/MarketPage").then((module) => ({ default: module.MarketPage }))),
  jobs: lazy(() => import("../features/jobs/JobsPage").then((module) => ({ default: module.JobsPage }))),
  ai: lazy(() => import("../features/ai/AiPage").then((module) => ({ default: module.AiPage }))),
  python: lazy(() => import("../features/python/PythonPage").then((module) => ({ default: module.PythonPage }))),
  settings: lazy(() => import("../features/settings/SettingsPage").then((module) => ({ default: module.SettingsPage })))
};
