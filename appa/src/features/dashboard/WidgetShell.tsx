import { useState, type ReactNode } from "react";
import { CSS } from "@dnd-kit/utilities";
import { useSortable } from "@dnd-kit/sortable";
import { GripVertical, MoreHorizontal, EyeOff } from "lucide-react";
import { clsx } from "clsx";
import { Button, Card } from "../../components/ui";
import type { WidgetSize } from "../../types/appa";

const labels: Record<WidgetSize, string> = {
  compact: "Compacto",
  medium: "Medio",
  wide: "Ancho",
  tall: "Alto",
  large: "Grande"
};

export function WidgetShell({
  id,
  title,
  size,
  customizing,
  children,
  onHide,
  onSize
}: {
  id: string;
  title: string;
  size: WidgetSize;
  customizing: boolean;
  children: ReactNode;
  onHide: () => void;
  onSize: (size: WidgetSize) => void;
}) {
  const [open, setOpen] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <Card
      className={clsx(
        "widget-shell relative min-w-0 overflow-visible p-4",
        size === "compact" && "col-span-3 min-h-[170px] max-[1180px]:col-span-3",
        size === "medium" && "col-span-4 min-h-[220px] max-[1180px]:col-span-3",
        size === "wide" && "col-span-8 min-h-[220px] max-[1180px]:col-span-6",
        size === "tall" && "col-span-4 min-h-[360px] max-[1180px]:col-span-3",
        size === "large" && "col-span-12 min-h-[360px] max-[1180px]:col-span-6",
        isDragging && "opacity-70",
        customizing && "ring-1 ring-appa-gold/25"
      )}
    >
      <article ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className="flex h-full min-w-0 flex-col">
        <header className="mb-3 flex min-h-7 min-w-0 items-center justify-between gap-2 border-b border-white/[0.045] pb-2">
          <div className="flex min-w-0 items-center gap-2">
            {customizing ? (
              <button className="focus-outline text-appa-muted" type="button" {...attributes} {...listeners} title="Mover widget" aria-label={`Mover widget ${title}`}>
                <GripVertical size={15} />
              </button>
            ) : null}
            <span className="font-mono text-[8px] text-appa-gold" aria-hidden="true">//</span>
            <h3 className="truncate font-tech text-sm font-semibold tracking-wide text-appa-soft">{title}</h3>
          </div>
          {customizing ? (
            <div className="relative">
              <Button
                variant="icon"
                onClick={() => setOpen((value) => !value)}
                aria-label={`Configurar widget ${title}`}
                aria-expanded={open}
                aria-haspopup="menu"
                aria-controls={`widget-menu-${id}`}
              >
                <MoreHorizontal size={15} />
              </Button>
              {open ? (
                <div className="absolute right-0 top-10 z-20 grid w-40 gap-1 rounded-sm border border-appa-gold/15 bg-appa-panel p-1 shadow-panel" id={`widget-menu-${id}`} role="menu">
                  {(Object.keys(labels) as WidgetSize[]).map((option) => (
                    <button key={option} type="button" role="menuitemradio" aria-checked={size === option} className="rounded px-2 py-1.5 text-left text-xs text-appa-muted hover:bg-white/[0.06] hover:text-appa-soft" onClick={() => { onSize(option); setOpen(false); }}>
                      {labels[option]}
                    </button>
                  ))}
                  <button type="button" role="menuitem" className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-appa-red hover:bg-appa-red/10" onClick={() => { onHide(); setOpen(false); }}>
                    <EyeOff size={13} /> Ocultar
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </header>
        <div className="min-w-0 flex-1">{children}</div>
      </article>
    </Card>
  );
}
