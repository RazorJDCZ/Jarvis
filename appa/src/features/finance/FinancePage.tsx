import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Check, Download, Pencil, Plus, RefreshCw, Trash2, WalletCards, X } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, LoadingState, PageHeader, Select, StatCard, TextArea, useToast } from "../../components/ui";
import { shellApi } from "../../services/appa";
import { nativeInvoke } from "../../services/tauri/client";

type Category = {
  id: string;
  name: string;
  total: string;
  count: number;
  share: number;
  budget: string;
  budget_configured: boolean;
  budget_remaining: string;
  budget_used_percent: number | null;
  budget_status: "ok" | "warning" | "over";
};

type Transaction = {
  id: string;
  version: string;
  occurred_at: string;
  amount: string;
  direction: "expense" | "income";
  merchant: string;
  bank: string;
  kind: string;
  category: string;
  included: boolean;
  needs_review: boolean;
  description: string;
  source: "email" | "manual";
  manual: boolean;
};

type FinanceSummary = {
  month: string;
  total_spent: string;
  income: string;
  transaction_count: number;
  review_count: number;
  projection: { amount: string; days_elapsed: number; days_total: number; status: string };
  budget: { configured: boolean; limit: string; remaining: string; used_percent: number | null };
  profile: { configured: boolean; monthly_income: string; savings_goal: string; projected_savings: string; goal_progress: number | null };
  comparison: { available: boolean; previous_month: string; difference: string; direction: string; percent: number | null };
  categories: Category[];
  category_options: Array<{ id: string; name: string }>;
  transactions: Transaction[];
  history: Array<{ month: string; total: string; selected: boolean }>;
  recurring: Array<{ merchant: string; monthly_estimate: string; occurrences: number; next_estimated: string; confidence: string }>;
  alerts: Array<{ transaction_id: string; merchant: string; amount: string; reason: string; baseline: string | null }>;
  disclaimer: string;
};

type ManualInput = {
  direction: "expense" | "income";
  amount: string;
  occurred_on: string;
  merchant: string;
  category: string;
  note: string;
};

const request = <T,>(operation: string, payload?: unknown, id?: string) =>
  nativeInvoke<T>("organizer_request", { operation, payload: payload ?? null, id: id ?? null });

const money = (value: string | number) => Number(value).toLocaleString("es-EC", { style: "currency", currency: "USD" });
const currentMonth = () => {
  const parts = new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", timeZone: "America/Guayaquil" }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value ?? "2026";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  return `${year}-${month}`;
};
const currentDate = () => {
  const parts = new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Guayaquil" }).formatToParts(new Date());
  const value = (name: string) => parts.find((part) => part.type === name)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
};
const emptyManual = (): ManualInput => ({ direction: "income", amount: "", occurred_on: currentDate(), merchant: "", category: "otros", note: "" });

export function FinancePage() {
  const [month, setMonth] = useState(currentMonth);
  const [data, setData] = useState<FinanceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [budgetCategory, setBudgetCategory] = useState("total");
  const [budgetAmount, setBudgetAmount] = useState("0");
  const [income, setIncome] = useState("0");
  const [savings, setSavings] = useState("0");
  const [manual, setManual] = useState<ManualInput>(emptyManual);
  const [editingManual, setEditingManual] = useState<{ id: string; version: string } | null>(null);
  const [manualError, setManualError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const toast = useToast();

  async function load(selectedMonth = month) {
    setLoading(true);
    try {
      const summary = await request<FinanceSummary>("finance", { month: selectedMonth });
      setData(summary);
      setIncome(summary.profile.monthly_income);
      setSavings(summary.profile.savings_goal);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Abre Jarvis para consultar tus finanzas.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(month);
  }, [month]);

  async function mutate(key: string, action: () => Promise<unknown>, message: string) {
    setBusy(key);
    try {
      await action();
      await load();
      toast.push(message, "success");
      return true;
    } catch (failure) {
      toast.push(failure instanceof Error ? failure.message : "No se pudo completar la operación.", "error");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function saveManual(event: FormEvent) {
    event.preventDefault();
    if (!manual.merchant.trim() || !manual.amount.trim()) {
      setManualError("Completa el concepto y el monto.");
      return;
    }
    const payload = { ...manual, amount: manual.amount.replace(",", "."), merchant: manual.merchant.trim(), note: manual.note.trim(), version: editingManual?.version ?? "" };
    const saved = await mutate(
      "manual",
      () => request(editingManual ? "finance_manual_update" : "finance_manual_create", payload, editingManual?.id),
      editingManual ? "Movimiento manual actualizado." : "Movimiento manual guardado."
    );
    if (saved) {
      setMonth(manual.occurred_on.slice(0, 7));
      setManual(emptyManual());
      setEditingManual(null);
      setManualError("");
    }
  }

  function editManual(item: Transaction) {
    setEditingManual({ id: item.id, version: item.version });
    setManual({
      direction: item.direction,
      amount: item.amount,
      occurred_on: item.occurred_at.slice(0, 10),
      merchant: item.merchant,
      category: item.category,
      note: item.description ?? ""
    });
    setManualError("");
    window.requestAnimationFrame(() => document.getElementById("manual-finance-form")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  async function deleteManualConfirmed() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await request("finance_manual_delete", { version: deleteTarget.version }, deleteTarget.id);
      await load();
      toast.push("Movimiento manual eliminado.", "success");
      setDeleteTarget(null);
      if (editingManual?.id === deleteTarget.id) {
        setEditingManual(null);
        setManual(emptyManual());
      }
    } catch (failure) {
      const problem = failure instanceof Error ? failure.message : "No se pudo eliminar el movimiento.";
      setDeleteError(problem);
      toast.push(problem, "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function saveBudget(event: FormEvent) {
    event.preventDefault();
    await mutate(
      "budget",
      () => request("finance_budget", { category: budgetCategory, monthly_limit: budgetAmount.replace(",", ".") }),
      "Presupuesto actualizado en Jarvis."
    );
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    await mutate(
      "profile",
      () => request("finance_profile", { monthly_income: income.replace(",", "."), savings_goal: savings.replace(",", ".") }),
      "Meta financiera actualizada."
    );
  }

  async function updateTransaction(item: Transaction, category: string, included: boolean, merchant?: string) {
    await mutate(
      item.id,
      () => request("finance_update", {
        version: item.version,
        category,
        included,
        merchant: merchant ?? null,
        remember_merchant: Boolean(merchant)
      }, item.id),
      "Movimiento actualizado."
    );
  }

  const maxHistory = Math.max(1, ...(data?.history.map((item) => Number(item.total)) ?? [1]));

  return <div className="space-y-5">
    <PageHeader
      eyebrow="JARVIS FINANCE 2.0"
      title="Finanzas"
      description="Presupuesto, tendencias y movimientos derivados de tus correos bancarios y registros manuales."
      actions={<>
        <Input aria-label="Mes financiero" type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
        <Button disabled={loading} onClick={() => void load()}><RefreshCw size={15} /> Actualizar</Button>
        <Button onClick={() => void shellApi.openUrl(`http://127.0.0.1:8765/api/organizer/finance/export.csv?month=${encodeURIComponent(month)}`)}><Download size={15} /> CSV</Button>
      </>}
    />
    {error ? <Card className="p-4"><div className="flex items-center gap-3 text-appa-red" role="alert"><AlertTriangle size={18} /><span>{error}</span></div></Card> : null}
    {loading && !data ? <LoadingState label="Consultando Finanzas 2.0" /> : null}
    {data ? <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Gastado" value={money(data.total_spent)} helper={`${data.transaction_count} movimientos`} />
        <StatCard label="Ingresos" value={money(data.income)} helper="detectados + manuales" tone="green" />
        <StatCard label="Proyección mensual" value={money(data.projection.amount)} helper={`${data.projection.days_elapsed}/${data.projection.days_total} días`} tone={data.projection.status === "over" ? "red" : "blue"} />
        <StatCard label="Presupuesto disponible" value={data.budget.configured ? money(data.budget.remaining) : "Sin configurar"} helper={data.budget.configured ? `${data.budget.used_percent}% utilizado` : "opcional"} tone={data.budget.configured ? "green" : "muted"} />
        <StatCard label="Ahorro proyectado" value={data.profile.configured ? money(data.profile.projected_savings) : "Sin configurar"} helper={data.profile.goal_progress === null ? "meta opcional" : `${data.profile.goal_progress}% de la meta`} tone="green" />
      </div>

      <div id="manual-finance-form"><Card className="overflow-hidden border-appa-green/15 bg-gradient-to-br from-appa-green/[0.055] via-appa-panel/90 to-appa-blue/[0.045] p-5">
        <form onSubmit={(event) => void saveManual(event)}>
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] pb-4">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-appa-green/25 bg-appa-green/10 text-appa-green"><Plus size={19} /></span>
              <div><p className="font-tech text-[9px] uppercase tracking-[0.16em] text-appa-green">Movimiento compartido con Jarvis</p><h2 className="mt-1 font-semibold">{editingManual ? "Editar movimiento manual" : "Agregar ingreso o gasto"}</h2><p className="mt-1 text-xs leading-5 text-appa-muted">Para reembolsos, efectivo y operaciones que el banco no notificó por correo.</p></div>
            </div>
            {editingManual ? <Badge tone="blue">MODO EDICIÓN</Badge> : <Badge tone="green">MANUAL</Badge>}
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
            <label>Tipo<Select value={manual.direction} onChange={(event) => setManual({ ...manual, direction: event.target.value as ManualInput["direction"] })}><option value="income">Ingreso</option><option value="expense">Gasto</option></Select></label>
            <label>Monto USD<Input required inputMode="decimal" pattern="\d{1,8}([.,]\d{1,2})?" placeholder="0.00" value={manual.amount} onChange={(event) => setManual({ ...manual, amount: event.target.value })} /></label>
            <label>Fecha<Input required type="date" value={manual.occurred_on} onChange={(event) => setManual({ ...manual, occurred_on: event.target.value })} /></label>
            <label className="xl:col-span-2">Concepto<Input required maxLength={100} placeholder="Ej. Reembolso entradas" value={manual.merchant} onChange={(event) => setManual({ ...manual, merchant: event.target.value })} /></label>
            <label>Categoría<Select value={manual.category} onChange={(event) => setManual({ ...manual, category: event.target.value })}>{data.category_options.map((option) => <option value={option.id} key={option.id}>{option.name}</option>)}</Select></label>
            <label className="md:col-span-2 xl:col-span-6">Nota opcional<TextArea maxLength={500} rows={2} placeholder="Contexto para reconocerlo después" value={manual.note} onChange={(event) => setManual({ ...manual, note: event.target.value })} /></label>
          </div>
          {manualError ? <p className="mt-3 text-sm text-appa-red" role="alert">{manualError}</p> : null}
          <div className="mt-4 flex flex-wrap items-center gap-2"><Button variant="primary" disabled={busy === "manual"}>{editingManual ? <Check size={16} /> : <Plus size={16} />}{busy === "manual" ? "Guardando…" : editingManual ? "Guardar cambios" : "Guardar movimiento"}</Button>{editingManual ? <Button type="button" variant="ghost" onClick={() => { setEditingManual(null); setManual(emptyManual()); setManualError(""); }}><X size={16} /> Cancelar</Button> : null}<span className="ml-auto text-xs text-appa-muted">Visible también en Jarvis PC y celular</span></div>
        </form>
      </Card></div>

      <div className="grid gap-4 xl:grid-cols-[1.05fr_1.4fr]">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between gap-3"><h2 className="font-semibold">Categorías y presupuesto</h2><Badge tone={data.review_count ? "gold" : "green"}>{data.review_count ? `${data.review_count} por revisar` : "Revisado"}</Badge></div>
          <div className="space-y-4">
            {data.categories.map((category) => <div key={category.id}>
              <div className="flex items-center justify-between gap-3 text-sm"><strong>{category.name}</strong><span>{money(category.total)}</span></div>
              <div className="my-2 h-1 overflow-hidden bg-white/5"><i className={`block h-full ${category.budget_status === "over" ? "bg-appa-red" : category.budget_status === "warning" ? "bg-appa-gold" : "bg-appa-green"}`} style={{ width: `${Math.max(2, Math.min(100, category.budget_used_percent ?? category.share))}%` }} /></div>
              <p className="text-xs text-appa-muted">{category.budget_configured ? `${category.budget_used_percent}% de ${money(category.budget)} · quedan ${money(category.budget_remaining)}` : `${category.count} movimientos · ${category.share}% del gasto`}</p>
            </div>)}
          </div>
        </Card>
        <Card className="p-5">
          <h2 className="mb-4 font-semibold">Movimientos recientes</h2>
          <div className="appa-scroll max-h-[560px] space-y-3 overflow-auto pr-2">
            {data.transactions.map((item) => <article className={`border-b border-white/[0.07] pb-3 ${item.included ? "" : "opacity-50"}`} key={item.id}>
              <div className="flex items-start justify-between gap-3"><div><strong className="text-sm">{item.merchant}</strong><p className="mt-1 text-xs text-appa-muted">{new Date(item.occurred_at).toLocaleDateString("es-EC")} · {item.bank}</p></div><strong className={item.direction === "income" ? "text-appa-green" : "text-appa-soft"}>{item.direction === "income" ? "+" : ""}{money(item.amount)}</strong></div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Select aria-label={`Categoría de ${item.merchant}`} value={item.category} disabled={busy === item.id} onChange={(event) => void updateTransaction(item, event.target.value, item.included)}>{data.category_options.map((option) => <option value={option.id} key={option.id}>{option.name}</option>)}</Select>
                <Button disabled={busy === item.id} onClick={() => void updateTransaction(item, item.category, !item.included)}>{item.included ? "Excluir" : "Incluir"}</Button>
                {item.manual ? <><Button disabled={busy === item.id} onClick={() => editManual(item)}><Pencil size={14} /> Editar</Button><Button variant="danger" disabled={busy === item.id} onClick={() => { setDeleteError(""); setDeleteTarget(item); }}><Trash2 size={14} /> Eliminar</Button></> : <Button disabled={busy === item.id} onClick={() => { const corrected = window.prompt("Nombre correcto del comercio", item.merchant)?.trim(); if (corrected && corrected !== item.merchant) void updateTransaction(item, item.category, item.included, corrected); }}>Corregir comercio</Button>}
              </div>
            </article>)}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="p-5"><h2 className="mb-4 font-semibold">Tendencia de seis meses</h2><div className="flex h-48 items-end gap-3">{data.history.map((item) => <div className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2" key={item.month}><span className="text-[10px] text-appa-muted">{money(item.total)}</span><i className={`w-full max-w-10 ${item.selected ? "bg-appa-green" : "bg-gradient-to-t from-appa-gold/30 to-appa-gold"}`} style={{ height: `${Math.max(3, Number(item.total) / maxHistory * 100)}%` }} /><small className="text-[9px] text-appa-muted">{item.month.slice(5)}</small></div>)}</div></Card>
        <Card className="p-5"><h2 className="mb-4 font-semibold">Pagos recurrentes</h2>{data.recurring.length ? <div className="space-y-3">{data.recurring.map((item) => <article className="border-b border-white/[0.07] pb-3" key={`${item.merchant}-${item.next_estimated}`}><div className="flex justify-between gap-3"><strong>{item.merchant}</strong><span>{money(item.monthly_estimate)}</span></div><p className="mt-1 text-xs text-appa-muted">Próximo estimado: {item.next_estimated} · {item.occurrences} cargos</p></article>)}</div> : <p className="text-sm text-appa-muted">Se necesitan al menos dos cargos con periodicidad mensual para sugerir una recurrencia.</p>}</Card>
        <Card className="p-5"><h2 className="mb-4 font-semibold">Movimientos inusuales</h2>{data.alerts.length ? <div className="space-y-3">{data.alerts.map((item) => <article className="border-l-2 border-appa-gold pl-3" key={item.transaction_id}><div className="flex justify-between gap-3"><strong>{item.merchant}</strong><span>{money(item.amount)}</span></div><p className="mt-1 text-xs leading-5 text-appa-muted">{item.reason}</p></article>)}</div> : <p className="text-sm text-appa-muted">No se detectaron importes claramente fuera de tu historial local.</p>}</Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5"><form className="space-y-3" onSubmit={(event) => void saveBudget(event)}><h2 className="font-semibold">Presupuesto mensual</h2><p className="text-sm leading-6 text-appa-muted">Define un límite total o uno por categoría. Usa 0 para retirar el límite seleccionado.</p><label className="block">Categoría<Select value={budgetCategory} onChange={(event) => setBudgetCategory(event.target.value)}><option value="total">Presupuesto total</option>{data.category_options.map((option) => <option value={option.id} key={option.id}>{option.name}</option>)}</Select></label><label className="block">Límite USD<Input required inputMode="decimal" pattern="\d{1,8}([.,]\d{1,2})?" value={budgetAmount} onChange={(event) => setBudgetAmount(event.target.value)} /></label><Button variant="primary" disabled={busy === "budget"}>Guardar presupuesto</Button></form></Card>
        <Card className="p-5"><form className="space-y-3" onSubmit={(event) => void saveProfile(event)}><h2 className="font-semibold">Ingreso y meta de ahorro</h2><p className="text-sm leading-6 text-appa-muted">Estos valores son manuales y permanecen en Jarvis. No se escriben en Gmail ni en el banco.</p><label className="block">Ingreso mensual estimado USD<Input required inputMode="decimal" pattern="\d{1,8}([.,]\d{1,2})?" value={income} onChange={(event) => setIncome(event.target.value)} /></label><label className="block">Meta de ahorro mensual USD<Input required inputMode="decimal" pattern="\d{1,8}([.,]\d{1,2})?" value={savings} onChange={(event) => setSavings(event.target.value)} /></label><Button variant="primary" disabled={busy === "profile"}>Guardar meta</Button></form></Card>
      </div>
      <p className="text-xs leading-5 text-appa-muted">{data.disclaimer}</p>
      <ConfirmDialog open={Boolean(deleteTarget)} title="Eliminar movimiento manual" description={`Se eliminará “${deleteTarget?.merchant ?? "este movimiento"}” de Jarvis, Appa y el celular. Esta acción no afecta tu banco.`} confirmLabel="Eliminar movimiento" busy={deleteBusy} error={deleteError} onConfirm={deleteManualConfirmed} onClose={() => { setDeleteTarget(null); setDeleteError(""); }} />
    </> : !loading ? <EmptyState icon={<WalletCards size={20} />} title="Finanzas no disponibles" description="Abre Jarvis y vuelve a intentarlo. Appa no duplica ni almacena tus correos bancarios." /> : null}
  </div>;
}
