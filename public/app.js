const form = document.querySelector("#tickerForm");
const input = document.querySelector("#tickerInput");
const suggestionsPanel = document.querySelector("#tickerSuggestions");
const body = document.querySelector("#comparisonBody");
const tableHead = document.querySelector("thead");
const tickerCount = document.querySelector("#tickerCount");
const lastUpdated = document.querySelector("#lastUpdated");
const sessionMeta = document.querySelector("#sessionMeta");
const refreshAllButton = document.querySelector("#refreshAllButton");
const clearButton = document.querySelector("#clearButton");
const autoRefreshToggle = document.querySelector("#autoRefreshToggle");
const toast = document.querySelector("#toast");

const STORAGE_KEY = "marketCompareTickers";
const REFRESH_MS = 60_000;
const TABLE_COLUMN_COUNT = 11;
const RATING_POINTS = {
  excellent: 100,
  good: 80,
  fair: 60,
  weak: 40,
  poor: 20
};
const INVESTMENT_WEIGHTS = {
  peg: 20,
  forwardPe: 10,
  revenueGrowth: 15,
  epsGrowth: 15,
  roic: 10,
  grossMargin: 10,
  operatingMargin: 10,
  debtEquity: 5,
  currentRatio: 5
};
const state = {
  order: [],
  rows: new Map(),
  timer: null,
  suggestions: [],
  highlightedSuggestion: -1,
  suggestionAbort: null,
  suggestionTimer: null,
  sort: null,
  draggedTicker: null,
  dropTargetTicker: null,
  dropAfterTarget: false
};

const priceFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2
});
const compactFormatter = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2
});
const numberFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2
});
const ratioFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2
});
const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric"
});
const timeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit"
});

hydrate();
render();
syncAutoRefresh();

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await addTicker(input.value);
});

input.addEventListener("input", () => {
  queueSuggestions(input.value);
});

input.addEventListener("keydown", (event) => {
  if (suggestionsPanel.hidden || !state.suggestions.length) return;

  if (event.key === "ArrowDown") {
    event.preventDefault();
    state.highlightedSuggestion = (state.highlightedSuggestion + 1) % state.suggestions.length;
    renderSuggestions();
  }

  if (event.key === "ArrowUp") {
    event.preventDefault();
    state.highlightedSuggestion =
      (state.highlightedSuggestion - 1 + state.suggestions.length) % state.suggestions.length;
    renderSuggestions();
  }

  if (event.key === "Enter") {
    event.preventDefault();
    const choice = state.suggestions[Math.max(0, state.highlightedSuggestion)];
    if (choice) {
      addTicker(choice.symbol, { preferredSymbol: choice.symbol });
    }
  }

  if (event.key === "Escape") {
    closeSuggestions();
  }
});

suggestionsPanel.addEventListener("mousedown", (event) => {
  event.preventDefault();
});

suggestionsPanel.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-symbol]");
  if (!button) return;
  addTicker(button.dataset.symbol, { preferredSymbol: button.dataset.symbol });
});

document.addEventListener("click", (event) => {
  if (!form.contains(event.target)) closeSuggestions();
});

refreshAllButton.addEventListener("click", () => {
  refreshAll();
});

clearButton.addEventListener("click", () => {
  state.order = [];
  state.rows.clear();
  state.sort = null;
  persist();
  render();
  showToast("Table cleared.");
});

autoRefreshToggle.addEventListener("change", syncAutoRefresh);

tableHead.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-sort]");
  if (!button) return;
  sortRows(button.dataset.sort);
});

body.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const ticker = button.dataset.ticker;
  const action = button.dataset.action;

  if (action === "remove") {
    state.order = state.order.filter((item) => item !== ticker);
    state.rows.delete(ticker);
    persist();
    render();
    showToast(`${ticker} removed.`);
  }

  if (action === "refresh") {
    loadTicker(ticker, { silent: false });
  }
});

body.addEventListener("dragstart", (event) => {
  const row = event.target.closest("tr[data-ticker]");
  if (!row || !row.draggable) return;
  state.draggedTicker = row.dataset.ticker;
  row.classList.add("dragging");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", state.draggedTicker);
});

body.addEventListener("dragover", (event) => {
  const row = event.target.closest("tr[data-ticker]");
  if (!row || !state.draggedTicker || row.dataset.ticker === state.draggedTicker) return;
  event.preventDefault();
  clearDragMarkers();
  row.classList.add("drag-over");
  event.dataTransfer.dropEffect = "move";
});

body.addEventListener("drop", (event) => {
  const row = event.target.closest("tr[data-ticker]");
  if (!row || !state.draggedTicker || row.dataset.ticker === state.draggedTicker) return;
  event.preventDefault();
  const rect = row.getBoundingClientRect();
  const insertAfter = event.clientY > rect.top + rect.height / 2;
  moveTicker(state.draggedTicker, row.dataset.ticker, insertAfter);
});

body.addEventListener("dragend", () => {
  state.draggedTicker = null;
  state.dropTargetTicker = null;
  clearDragMarkers();
});

body.addEventListener("pointerdown", (event) => {
  const handle = event.target.closest(".drag-handle");
  const row = handle?.closest("tr[data-ticker]");
  if (!row) return;

  state.draggedTicker = row.dataset.ticker;
  state.dropTargetTicker = null;
  state.dropAfterTarget = false;
  row.classList.add("dragging");
  document.body.classList.add("is-dragging-row");
  event.preventDefault();
});

document.addEventListener("pointermove", (event) => {
  if (!state.draggedTicker) return;
  const row = document.elementFromPoint(event.clientX, event.clientY)?.closest("tr[data-ticker]");
  if (!row || row.dataset.ticker === state.draggedTicker) return;

  const rect = row.getBoundingClientRect();
  state.dropTargetTicker = row.dataset.ticker;
  state.dropAfterTarget = event.clientY > rect.top + rect.height / 2;
  clearDragMarkers();
  row.classList.add("drag-over");
});

document.addEventListener("pointerup", () => {
  if (!state.draggedTicker) return;
  const sourceTicker = state.draggedTicker;
  const targetTicker = state.dropTargetTicker;
  const insertAfter = state.dropAfterTarget;

  state.draggedTicker = null;
  state.dropTargetTicker = null;
  state.dropAfterTarget = false;
  document.body.classList.remove("is-dragging-row");
  clearDragMarkers();

  if (targetTicker && targetTicker !== sourceTicker) {
    moveTicker(sourceTicker, targetTicker, insertAfter);
  }
});

function hydrate() {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  saved.filter(Boolean).forEach((ticker) => {
    state.order.push(ticker);
    state.rows.set(ticker, { status: "loading", ticker });
  });
  state.order.forEach((ticker) => loadTicker(ticker, { silent: true }));
}

async function addTicker(rawTicker, options = {}) {
  const attemptedTicker = normalizeTicker(rawTicker);
  const resolved = options.preferredSymbol
    ? { symbol: options.preferredSymbol, corrected: false }
    : await resolveTicker(rawTicker);
  const ticker = normalizeTicker(resolved?.symbol || rawTicker);

  if (!ticker) {
    showToast("Enter a valid ticker.");
    return;
  }
  if (state.rows.has(ticker)) {
    showToast(`${ticker} is already in the table.`);
    input.value = "";
    return;
  }

  state.order.push(ticker);
  state.rows.set(ticker, { status: "loading", ticker });
  input.value = "";
  closeSuggestions();
  persist();
  render();
  if (resolved?.corrected && attemptedTicker && attemptedTicker !== ticker) {
    showToast(`Corrected ${attemptedTicker} to ${ticker}.`);
  }
  loadTicker(ticker, { silent: false });
}

async function resolveTicker(rawTicker) {
  const normalized = normalizeTicker(rawTicker);
  if (!normalized) return null;

  const suggestions = await getSuggestions(rawTicker).catch(() => []);
  const exact = suggestions.find((item) => normalizeTicker(item.symbol) === normalized);
  if (exact) {
    return { symbol: exact.symbol, corrected: false };
  }

  const best = suggestions[0];
  const runnerUp = suggestions[1];
  const isClearCorrection = best && best.confidence >= 45 && (!runnerUp || best.confidence - runnerUp.confidence >= 8);
  if (best && (best.confidence >= 62 || isClearCorrection)) {
    return { symbol: best.symbol, corrected: true };
  }

  return { symbol: normalized, corrected: false };
}

async function loadTicker(ticker, { silent }) {
  const existing = state.rows.get(ticker) || { ticker };
  state.rows.set(ticker, { ...existing, status: "loading", error: null });
  render();

  try {
    const response = await fetch(`/api/analyze?ticker=${encodeURIComponent(ticker)}`);
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Market data is unavailable.");
    }
    state.rows.set(ticker, {
      ticker,
      status: "ready",
      data: payload,
      refreshedAt: new Date()
    });
    updateMeta();
    if (!silent) showToast(`${ticker} updated.`);
  } catch (error) {
    state.rows.set(ticker, {
      ticker,
      status: "error",
      error: error.message || "Unable to load ticker."
    });
    if (!silent) showToast(`${ticker}: ${error.message || "Unable to load ticker."}`);
  } finally {
    if (state.sort) {
      state.order.sort((a, b) => compareRows(a, b, state.sort.key, state.sort.direction));
      persist();
    }
    render();
  }
}

function queueSuggestions(value) {
  window.clearTimeout(state.suggestionTimer);
  const query = value.trim();

  if (query.length < 2) {
    closeSuggestions();
    return;
  }

  state.suggestionTimer = window.setTimeout(async () => {
    try {
      const suggestions = await getSuggestions(query);
      state.suggestions = suggestions;
      state.highlightedSuggestion = suggestions.length ? 0 : -1;
      renderSuggestions();
    } catch {
      closeSuggestions();
    }
  }, 180);
}

async function getSuggestions(query) {
  if (state.suggestionAbort) {
    state.suggestionAbort.abort();
  }

  state.suggestionAbort = new AbortController();
  const response = await fetch(`/api/suggest?q=${encodeURIComponent(query)}`, {
    signal: state.suggestionAbort.signal
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || "Unable to load suggestions.");
  }
  return Array.isArray(payload.suggestions) ? payload.suggestions : [];
}

function renderSuggestions() {
  input.setAttribute("aria-expanded", state.suggestions.length ? "true" : "false");
  if (!state.suggestions.length) {
    suggestionsPanel.hidden = true;
    suggestionsPanel.innerHTML = "";
    return;
  }

  suggestionsPanel.hidden = false;
  suggestionsPanel.innerHTML = state.suggestions.map((item, index) => `
    <button class="suggestion-item ${index === state.highlightedSuggestion ? "active" : ""}" type="button" role="option" aria-selected="${index === state.highlightedSuggestion}" data-symbol="${escapeAttr(item.symbol)}">
      <span class="suggestion-symbol">${escapeHtml(item.symbol)}</span>
      <span>
        <strong>${escapeHtml(item.name || item.symbol)}</strong>
        <span class="suggestion-name">${escapeHtml(item.exchange || "Market")}</span>
      </span>
      <span class="suggestion-meta">${escapeHtml(item.asset || "Stock")}</span>
    </button>
  `).join("");
}

function closeSuggestions() {
  window.clearTimeout(state.suggestionTimer);
  if (state.suggestionAbort) {
    state.suggestionAbort.abort();
    state.suggestionAbort = null;
  }
  state.suggestions = [];
  state.highlightedSuggestion = -1;
  suggestionsPanel.hidden = true;
  suggestionsPanel.innerHTML = "";
  input.setAttribute("aria-expanded", "false");
}

function sortRows(key) {
  const current = state.sort;
  const defaultDirection = ["ticker", "index", "earnings"].includes(key) ? "asc" : "desc";
  const direction = current?.key === key
    ? current.direction === "asc" ? "desc" : "asc"
    : defaultDirection;

  state.sort = { key, direction };
  state.order.sort((a, b) => compareRows(a, b, key, direction));
  persist();
  render();
  showToast(`Sorted ${sortLabel(key)} ${direction === "asc" ? "ascending" : "descending"}.`);
}

function compareRows(aTicker, bTicker, key, direction) {
  const a = sortableValue(state.rows.get(aTicker), key);
  const b = sortableValue(state.rows.get(bTicker), key);
  const multiplier = direction === "asc" ? 1 : -1;
  const aMissing = a === null || a === undefined || a === "";
  const bMissing = b === null || b === undefined || b === "";

  if (aMissing && bMissing) return aTicker.localeCompare(bTicker);
  if (aMissing) return 1;
  if (bMissing) return -1;
  if (typeof a === "number" && typeof b === "number") return (a - b) * multiplier;
  return String(a).localeCompare(String(b), undefined, { numeric: true }) * multiplier;
}

function sortableValue(row, key) {
  const data = row?.data;
  const indicators = data?.indicators;
  if (key === "ticker") return row?.ticker || "";
  if (!data) return null;

  return {
    index: data.index,
    price: data.price,
    rsi: indicators?.rsi,
    macd: indicators?.macd?.line,
    finvizScore: investmentScoreForData(data).sortValue,
    rvol: indicators?.rvol,
    vwap: indicators?.vwap,
    cr: data.fundamentals?.currentRatio,
    support: indicators?.support?.[0],
    ma20: indicators?.ma20,
    earnings: data.earnings?.date || data.earnings?.label
  }[key] ?? null;
}

function moveTicker(sourceTicker, targetTicker, insertAfter) {
  const nextOrder = state.order.filter((ticker) => ticker !== sourceTicker);
  const targetIndex = nextOrder.indexOf(targetTicker);
  if (targetIndex === -1) return;

  nextOrder.splice(targetIndex + (insertAfter ? 1 : 0), 0, sourceTicker);
  state.order = nextOrder;
  state.sort = null;
  persist();
  render();
  showToast(`${sourceTicker} moved.`);
}

function clearDragMarkers() {
  body.querySelectorAll(".dragging, .drag-over").forEach((row) => {
    row.classList.remove("dragging", "drag-over");
  });
}

function sortLabel(key) {
  return {
    ticker: "ticker",
    index: "index",
    price: "price",
    rsi: "RSI",
    macd: "MACD",
    finvizScore: "Investment Score",
    rvol: "RVOL",
    vwap: "VWAP",
    cr: "Current Ratio",
    support: "support",
    ma20: "moving average",
    earnings: "earnings"
  }[key] || key;
}

function updateSortHeaders() {
  tableHead.querySelectorAll("th[aria-sort]").forEach((th) => {
    const button = th.querySelector("button[data-sort]");
    const icon = button?.querySelector("[data-lucide]");
    const active = button && state.sort?.key === button.dataset.sort;
    th.setAttribute("aria-sort", active ? state.sort.direction === "asc" ? "ascending" : "descending" : "none");
    button?.classList.toggle("active", Boolean(active));
    if (icon) {
      icon.setAttribute("data-lucide", active ? state.sort.direction === "asc" ? "arrow-up" : "arrow-down" : "chevrons-up-down");
    }
  });
  refreshIcons();
}

function refreshAll() {
  if (!state.order.length) {
    showToast("No tickers to refresh.");
    return;
  }
  state.order.forEach((ticker) => loadTicker(ticker, { silent: true }));
  showToast("Refreshing table.");
}

function syncAutoRefresh() {
  window.clearInterval(state.timer);
  state.timer = null;
  if (autoRefreshToggle.checked) {
    state.timer = window.setInterval(() => {
      if (state.order.length) refreshAll();
    }, REFRESH_MS);
  }
}

function render() {
  tickerCount.textContent = String(state.order.length);
  updateMeta();

  if (!state.order.length) {
    body.innerHTML = `<tr class="empty-row"><td colspan="${TABLE_COLUMN_COUNT}">Add a ticker to begin.</td></tr>`;
    refreshIcons();
    updateSortHeaders();
    return;
  }

  body.innerHTML = state.order.map((ticker) => renderRow(state.rows.get(ticker))).join("");
  refreshIcons();
  updateSortHeaders();
}

function renderRow(row) {
  if (!row || row.status === "loading") {
    const ticker = row?.ticker || "";
    return `
      <tr data-ticker="${escapeAttr(ticker)}" draggable="true">
        <td class="ticker-cell" data-label="Ticker">${tickerBadge(ticker, "Loading")}</td>
        <td colspan="${TABLE_COLUMN_COUNT - 2}" data-label="Status"><span class="loading-dot"></span> <span class="subtle">Fetching live market data</span></td>
        <td class="actions-cell" data-label="Actions">${actionButtons(ticker, true)}</td>
      </tr>
    `;
  }

  if (row.status === "error") {
    return `
      <tr class="error-row" data-ticker="${escapeAttr(row.ticker)}" draggable="true">
        <td class="ticker-cell" data-label="Ticker">${tickerBadge(row.ticker, "Error")}</td>
        <td colspan="${TABLE_COLUMN_COUNT - 2}" data-label="Status"><span class="error-text" ${tooltipAttr(row.error)}>${escapeHtml(row.error)}</span></td>
        <td class="actions-cell" data-label="Actions">${actionButtons(row.ticker, false)}</td>
      </tr>
    `;
  }

  const data = row.data;
  const indicators = data.indicators;
  const changeClass = data.dayChange >= 0 ? "positive" : "negative";
  const changePrefix = data.dayChange > 0 ? "+" : "";
  const price = money(data.price, data.currency);
  const investmentScore = investmentScoreForData(data);
  const finvizMetrics = investmentScore.metrics;
  const support = indicators.support?.length
    ? indicators.support.slice(0, 3).map((value, index) => `S${index + 1} ${money(value, data.currency)}`).join("<br>")
    : "Unavailable";

  return `
    <tr data-ticker="${escapeAttr(data.ticker)}" draggable="true">
      <td class="ticker-cell quote-cell" data-label="Ticker / Price">
        ${tickerBadge(data.ticker, data.name)}
        <div class="quote-meta">
          <span ${tooltipAttr(data.index)}>${escapeHtml(data.index)}</span>
          <span ${tooltipAttr(data.marketState)}>${escapeHtml(data.marketState)}</span>
        </div>
        <div class="quote-price-line">
          <span class="price mono" ${tooltipAttr(price)}>${price}</span>
          <span class="change ${changeClass} mono" ${tooltipAttr(`${changePrefix}${number(data.dayChange)} (${changePrefix}${number(data.dayChangePercent)}%)`)}>${changePrefix}${number(data.dayChange)} (${changePrefix}${number(data.dayChangePercent)}%)</span>
        </div>
      </td>
      <td data-label="Finviz">${finvizMetricsCell(investmentScore)}</td>
      <td data-label="RSI">${rsiPill(indicators.rsi)}</td>
      <td data-label="MACD">
        <span class="mono" ${tooltipAttr(number(indicators.macd.line))}>${number(indicators.macd.line)}</span>
        <span class="ticker-name" ${tooltipAttr(`Signal ${number(indicators.macd.signal)} / Histogram ${number(indicators.macd.histogram)}`)}>Sig ${number(indicators.macd.signal)} / Hist ${number(indicators.macd.histogram)}</span>
      </td>
      <td data-label="RVOL">${rvolPill(indicators.rvol)}</td>
      <td class="mono" data-label="VWAP">${money(indicators.vwap, data.currency)}</td>
      <td data-label="CR">${currentRatioCell(data.fundamentals)}</td>
      <td class="mono" data-label="Support">${support}</td>
      <td class="mono" data-label="Moving Avg">
        20 ${money(indicators.ma20, data.currency)}<br>
        50 ${money(indicators.ma50, data.currency)}<br>
        200 ${money(indicators.ma200, data.currency)}
      </td>
      <td data-label="Earnings">${earningsCell(data.earnings)}</td>
      <td class="actions-cell" data-label="Actions">${actionButtons(data.ticker, false)}</td>
    </tr>
  `;
}

function tickerBadge(ticker, name) {
  return `
    <div class="ticker-symbol">
      <span class="drag-handle" title="Move row">
        <i data-lucide="grip-vertical" aria-hidden="true"></i>
      </span>
      <span class="ticker-badge">${escapeHtml(ticker.slice(0, 5))}</span>
      <div>
        <strong ${tooltipAttr(ticker)}>${escapeHtml(ticker)}</strong>
        <span class="ticker-name" ${tooltipAttr(name || ticker)}>${escapeHtml(name || ticker)}</span>
      </div>
    </div>
  `;
}

function actionButtons(ticker, disabled) {
  return `
    <div class="row-actions">
      <button class="icon-button" type="button" data-action="refresh" data-ticker="${escapeAttr(ticker)}" title="Refresh ${escapeAttr(ticker)}" ${disabled ? "disabled" : ""}>
        <i data-lucide="rotate-cw" aria-hidden="true"></i>
        <span class="sr-only">Refresh</span>
      </button>
      <button class="icon-button" type="button" data-action="remove" data-ticker="${escapeAttr(ticker)}" title="Remove ${escapeAttr(ticker)}">
        <i data-lucide="x" aria-hidden="true"></i>
        <span class="sr-only">Remove</span>
      </button>
    </div>
  `;
}

function rsiPill(value) {
  if (!Number.isFinite(value)) return `<span class="pill neutral">N/A</span>`;
  const signal = rsiSignal(value);
  return `
    <span class="pill ${signal.className}" ${tooltipAttr(number(value))}>${number(value)}</span>
    <span class="ticker-name" ${tooltipAttr(signal.label)}>${escapeHtml(signal.label)}</span>
  `;
}

function rsiSignal(value) {
  if (value < 30) {
    return {
      className: "rsi-strong-buy",
      label: "Oversold"
    };
  }

  if (value <= 40) {
    return {
      className: "rsi-good-entry",
      label: "Good Entry"
    };
  }

  if (value <= 60) {
    return {
      className: "rsi-neutral",
      label: "Neutral"
    };
  }

  if (value <= 70) {
    return {
      className: "rsi-extended",
      label: "Becoming Extended"
    };
  }

  return {
    className: "rsi-overbought",
    label: "Overbought"
  };
}

function rvolPill(value) {
  if (!Number.isFinite(value)) return `<span class="pill neutral">N/A</span>`;
  const signal = rvolSignal(value);
  return `
    <span class="pill ${signal.className} mono" ${tooltipAttr(`${number(value)}x`)}>${number(value)}x</span>
    <span class="ticker-name" ${tooltipAttr(signal.label)}>${escapeHtml(signal.label)}</span>
  `;
}

function rvolSignal(value) {
  if (value > 2) {
    return {
      className: "rvol-exceptional",
      label: "Exceptional Buying Interest"
    };
  }

  if (value >= 1.5) {
    return {
      className: "rvol-strong",
      label: "Strong Interest"
    };
  }

  if (value >= 0.8) {
    return {
      className: "rvol-normal",
      label: "Normal Activity"
    };
  }

  if (value >= 0.5) {
    return {
      className: "rvol-low",
      label: "Low Activity"
    };
  }

  return {
    className: "rvol-very-low",
    label: "Very Low Interest"
  };
}

function finvizMetricsForData(data) {
  const snapshotMetrics = buildFinvizMetricsFromSnapshot(data?.fundamentals?.metrics || data?.finviz?.snapshot || {});
  return {
    ...snapshotMetrics,
    ...(data?.finvizMetrics || {})
  };
}

function buildFinvizMetricsFromSnapshot(snapshot) {
  const salesQuarter = snapshotMetricFromSnapshot(snapshot, ["Sales Q/Q"], parseDisplayMetricPercent);
  const salesFiveYear = snapshotMetricFromSnapshot(snapshot, ["Sales past 5Y"], parseDisplayMetricPercent);
  const epsNextYear = snapshotMetricFromSnapshot(snapshot, ["EPS next Y"], parseDisplayMetricPercent);
  const epsNextFiveYear = snapshotMetricFromSnapshot(snapshot, ["EPS next 5Y"], parseDisplayMetricPercent);
  const epsQuarter = snapshotMetricFromSnapshot(snapshot, ["EPS Q/Q"], parseDisplayMetricPercent);
  const epsThisYear = snapshotMetricFromSnapshot(snapshot, ["EPS this Y"], parseDisplayMetricPercent);
  const operatingMargin = snapshotMetricFromSnapshot(snapshot, ["Oper. Margin"], parseDisplayMetricPercent);
  const grossMargin = snapshotMetricFromSnapshot(snapshot, ["Gross Margin"], parseDisplayMetricPercent);
  const roic = snapshotMetricFromSnapshot(snapshot, ["ROIC", "ROI"], parseDisplayMetricPercent);
  const debtEquity = snapshotMetricFromSnapshot(snapshot, ["Debt/Eq"], parseDisplayMetricNumber);
  const longTermDebtEquity = snapshotMetricFromSnapshot(snapshot, ["LT Debt/Eq"], parseDisplayMetricNumber);

  return {
    peg: snapshotMetricFromSnapshot(snapshot, ["PEG"], parseDisplayMetricNumber, { label: "PEG", kind: "low" }),
    forwardPe: snapshotMetricFromSnapshot(snapshot, ["Forward P/E"], parseDisplayMetricNumber, { label: "Forward PE", kind: "valuation" }),
    revenueGrowth: {
      ...(salesQuarter.value !== null ? salesQuarter : salesFiveYear),
      label: "Revenue Growth",
      kind: "growth"
    },
    epsGrowth: {
      ...(epsNextYear.value !== null ? epsNextYear : epsNextFiveYear.value !== null ? epsNextFiveYear : epsQuarter.value !== null ? epsQuarter : epsThisYear),
      label: "EPS Growth",
      kind: "growth"
    },
    roic: {
      ...roic,
      label: roic.source === "ROI" ? "ROIC/ROI" : "ROIC",
      kind: "profitability"
    },
    grossMargin: {
      ...grossMargin,
      label: "Gross Margin",
      kind: "margin"
    },
    operatingMargin: {
      ...operatingMargin,
      label: "Operating Margin",
      kind: "margin"
    },
    debtEquity: {
      ...(debtEquity.value !== null ? debtEquity : longTermDebtEquity),
      label: "Debt/Eq",
      kind: "debt"
    }
  };
}

function snapshotMetricFromSnapshot(snapshot, keys, parser, overrides = {}) {
  for (const key of keys) {
    const raw = snapshot?.[key];
    const display = cleanMetricDisplay(raw);
    const value = parser(raw);
    if (value !== null) {
      return {
        label: overrides.label || key,
        value,
        display,
        source: key,
        kind: overrides.kind || "neutral"
      };
    }
  }

  return {
    label: overrides.label || keys[0],
    value: null,
    display: null,
    source: null,
    kind: overrides.kind || "neutral"
  };
}

function parseDisplayMetricNumber(value) {
  const text = String(value || "").replace(/,/g, "").trim();
  if (!text || text === "-") return null;

  const match = text.match(/([-+]?\$?\d*\.?\d+)\s*([TtBbMmKk%])?/);
  if (!match) return null;

  const numeric = Number(match[1].replace("$", ""));
  if (!Number.isFinite(numeric)) return null;

  return numeric * ({
    T: 1_000_000_000_000,
    B: 1_000_000_000,
    M: 1_000_000,
    K: 1_000
  }[String(match[2] || "").toUpperCase()] || 1);
}

function parseDisplayMetricPercent(value) {
  const match = String(value || "").replace(/,/g, "").match(/([-+]?\d*\.?\d+)\s*%/);
  return match ? Number(match[1]) : null;
}

function cleanMetricDisplay(value) {
  const text = String(value || "").trim();
  return text && text !== "-" ? text : null;
}

function investmentScoreForData(data) {
  const metrics = finvizMetricsForData(data);
  const rows = investmentMetricRows(metrics);
  const currentRatioRating = currentRatioRatingForScore(data?.fundamentals?.currentRatio);
  const scoreRows = [
    ...rows,
    {
      key: "currentRatio",
      metric: {
        label: "Current Ratio",
        value: data?.fundamentals?.currentRatio,
        display: ratio(data?.fundamentals?.currentRatio)
      },
      rating: currentRatioRating,
      weight: INVESTMENT_WEIGHTS.currentRatio,
      scoreOnly: true
    }
  ].filter((row) => Number.isFinite(row.metric?.value) && row.rating);
  const totalWeight = scoreRows.reduce((sum, row) => sum + row.weight, 0);
  const weightedTotal = scoreRows.reduce((sum, row) => sum + row.rating.points * row.weight, 0);
  const score = totalWeight ? Math.round(weightedTotal / totalWeight) : null;
  const rating = investmentScoreRating(score);

  return {
    metrics,
    rows,
    score,
    rating,
    coverage: totalWeight,
    sortValue: Number.isFinite(score) ? score : -1
  };
}

function investmentMetricRows(metrics) {
  return [
    metricRow("peg", metrics?.peg, INVESTMENT_WEIGHTS.peg, pegRating(metrics?.peg?.value)),
    metricRow("forwardPe", metrics?.forwardPe, INVESTMENT_WEIGHTS.forwardPe, forwardPeRating(metrics?.forwardPe?.value, metrics?.peg?.value)),
    metricRow("revenueGrowth", metrics?.revenueGrowth, INVESTMENT_WEIGHTS.revenueGrowth, revenueGrowthRating(metrics?.revenueGrowth?.value)),
    metricRow("epsGrowth", metrics?.epsGrowth, INVESTMENT_WEIGHTS.epsGrowth, epsGrowthRating(metrics?.epsGrowth?.value)),
    metricRow("roic", metrics?.roic, INVESTMENT_WEIGHTS.roic, roicRating(metrics?.roic?.value)),
    metricRow("grossMargin", metrics?.grossMargin, INVESTMENT_WEIGHTS.grossMargin, grossMarginRating(metrics?.grossMargin?.value)),
    metricRow("operatingMargin", metrics?.operatingMargin, INVESTMENT_WEIGHTS.operatingMargin, operatingMarginRating(metrics?.operatingMargin?.value)),
    metricRow("debtEquity", metrics?.debtEquity, INVESTMENT_WEIGHTS.debtEquity, debtEquityRating(metrics?.debtEquity?.value))
  ];
}

function metricRow(key, metric, weight, rating) {
  return {
    key,
    metric,
    rating,
    weight
  };
}

function finvizMetricsCell(investmentScore) {
  const rows = investmentScore.rows || [];

  if (!rows.some((row) => row.metric?.display || Number.isFinite(row.metric?.value))) {
    return `<span class="ticker-name">Unavailable</span>`;
  }

  return `
    <div class="finviz-stack">
      <div class="investment-score ${investmentScore.rating.className}" ${tooltipAttr(`Investment Score: ${Number.isFinite(investmentScore.score) ? investmentScore.score : "N/A"} - ${investmentScore.rating.label}`)}>
        <strong>${Number.isFinite(investmentScore.score) ? investmentScore.score : "N/A"}</strong>
        <span ${tooltipAttr(investmentScore.rating.label)}>${escapeHtml(investmentScore.rating.label)}</span>
      </div>
      <span class="finviz-score-detail" ${tooltipAttr(`Quality score based on ${Math.round(investmentScore.coverage || 0)}% available weighted data`)}>Quality score · ${Math.round(investmentScore.coverage || 0)}% data</span>
      ${rows.map((row) => finvizMetricLine(row)).join("")}
    </div>
  `;
}

function finvizMetricLine(row) {
  const metric = row.metric || {};
  const label = metric.label || "Metric";
  const value = metric.display || (Number.isFinite(metric.value) ? number(metric.value) : "N/A");
  const rating = row.rating || neutralRating("N/A");
  const detail = [
    `${label}: ${value}`,
    rating.label,
    metric.source ? `Source: ${metric.source}` : ""
  ].filter(Boolean).join(" · ");
  return `
    <div class="finviz-metric" ${tooltipAttr(detail)}>
      <span class="finviz-label" ${tooltipAttr(label)}>${escapeHtml(label)}</span>
      <span class="finviz-value ${rating.className} mono" ${tooltipAttr(`${label}: ${value} - ${rating.label}`)}>${escapeHtml(value)}</span>
    </div>
  `;
}

function investmentScoreRating(score) {
  if (!Number.isFinite(score)) return neutralRating("Insufficient data");
  if (score >= 90) return makeRating("excellent", "Strong Buy Candidate");
  if (score >= 80) return makeRating("good", "High Quality");
  if (score >= 70) return makeRating("fair", "Good");
  if (score >= 60) return makeRating("weak", "Watchlist");
  return makeRating("poor", "Avoid / Needs Further Research");
}

function pegRating(value) {
  if (!Number.isFinite(value)) return null;
  if (value < 0.5) return makeRating("excellent");
  if (value <= 0.8) return makeRating("good");
  if (value <= 1.2) return makeRating("fair");
  if (value <= 2) return makeRating("weak");
  return makeRating("poor");
}

function forwardPeRating(value, peg) {
  if (!Number.isFinite(value)) return null;
  const base = value < 15
    ? makeRating("excellent")
    : value <= 22
      ? makeRating("good")
      : value <= 30
        ? makeRating("fair")
        : value <= 40
          ? makeRating("weak")
          : makeRating("poor");

  if (Number.isFinite(peg) && peg < 0.6 && base.points < RATING_POINTS.good) {
    return makeRating("good", "Good - PEG exception");
  }

  return base;
}

function revenueGrowthRating(value) {
  if (!Number.isFinite(value)) return null;
  if (value > 25) return makeRating("excellent");
  if (value >= 15) return makeRating("good");
  if (value >= 8) return makeRating("fair");
  if (value >= 0) return makeRating("weak");
  return makeRating("poor");
}

function epsGrowthRating(value) {
  if (!Number.isFinite(value)) return null;
  if (value > 30) return makeRating("excellent");
  if (value >= 20) return makeRating("good");
  if (value >= 10) return makeRating("fair");
  if (value >= 0) return makeRating("weak");
  return makeRating("poor");
}

function roicRating(value) {
  if (!Number.isFinite(value)) return null;
  if (value > 30) return makeRating("excellent");
  if (value >= 20) return makeRating("good");
  if (value >= 10) return makeRating("fair");
  if (value >= 5) return makeRating("weak");
  return makeRating("poor");
}

function grossMarginRating(value) {
  if (!Number.isFinite(value)) return null;
  if (value > 60) return makeRating("excellent");
  if (value >= 45) return makeRating("good");
  if (value >= 30) return makeRating("fair");
  if (value >= 15) return makeRating("weak");
  return makeRating("poor");
}

function operatingMarginRating(value) {
  if (!Number.isFinite(value)) return null;
  if (value > 30) return makeRating("excellent");
  if (value >= 20) return makeRating("good");
  if (value >= 10) return makeRating("fair");
  if (value >= 5) return makeRating("weak");
  return makeRating("poor");
}

function debtEquityRating(value) {
  if (!Number.isFinite(value)) return null;
  if (value < 0.2) return makeRating("excellent");
  if (value <= 0.5) return makeRating("good");
  if (value <= 1) return makeRating("fair");
  if (value <= 2) return makeRating("weak");
  return makeRating("poor");
}

function currentRatioRatingForScore(value) {
  if (!Number.isFinite(value)) return null;
  if (value > 4) return makeRating("fair");
  if (value >= 1.5 && value <= 3) return makeRating("excellent");
  if ((value >= 1.2 && value < 1.5) || (value > 3 && value <= 4)) return makeRating("good");
  if (value >= 1) return makeRating("fair");
  if (value >= 0.8) return makeRating("weak");
  return makeRating("poor");
}

function makeRating(level, label = titleCaseRating(level)) {
  return {
    level,
    label,
    className: `rating-${level}`,
    points: RATING_POINTS[level] ?? 0
  };
}

function neutralRating(label = "Neutral") {
  return {
    level: "neutral",
    label,
    className: "rating-neutral",
    points: 0
  };
}

function titleCaseRating(value) {
  return String(value || "")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function currentRatioCell(fundamentals) {
  const value = fundamentals?.currentRatio;
  if (!Number.isFinite(value)) return `<span class="pill neutral">N/A</span>`;
  const signal = currentRatioSignal(value);
  const detail = fundamentals.asOf ? `As of ${formatDate(fundamentals.asOf)}` : fundamentals.source || "Current Ratio";
  return `
    <span class="pill ${signal.className} mono" ${tooltipAttr(`Current Ratio: ${ratio(value)}`)}>${ratio(value)}</span>
    <span class="ticker-name" ${tooltipAttr(signal.label)}>${escapeHtml(signal.label)}</span>
    <span class="ticker-name" ${tooltipAttr(detail)}>${escapeHtml(detail)}</span>
  `;
}

function currentRatioSignal(value) {
  if (value > 4) {
    return {
      className: "cr-acceptable",
      label: "May indicate inefficient capital allocation"
    };
  }

  if (value >= 1.5 && value <= 3) {
    return {
      className: "cr-excellent",
      label: "Excellent"
    };
  }

  if ((value >= 1.2 && value < 1.5) || (value > 3 && value <= 4)) {
    return {
      className: "cr-healthy",
      label: value > 3 ? "Healthy, slightly elevated" : "Healthy"
    };
  }

  if (value >= 1 && value < 1.2) {
    return {
      className: "cr-acceptable",
      label: "Acceptable"
    };
  }

  if (value >= 0.8 && value < 1) {
    return {
      className: "cr-weak",
      label: "Weak Liquidity"
    };
  }

  return {
    className: "cr-risk",
    label: "High Liquidity Risk"
  };
}

function earningsCell(earnings) {
  if (!earnings || earnings.label === "Unavailable") {
    return `<strong title="Unavailable">Unavailable</strong><span class="ticker-name" title="No earnings data">No earnings data</span>`;
  }
  if (earnings.label === "N/A") {
    return `<strong title="N/A">N/A</strong><span class="ticker-name" ${tooltipAttr(earnings.detail || "Fund")}>${escapeHtml(earnings.detail || "Fund")}</span>`;
  }

  if (earnings.last || earnings.next) {
    return `
      <div class="earnings-stack">
        ${earningsLine(earnings.last)}
        ${earningsLine(earnings.next)}
      </div>
    `;
  }

  return `
    <strong ${tooltipAttr(`${earnings.label} ${formatDate(earnings.date)}`)}>${escapeHtml(earnings.label)} ${formatDate(earnings.date)}</strong>
    <span class="ticker-name" ${tooltipAttr(earnings.detail || "")}>${escapeHtml(earnings.detail || "")}</span>
  `;
}

function earningsLine(item) {
  if (!item) return "";
  const date = item.date ? ` ${formatDate(item.date)}` : "";
  return `
    <div class="earnings-line">
      <strong ${tooltipAttr(`${item.label || "Earnings"}${date}`)}>${escapeHtml(item.label || "Earnings")}${date}</strong>
      <span class="ticker-name" ${tooltipAttr(item.detail || "")}>${escapeHtml(item.detail || "")}</span>
    </div>
  `;
}

function updateMeta() {
  const readyRows = state.order
    .map((ticker) => state.rows.get(ticker))
    .filter((row) => row?.refreshedAt);
  const latest = readyRows
    .map((row) => row.refreshedAt)
    .sort((a, b) => b - a)[0];

  lastUpdated.textContent = latest ? timeFormatter.format(latest) : "Never";
  sessionMeta.textContent = state.order.length
    ? `${state.order.length} ticker${state.order.length === 1 ? "" : "s"} tracked`
    : "Live market analysis";
}

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.order));
}

function normalizeTicker(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/\./g, "-")
    .replace(/[^A-Z0-9^=-]/g, "");
}

function money(value, currency = "USD") {
  if (!Number.isFinite(value)) return "N/A";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: value >= 1000 ? 0 : 2
    }).format(value);
  } catch {
    return `${currency} ${compactFormatter.format(value)}`;
  }
}

function number(value) {
  if (!Number.isFinite(value)) return "N/A";
  return numberFormatter.format(value);
}

function ratio(value) {
  if (!Number.isFinite(value)) return "N/A";
  return ratioFormatter.format(value);
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return dateFormatter.format(date);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 2600);
}

function refreshIcons() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value);
}

function tooltipAttr(value) {
  const text = String(value ?? "").trim();
  return text ? `title="${escapeAttr(text)}"` : "";
}
