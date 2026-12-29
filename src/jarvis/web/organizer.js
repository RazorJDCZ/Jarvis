"use strict";
const $ = (selector) => document.querySelector(selector);
const message = $("#message");
const node = (tag, text, parent) => { const e = document.createElement(tag); e.textContent = text; parent.append(e); return e; };
async function api(path, method = "GET", data) {
  const response = await fetch(`/api/organizer/${path}`, { method, headers: { "Content-Type": "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  const result = await response.json();
  if (!response.ok) { const error = new Error(typeof result.detail === "string" ? result.detail : "Revisa los datos ingresados."); error.status = response.status; throw error; }
  return result;
}
async function run(button, action) { button.disabled = true; try { await action(); } catch (error) { message.textContent = error.message; } finally { button.disabled = false; } }
const zone = "America/Guayaquil";
const dateText = (value) => value?.length === 10 ? value : new Date(value).toLocaleString("es-EC", { timeZone: zone });
function emptyState(parent, title, description, symbol = "◇") {
  const box = node("div", "", parent); box.className = "day-empty-state";
  const icon = node("span", "", box); icon.className = "day-empty-symbol"; icon.setAttribute("aria-hidden", "true"); node("span", symbol, icon);
  node("strong", title, box); node("p", description, box);
}
function row(parent, title, detail, label = "") {
  const item = node("article", "", parent); item.className = "day-row";
  const copy = node("div", "", item); copy.className = "day-row-copy";
  if (label) node("span", label, copy).className = "day-source";
  node("strong", title, copy); if (detail) node("small", detail, copy);
  return item;
}

const decisionDialog = $("#dayDecisionDialog");
const decisionContent = $("#dayDecisionContent");
const decisionError = $("#dayDecisionError");
function openDecision(title) {
  $("#dayDecisionTitle").textContent = title;
  decisionContent.replaceChildren();
  decisionError.textContent = "";
  if (!decisionDialog.open) decisionDialog.showModal();
}
$("#closeDayDecision").onclick = () => decisionDialog.close();

function actionButton(parent, label, handler) {
  const button = node("button", label, parent);
  button.type = "button";
  button.onclick = () => void run(button, handler);
  return button;
}

async function reviewMailDate(item) {
  const { proposal } = await mailDecision(item, "schedule");
  openDecision("Revisar fecha para Calendar");
  node("p", proposal.warning, decisionContent).className = "day-help";
  const form = node("form", "", decisionContent);
  const title = input(form, "Título", "title", proposal.title);
  const allDay = input(form, "Todo el día", "all_day", "", "checkbox");
  allDay.checked = proposal.all_day;
  allDay.required = false;
  const dateType = proposal.all_day ? "date" : "datetime-local";
  const start = input(form, "Inicio", "start", proposal.all_day ? proposal.start_at : localTime(proposal.start_at), dateType);
  const end = input(form, "Fin (para todo el día, fecha siguiente)", "end", proposal.all_day ? proposal.end_at : localTime(proposal.end_at), dateType);
  allDay.onchange = () => {
    start.type = end.type = allDay.checked ? "date" : "datetime-local";
    start.value = end.value = "";
  };
  const save = node("button", "Guardar en Calendar", form);
  save.className = "day-primary";
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    decisionError.textContent = "";
    try {
      const suffix = allDay.checked ? "" : ":00-05:00";
      await api("focus/mail/" + encodeURIComponent(item.mail_id) + "/calendar", "POST", {
        title: title.value, start_at: start.value + suffix, end_at: end.value + suffix,
        all_day: allDay.checked, reminders: proposal.reminders, revision: proposal.revision,
      });
      decisionDialog.close();
      message.textContent = "Evento guardado en Google Calendar.";
      await refresh();
    } catch (error) {
      decisionError.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
}

function mailDecision(item, action) {
  return api("focus/mail/" + encodeURIComponent(item.mail_id), "POST", { action, version: item.version });
}

function renderDecision(item) {
  const card = row($("#priorities"), item.title, item.reason, item.source);
  if (!item.mail_id && !item.task_id) return;
  const actions = node("div", "", card.querySelector(".day-row-copy"));
  actions.className = "day-decision-actions";
  if (item.task_id) {
    actionButton(actions, "Ver tarea", () => openInbox("tasks", item.task_id));
    return;
  }
  actionButton(actions, "Abrir correo", () => openInbox("mail", item.mail_id)).classList.add("day-open-mail");
  if (item.can_schedule) actionButton(actions, "Agendar", () => reviewMailDate(item));
  actionButton(actions, "Plan de entrega", () => openDeliveryForm(item));
  actionButton(actions, item.draft ? "Ver borrador" : "Preparar borrador", async () => {
    const draft = item.draft || (await mailDecision(item, "draft")).draft;
    openDecision("Borrador de respuesta");
    node("p", "Guardado para revisión. Puedes editarlo y autorizar el envío desde Correos en la PC.", decisionContent).className = "day-help";
    const area = node("textarea", "", decisionContent);
    area.value = draft;
    area.readOnly = true;
    area.setAttribute("aria-label", "Borrador de respuesta");
    item.draft = draft;
  });
  actionButton(actions, "Posponer un día", async () => {
    await mailDecision(item, "snooze");
    message.textContent = "Correo pospuesto por 24 horas.";
    await refresh();
  });
  actionButton(actions, "Avisarme si responden", async () => {
    await mailDecision(item, "watch");
    message.textContent = "Aviso guardado para la próxima respuesta en este hilo.";
    await loadConditions();
  });
  actionButton(actions, "Descartar", async () => {
    await mailDecision(item, "dismiss");
    await refresh();
    message.textContent = "Correo retirado de En foco. Sigue disponible en Correos.";
  }).classList.add("day-dismiss");
}

async function openDeliveryForm(item = {}) {
  openDecision("Planificar entrega");
  const form = node("form", "", decisionContent);
  const title = node("input", "", node("label", "Entrega", form));
  title.value = item.title || "";
  title.maxLength = 200;
  title.required = true;
  const due = node("input", "", node("label", "Fecha límite", form));
  due.type = "date";
  due.required = true;
  if (/^\d{4}-\d{2}-\d{2}$/.test(item.reason || "")) due.value = item.reason;
  const project = node("select", "", node("label", "Proyecto de Appa (opcional)", form));
  node("option", "Sin proyecto", project).value = "";
  if (item.project_id) node("option", item.project_name, project).value = item.project_id;
  else {
    void api("overview").then(data => {
      for (const item of data.projects) node("option", item.name, project).value = item.id;
    }).catch(() => {});
  }
  project.value = item.project_id || "";
  const button = node("button", "Proponer plan", form);
  form.onsubmit = (event) => {
    event.preventDefault();
    void run(button, async () => {
      const plan = await api("delivery", "POST", { mail_id: item.mail_id || null, title: title.value, due: due.value, project_id: project.value || null });
      showDelivery(plan);
    });
  };
}

function showDelivery(plan) {
  openDecision(plan.title);
  node("p", "Fecha límite: " + plan.due, decisionContent).className = "day-help";
  const list = node("ol", "", decisionContent);
  for (const step of plan.steps) node("li", step, list);
  if (plan.state === "saved") {
    node("p", `Tarea y ${plan.result.event_ids.length} bloques guardados en Appa.`, decisionContent);
    return;
  }
  node("p", "Marca los bloques que quieres guardar junto con la tarea en Appa.", decisionContent).className = "day-help";
  const inputs = plan.slots.map((slot, index) => {
    const label = node("label", "", decisionContent);
    label.className = "day-toggle";
    const input = node("input", "", label);
    input.type = "checkbox";
    input.checked = plan.state === "saving" ? plan.selected.includes(index) : true;
    input.disabled = plan.state === "saving";
    label.append(document.createTextNode(`${dateText(slot.start_at)} · ${slot.title}`));
    return input;
  });
  actionButton(decisionContent, "Guardar selección en Appa", async () => {
    try {
      decisionError.textContent = "";
      const saved = await api(`delivery/${plan.id}/approve`, "POST", {
        slots: inputs.flatMap((input, index) => input.checked ? [index] : []),
      });
      showDelivery(saved);
    } catch (error) {
      try {
        const updated = await api(`delivery/${plan.id}`);
        if (updated.state !== "review") showDelivery(updated);
      } catch { /* Preserve the current review during a connection interruption. */ }
      decisionError.textContent = error.message;
    }
  });
}

$("#openDeliveries").onclick = (event) => void run(event.currentTarget, async () => {
  const { items } = await api("deliveries");
  openDecision("Planes de entrega");
  if (!items.length) node("p", "Aquí podrás retomar tus planes.", decisionContent);
  for (const plan of items) {
    const label = plan.state === "saved" ? "Guardado" : plan.state === "saving" ? "Guardado por confirmar" : "Por revisar";
    const item = row(decisionContent, plan.title, `${plan.due} · ${label}`, "");
    actionButton(item.querySelector(".day-row-copy"), "Ver plan", () => showDelivery(plan));
  }
});

function renderMailDetail(item, parent) {
  node("p", item.sender, parent).className = "day-mail-sender";
  const received = item.received && !Number.isNaN(Date.parse(item.received)) ? dateText(item.received) : "";
  node("p", [item.email, received].filter(Boolean).join(" · "), parent).className = "day-help";
  const body = node("div", item.body || "Este correo no tiene texto disponible.", parent);
  body.className = "day-mail-body";

  let url;
  try { url = new URL(item.url); } catch { return; }
  const allowed = ["mail.google.com", "outlook.office.com", "outlook.office365.com", "outlook.live.com"];
  if (url.protocol !== "https:" || !allowed.includes(url.hostname) || url.username || url.password || url.port) return;
  const provider = url.hostname === "mail.google.com" ? "Gmail" : "Outlook";
  if (provider === "Gmail" && item.email && url.pathname === "/mail/u/0/") {
    url.pathname = `/mail/u/${encodeURIComponent(item.email)}/`;
  }
  const actions = node("div", "", parent);
  actions.className = "day-decision-actions day-mail-actions";
  body.before(actions);
  const link = node("a", `Ver original en ${provider}`, actions);
  link.href = url.href;
  link.rel = "noreferrer";
}

const inboxDialog = $("#dayInbox");
const inboxPane = $("#inboxListPane");
const inboxList = $("#inboxList");
const inboxDetail = $("#inboxDetail");
const inboxTitle = $("#inboxDetailTitle");
const inboxContent = $("#inboxDetailContent");
const inboxStatus = $("#inboxListStatus");
const inboxTabs = { tasks: $("#inboxTasksTab"), mail: $("#inboxMailTab") };
const mailStates = { reply: "Por responder", waiting: "Esperando respuesta", review: "Por revisar", resolved: "Resuelto" };
const inFocus = new Set();
let inboxTab = "tasks";
let inboxItems = [];
let inboxCanOpenAppa = false;
let inboxRequest;
let inboxDetailRequest;
let selectedInboxButton;

function setInboxCounts(counts) {
  for (const [tab, metric, label] of [["tasks", "#taskCount", "#inboxTaskCount"], ["mail", "#mailCount", "#inboxMailCount"]]) {
    $(metric).textContent = counts[tab];
    $(label).textContent = counts[tab];
  }
}

function inboxItem(item) {
  const isTask = inboxTab === "tasks";
  const button = node("button", "", inboxList);
  button.type = "button";
  button.className = "day-inbox-item";
  button.dataset.inboxId = item.id;
  const title = node("strong", isTask ? item.title : item.subject || "Sin asunto", button);
  title.className = "day-inbox-item-title";
  const meta = node("span", "", button);
  meta.className = "day-inbox-item-meta";
  const detail = isTask ? (item.due_date ? dateText(item.due_date) : "Sin fecha límite") : (mailStates[item.state] || "Por revisar");
  node("span", detail, meta);
  if (inFocus.has(item.id)) node("span", "En foco", meta).className = "day-inbox-focus";
  if (!isTask && item.sender) node("small", item.sender, button);
  button.onclick = () => showInboxDetail(item.id, button);
}

async function requestInboxPage() {
  inboxRequest?.abort();
  const request = new AbortController();
  inboxRequest = request;
  const more = $("#inboxMore");
  more.disabled = true;
  inboxStatus.textContent = "Cargando pendientes…";
  try {
    const response = await fetch(`/api/organizer/inbox?tab=${inboxTab}&offset=${inboxItems.length}`, { signal: request.signal });
    const data = await response.json();
    if (request.signal.aborted) return;
    if (!response.ok) throw new Error("No pude cargar la Bandeja. Prueba de nuevo.");
    inboxCanOpenAppa = data.can_open_appa;
    inboxItems.push(...data.items);
    for (const item of data.items) inboxItem(item);
    $(inboxTab === "tasks" ? "#inboxTaskCount" : "#inboxMailCount").textContent = data.total;
    inboxStatus.textContent = data.error || (inboxItems.length ? "" : "No hay pendientes en esta pestaña.");
    more.hidden = inboxItems.length >= data.total;
    more.textContent = "Cargar más";
  } catch (error) {
    if (request.signal.aborted) return;
    inboxStatus.textContent = error.message;
    more.hidden = false;
    more.textContent = "Reintentar";
  } finally {
    if (!request.signal.aborted) more.disabled = false;
  }
}

function resetInboxDetail() {
  inboxDetailRequest?.abort();
  selectedInboxButton?.removeAttribute("aria-current");
  selectedInboxButton = null;
  inboxDialog.classList.remove("show-detail");
  inboxTitle.textContent = "Detalle";
  inboxContent.replaceChildren();
  emptyState(inboxContent, "Selecciona un pendiente", "La ficha se abrirá aquí.");
}

function renderTaskDetail(item) {
  const facts = node("dl", "", inboxContent);
  facts.className = "day-inbox-facts";
  for (const [label, value] of [
    ["Fecha límite", item.due_date ? dateText(item.due_date) : "Sin fecha"],
    ["Prioridad", item.priority || "media"],
    ["Estado", item.completed ? "Completada" : "Pendiente"],
  ]) {
    const fact = node("div", "", facts);
    node("dt", label, fact);
    node("dd", value, fact);
  }
  node("p", item.notes || "Esta tarea no tiene descripción.", inboxContent).className = "day-mail-body";
  if (inboxCanOpenAppa) {
    const actions = node("div", "", inboxContent);
    actions.className = "day-decision-actions";
    const feedback = node("p", "", inboxContent);
    feedback.setAttribute("role", "status");
    actionButton(actions, "Abrir Appa", async () => {
      try { await api("open-appa", "POST"); feedback.textContent = "Appa abierto en la PC."; }
      catch (error) { feedback.textContent = error.message; }
    });
  }
}

async function showInboxDetail(id, button) {
  inboxDetailRequest?.abort();
  const request = new AbortController();
  inboxDetailRequest = request;
  selectedInboxButton?.removeAttribute("aria-current");
  selectedInboxButton = button;
  button?.setAttribute("aria-current", "true");
  inboxDialog.classList.add("show-detail");
  inboxTitle.textContent = "Cargando ficha…";
  inboxContent.replaceChildren();
  inboxDetail.scrollTop = 0;
  inboxTitle.focus({ preventScroll: true });
  try {
    if (inboxTab === "tasks") {
      const task = inboxItems.find(item => item.id === id);
      if (!task) throw new Error("Esta tarea ya no aparece entre tus pendientes.");
      inboxTitle.textContent = task.title;
      renderTaskDetail(task);
      return;
    }
    const response = await fetch(`/api/mail/items/${encodeURIComponent(id)}`, { cache: "no-store", signal: request.signal });
    const item = await response.json();
    if (request.signal.aborted) return;
    if (!response.ok) throw new Error(item.detail || "No pude abrir ese correo.");
    inboxTitle.textContent = item.subject || "Sin asunto";
    renderMailDetail(item, inboxContent);
  } catch (error) {
    if (request.signal.aborted) return;
    inboxTitle.textContent = "Ficha no disponible";
    node("p", error.message, inboxContent).setAttribute("role", "status");
  }
}

async function openInbox(tab, id, { detailOnly = false } = {}) {
  inboxTab = tab;
  inboxItems = [];
  resetInboxDetail();
  inboxList.replaceChildren();
  inboxPane.scrollTop = 0;
  $("#inboxMore").hidden = true;
  $("#inboxMailLink").hidden = tab !== "mail";
  for (const [type, button] of Object.entries(inboxTabs)) {
    button.setAttribute("aria-selected", String(tab === type));
    button.tabIndex = tab === type ? 0 : -1;
  }
  inboxPane.setAttribute("aria-labelledby", inboxTabs[tab].id);
  if (!inboxDialog.open) inboxDialog.showModal();
  if (detailOnly && id) {
    inboxDialog.classList.add("mail-review-preview");
    await showInboxDetail(id);
    return;
  }
  inboxDialog.classList.remove("mail-review-preview");
  inboxTabs[tab].focus();
  const loading = requestInboxPage();
  const request = inboxRequest;
  await loading;
  if (id && !request.signal.aborted && inboxDialog.open) {
    const button = [...inboxList.children].find(element => element.dataset.inboxId === id);
    await showInboxDetail(id, button);
  }
}

for (const button of document.querySelectorAll("[data-inbox-tab]")) button.onclick = () => void openInbox(button.dataset.inboxTab);
for (const [tab, button] of Object.entries(inboxTabs)) button.onclick = () => void openInbox(tab);
$(".day-inbox-tabs").addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  void openInbox(event.key === "Home" ? "tasks" : event.key === "End" ? "mail" : inboxTab === "tasks" ? "mail" : "tasks");
});
$("#inboxMore").onclick = () => void requestInboxPage();
$("#closeDayInbox").onclick = () => inboxDialog.close();
$("#inboxBack").onclick = () => {
  if (inboxDialog.classList.contains("mail-review-preview")) {
    inboxDialog.close();
    return;
  }
  const previous = selectedInboxButton;
  resetInboxDetail();
  (previous || inboxTabs[inboxTab]).focus({ preventScroll: true });
};
inboxDialog.addEventListener("close", () => {
  inboxRequest?.abort();
  resetInboxDetail();
  inboxList.replaceChildren();
  inboxItems = [];
});

async function loadProHistory() {
  const response = await fetch("/api/pro/history", { cache: "no-store" });
  if (!response.ok) throw new Error("No pude consultar los encargos Pro.");
  const { jobs } = await response.json();
  const container = $("#proHistoryItems");
  container.replaceChildren();
  if (!jobs.length) {
    emptyState(container, "Tus encargos aparecerán aquí", "Abre Pro y confirma un encargo para guardarlo.", "↻");
    return;
  }
  const labels = { running: "En curso", completed: "Terminado", failed: "Necesita revisión", interrupted: "Interrumpido", needs_input: "Espera tu decisión" };
  const older = document.createElement("details");
  older.className = "day-job";
  node("summary", "Ver encargos anteriores", older);
  for (const [index, job] of jobs.entries()) {
    const details = node("details", "", index < 5 ? container : older);
    details.className = "day-job";
    const heading = node("summary", "", details);
    node("strong", job.title, heading);
    node("div", (labels[job.status] || job.status) + " · " + dateText(new Date(job.updated * 1000).toISOString()), heading).className = "day-job-status";
    node("p", job.location, details);
    if (job.summary) node("p", job.summary, details);
    if (job.decision) node("p", job.decision, details).className = "day-help";
    if (job.previous) node("p", "Continuación de un encargo anterior.", details);
    if (job.files.length) {
      node("p", "Archivos nuevos o modificados", details);
      const list = node("ul", "", details);
      for (const file of job.files) node("li", file, list);
    }
    const actions = node("div", "", details);
    actions.className = "day-decision-actions";
    if (job.status === "running") {
      actionButton(actions, "Avisarme al terminar", async () => {
        await api("conditions", "POST", { kind: "pro", target: job.id });
        message.textContent = "Aviso guardado.";
        await loadConditions();
      });
    } else {
      const link = node("a", "Retomar en el chat", actions);
      link.href = "/?resume_pro=" + encodeURIComponent(job.id);
    }
  }
  if (jobs.length > 5) container.append(older);
}

async function loadConditions() {
  const { items } = await api("conditions");
  const container = $("#conditionItems");
  container.replaceChildren();
  const waiting = items.filter(item => item.state === "waiting");
  const triggered = items.filter(item => item.state === "triggered").slice(0, 3);
  if (!waiting.length && !triggered.length) {
    emptyState(container, "Sin avisos por condición", "Vigila un correo, un hilo o tu próximo encargo Pro.", "◷");
  }
  for (const item of [...waiting, ...triggered]) {
    const card = row(container, item.title, item.state === "waiting" ? "En espera" : "Avisado");
    if (item.state === "waiting") {
      const actions = node("div", "", card.querySelector(".day-row-copy"));
      actions.className = "day-decision-actions";
      actionButton(actions, "Cancelar aviso", async () => {
        await api("conditions/" + encodeURIComponent(item.id), "DELETE");
        await loadConditions();
      });
    }
  }
}

$("#reloadProHistory").onclick = (event) => run(event.currentTarget, loadProHistory);
$("#newCondition").onclick = () => {
  openDecision("Avísame cuando…");
  const form = node("form", "", decisionContent);
  const label = node("label", "Condición", form);
  const kind = node("select", "", label);
  for (const [value, text] of [["incoming", "Llegue un correo de alguien"], ["pro", "Termine el próximo encargo Pro"]]) {
    node("option", text, kind).value = value;
  }
  const sender = input(form, "Remitente", "sender", "", "email");
  sender.maxLength = 254;
  const subject = input(form, "Asunto contiene (opcional)", "subject", "");
  subject.required = false;
  subject.maxLength = 200;
  kind.onchange = () => {
    sender.required = kind.value === "incoming";
    sender.parentElement.hidden = subject.parentElement.hidden = !sender.required;
  };
  const save = node("button", "Guardar aviso", form);
  save.className = "day-primary";
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    decisionError.textContent = "";
    try {
      const payload = kind.value === "incoming"
        ? { kind: "incoming", target: sender.value, subject: subject.value }
        : { kind: "pro" };
      await api("conditions", "POST", payload);
      decisionDialog.close();
      await loadConditions();
    } catch (error) {
      decisionError.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
};
function proposalsEmpty() {
  if (!$("#proposals").children.length) emptyState($("#proposals"), "Nada por revisar, por ahora", "Aquí aparecerán las fechas detectadas en tus correos y las sesiones de estudio que prepares.");
}
$("#dayDate").textContent = new Intl.DateTimeFormat("es-EC", { weekday: "long", day: "numeric", month: "long", timeZone: zone }).format(new Date());
const mobileDayLayout = window.matchMedia("(max-width: 760px)");
const mobileSections = new Set(["overview", "mailReview", "finances", "agenda", "ideas", "consumption", "connections"]);
function sectionFromHash(hash = location.hash) {
  const value = (hash || "#overview").slice(1);
  return mobileSections.has(value) ? value : null;
}
function selectSection() {
  const mobileSection = sectionFromHash() || "overview";
  $("#mailReview").hidden = mobileSection !== "mailReview";
  $("#consumption").hidden = mobileSection !== "consumption";
  document.body.classList.toggle("mobile-day-tabs-ready", mobileDayLayout.matches);
  if (mobileDayLayout.matches) document.body.dataset.daySection = mobileSection;
  else delete document.body.dataset.daySection;
  for (const link of document.querySelectorAll(".day-navigation a")) {
    const selected = mobileDayLayout.matches
      ? sectionFromHash(link.hash) === mobileSection
      : link.hash === (location.hash || "#overview");
    link.classList.toggle("selected", selected);
    if (selected) link.setAttribute("aria-current", "location"); else link.removeAttribute("aria-current");
  }
}
function showMobileSection(hash, moveToNavigation = false) {
  const section = sectionFromHash(hash) || "overview";
  history.replaceState(null, "", `#${section}`);
  selectSection();
  void loadSectionData(section);
  if (moveToNavigation) {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}
document.addEventListener("click", (event) => {
  if (!mobileDayLayout.matches) return;
  const link = event.target.closest('a[href^="#"]');
  if (!link || !sectionFromHash(link.hash)) return;
  event.preventDefault();
  showMobileSection(link.hash, true);
});
window.addEventListener("hashchange", () => {
  selectSection();
  if (sectionFromHash() === "mailReview") void loadMailReview();
});
mobileDayLayout.addEventListener("change", selectSection);
selectSection();
const financeSummary = $(".finance-summary");
const financeSummaryToggle = $("#financeSummaryToggle");
function updateFinanceSummaryToggle(expanded) {
  financeSummary.classList.toggle("expanded", expanded);
  financeSummaryToggle.setAttribute("aria-expanded", String(expanded));
  financeSummaryToggle.firstChild.textContent = expanded ? "Ocultar desglose " : "Ver desglose completo ";
}
financeSummaryToggle.addEventListener("click", () => {
  updateFinanceSummaryToggle(financeSummaryToggle.getAttribute("aria-expanded") !== "true");
});
const financeDisclosureSections = [
  ...document.querySelectorAll(".finance-layout > section"),
  ...document.querySelectorAll(".finance-intelligence > section"),
];
for (const section of financeDisclosureSections) {
  const heading = section.querySelector(".finance-subheading");
  const toggle = node("button", "+", heading);
  toggle.type = "button";
  toggle.className = "finance-collapse";
  toggle.setAttribute("aria-label", `Mostrar ${heading.querySelector("h3")?.textContent || "sección"}`);
  toggle.addEventListener("click", () => {
    const collapsed = section.dataset.collapsed !== "true";
    section.dataset.collapsed = String(collapsed);
    toggle.textContent = collapsed ? "+" : "−";
    toggle.setAttribute("aria-expanded", String(!collapsed));
  });
}
function syncFinanceDisclosures() {
  const groups = [document.querySelectorAll(".finance-layout > section"), document.querySelectorAll(".finance-intelligence > section")];
  for (const sections of groups) sections.forEach((section, index) => {
    const collapsed = mobileDayLayout.matches ? index !== 0 : false;
    section.dataset.collapsed = String(collapsed);
    const toggle = section.querySelector(".finance-collapse");
    toggle.textContent = collapsed ? "+" : "−";
    toggle.setAttribute("aria-expanded", String(!collapsed));
  });
  if (!mobileDayLayout.matches) updateFinanceSummaryToggle(true);
  else updateFinanceSummaryToggle(false);
}
mobileDayLayout.addEventListener("change", syncFinanceDisclosures);
syncFinanceDisclosures();
for (const metric of document.querySelectorAll(".day-metrics strong")) {
  new MutationObserver(() => {
    metric.classList.remove("metric-pulse");
    requestAnimationFrame(() => metric.classList.add("metric-pulse"));
  }).observe(metric, { childList: true, characterData: true, subtree: true });
}
if (!(window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
  const revealObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) {
      entry.target.classList.add("is-visible");
      revealObserver.unobserve(entry.target);
    }
  }, { threshold: .08, rootMargin: "0px 0px 40px" });
  for (const [index, element] of [...document.querySelectorAll(".day-panel, .day-metrics :is(a,button)")].entries()) {
    element.classList.add("reveal-ready");
    element.style.transitionDelay = `${Math.min(index % 5, 4) * 45}ms`;
    revealObserver.observe(element);
  }
}
function input(form, label, name, value, type = "text") { const l = node("label", label, form); const e = node("input", "", l); e.name = name; e.type = type; e.value = value; e.required = true; return e; }
function localTime(value) { if (!value) return ""; return new Date(new Date(value).getTime() - 5 * 3600000).toISOString().slice(0, 16); }
const financeKind = { purchase: "Compra", transfer: "Transferencia", withdrawal: "Retiro", interest: "Ingreso", refund: "Reverso", manual: "Manual" };
let financeData = null;
function money(value) { const amount = Number(value); return Number.isFinite(amount) ? amount.toLocaleString("es-EC", { style: "currency", currency: "USD" }) : "$—"; }
function dateInZone(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: zone }).formatToParts(value);
  const part = (name) => parts.find(item => item.type === name)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
const financeManualPanel = $("#financeManualPanel");
const financeManualForm = $("#financeManual");
function resetFinanceManual() {
  financeManualForm.reset();
  financeManualForm.elements.identifier.value = "";
  financeManualForm.elements.version.value = "";
  financeManualForm.elements.occurred_on.value = dateInZone();
  financeManualForm.elements.direction.value = "income";
  financeManualForm.elements.category.value = "otros";
  $("#financeManualTitle").textContent = "Agregar movimiento manual";
  $("#financeManualSave").textContent = "Guardar movimiento";
  $("#financeManualCancel").hidden = true;
}
function editFinanceManual(transaction) {
  financeManualPanel.open = true;
  financeManualForm.elements.identifier.value = transaction.id;
  financeManualForm.elements.version.value = transaction.version;
  financeManualForm.elements.direction.value = transaction.direction;
  financeManualForm.elements.amount.value = transaction.amount;
  financeManualForm.elements.occurred_on.value = transaction.occurred_at.slice(0, 10);
  financeManualForm.elements.merchant.value = transaction.merchant;
  financeManualForm.elements.category.value = transaction.category;
  financeManualForm.elements.note.value = transaction.description || "";
  $("#financeManualTitle").textContent = "Editar movimiento manual";
  $("#financeManualSave").textContent = "Guardar cambios";
  $("#financeManualCancel").hidden = false;
  financeManualPanel.scrollIntoView({ behavior: "smooth", block: "center" });
}
resetFinanceManual();
async function selectedFinance() {
  const selectedMonth = $("#financeMonth").value;
  return api("finance/query", "POST", { month: selectedMonth || "" });
}
async function saveFinance(transaction, category, included, button, merchant = null, rememberMerchant = false) {
  await run(button, async () => {
    await api(`finance/transactions/${encodeURIComponent(transaction.id)}`, "PATCH", { version: transaction.version, category, included, merchant, remember_merchant: rememberMerchant });
    renderFinance(await selectedFinance());
    message.textContent = included ? "Movimiento actualizado." : "Movimiento excluido del total mensual.";
  });
}
function renderFinanceSignals(parent, items, emptyTitle, emptyDescription, renderer) {
  parent.replaceChildren();
  for (const item of items) renderer(item, parent);
  if (!items.length) emptyState(parent, emptyTitle, emptyDescription, "◇");
}
function renderFinance(data) {
  financeData = data;
  $("#financeMonth").value = data.month;
  $("#financeExport").href = `/api/organizer/finance/export.csv?month=${encodeURIComponent(data.month)}`;
  $("#spentTotal").textContent = money(data.total_spent);
  $("#spentCaption").firstChild.textContent = `${data.transaction_count} movimientos · `;
  $("#financeTotal").textContent = money(data.total_spent);
  $("#financeProjection").textContent = money(data.projection.amount);
  $("#financeProjectionCaption").textContent = data.projection.days_elapsed
    ? `${data.projection.days_elapsed} de ${data.projection.days_total} días observados`
    : "Mes futuro · todavía sin ritmo de gasto";
  $("#financeBudgetRemaining").textContent = data.budget.configured ? money(data.budget.remaining) : "$—";
  $("#financeBudgetCaption").textContent = data.budget.configured
    ? `${data.budget.used_percent}% de ${money(data.budget.limit)} utilizado`
    : "Configura un límite mensual";
  $("#financeSavings").textContent = data.profile.configured ? money(data.profile.projected_savings) : "$—";
  $("#financeSavingsCaption").textContent = data.profile.configured
    ? data.profile.goal_progress === null ? "Sin meta de ahorro definida" : `${data.profile.goal_progress}% de la meta proyectado`
    : "Configura ingreso y meta";
  $("#financePurchases").textContent = money(data.purchases);
  $("#financeTransfers").textContent = money(data.transfers);
  $("#financeCash").textContent = money(data.withdrawals);
  $("#financeIncome").textContent = money(data.income);
  const comparison = data.comparison;
  $("#financeComparison").textContent = comparison.available
    ? `${comparison.direction === "up" ? "↑" : comparison.direction === "down" ? "↓" : "="} ${money(comparison.difference)} frente a ${comparison.previous_month}${comparison.percent === null ? "" : ` · ${comparison.percent}%`}`
    : comparison.partial ? "Historial anterior parcial · sin comparación" : "Aún no hay un mes anterior comparable";
  const accounts = data.accounts.filter(account => account.messages);
  const syncing = accounts.some(account => account.syncing);
  $("#financeStatus").textContent = accounts.length
    ? `${accounts.map(account => account.email).join(", ")} · ${syncing ? "completando historial en segundo plano" : "historial local actualizado"}`
    : "No hay notificaciones bancarias reconocidas en las cuentas conectadas.";
  $("#financeReviewCount").textContent = data.review_count ? `${data.review_count} POR REVISAR` : "TODO REVISADO";
  $("#financeDisclaimer").textContent = data.disclaimer;
  const categories = $("#financeCategories"); categories.replaceChildren();
  for (const category of data.categories) {
    const item = node("article", "", categories); item.className = "finance-category";
    const heading = node("div", "", item); node("strong", category.name, heading); node("span", money(category.total), heading);
    const share = category.budget_configured ? Math.min(100, category.budget_used_percent) : category.share;
    const bar = node("i", "", item); bar.style.setProperty("--finance-share", `${Math.max(2, share)}%`); bar.dataset.status = category.budget_status;
    node("small", category.budget_configured
      ? `${category.count} movimientos · ${category.budget_used_percent}% de ${money(category.budget)}`
      : `${category.count} movimientos · ${category.share}% del gasto`, item);
  }
  if (!data.categories.length) emptyState(categories, "Sin gastos clasificados", "Los consumos reconocidos del mes aparecerán aquí.", "$");
  const transactions = $("#financeTransactions"); transactions.replaceChildren();
  for (const transaction of data.transactions) {
    const item = node("article", "", transactions); item.className = "finance-transaction";
    if (!transaction.included) item.dataset.included = "false";
    if (transaction.needs_review) item.dataset.review = "true";
    const top = node("div", "", item); top.className = "finance-transaction-main";
    const copy = node("div", "", top); copy.className = "finance-transaction-copy";
    const title = node(transaction.url ? "a" : "span", transaction.merchant, copy);
    if (transaction.url) { title.href = transaction.url; title.target = "_blank"; title.rel = "noopener"; }
    const date = new Date(transaction.occurred_at).toLocaleDateString("es-EC", { day: "2-digit", month: "short", timeZone: zone });
    node("small", `${transaction.bank} · ${financeKind[transaction.kind] || transaction.kind} · ${date}`, copy);
    if (transaction.description) node("small", transaction.description, copy).className = "finance-transaction-note";
    const amount = node("strong", `${transaction.direction === "income" ? "+" : ""}${money(transaction.amount)}`, top); amount.className = transaction.direction === "income" ? "finance-income" : "";
    const controls = node("div", "", item); controls.className = "finance-controls";
    const select = node("select", "", controls); select.setAttribute("aria-label", `Categoría de ${transaction.merchant}`);
    for (const option of data.category_options) { const element = node("option", option.name, select); element.value = option.id; element.selected = option.id === transaction.category; }
    const toggle = node("button", transaction.included ? "Excluir del total" : "Incluir en el total", controls); toggle.type = "button";
    select.onchange = () => void saveFinance(transaction, select.value, transaction.included, select);
    toggle.onclick = () => void saveFinance(transaction, select.value, !transaction.included, toggle);
    if (transaction.manual) {
      const edit = node("button", "Editar", controls); edit.type = "button"; edit.onclick = () => editFinanceManual(transaction);
      const remove = node("button", "Eliminar", controls); remove.type = "button"; remove.className = "finance-delete";
      remove.onclick = () => { if (confirm(`¿Eliminar el movimiento manual “${transaction.merchant}”?`)) void run(remove, async () => { await api(`finance/manual/${encodeURIComponent(transaction.id)}/delete`, "POST", { version: transaction.version }); renderFinance(await selectedFinance()); resetFinanceManual(); message.textContent = "Movimiento manual eliminado."; }); };
    } else {
      const rename = node("button", "Corregir comercio", controls); rename.type = "button";
      rename.onclick = () => { const value = prompt("Nombre correcto del comercio. Se recordará para movimientos equivalentes.", transaction.merchant); if (value?.trim() && value.trim() !== transaction.merchant) void saveFinance(transaction, select.value, transaction.included, rename, value.trim(), true); };
    }
    if (transaction.needs_review) { const flag = node("span", "REVISAR", controls); flag.className = "finance-review"; }
  }
  if (!data.transactions.length) emptyState(transactions, "Todavía no hay movimientos", "Jarvis mostrará aquí pagos, transferencias y retiros reconocidos en tus correos.", "$");
  const maxHistory = Math.max(1, ...data.history.map(item => Number(item.total)));
  renderFinanceSignals($("#financeHistory"), data.history, "Sin tendencia todavía", "El historial crecerá sin volver a descargar correos ya archivados.", (item, parent) => {
    const bar = node("article", "", parent); bar.className = "finance-history-item"; if (item.selected) bar.dataset.selected = "true";
    node("span", item.month, bar); const track = node("i", "", bar); track.style.setProperty("--history-height", `${Math.max(4, Number(item.total) / maxHistory * 100)}%`); node("strong", money(item.total), bar);
  });
  renderFinanceSignals($("#financeRecurring"), data.recurring, "Sin recurrencias confirmadas", "Se necesitan al menos dos cargos separados por unas cuatro semanas.", (item, parent) => {
    const card = node("article", "", parent); node("strong", item.merchant, card); node("span", `${money(item.monthly_estimate)} al mes · ${item.occurrences} apariciones`, card); node("small", `Próxima fecha estimada: ${item.next_estimated} · confianza ${item.confidence === "high" ? "alta" : "media"}`, card);
  });
  renderFinanceSignals($("#financeAlerts"), data.alerts, "Nada inusual detectado", "Jarvis compara importes con tu historial local; esto no es una alerta bancaria.", (item, parent) => {
    const card = node("article", "", parent); card.className = "finance-alert"; node("strong", `${item.merchant} · ${money(item.amount)}`, card); node("span", item.reason, card); if (item.baseline) node("small", `Referencia histórica: ${money(item.baseline)}`, card);
  });
  $("#financeProfile").elements.monthly_income.value = data.profile.monthly_income;
  $("#financeProfile").elements.savings_goal.value = data.profile.savings_goal;
}
let latestBackupName = "";
const localConsole = ["127.0.0.1", "localhost"].includes(location.hostname);
function renderReliability(data) {
  const container = $("#reliabilityChecks"); container.replaceChildren();
  const checks = [...(data.services || []), ...(data.recovery?.checks || [])];
  for (const check of checks) {
    const item = node("article", "", container); item.dataset.status = check.status;
    node("i", "", item); const copy = node("div", "", item); node("strong", check.name, copy); node("small", check.detail, copy);
  }
  latestBackupName = data.recovery?.backups?.[0]?.name || "";
  $("#resourceMode").elements.resource_mode.value = data.settings.resource_mode;
  $("#reliabilityStatus").textContent = `Comprobación ${data.status === "ok" ? "correcta" : data.status === "warning" ? "con observaciones" : "con errores"} · ${data.recovery?.duration_ms ?? 0} ms`;
}
async function loadReliability() {
  if (!localConsole) {
    $("#reliabilityStatus").textContent = "El diagnóstico detallado solo se ejecuta desde la computadora principal.";
    return;
  }
  renderReliability(await api("reliability"));
}
let draftsLoaded = false;
let financeLoaded = false;
let financeLoading = null;
let reliabilityLoaded = false;
let proposalOffset = 0;
let proposalTotal = 0;
let proposalsLoading = false;
const proposalPageSize = mobileDayLayout.matches ? 4 : 6;

async function loadFinance(force = false) {
  if (financeLoaded && !force) return financeData;
  if (financeLoading) return financeLoading;
  $("#financeStatus").textContent = "Actualizando tu resumen financiero…";
  financeLoading = api("finance")
    .then((data) => {
      renderFinance(data);
      financeLoaded = true;
      return data;
    })
    .catch((error) => {
      $("#financeStatus").textContent = "No se pudo cargar el resumen financiero.";
      throw error;
    })
    .finally(() => { financeLoading = null; });
  return financeLoading;
}

function updateProposalControls() {
  const more = $("#proposalsMore");
  const status = $("#proposalsStatus");
  const visible = $("#proposals").children.length;
  more.hidden = proposalOffset >= proposalTotal;
  more.disabled = proposalsLoading;
  status.textContent = proposalTotal
    ? `${Math.min(visible, proposalTotal)} de ${proposalTotal} propuestas visibles`
    : "Sin propuestas pendientes";
}

function proposalResolved(form) {
  form.remove();
  proposalOffset = Math.max(0, proposalOffset - 1);
  proposalTotal = Math.max(0, proposalTotal - 1);
  proposalsEmpty();
  updateProposalControls();
}

function renderProposal(p) {
  const form = node("form", "", $("#proposals"));
  form.dataset.proposalId = p.id;
  node("h3", p.title, form);
  node("p", p.quote ? `Correo: “${p.quote}”` : "Sesión de estudio", form);
  node("p", p.warning, form);
  input(form, "Título", "title", p.title);
  const allDay = input(form, "Todo el día", "all_day", "", "checkbox");
  allDay.required = false;
  allDay.checked = p.all_day;
  const start = input(form, "Inicio", "start_at", p.all_day ? p.start_at : localTime(p.start_at), p.all_day ? "date" : "datetime-local");
  const end = input(form, "Fin (en todo el día: día siguiente)", "end_at", p.all_day ? p.end_at : localTime(p.end_at), p.all_day ? "date" : "datetime-local");
  allDay.onchange = () => {
    for (const element of [start, end]) {
      element.type = allDay.checked ? "date" : "datetime-local";
      element.value = "";
    }
  };
  const reminders = input(form, "Avisos: minutos antes, separados por coma", "reminders", p.reminders.join(","));
  reminders.required = false;
  const save = node("button", p.published ? "Actualizar evento en Calendar" : "Guardar en Calendar", form);
  save.className = "day-primary";
  form.onsubmit = (event) => {
    event.preventDefault();
    void run(save, async () => {
      await api(`proposals/${encodeURIComponent(p.id)}/publish`, "POST", {
        title: form.elements.title.value,
        start_at: allDay.checked ? start.value : start.value + ":00-05:00",
        end_at: allDay.checked ? end.value : end.value + ":00-05:00",
        all_day: allDay.checked,
        reminders: reminders.value ? reminders.value.split(",").map(Number) : [],
        revision: p.revision,
      });
      proposalResolved(form);
      message.textContent = "Evento guardado en Google Calendar.";
    });
  };
  const discard = node("button", "Descartar propuesta", form);
  discard.type = "button";
  discard.onclick = () => run(discard, async () => {
    await api(`proposals/${encodeURIComponent(p.id)}`, "DELETE");
    proposalResolved(form);
  });
}

async function loadProposals({ reset = false } = {}) {
  if (proposalsLoading) return;
  if (reset) {
    proposalOffset = 0;
    proposalTotal = 0;
    draftsLoaded = false;
  }
  if (draftsLoaded && proposalOffset >= proposalTotal) return;
  proposalsLoading = true;
  updateProposalControls();
  try {
    const data = await api(`proposals?offset=${proposalOffset}&limit=${proposalPageSize}`);
    if (!draftsLoaded) $("#proposals").replaceChildren();
    for (const proposal of data.items) renderProposal(proposal);
    proposalOffset += data.items.length;
    proposalTotal = data.total;
    draftsLoaded = true;
    proposalsEmpty();
  } finally {
    proposalsLoading = false;
    updateProposalControls();
  }
}

async function ensureReliability() {
  if (reliabilityLoaded) return;
  await loadReliability();
  reliabilityLoaded = true;
}

async function loadSectionData(section) {
  try {
    if (section === "mailReview") await loadMailReview();
    if (section === "finances") await loadFinance();
    if (section === "agenda") await loadProposals();
    if (section === "connections") await ensureReliability();
  } catch (error) {
    message.textContent = error.message;
  }
}

const mailReviewList = $("#mailReviewList");
const mailReviewStatus = $("#mailReviewStatus");
const mailReviewBack = $("#mailReviewBack");
const mailReviewNext = $("#mailReviewNext");
const mailReviewRefresh = $("#mailReviewRefresh");
let mailReviewPath = [null];
let mailReviewCursor = null;
let mailReviewBusy = false;
let mailReviewLoaded = false;

async function loadMailReview(path = mailReviewPath, { force = false, success = "" } = {}) {
  if (mailReviewBusy || (mailReviewLoaded && path === mailReviewPath && !force)) return;
  mailReviewBusy = true;
  mailReviewList.setAttribute("aria-busy", "true");
  mailReviewStatus.textContent = "Cargando correos…";
  mailReviewRefresh.disabled = mailReviewBack.disabled = mailReviewNext.disabled = true;
  try {
    const cursor = path.at(-1);
    const query = new URLSearchParams({ limit: "20" });
    if (cursor) {
      query.set("before_received", cursor.received);
      query.set("before_id", cursor.id);
    }
    const page = await api("mail-review?" + query);
    mailReviewList.replaceChildren();
    for (const item of page.items) renderMailReviewItem(item);
    mailReviewPath = path;
    mailReviewCursor = page.next;
    mailReviewLoaded = true;
    mailReviewBack.hidden = path.length === 1;
    mailReviewNext.hidden = !page.next;
    mailReviewStatus.textContent = success || (page.items.length ? "" : (
      cursor ? "Llegaste al final de la lista." : "No hay correos por revisar."
    ));
  } catch (error) {
    mailReviewStatus.textContent = error.message;
  } finally {
    mailReviewBusy = false;
    mailReviewList.setAttribute("aria-busy", "false");
    mailReviewRefresh.disabled = mailReviewBack.disabled = mailReviewNext.disabled = false;
  }
}

function renderMailReviewItem(item) {
  const entry = node("li", "", mailReviewList);
  const copy = node("div", "", entry);
  node("strong", item.subject || "Sin asunto", copy);
  const received = item.received && Number.isFinite(Date.parse(item.received)) ? dateText(item.received) : "";
  node("small", [item.sender, received].filter(Boolean).join(" · "), copy);
  const actions = node("div", "", entry);
  actions.className = "day-decision-actions";
  actionButton(actions, "Abrir correo", () => openInbox("mail", item.id, { detailOnly: true }));
  const discard = node("button", "Descartar", actions);
  discard.type = "button";
  discard.className = "day-dismiss";
  discard.title = "Retirar de Mi día";
  discard.onclick = async () => {
    if (mailReviewBusy || discard.disabled) return;
    const path = mailReviewPath;
    const wasFocused = document.activeElement === discard;
    discard.disabled = true;
    try {
      await mailDecision({ mail_id: item.id, version: item.version }, "dismiss");
      if (path === mailReviewPath) {
        const adjacent = entry.nextElementSibling || entry.previousElementSibling;
        entry.remove();
        if (wasFocused) (adjacent?.querySelector("button") || mailReviewRefresh).focus();
        mailReviewStatus.textContent = "Correo descartado de Mi día.";
        if (!mailReviewList.children.length) {
          await loadMailReview(path, { force: true, success: "Correo descartado de Mi día." });
        }
      }
      void refresh().catch(() => {});
    } catch (error) {
      if (error.status === 409) {
        await loadMailReview(mailReviewPath, { force: true, success: "El correo cambió. Revisa la versión actualizada." });
      } else mailReviewStatus.textContent = error.message;
    } finally {
      discard.disabled = false;
    }
  };
}

mailReviewRefresh.onclick = () => void loadMailReview([null]);
mailReviewBack.onclick = () => void loadMailReview(mailReviewPath.slice(0, -1));
mailReviewNext.onclick = () => {
  if (mailReviewCursor) void loadMailReview([...mailReviewPath, mailReviewCursor]);
};

async function refresh() {
  let data;
  try { data = await api("overview"); }
  catch (error) { $("#syncStatus").textContent = "Sin conexión con Jarvis"; $("#syncStatus").dataset.state = "offline"; throw error; }
  $("#syncStatus").textContent = "Actualizado " + new Date().toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", timeZone: zone });
  $("#syncStatus").dataset.state = "ready";
  for (const [id, items] of [["eventCount", data.events], ["captureCount", data.captures]]) $("#" + id).textContent = items.length;
  setInboxCounts(data.inbox_counts);
  $("#mailCount").textContent = data.mail_review_count ?? data.inbox_counts.mail;
  const projects = $("#appaProjects");
  projects.replaceChildren();
  if (data.appa.error) node("p", data.appa.error, projects).className = "day-help";
  if (!data.projects?.length) node("p", "No hay proyectos activos en la última copia de Appa.", projects).className = "day-help";
  for (const project of data.projects || []) {
    const item = row(projects, project.name, project.target_date || "", "APPA");
    actionButton(item.querySelector(".day-row-copy"), "Ver radar", () => openRadar(project.id));
  }
  for (const name of ["priorities", "events", "captures"]) $("#" + name).replaceChildren();
  inFocus.clear();
  for (const item of data.priorities) if (item.mail_id || item.task_id) inFocus.add(item.mail_id || item.task_id);
  for (const item of data.priorities) renderDecision(item);
  if (!data.priorities.length) emptyState($("#priorities"), "Tu día empieza aquí", "Guarda una idea o conecta tu agenda para reunir aquí tus próximos pasos.", "◎");
  for (const e of data.events) {
    const allDay = e.start_at?.length === 10;
    const date = new Date(allDay ? e.start_at + "T12:00:00-05:00" : e.start_at);
    const validDate = !Number.isNaN(date.getTime());
    const detail = allDay ? "Todo el día" : validDate ? date.toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", timeZone: zone }) + " · Quito" : "Fecha por confirmar";
    const item = row($("#events"), e.title, detail, /google/i.test(e.source) ? "GOOGLE CALENDAR" : "APPA");
    const stamp = node("div", validDate ? date.toLocaleDateString("es-EC", { day: "2-digit", month: "short", timeZone: zone }) : "—", item); stamp.className = "day-event-date"; item.prepend(stamp);
    if (validDate) node("small", date.toLocaleDateString("es-EC", { weekday: "long", timeZone: zone }), stamp);
  }
  if (!data.events.length) emptyState($("#events"), "Tu agenda, en un solo lugar", "Los eventos de Appa aparecerán aquí. También puedes conectar Google Calendar.", "◷");
  if (data.calendar.error) node("p", data.calendar.error, $("#events")).className = "day-help";
  for (const c of data.captures) {
    const card = row($("#captures"), c.text, c.due_at ? dateText(c.due_at) : "", { idea: "Idea", task: "Tarea de Appa", project: "Proyecto" }[c.destination]);
    const actions = node("div", "", card.querySelector(".day-row-copy"));
    actions.className = "day-decision-actions";
    if (c.image) imageLink(actions, c.id);
    if (c.project_id) actionButton(actions, "Ver radar", () => openRadar(c.project_id));
    if (c.task_id) actionButton(actions, "Ver tarea", () => openInbox("tasks", c.task_id));
    actionButton(actions, "Hecho", async () => { await api(`captures/${encodeURIComponent(c.id)}`, "DELETE"); await refresh(); });
  }
  const settings = data.followup_settings;
  for (const k of ["after_days", "repeat_hours"]) $("#followups").elements[k].value = settings[k];
  $("#followups").elements.enabled.checked = settings.enabled;
  $("#calendarStatus").textContent = data.calendar.accounts.map(a => a.email).join(", ") || "Calendar todavía no está conectado.";
  if (data.calendar.error) $("#calendarStatus").textContent += " · " + data.calendar.error;
  if (data.finance) renderFinance(data.finance);
  $("#backupStatus").textContent = data.recovery.backups?.length ? `Último respaldo: ${new Date(data.recovery.backups[0].created * 1000).toLocaleString()}` : "El primer respaldo se prepara automáticamente.";
  latestBackupName = data.recovery.backups?.[0]?.name || latestBackupName;
}
let captureKey = crypto.randomUUID();
const queueKey = "jarvis-quick-captures-v1";
function queue() { try { return JSON.parse(localStorage.getItem(queueKey) || "[]"); } catch { return []; } }
let flushing = false;
function renderQueue() {
  let container = $("#offlineCaptures");
  if (!container) { container = node("div", "", $("#capture").parentElement); container.id = "offlineCaptures"; }
  container.replaceChildren();
  for (const entry of queue()) {
    const row = node("article", `${entry.text} · ${entry.error || "Pendiente de sincronizar"}`, container);
    const edit = node("button", "Editar captura pendiente", row);
    edit.onclick = () => { $("#capture").elements.text.value = entry.text; $("#capture").elements.due.value = ""; captureKey = crypto.randomUUID(); localStorage.setItem(queueKey, JSON.stringify(queue().filter(e => e.request_id !== entry.request_id))); renderQueue(); };
  }
}
async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    for (const entry of queue()) {
      if (entry.error) continue;
      try { await api("captures", "POST", entry); localStorage.setItem(queueKey, JSON.stringify(queue().filter(e => e.request_id !== entry.request_id))); }
      catch (error) { if (error.status === 400 || error.status === 422) { localStorage.setItem(queueKey, JSON.stringify(queue().map(e => e.request_id === entry.request_id ? { ...e, error: error.message } : e))); } else break; }
    }
  } finally { flushing = false; renderQueue(); }
}
$("#capture").onsubmit = (event) => { event.preventDefault(); const form = event.currentTarget; void run(form.querySelector("button"), async () => { const entry = { text: form.elements.text.value, request_id: captureKey, due_at: form.elements.due.value ? new Date(form.elements.due.value).toISOString() : null }; const pending = queue(); if (pending.length >= 100) throw new Error("Hay 100 capturas sin sincronizar; conecta Jarvis primero."); if (!pending.some(e => e.request_id === captureKey)) pending.push(entry); localStorage.setItem(queueKey, JSON.stringify(pending)); await flush(); const offline = queue().some(e => e.request_id === captureKey); message.textContent = offline ? "Guardado en este dispositivo; pendiente de sincronizar con Jarvis." : "Captura guardada."; form.reset(); captureKey = crypto.randomUUID(); if (!offline) await refresh(); }); };
$("#refresh").onclick = (e) => run(e.currentTarget, async () => {
  const reloadProposals = draftsLoaded;
  const reloadFinance = financeLoaded;
  await api("refresh", "POST");
  await flush();
  await refresh();
  await Promise.all([
    reloadProposals ? loadProposals({ reset: true }) : Promise.resolve(),
    reloadFinance ? loadFinance(true) : Promise.resolve(),
  ]);
});
$("#financeMonth").onchange = (e) => { void run(e.currentTarget, async () => renderFinance(await selectedFinance())); };
$("#financeManualCancel").onclick = () => resetFinanceManual();
$("#financeManual").onsubmit = (e) => { e.preventDefault(); const form = e.currentTarget; void run($("#financeManualSave"), async () => {
  const identifier = form.elements.identifier.value;
  const payload = {
    version: form.elements.version.value,
    direction: form.elements.direction.value,
    amount: form.elements.amount.value.replace(",", "."),
    occurred_on: form.elements.occurred_on.value,
    merchant: form.elements.merchant.value.trim(),
    category: form.elements.category.value,
    note: form.elements.note.value.trim(),
  };
  await api(identifier ? `finance/manual/${encodeURIComponent(identifier)}` : "finance/manual", identifier ? "PUT" : "POST", payload);
  $("#financeMonth").value = payload.occurred_on.slice(0, 7);
  renderFinance(await selectedFinance());
  resetFinanceManual();
  financeManualPanel.open = false;
  message.textContent = identifier ? "Movimiento manual actualizado." : "Movimiento manual guardado.";
}); };
$("#financeBudget").onsubmit = (e) => { e.preventDefault(); const form = e.currentTarget; void run(form.querySelector("button"), async () => { await api("finance/budget", "PUT", { category: form.elements.category.value, monthly_limit: form.elements.monthly_limit.value.replace(",", ".") }); renderFinance(await selectedFinance()); message.textContent = "Presupuesto actualizado."; }); };
$("#financeProfile").onsubmit = (e) => { e.preventDefault(); const form = e.currentTarget; void run(form.querySelector("button"), async () => { await api("finance/profile", "PUT", { monthly_income: form.elements.monthly_income.value.replace(",", "."), savings_goal: form.elements.savings_goal.value.replace(",", ".") }); renderFinance(await selectedFinance()); message.textContent = "Meta financiera actualizada."; }); };
$("#study").onsubmit = (e) => { e.preventDefault(); const f = e.currentTarget; void run(f.querySelector("button"), async () => { const payload = Object.fromEntries(new FormData(f)); for (const k of ["sessions", "minutes", "start_hour", "end_hour"]) payload[k] = Number(payload[k]); const result = await api("study", "POST", payload); message.textContent = `${result.slots.length} sesiones propuestas. Faltan ${result.missing}. ${result.warning}`; await refresh(); await loadProposals({ reset: true }); }); };
$("#followups").onsubmit = (e) => { e.preventDefault(); const f = e.currentTarget; void run(f.querySelector("button"), async () => { await api("followups", "PUT", { enabled: f.elements.enabled.checked, after_days: Number(f.elements.after_days.value), repeat_hours: Number(f.elements.repeat_hours.value) }); message.textContent = "Seguimiento guardado."; }); };
$("#connect").onclick = (e) => run(e.target, async () => { const tab = window.open("about:blank", "_blank"); try { const data = await api("calendar/connect", "POST"); if (tab) tab.location = data.url; else location.href = data.url; } catch (error) { tab?.close(); throw error; } });
$("#disconnect").onclick = (e) => run(e.target, async () => { if (confirm("¿Desconectar Calendar? Los eventos guardados en Google se conservarán.")) { await api("calendar", "DELETE"); await refresh(); } });
async function spotifyRequest(path, method = "GET") {
  const response = await fetch("/api/spotify/" + path, { method, cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.detail || "No pude consultar Spotify.");
  return result;
}
async function loadSpotify() {
  const state = await spotifyRequest("status");
  $("#spotifyStatus").textContent = state.connected ? "Conectado" :
    !state.configured ? "Falta configurar el Client ID de Spotify en Jarvis." :
    state.can_connect ? "Spotify todavía no está conectado." : "Conecta Spotify desde tu computadora.";
  $("#spotifyConnect").hidden = !state.configured || !state.can_connect;
  $("#spotifyConnect").textContent = state.connected ? "Volver a conectar" : "Conectar Spotify";
  $("#spotifyDisconnect").hidden = !state.connected || !state.can_connect;
}
$("#spotifyConnection").addEventListener("toggle", () => {
  if ($("#spotifyConnection").open) {
    void loadSpotify().catch(error => { $("#spotifyStatus").textContent = error.message; });
  }
});
$("#spotifyRefresh").onclick = e => run(e.target, loadSpotify);
$("#spotifyConnect").onclick = e => run(e.target, async () => {
  const { url } = await spotifyRequest("connect", "POST");
  const link = document.createElement("a");
  link.href = url;
  if (window.__JARVIS_DESKTOP__) {
    link.target = "_blank";
    link.rel = "noopener";
    $("#spotifyStatus").textContent = "Autoriza en el navegador y vuelve a comprobar la conexión.";
  }
  link.click();
});
$("#spotifyDisconnect").onclick = e => run(e.target, async () => {
  if (confirm("¿Desconectar Spotify de Jarvis?")) {
    await spotifyRequest("connection", "DELETE");
    await loadSpotify();
  }
});
const spotifyReturn = new URLSearchParams(location.search).get("spotify");
if (spotifyReturn) {
  $("#spotifyConnection").open = true;
  if (spotifyReturn === "error") message.textContent = "Spotify no se conectó. Inténtalo otra vez.";
  history.replaceState(null, "", "/organizer#connections");
}
$("#backup").onclick = (e) => run(e.target, async () => { const result = await api("backups", "POST"); message.textContent = result.verified ? "Respaldo cifrado creado y verificado." : "Respaldo cifrado creado."; await refresh(); await loadReliability(); reliabilityLoaded = true; });
$("#diagnose").onclick = (e) => run(e.target, async () => { await loadReliability(); reliabilityLoaded = true; message.textContent = "Diagnóstico de confiabilidad actualizado."; });
$("#verifyBackup").onclick = (e) => run(e.target, async () => { if (!latestBackupName) throw new Error("Todavía no existe un respaldo para verificar."); const result = await api(`backups/${encodeURIComponent(latestBackupName)}/verify`, "POST"); message.textContent = `Respaldo verificado: ${result.files} archivos y ${result.databases} bases de datos íntegros.`; await loadReliability(); });
$("#resourceMode").onsubmit = (e) => { e.preventDefault(); const form = e.currentTarget; void run(form.querySelector("button"), async () => { await api("reliability/settings", "PUT", { resource_mode: form.elements.resource_mode.value }); message.textContent = "Modo de actividad guardado."; await loadReliability(); }); };
async function worker() { if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("Este navegador no admite avisos. En iPhone abre Jarvis desde la pantalla de inicio."); await navigator.serviceWorker.register("/service-worker.js"); return navigator.serviceWorker.ready; }
$("#push").onclick = (e) => run(e.target, async () => { const registration = await worker(); const data = await api("push"); const key = Uint8Array.from(atob(data.public_key.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - data.public_key.length % 4) % 4)), c => c.charCodeAt(0)); const subscription = await registration.pushManager.getSubscription() || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); await api("push", "POST", subscription.toJSON()); $("#pushStatus").textContent = "Avisos activados en este dispositivo."; });
$("#pushTest").onclick = (e) => run(e.target, async () => { await api("push/test", "POST"); $("#pushStatus").textContent = "Prueba en cola. Respeta el horario de silencio; puede tardar unos segundos."; });
$("#pushOff").onclick = (e) => run(e.target, async () => { const data = await api("push"); for (const s of data.subscriptions) await api("push/" + s.id, "DELETE"); const registration = await worker(); await (await registration.pushManager.getSubscription())?.unsubscribe(); $("#pushStatus").textContent = "Avisos desactivados."; });
let recorder, recordingStream;
$("#dictate").onclick = (e) => { if (recorder?.state === "recording") { recorder.stop(); return; } void run(e.target, async () => { recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true }); const chunks = []; recorder = new MediaRecorder(recordingStream); recorder.ondataavailable = (event) => chunks.push(event.data); recorder.onstop = async () => { recordingStream.getTracks().forEach(t => t.stop()); e.target.textContent = "Dictar"; const body = new FormData(); body.append("audio", new Blob(chunks, { type: recorder.mimeType }), "capture.webm"); try { const response = await fetch("/api/organizer/transcribe", { method: "POST", body }); const data = await response.json(); if (!response.ok) throw new Error(data.detail || "No se pudo transcribir"); $("#capture").elements.text.value = data.text; } catch (error) { message.textContent = error.message; } }; recorder.start(); e.target.textContent = "Terminar dictado"; setTimeout(() => { if (recorder?.state === "recording") recorder.stop(); }, 60000); }); };
window.addEventListener("online", () => void flush());
$("#proposalsMore").onclick = (event) => run(event.currentTarget, () => loadProposals());

function observeDeferredSections() {
  if (!("IntersectionObserver" in window)) return;
  const deferred = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      deferred.unobserve(entry.target);
      void loadSectionData(entry.target.dataset.lazySection);
    }
  }, { rootMargin: "320px 0px", threshold: 0.01 });
  for (const [selector, section] of [["#finances", "finances"], [".day-proposals", "agenda"], ["#connections", "connections"]]) {
    const target = $(selector);
    target.dataset.lazySection = section;
    deferred.observe(target);
  }
}

void flush().then(async () => {
  await refresh();
  const delivery = new URLSearchParams(location.search).get("delivery");
  if (delivery && /^[a-f0-9]{32}$/.test(delivery)) void api("delivery/" + delivery).then(showDelivery).catch(error => { message.textContent = error.message; });
  void Promise.all([loadProHistory(), loadConditions()]).catch((error) => {
    $("#proHistoryItems").querySelector(".day-empty")?.remove();
    $("#conditionItems").querySelector(".day-empty")?.remove();
    message.textContent = error.message;
  });
  observeDeferredSections();
  void loadSectionData(sectionFromHash() || "overview");
  const idle = window.requestIdleCallback || ((callback) => window.setTimeout(callback, 900));
  idle(() => void loadFinance().catch((error) => { message.textContent = error.message; }), { timeout: 2200 });
}).catch(error => { message.textContent = error.message + " Puedes guardar una captura para sincronizar después."; });

let dayRevisions;
let checkingChanges = false;
async function checkDayChanges() {
  if (document.hidden || checkingChanges) return;
  checkingChanges = true;
  try {
    const latest = await api("changes");
    if (!decisionDialog.open && !inboxDialog.open && (!dayRevisions ||
        dayRevisions.organizer !== latest.organizer || dayRevisions.mail !== latest.mail)) {
      await refresh();
      if (!dayRevisions || dayRevisions.organizer !== latest.organizer) await loadProHistory();
      dayRevisions = latest;
    }
  } catch { /* Keep the last successful view while offline. */ }
  finally { checkingChanges = false; }
}
window.setInterval(checkDayChanges, 4500);
document.addEventListener("visibilitychange", checkDayChanges);

if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/service-worker.js").catch(() => {});
