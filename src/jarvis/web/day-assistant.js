"use strict";

const assistantParams = new URLSearchParams(location.search);

function decisionSection(title, entries, render, empty = "") {
  const section = node("section", "", decisionContent);
  section.className = "day-assistant-section";
  node("h3", title, section);
  for (const entry of entries) render(section, entry);
  if (!entries.length && empty) node("p", empty, section).className = "day-help";
}

function openRecordFromDecision(tab, identifier) {
  decisionDialog.close();
  return openInbox(tab, identifier);
}

async function openBrief() {
  const [data, preferences] = await Promise.all([api("brief"), api("brief/settings")]);
  openDecision("Antes de salir");
  node("p", new Intl.DateTimeFormat("es-EC", { dateStyle: "full", timeZone: zone }).format(new Date(data.date + "T12:00:00-05:00")), decisionContent).className = "day-source";
  if (data.appa.error || data.calendar.error) node("p", "Algunas conexiones muestran su última copia.", decisionContent).className = "day-help";
  decisionSection("Próximos compromisos", data.events, (parent, item) => row(parent, item.title, item.all_day ? "Todo el día" : dateText(item.start_at), item.source), "No veo más compromisos para hoy.");
  if (data.changes.length) decisionSection("Cambios en la agenda", data.changes, (parent, item) => node("p", item, parent));
  if (data.conflicts.length) decisionSection("Cruces de horario", data.conflicts, (parent, item) => node("p", item.join(" · "), parent));
  decisionSection("Pendientes con fecha", data.tasks, (parent, item) => {
    actionButton(row(parent, item.title, item.due).querySelector(".day-row-copy"), "Ver tarea", () => openRecordFromDecision("tasks", item.id));
  }, "No veo tareas vencidas o con fecha para hoy.");
  if (data.mail.length) decisionSection("Correo para revisar", data.mail, (parent, item) => {
    actionButton(row(parent, item.subject, "").querySelector(".day-row-copy"), "Abrir correo", () => openRecordFromDecision("mail", item.id));
  });
  const form = node("form", "", decisionContent);
  form.className = "day-assistant-section";
  node("h3", "Aviso antes de salir", form);
  const toggle = node("label", "Avisarme en este dispositivo", form);
  toggle.className = "day-toggle";
  const enabled = node("input", "", toggle);
  enabled.type = "checkbox";
  enabled.checked = preferences.enabled;
  const time = input(form, "Hora de Ecuador", "time", preferences.time, "time");
  node("p", "Usa los avisos ya activados para este dispositivo en Conexiones.", form).className = "day-help";
  const save = node("button", "Guardar horario", form);
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await api("brief/settings", "PUT", { enabled: enabled.checked, time: time.value });
      decisionError.textContent = "";
      save.textContent = "Horario guardado";
    } catch (error) { decisionError.textContent = error.message; }
    finally { save.disabled = false; }
  };
}

function imageLink(parent, identifier) {
  const button = node("button", "Ver captura", parent);
  button.type = "button";
  button.setAttribute("aria-expanded", "false");
  const preview = node("img", "", parent);
  preview.className = "day-share-preview";
  preview.alt = "Captura compartida";
  preview.hidden = true;
  button.onclick = () => {
    if (!preview.hasAttribute("src")) {
      preview.src = "/api/organizer/shared-capture/" + encodeURIComponent(identifier) + "/image";
    }
    preview.hidden = !preview.hidden;
    button.textContent = preview.hidden ? "Ver captura" : "Ocultar captura";
    button.setAttribute("aria-expanded", String(!preview.hidden));
  };
}

async function openRadar(identifier) {
  const data = await api("radar/" + encodeURIComponent(identifier));
  openDecision("Radar · " + data.project.name);
  if (data.project.target_date) node("p", "Fecha objetivo · " + dateText(data.project.target_date), decisionContent).className = "day-source";
  if (data.project.description) node("p", data.project.description, decisionContent).className = "day-help";
  if (data.error) node("p", data.error, decisionContent).className = "day-help";
  decisionSection("Tareas · " + data.completed + " completadas", data.tasks, (parent, item) => {
    actionButton(row(parent, item.title, item.due).querySelector(".day-row-copy"), "Ver tarea", () => openRecordFromDecision("tasks", item.id));
  }, "No hay tareas pendientes vinculadas.");
  actionButton(decisionContent, "Planificar entrega para este proyecto", () => openDeliveryForm({
    project_id: data.project.id, project_name: data.project.name, reason: data.project.target_date,
  }));
  if (data.mail.length) decisionSection("Correos vinculados", data.mail, (parent, item) => {
    actionButton(row(parent, item.subject, "").querySelector(".day-row-copy"), "Abrir correo", () => openRecordFromDecision("mail", item.id));
  });
  if (data.blocks.length) decisionSection("Bloques de trabajo", data.blocks, (parent, item) => row(parent, item.title, dateText(item.start_at)));
  if (data.captures.length) decisionSection("Capturas", data.captures, (parent, item) => {
    const card = row(parent, item.text, "");
    if (item.image) imageLink(card, item.id);
  });
  decisionSection("Encargos Pro", data.jobs, (parent, item) => row(parent, item.title, { completed: "Completado", running: "En curso", needs_input: "Pendiente de información", failed: "Falló", interrupted: "Interrumpido" }[item.status]), "Aún no hay encargos vinculados.");
  if (data.available_jobs.length) {
    const select = node("select", "", decisionContent);
    select.setAttribute("aria-label", "Encargo Pro");
    for (const job of data.available_jobs) {
      const option = node("option", job.title, select);
      option.value = job.id;
    }
    actionButton(decisionContent, "Vincular encargo", async () => {
      await api("radar/" + encodeURIComponent(data.project.id) + "/jobs", "POST", { job_id: select.value });
      await openRadar(data.project.id);
    });
  }
}

function showReschedule(plan) {
  openDecision("Reacomodar agenda");
  const actions = node("div", "", decisionContent);
  actions.className = "day-tool-actions";
  for (const [label, mode] of [["Mover bloques de hoy", "day"], ["Buscar cruces", "conflicts"]]) {
    actionButton(actions, label, async () => showReschedule(await api("reschedule", "POST", { mode })));
  }
  if (!plan) return;
  if (plan.warning || !plan.moves.length) node("p", plan.warning || "No encontré bloques de preparación que pueda mover.", decisionContent).className = "day-help";
  for (const title of plan.unplaced || []) node("p", "Sin espacio antes de la entrega: " + title, decisionContent).className = "day-help";
  if (!plan.moves.length) return;
  if (plan.state === "saved") {
    node("p", "Los bloques elegidos ya están actualizados en Appa.", decisionContent).className = "day-help";
    return;
  }
  node("p", "Elige los bloques que quieres mover y revisa su nuevo horario.", decisionContent).className = "day-help";
  const options = node("div", "", decisionContent);
  const save = actionButton(decisionContent, "Guardar cambios en Appa", async () => {
    const selected = [...options.querySelectorAll("input:checked")].map(input => input.value);
    decisionError.textContent = "";
    if (!selected.length) { decisionError.textContent = "Elige al menos un bloque."; return; }
    try {
      showReschedule(await api("reschedule/" + plan.id + "/approve", "POST", { selected }));
      await refresh();
    } catch (error) { decisionError.textContent = error.message; }
  });
  save.classList.add("day-primary");
  for (const move of plan.moves) {
    const label = node("label", "", options);
    label.className = "day-plan-option";
    const box = node("input", "", label);
    box.type = "checkbox"; box.value = move.id;
    box.checked = plan.state === "saving" && plan.selected.includes(move.id);
    box.disabled = plan.state === "saving";
    const copy = node("span", "", label);
    node("strong", move.title, copy);
    node("small", dateText(move.previous) + " → " + dateText(move.start_at), copy);
    node("small", "Entrega · " + move.due, copy);
  }
}

async function renderSharedDraft(draft) {
  if (!draft || !/^[a-f0-9]{32}$/.test(draft.request_id)) return;
  const data = await api("overview");
  openDecision("Guardar contenido compartido");
  if (draft.image) {
    const preview = node("img", "", decisionContent);
    preview.className = "day-share-preview";
    preview.alt = "Vista previa de la captura";
    preview.src = "data:image/jpeg;base64," + draft.image;
  }
  const form = node("form", "", decisionContent);
  const textLabel = node("label", "Texto o enlace", form);
  const text = node("textarea", draft.text, textLabel);
  text.maxLength = 3800;
  const target = node("select", "", node("label", "Guardar como", form));
  for (const [value, label] of [["idea", "Idea"], ["task", "Tarea en Appa"], ["project", "Captura de un proyecto"]]) {
    node("option", label, target).value = value;
  }
  const projectLabel = node("label", "Proyecto de Appa", form);
  const projects = node("select", "", projectLabel);
  projects.setAttribute("aria-label", "Proyecto de Appa");
  node("option", "Elige un proyecto", projects).value = "";
  for (const project of data.projects) node("option", project.name, projects).value = project.id;
  const updateDestination = () => {
    projectLabel.hidden = target.value !== "project";
    projects.required = target.value === "project";
  };
  target.onchange = updateDestination;
  updateDestination();
  const footer = node("div", "", form);
  footer.className = "day-tool-actions";
  const save = node("button", "Guardar", footer);
  save.className = "day-primary";
  const discard = actionButton(footer, "Descartar captura", () => {
    if (confirm("¿Descartar este contenido compartido?")) {
      decisionDialog.close();
      window.JarvisNative?.finishShare(draft.request_id);
    }
  });
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = discard.disabled = true;
    decisionError.textContent = "";
    try {
      await api("shared-capture", "POST", { request_id: draft.request_id, text: text.value, image: draft.image, destination: target.value, project_id: projects.value });
      decisionDialog.close();
      window.JarvisNative?.finishShare(draft.request_id);
      message.textContent = "Captura guardada.";
      await refresh();
    } catch (error) { decisionError.textContent = error.message; }
    finally { save.disabled = discard.disabled = false; }
  };
}

$("#openBrief").onclick = (event) => void run(event.currentTarget, openBrief);
$("#openReschedule").onclick = () => showReschedule();
window.addEventListener("message", (event) => {
  if (!assistantParams.has("shared") || event.source !== null || typeof event.data !== "string") return;
  let draft;
  try { draft = JSON.parse(event.data); } catch { return; }
  if (!draft) return;
  void renderSharedDraft(draft).catch(error => {
    message.textContent = error.message;
    $("#sharedUnlock").hidden = error.status !== 401;
  });
});
async function requestPendingCapture() {
  if (assistantParams.has("shared")) {
    const status = await fetch("/api/remote/status").then(response => response.json());
    if (status.remote && !status.authenticated) $("#sharedUnlock").hidden = false;
    else window.JarvisNative?.requestShare();
  }
}
if (assistantParams.has("shared")) {
  window.addEventListener("online", () => void requestPendingCapture().catch(() => {}));
}
const initialDayAssistant = async () => {
  const radar = assistantParams.get("radar");
  const plan = assistantParams.get("reschedule");
  if (assistantParams.has("brief")) await openBrief();
  if (assistantParams.has("move")) showReschedule();
  if (radar && /^[a-z0-9-]{1,128}$/i.test(radar)) await openRadar(radar);
  if (plan && /^[a-f0-9]{32}$/.test(plan)) showReschedule(await api("reschedule/" + plan));
  await requestPendingCapture();
};
void initialDayAssistant().catch(error => { message.textContent = error.message; });
