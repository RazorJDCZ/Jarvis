import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Bell,
  Bot,
  BriefcaseBusiness,
  CalendarDays,
  ChartSpline,
  CheckSquare,
  Code2,
  Command,
  Cpu,
  FileText,
  LayoutDashboard,
  ListChecks,
  Menu,
  Mail,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldCheck,
  Target,
  WalletCards,
  X
} from "lucide-react";
import { clsx } from "clsx";
import { useEffect, useState, type ElementType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ActivityEvent, RouteId } from "../../types/appa";
import { activityApi } from "../../services/appa";
import { Badge, Button } from "../ui";

type NavSection = "operations" | "intelligence" | "systems";
type NavItem = {
  id: RouteId;
  label: string;
  code: string;
  section: NavSection;
  icon: ElementType;
};

const items: NavItem[] = [
  { id: "dashboard", label: "Dashboard", code: "00", section: "operations", icon: LayoutDashboard },
  { id: "today", label: "Hoy", code: "01", section: "operations", icon: CalendarDays },
  { id: "activity", label: "Actividad", code: "02", section: "operations", icon: ListChecks },
  { id: "projects", label: "Proyectos", code: "03", section: "operations", icon: BriefcaseBusiness },
  { id: "calendar", label: "Agenda", code: "04", section: "operations", icon: CalendarDays },
  { id: "tasks", label: "Tareas", code: "05", section: "operations", icon: CheckSquare },
  { id: "mail", label: "Correos Pendientes", code: "06", section: "operations", icon: Mail },
  { id: "finance", label: "Finanzas", code: "07", section: "operations", icon: WalletCards },
  { id: "focus", label: "Focus", code: "08", section: "operations", icon: Target },
  { id: "search", label: "Búsqueda", code: "09", section: "intelligence", icon: Search },
  { id: "documents", label: "Documentos", code: "10", section: "intelligence", icon: FileText },
  { id: "news", label: "Noticias", code: "11", section: "intelligence", icon: Newspaper },
  { id: "market", label: "Mercado", code: "12", section: "intelligence", icon: ChartSpline },
  { id: "jobs", label: "Empleos", code: "13", section: "intelligence", icon: BriefcaseBusiness },
  { id: "ai", label: "Appa AI", code: "14", section: "systems", icon: Bot },
  { id: "python", label: "Python", code: "15", section: "systems", icon: Code2 },
  { id: "system", label: "Sistema", code: "16", section: "systems", icon: Cpu },
  { id: "settings", label: "Ajustes", code: "17", section: "systems", icon: Settings }
];

const sections: Array<{ id: NavSection; label: string }> = [
  { id: "operations", label: "Operations" },
  { id: "intelligence", label: "Intelligence" },
  { id: "systems", label: "Local systems" }
];

export function AppShell({
  route,
  compact,
  privacyMode,
  children,
  onRoute,
  onToggleCompact
}: {
  route: RouteId;
  compact: boolean;
  privacyMode: boolean;
  children: ReactNode;
  onRoute: (route: RouteId) => void;
  onToggleCompact: () => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    setMobileOpen(false);
  }, [route]);

  function navigate(nextRoute: RouteId) {
    onRoute(nextRoute);
    setMobileOpen(false);
  }

  return (
    <div className="appa-shell min-h-screen bg-appa-black text-appa-soft">
      <a className="skip-link" href="#appa-main">Saltar al contenido principal</a>
      <button
        className={clsx("sidebar-scrim", mobileOpen && "is-visible")}
        type="button"
        aria-label="Cerrar navegación"
        tabIndex={mobileOpen ? 0 : -1}
        onClick={() => setMobileOpen(false)}
      />

      <aside
        className={clsx(
          "appa-sidebar",
          compact ? "is-compact" : "is-expanded",
          mobileOpen && "is-mobile-open"
        )}
        aria-label="Navegación principal"
      >
        <div className="sidebar-scanline" aria-hidden="true" />
        <div className="sidebar-brand">
          <SpiderMark />
          <div className="sidebar-brand-copy min-w-0">
              <span className="brand-kicker">Personal intelligence system</span>
              <strong className="brand-title">APPA</strong>
              <span className="brand-subtitle">LOCAL OPERATIONS CORE</span>
          </div>
          <button
            className="mobile-nav-close focus-outline"
            type="button"
            aria-label="Cerrar navegación"
            onClick={() => setMobileOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <nav className="appa-scroll sidebar-nav" aria-label="Módulos de Appa">
          {sections.map((section) => (
            <section className="nav-section" key={section.id} aria-labelledby={`nav-${section.id}`}>
              <div className="nav-section-label" id={`nav-${section.id}`}>
                <span className="nav-section-text">{section.label}</span>
                <span className="nav-section-divider" aria-hidden="true" />
              </div>
              <div className="nav-section-items">
                {items
                  .filter((item) => item.section === section.id)
                  .map((item) => {
                    const Icon = item.icon;
                    const active = route === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={item.label}
                        aria-current={active ? "page" : undefined}
                        onClick={() => navigate(item.id)}
                        className={clsx("nav-module focus-outline", active && "is-active")}
                      >
                        <span className="nav-module-code" aria-hidden="true">{item.code}</span>
                        <Icon className="nav-module-icon" size={17} strokeWidth={1.7} />
                        <span className="nav-module-label">{item.label}</span>
                        <span className="nav-module-node" aria-hidden="true" />
                      </button>
                    );
                  })}
              </div>
            </section>
          ))}
        </nav>

        <div className="sidebar-footer">
          <Button
            variant="ghost"
            className={clsx("sidebar-collapse", compact && "is-icon-only")}
            onClick={onToggleCompact}
            aria-label={compact ? "Expandir navegación" : "Compactar navegación"}
            title={compact ? "Expandir navegación" : "Compactar navegación"}
          >
            {compact ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            {!compact ? "Compactar interfaz" : null}
          </Button>
          <div className="local-status-card">
            <div className="flex items-center justify-between gap-3">
              <span className="status-led"><i /> LOCAL CORE</span>
              <span className="font-mono text-[9px] text-appa-blueSoft">NODE 01</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge tone={privacyMode ? "green" : "blue"}>
                <ShieldCheck size={12} /> {privacyMode ? "Privacidad activa" : "Local primero"}
              </Badge>
            </div>
            <p className="mt-3 text-[11px] leading-5 text-appa-muted">
              Datos locales. Las conexiones externas solo se activan desde el módulo que las solicita.
            </p>
          </div>
          <span className="compact-status-dot" title="Núcleo local disponible" aria-label="Núcleo local disponible" />
        </div>
      </aside>

      <div className={clsx("appa-workspace", compact && "sidebar-compact")}>
        <TopBar
          route={route}
          privacyMode={privacyMode}
          onOpenNavigation={() => setMobileOpen(true)}
        />
        <main className="appa-main" id="appa-main" tabIndex={-1}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={route}
              className="mx-auto w-full max-w-[1480px]"
              initial={reducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: reducedMotion ? 0 : 0.18, ease: "easeOut" }}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}

function TopBar({
  route,
  privacyMode,
  onOpenNavigation
}: {
  route: RouteId;
  privacyMode: boolean;
  onOpenNavigation: () => void;
}) {
  const current = items.find((item) => item.id === route);
  const label = current?.label ?? "Appa";
  const code = current?.code ?? "00";
  const [notifications, setNotifications] = useState<ActivityEvent[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  async function loadNotifications() {
    try {
      setNotifications(await activityApi.notifications());
    } catch {
      // The rest of Appa stays usable if the local notification store is unavailable.
    }
  }

  useEffect(() => {
    void loadNotifications();
    const timer = window.setInterval(() => void loadNotifications(), 10_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!notificationsOpen) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNotificationsOpen(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [notificationsOpen]);

  async function openNotifications() {
    setNotificationsOpen(true);
    const unread = notifications.filter((item) => !item.read);
    if (!unread.length) return;
    setNotifications((currentItems) => currentItems.map((item) => ({ ...item, read: true })));
    await Promise.allSettled(unread.map((item) => activityApi.markRead(item.id, true)));
  }

  const unread = notifications.filter((item) => !item.read).length;

  return (
    <header className="appa-topbar">
      <div className="topbar-inner">
        <div className="flex min-w-0 items-center gap-3">
          <button
            className="mobile-menu-button focus-outline"
            type="button"
            aria-label="Abrir navegación"
            onClick={onOpenNavigation}
          >
            <Menu size={19} />
          </button>
          <div className="route-identity">
            <span className="route-code">APPA // {code}</span>
            <div className="route-breadcrumb">
              <span>PRIVATE OPS</span>
              <i aria-hidden="true" />
              <strong>{label}</strong>
            </div>
          </div>
        </div>

        <div className="topbar-actions">
          <span className="topbar-signal" title="Runtime local">
            <i /> CORE ONLINE
          </span>
          <Badge tone={privacyMode ? "green" : "blue"} className="topbar-badge">
            {privacyMode ? "PRIVATE MODE" : "SQLITE LOCAL"}
          </Badge>
          <button
            className={clsx("appa-notification-trigger focus-outline", unread > 0 && "has-notifications")}
            type="button"
            aria-label={unread ? `Abrir notificaciones, ${unread} nuevas` : "Abrir notificaciones"}
            aria-haspopup="dialog"
            aria-controls="appa-notification-panel"
            onClick={() => void openNotifications()}
          >
            <Bell size={17} />
            <span>AVISOS</span>
            {unread > 0 ? <strong>{unread > 99 ? "99+" : unread}</strong> : null}
          </button>
          <button
            className="command-trigger focus-outline"
            type="button"
            aria-label="Abrir centro de comandos"
            onClick={() => window.dispatchEvent(new CustomEvent("appa-open-command"))}
          >
            <Command size={15} />
            <span>COMMAND</span>
            <kbd>CTRL K</kbd>
          </button>
        </div>
      </div>
      {createPortal(<AnimatePresence>
        {notificationsOpen ? (
          <motion.div
            className="appa-notification-backdrop"
            role="presentation"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setNotificationsOpen(false);
            }}
          >
            <motion.section
              className="appa-notification-panel"
              id="appa-notification-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby="appa-notification-title"
              initial={{ opacity: 0, x: 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 28 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              <header>
                <div>
                  <small>PRIVATE SIGNAL VAULT // 24H</small>
                  <h2 id="appa-notification-title">Notificaciones</h2>
                </div>
                <button type="button" aria-label="Cerrar notificaciones" onClick={() => setNotificationsOpen(false)}>
                  <X size={19} />
                </button>
              </header>
              <div className="appa-notification-summary">
                <span>{notifications.length} AVISO{notifications.length === 1 ? "" : "S"} RECIENTE{notifications.length === 1 ? "" : "S"}</span>
                <p>Appa conserva aquí recordatorios y avisos de Jarvis durante 24 horas.</p>
              </div>
              <div className="appa-scroll appa-notification-list">
                {notifications.length ? notifications.map((item) => (
                  <article className="appa-notification-card" data-tone={item.severity} key={item.id}>
                    <div>
                      <span>{item.sourceType === "notification" ? "JARVIS" : "APPA"}</span>
                      <time dateTime={item.createdAt}>{formatNotificationTime(item.createdAt)}</time>
                    </div>
                    <strong>{item.title}</strong>
                    {item.message ? <p>{item.message}</p> : null}
                  </article>
                )) : (
                  <div className="appa-notification-empty">
                    <Bell size={30} />
                    <strong>Todo está en calma</strong>
                    <p>Los nuevos avisos aparecerán aquí sin interrumpir tu trabajo.</p>
                  </div>
                )}
              </div>
            </motion.section>
          </motion.div>
        ) : null}
      </AnimatePresence>, document.body)}
    </header>
  );
}

function formatNotificationTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Ahora";
  return new Intl.DateTimeFormat("es-EC", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function SpiderMark() {
  return (
    <div className="spider-mark" aria-hidden="true">
      <svg viewBox="0 0 512 512" fill="none">
        <path className="spider-frame" d="M256 38 434 138v236L256 474 78 374V138Z" />
        <path className="spider-web" d="M256 78V434M98 164 414 348M98 348 414 164M78 256H434" />
        <path className="spider-orbit" d="M256 118 364 164 402 256 364 348 256 394 148 348 110 256 148 164ZM256 166 326 196 354 256 326 316 256 346 186 316 158 256 186 196Z" />
        <path className="spider-legs" d="M218 226 160 176 105 194M207 250 143 246 92 276M211 281 150 319 113 375M228 303 188 365 180 425M294 226 352 176 407 194M305 250 369 246 420 276M301 281 362 319 399 375M284 303 324 365 332 425" />
        <path className="spider-core" d="M256 132 294 180 281 236 308 292 256 390 204 292 231 236 218 180Z" />
        <circle className="spider-node" cx="256" cy="188" r="22" />
      </svg>
    </div>
  );
}
