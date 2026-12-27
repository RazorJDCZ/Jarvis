import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Loader2, X } from "lucide-react";
import { clsx } from "clsx";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "icon";
type BadgeTone = "gold" | "green" | "red" | "blue" | "muted";

export function Button({
  children,
  className,
  variant = "secondary",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      {...props}
      className={clsx(
        "tech-button focus-outline inline-flex min-h-9 items-center justify-center gap-2 border px-3 text-sm font-semibold transition duration-150",
        "hover:-translate-y-0.5 active:translate-y-0",
        variant === "primary" && "border-appa-gold/55 bg-gradient-to-r from-appa-gold to-[#be1637] text-white shadow-glow hover:from-appa-goldSoft hover:to-appa-gold",
        variant === "secondary" && "border-appa-blue/20 bg-appa-blue/[0.055] text-appa-soft hover:border-appa-gold/35 hover:bg-appa-blue/[0.09]",
        variant === "ghost" && "border-transparent bg-transparent text-appa-muted hover:border-white/10 hover:bg-white/[0.05] hover:text-appa-soft",
        variant === "danger" && "border-appa-red/25 bg-appa-red/10 text-appa-red hover:bg-appa-red/15",
        variant === "icon" && "h-9 w-9 min-h-9 border-appa-blue/15 bg-appa-blue/[0.04] p-0 text-appa-muted hover:border-appa-gold/35 hover:text-appa-soft",
        className
      )}
    >
      {children}
    </button>
  );
}

export function Card({
  children,
  className,
  hover = false
}: {
  children: ReactNode;
  className?: string;
  hover?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  return (
    <motion.section
      className={clsx(
        "tech-card premium-ring rounded-appa bg-appa-panel/86",
        hover && "tech-card-hover transition",
        className
      )}
      whileHover={hover && !reducedMotion ? { y: -2 } : undefined}
      transition={{ duration: reducedMotion ? 0 : 0.16 }}
    >
      {children}
    </motion.section>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} />;
}

export function Badge({ children, tone = "gold", className }: { children: ReactNode; tone?: BadgeTone; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex min-h-6 w-fit items-center gap-1 rounded-sm border px-2 py-0.5 font-tech text-[10px] font-semibold tracking-[0.04em]",
        tone === "gold" && "border-appa-gold/28 bg-appa-gold/10 text-appa-goldSoft",
        tone === "green" && "border-appa-green/25 bg-appa-green/10 text-appa-green",
        tone === "red" && "border-appa-red/25 bg-appa-red/10 text-appa-red",
        tone === "blue" && "border-appa-blue/25 bg-appa-blue/10 text-appa-blueSoft",
        tone === "muted" && "border-white/10 bg-white/[0.035] text-appa-muted",
        className
      )}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-heading flex items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="page-eyebrow">{eyebrow}</p>
        <h1 className="page-title">{title}</h1>
        {description ? <p className="page-description">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div> : null}
    </header>
  );
}

export function SectionHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="section-heading mb-3 flex items-start justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold text-appa-soft">{title}</h2>
        {description ? <p className="mt-1 text-xs leading-5 text-appa-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return (
    <Card className="grid min-h-56 place-items-center p-6 text-center">
      <div className="grid w-full min-w-0 max-w-md place-items-center gap-3">
        <div className="grid h-11 w-11 place-items-center rounded-sm border border-appa-gold/25 bg-gradient-to-br from-appa-gold/15 to-appa-blue/10 text-appa-gold shadow-glow">{icon}</div>
        <h2 className="text-base font-semibold text-appa-soft">{title}</h2>
        <p className="max-w-full break-words text-sm leading-6 text-appa-muted">{description}</p>
        {action}
      </div>
    </Card>
  );
}

export function LoadingState({ label = "Cargando" }: { label?: string }) {
  return (
    <Card className="grid min-h-40 place-items-center p-5" aria-live="polite">
      <div className="flex items-center gap-2 text-sm text-appa-muted" role="status">
        <Loader2 className="animate-spin text-appa-gold" size={16} />
        {label}
      </div>
    </Card>
  );
}

export function ErrorState({ title = "No se pudo cargar", message, action }: { title?: string; message: string; action?: ReactNode }) {
  return (
    <Card className="grid min-h-40 place-items-center p-5">
      <div className="grid w-full min-w-0 max-w-lg place-items-center gap-3 text-center" role="alert">
        <AlertTriangle className="text-appa-red" size={24} />
        <h2 className="text-base font-semibold text-appa-soft">{title}</h2>
        <p className="max-w-full break-words text-sm text-appa-muted">{message}</p>
        {action}
      </div>
    </Card>
  );
}

export function StatCard({ label, value, helper, tone = "gold" }: { label: string; value: string; helper?: string; tone?: BadgeTone }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-appa-muted">{label}</span>
        <Badge tone={tone}>{helper ?? "local"}</Badge>
      </div>
      <strong className="mt-4 block text-2xl font-semibold text-appa-soft">{value}</strong>
    </Card>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: Array<{ id: T; label: string }>; onChange: (id: T) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-sm border border-appa-blue/15 bg-appa-blue/[0.035] p-1" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={clsx(
            "focus-outline rounded px-3 py-1.5 text-sm transition",
            value === tab.id ? "bg-gradient-to-r from-appa-gold to-[#bd1838] text-white shadow-glow" : "text-appa-muted hover:bg-appa-blue/[0.08] hover:text-appa-soft"
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function useDialogLifecycle(open: boolean, onClose: () => void) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusPanel = window.requestAnimationFrame(() => panelRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((element) => !element.hidden && element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable.at(-1) ?? first;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusPanel);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  return panelRef;
}

export function Modal({
  open,
  title,
  children,
  onClose
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const panelRef = useDialogLifecycle(open, onClose);
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="tech-modal-backdrop fixed inset-0 z-50 grid place-items-center p-4"
          initial={reducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reducedMotion ? undefined : { opacity: 0 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            ref={panelRef}
            className="tech-modal-panel premium-ring appa-scroll max-h-[calc(100vh-32px)] w-full max-w-xl overflow-auto rounded-appa p-4 shadow-panel outline-none"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={reducedMotion ? false : { opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: reducedMotion ? 0 : 0.18 }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-appa-gold/10 pb-3">
              <div>
                <span className="font-tech text-[8px] uppercase tracking-[0.18em] text-appa-gold">Secure interaction</span>
                <h2 className="mt-1 text-base font-semibold text-appa-soft" id={titleId}>{title}</h2>
              </div>
              <Button variant="icon" onClick={onClose} aria-label="Cerrar"><X size={16} /></Button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirmar",
  busy = false,
  error = "",
  onConfirm,
  onClose
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  busy?: boolean;
  error?: string;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={() => !busy && onClose()}>
      <div className="grid gap-4">
        <div className="flex items-start gap-3 border border-appa-red/20 bg-appa-red/[0.055] p-3">
          <AlertTriangle className="mt-0.5 shrink-0 text-appa-red" size={19} />
          <p className="text-sm leading-6 text-appa-muted">{description}</p>
        </div>
        {error ? <p className="text-sm text-appa-red" role="alert">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>Cancelar</Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {busy ? <Loader2 className="animate-spin" size={16} /> : <AlertTriangle size={16} />}
            {busy ? "Procesando…" : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function Drawer({ open, title, children, onClose }: { open: boolean; title: string; children: ReactNode; onClose: () => void }) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const panelRef = useDialogLifecycle(open, onClose);
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="tech-modal-backdrop fixed inset-0 z-50"
          initial={reducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reducedMotion ? undefined : { opacity: 0 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            ref={panelRef}
            className="tech-modal-panel appa-scroll ml-auto h-full w-full max-w-2xl overflow-auto border-l border-appa-gold/20 p-4 shadow-panel outline-none"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={reducedMotion ? false : { x: 48, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={reducedMotion ? undefined : { x: 48, opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.2 }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-appa-gold/10 pb-3">
              <h2 className="text-base font-semibold text-appa-soft" id={titleId}>{title}</h2>
              <Button variant="icon" onClick={onClose} aria-label="Cerrar"><X size={16} /></Button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export function CommandButton({ icon, title, subtitle, onClick }: { icon: ReactNode; title: string; subtitle?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="focus-outline flex min-h-[58px] items-center gap-3 rounded-sm border border-appa-blue/15 bg-appa-blue/[0.035] px-3 py-2 text-left transition hover:border-appa-gold/30 hover:bg-appa-gold/[0.055]"
    >
      <span className="grid h-8 w-8 place-items-center rounded-sm border border-appa-gold/15 bg-gradient-to-br from-appa-gold/15 to-appa-blue/10 text-appa-gold">{icon}</span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-appa-soft">{title}</span>
        {subtitle ? <span className="block truncate text-xs text-appa-muted">{subtitle}</span> : null}
      </span>
    </button>
  );
}

type Toast = { id: string; message: string; tone: "success" | "error" | "info" };
const ToastContext = createContext<{ push: (message: string, tone?: Toast["tone"]) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const reducedMotion = useReducedMotion();
  const value = useMemo(
    () => ({
      push(message: string, tone: Toast["tone"] = "info") {
        const id = crypto.randomUUID?.() ?? `toast-${Date.now()}-${Math.random()}`;
        setToasts((current) => [...current, { id, message, tone }]);
        window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 3200);
      }
    }),
    []
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport fixed bottom-4 right-4 z-[60] grid gap-2" aria-live="polite" aria-atomic="false">
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              className="tech-toast premium-ring flex min-w-72 items-center gap-2 rounded-appa px-3 py-2 text-sm text-appa-soft"
              data-tone={toast.tone}
              role={toast.tone === "error" ? "alert" : "status"}
              initial={reducedMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: 10 }}
            >
              {toast.tone === "success" ? <CheckCircle2 className="text-appa-green" size={16} /> : toast.tone === "error" ? <AlertTriangle className="text-appa-red" size={16} /> : null}
              {toast.message}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast debe usarse dentro de ToastProvider");
  return context;
}
