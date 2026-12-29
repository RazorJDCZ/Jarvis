(() => {
  const strip = document.getElementById("serviceUsageStrip");
  const stripLabel = document.getElementById("usageStripLabel");
  const stripValues = document.getElementById("usageStripValues");
  const panel = document.getElementById("consumption");
  const quotas = document.getElementById("serviceUsageQuotas");
  const grid = document.getElementById("serviceUsageGrid");
  const updated = document.getElementById("serviceUsageUpdated");
  const activity = document.getElementById("serviceUsageActivity");
  const unlock = document.getElementById("serviceUsageUnlock");
  const numbers = new Intl.NumberFormat("es-EC", { maximumFractionDigits: 2 });
  const clock = new Intl.DateTimeFormat("es-EC", { hour: "numeric", minute: "2-digit" });
  const date = new Intl.DateTimeFormat("es-EC", { weekday: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  let timer, request;
  let active = false;

  function element(tag, content, className) {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function meter(value, label) {
    const bar = element("meter");
    bar.min = 0;
    bar.max = 100;
    bar.value = value;
    bar.setAttribute("aria-label", label);
    bar.textContent = `${numbers.format(value)} %`;
    return bar;
  }

  function duration(minutes, index, compact = false) {
    if (!minutes) {
      if (compact) return index ? "sec." : "princ.";
      return index ? "Ventana secundaria" : "Ventana principal";
    }
    if (minutes % 1440 === 0) return `${minutes / 1440} días`;
    if (minutes % 60 === 0) return `${minutes / 60} h`;
    return `${minutes} min`;
  }

  function quotaStatus(quota) {
    if (quota.state === "disabled") return "Sin configurar";
    if (quota.state === "permission_required") return "La clave de voz no permite consultar el saldo.";
    if (quota.state === "stale") return "Último saldo recibido · actualización pendiente";
    if (quota.state === "current") return "Saldo de la cuenta";
    return "Saldo temporalmente no disponible";
  }

  function quotaCard(title, quota) {
    const card = element("article", "", "service-usage-card");
    card.append(element("h3", title), element("p", quotaStatus(quota), "service-usage-meta"));
    return card;
  }

  function percentage(value) {
    return `${numbers.format(Math.round(value * 100) / 100)} %`;
  }

  function stripReading(label, used, stale) {
    const chip = element("span", "", "usage-strip-reading");
    chip.append(element("span", label), element("strong", percentage(used)));
    if (stale) {
      chip.dataset.stale = "true";
      chip.append(element("span", " · última lectura", "usage-sr-only"));
    }
    return chip;
  }

  function renderStrip({ codex, elevenlabs }) {
    const buckets = codex.buckets || [];
    const account = buckets.find(bucket => bucket.name === "Codex") || buckets[0];
    const readings = (account?.windows || []).map((windowData, index) =>
      stripReading(
        `Codex ${duration(windowData.minutes, index, true)}`,
        100 - windowData.remaining,
        codex.state === "stale",
      )
    );
    if (elevenlabs.limit) {
      readings.push(stripReading("ElevenLabs", 100 * elevenlabs.used / elevenlabs.limit,
        elevenlabs.state === "stale"));
    }
    stripValues.replaceChildren(...readings);
    stripLabel.textContent = "Cuota usada";
    strip.hidden = readings.length === 0;
  }

  function renderDay({ codex, elevenlabs, services, updated_at: timestamp }) {
    unlock.hidden = true;

    const codexCard = quotaCard("Codex", codex);
    for (const bucket of codex.buckets ?? []) {
      if (bucket.name !== "Codex") codexCard.append(element("p", bucket.name, "service-usage-meta"));
      bucket.windows.forEach((windowData, index) => {
        const label = duration(windowData.minutes, index);
        const row = element("div", "", "service-usage-window");
        row.append(element("strong", `${percentage(windowData.remaining)} restante`),
          ` · ${label}`, meter(windowData.remaining, `${bucket.name} · ${label}`));
        if (windowData.resets_at) {
          row.append(element("p", `Se renueva ${date.format(windowData.resets_at * 1000)}`, "service-usage-meta"));
        }
        codexCard.append(row);
      });
    }
    const elevenCard = quotaCard("ElevenLabs", elevenlabs);
    if (elevenlabs.limit) {
      const row = element("div", "", "service-usage-window");
      row.append(element("strong", `${numbers.format(elevenlabs.remaining)} créditos restantes`),
        meter(100 * elevenlabs.remaining / elevenlabs.limit, "Saldo de ElevenLabs"),
        element("p", `${numbers.format(elevenlabs.used)} de ${numbers.format(elevenlabs.limit)} usados`, "service-usage-meta"));
      if (elevenlabs.resets_at) {
        row.append(element("p", `Se renueva ${date.format(elevenlabs.resets_at * 1000)}`, "service-usage-meta"));
      }
      elevenCard.append(row);
    }
    quotas.replaceChildren(codexCard, elevenCard);
    const cards = (services ?? []).map(({ name, group, metrics }) => {
      const card = element("article", "", "service-usage-card");
      const heading = element("div", "", "service-usage-card-title");
      heading.append(element("h4", name), element("span", group === "Conectado" ? "Externo" : group));
      card.append(heading);
      const list = element("dl", "", "service-usage-metrics");
      for (const { label, value } of metrics) {
        const row = element("div");
        row.append(element("dt", label), element("dd", numbers.format(value)));
        list.append(row);
      }
      card.append(list);
      return card;
    });
    grid.replaceChildren(...cards);
    activity.hidden = !services;
    setDayStatus(services ? `Actualizado ${clock.format(new Date(timestamp))}` : "Registro de actividad no disponible");
  }

  function setDayStatus(message) {
    if (updated.textContent !== message) updated.textContent = message;
  }

  function schedule() {
    clearTimeout(timer);
    if (active && !document.hidden) timer = setTimeout(refresh, 15000);
  }

  async function refresh() {
    if (!active || document.hidden || request) return;
    const controller = new AbortController();
    request = controller;
    const deadline = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("/api/usage", { cache: "no-store", signal: controller.signal });
      if ([401, 403].includes(response.status)) {
        if (request === controller) lock();
        return;
      }
      if (!response.ok) throw new Error("Usage unavailable");
      const data = await response.json();
      if (request !== controller) return;
      if (strip) renderStrip(data);
      if (panel) renderDay(data);
    } catch {
      if (request !== controller) return;
      if (strip && !strip.hidden) stripLabel.textContent = "Última cuota usada";
      if (panel) setDayStatus(quotas.children.length ? "Últimos datos recibidos" : "Consumo temporalmente no disponible");
    } finally {
      clearTimeout(deadline);
      if (request === controller) {
        request = undefined;
        schedule();
      }
    }
  }

  function setActive(visible) {
    if (active === visible) return;
    active = visible;
    clearTimeout(timer);
    if (visible) void refresh();
    else {
      request?.abort();
      request = undefined;
    }
  }

  function lock() {
    setActive(false);
    if (strip) {
      strip.hidden = true;
      stripValues.replaceChildren();
    }
    if (panel) {
      quotas.replaceChildren();
      grid.replaceChildren();
      activity.hidden = true;
      unlock.hidden = false;
      setDayStatus("Sesión protegida");
    }
  }

  if (strip) {
    window.addEventListener("jarvis:usage-lock", lock);
    window.addEventListener("jarvis:usage-ready", () => setActive(true));
  }
  if (panel && "IntersectionObserver" in window) {
    // The mobile tabs set display:none for other sections. Desktop loads the
    // full report only when the section actually approaches the viewport.
    new IntersectionObserver(([entry]) => setActive(entry.isIntersecting), {
      rootMargin: "80px",
    }).observe(panel);
  } else if (panel) {
    setActive(true);
  }

  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer);
    if (!document.hidden) void refresh();
  });
})();
