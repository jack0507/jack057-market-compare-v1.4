import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 4174);
const CACHE_TTL_MS = 20_000;
const SEARCH_CACHE_TTL_MS = 5 * 60_000;
const EARNINGS_CACHE_TTL_MS = 60 * 60_000;
const FUNDAMENTALS_CACHE_TTL_MS = 12 * 60 * 60_000;
const SUGGEST_REMOTE_TIMEOUT_MS = 1_600;
const SUGGEST_FAST_REMOTE_TIMEOUT_MS = 800;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 120;
const ANALYZE_CACHE_CONTROL = "public, s-maxage=30, stale-while-revalidate=120";
const SUGGEST_CACHE_CONTROL = "public, s-maxage=300, stale-while-revalidate=600";
const CALENDAR_SCAN_DAYS = 150;
const CALENDAR_CHUNK_SIZE = 8;
const FINVIZ_BASE_URL = "https://finviz.com";
const FINVIZ_USER_AGENT = process.env.FINVIZ_USER_AGENT || "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const SEC_USER_AGENT = process.env.SEC_USER_AGENT || "FinanceComparison/1.3 market-data-app";
const EXCHANGE_LABELS = {
  ASE: "NYSE American",
  BTS: "Cboe BZX",
  DJI: "Dow Jones",
  NCM: "NasdaqCM",
  NGM: "NasdaqGM",
  NMS: "NasdaqGS",
  NYQ: "NYSE",
  PCX: "NYSE Arca",
  SNP: "S&P Index"
};
const cache = new Map();
const searchCache = new Map();
const earningsCache = new Map();
const calendarDateCache = new Map();
const fundamentalsCache = new Map();
const secTickerCache = { timestamp: 0, data: null };
const rateLimitCache = new Map();

const COMMON_TICKER_ROWS = [
  ["AAPL", "Apple Inc.", "STOCKS", "NASDAQ-GS"],
  ["MSFT", "Microsoft Corporation", "STOCKS", "NASDAQ-GS"],
  ["NVDA", "NVIDIA Corporation", "STOCKS", "NASDAQ-GS"],
  ["AMZN", "Amazon.com, Inc.", "STOCKS", "NASDAQ-GS"],
  ["GOOGL", "Alphabet Inc. Class A", "STOCKS", "NASDAQ-GS"],
  ["GOOG", "Alphabet Inc. Class C", "STOCKS", "NASDAQ-GS"],
  ["META", "Meta Platforms, Inc.", "STOCKS", "NASDAQ-GS"],
  ["TSLA", "Tesla, Inc.", "STOCKS", "NASDAQ-GS"],
  ["AVGO", "Broadcom Inc.", "STOCKS", "NASDAQ-GS"],
  ["BRK-B", "Berkshire Hathaway Inc. Class B", "STOCKS", "NYSE"],
  ["LLY", "Eli Lilly and Company", "STOCKS", "NYSE"],
  ["JPM", "JPMorgan Chase & Co.", "STOCKS", "NYSE"],
  ["V", "Visa Inc.", "STOCKS", "NYSE"],
  ["UNH", "UnitedHealth Group Incorporated", "STOCKS", "NYSE"],
  ["XOM", "Exxon Mobil Corporation", "STOCKS", "NYSE"],
  ["MA", "Mastercard Incorporated", "STOCKS", "NYSE"],
  ["COST", "Costco Wholesale Corporation", "STOCKS", "NASDAQ-GS"],
  ["HD", "The Home Depot, Inc.", "STOCKS", "NYSE"],
  ["WMT", "Walmart Inc.", "STOCKS", "NYSE"],
  ["NFLX", "Netflix, Inc.", "STOCKS", "NASDAQ-GS"],
  ["AMD", "Advanced Micro Devices, Inc.", "STOCKS", "NASDAQ-GS"],
  ["ADBE", "Adobe Inc.", "STOCKS", "NASDAQ-GS"],
  ["CRM", "Salesforce, Inc.", "STOCKS", "NYSE"],
  ["BAC", "Bank of America Corporation", "STOCKS", "NYSE"],
  ["KO", "The Coca-Cola Company", "STOCKS", "NYSE"],
  ["PEP", "PepsiCo, Inc.", "STOCKS", "NASDAQ-GS"],
  ["TMO", "Thermo Fisher Scientific Inc.", "STOCKS", "NYSE"],
  ["ORCL", "Oracle Corporation", "STOCKS", "NYSE"],
  ["CSCO", "Cisco Systems, Inc.", "STOCKS", "NASDAQ-GS"],
  ["INTC", "Intel Corporation", "STOCKS", "NASDAQ-GS"],
  ["DIS", "The Walt Disney Company", "STOCKS", "NYSE"],
  ["NKE", "NIKE, Inc.", "STOCKS", "NYSE"],
  ["PYPL", "PayPal Holdings, Inc.", "STOCKS", "NASDAQ-GS"],
  ["SHOP", "Shopify Inc.", "STOCKS", "NYSE"],
  ["SQ", "Block, Inc.", "STOCKS", "NYSE"],
  ["UBER", "Uber Technologies, Inc.", "STOCKS", "NYSE"],
  ["PLTR", "Palantir Technologies Inc.", "STOCKS", "NASDAQ-GS"],
  ["COIN", "Coinbase Global, Inc.", "STOCKS", "NASDAQ-GS"],
  ["SPY", "SPDR S&P 500 ETF Trust", "ETF", "NYSE Arca"],
  ["QQQ", "Invesco QQQ Trust", "ETF", "NASDAQ-GM"],
  ["DIA", "SPDR Dow Jones Industrial Average ETF Trust", "ETF", "NYSE Arca"],
  ["IWM", "iShares Russell 2000 ETF", "ETF", "NYSE Arca"],
  ["VTI", "Vanguard Total Stock Market ETF", "ETF", "NYSE Arca"],
  ["VXUS", "Vanguard Total International Stock ETF", "ETF", "NASDAQ-GM"],
  ["AVUV", "Avantis U.S. Small Cap Value ETF", "ETF", "NYSE Arca"],
  ["VOO", "Vanguard S&P 500 ETF", "ETF", "NYSE Arca"],
  ["IVV", "iShares Core S&P 500 ETF", "ETF", "NYSE Arca"],
  ["SOXX", "iShares Semiconductor ETF", "ETF", "NASDAQ-GM"],
  ["XLK", "Technology Select Sector SPDR Fund", "ETF", "NYSE Arca"],
  ["XLF", "Financial Select Sector SPDR Fund", "ETF", "NYSE Arca"],
  ["XLE", "Energy Select Sector SPDR Fund", "ETF", "NYSE Arca"],
  ["ARKK", "ARK Innovation ETF", "ETF", "NYSE Arca"],
  ["TLT", "iShares 20+ Year Treasury Bond ETF", "ETF", "NASDAQ-GM"],
  ["GLD", "SPDR Gold Shares", "ETF", "NYSE Arca"],
  ["SLV", "iShares Silver Trust", "ETF", "NYSE Arca"]
];
const COMMON_TICKERS = COMMON_TICKER_ROWS.map(([symbol, name, asset, exchange], index) => ({
  symbol,
  name,
  asset,
  exchange,
  popularity: COMMON_TICKER_ROWS.length - index
}));

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8"
};

export async function handleRequest(req, res) {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === "/api/health") {
      return sendJson(res, { ok: true, now: new Date().toISOString() });
    }

    if (url.pathname === "/api/analyze") {
      if (!allowRequest(req, "analyze")) {
        return sendJson(res, { error: "Too many requests. Please wait a minute and try again." }, 429);
      }
      const ticker = normalizeTicker(url.searchParams.get("ticker"));
      if (!ticker) {
        return sendJson(res, { error: "Enter a stock or ETF ticker." }, 400);
      }
      const data = await analyzeTicker(ticker);
      return sendJson(res, data, 200, ANALYZE_CACHE_CONTROL);
    }

    if (url.pathname === "/api/suggest") {
      if (!allowRequest(req, "suggest")) {
        return sendJson(res, { error: "Too many requests. Please wait a minute and try again." }, 429);
      }
      const query = String(url.searchParams.get("q") || "").trim();
      const suggestions = await suggestTickers(query);
      return sendJson(res, { query, suggestions }, 200, SUGGEST_CACHE_CONTROL);
    }

    return serveStatic(url.pathname, res);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    sendJson(res, { error: message }, 500);
  }
}

export default handleRequest;

const server = http.createServer(handleRequest);
const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMainModule && !process.env.VERCEL) {
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Finance comparison app running at http://localhost:${PORT}`);
  });
}

function allowRequest(req, bucket) {
  const now = Date.now();
  const key = `${bucket}:${clientIp(req)}`;
  const current = rateLimitCache.get(key);
  if (!current || now >= current.resetAt) {
    rateLimitCache.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    pruneRateLimit(now);
    return true;
  }

  current.count += 1;
  return current.count <= RATE_LIMIT_MAX_REQUESTS;
}

function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "");
  return forwarded.split(",")[0].trim() ||
    String(req.headers["x-real-ip"] || "").trim() ||
    "local";
}

function pruneRateLimit(now) {
  if (rateLimitCache.size < 1_000) return;
  for (const [key, value] of rateLimitCache) {
    if (now >= value.resetAt) {
      rateLimitCache.delete(key);
    }
  }
}

function normalizeTicker(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/\./g, "-")
    .replace(/[^A-Z0-9^=-]/g, "");
}

async function analyzeTicker(ticker) {
  const cached = cache.get(ticker);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  const finviz = await fetchFinvizQuote(ticker);
  const history = finviz.history;
  if (history.length < 35) {
    throw new Error("Finviz did not return enough price history to calculate indicators.");
  }

  const closes = history.map((bar) => bar.close);
  const lows = history.map((bar) => bar.low);
  const volumes = history.map((bar) => bar.volume);
  const latest = history.at(-1);
  const previous = history.at(-2);
  const snapshot = finviz.snapshot;

  const price = numberOrNull(finviz.chart.lastClose) ?? parseMetricNumber(snapshot.Price) ?? latest.close;
  const previousClose = numberOrNull(finviz.chart.prevClose) ?? previous.close;
  const dayChange = numberOrNull(finviz.chart.perfDayUsd) ?? price - previousClose;
  const dayChangePercent = numberOrNull(finviz.chart.perfDayPct) ?? parseMetricPercent(snapshot.Change) ?? ((price - previousClose) / previousClose) * 100;
  const marketVolume = numberOrNull(finviz.chart.lastVolume) ?? parseMetricNumber(snapshot.Volume) ?? latest.volume;
  const marketTime = numberOrNull(finviz.chart.lastTime);

  const ma20 = simpleMovingAverage(closes, 20);
  const ma50 = simpleMovingAverage(closes, 50);
  const ma200 = simpleMovingAverage(closes, 200);
  const rsi = parseMetricNumber(snapshot["RSI (14)"]) ?? relativeStrengthIndex(closes, 14);
  const macd = macdValues(closes);
  const rvol = parseMetricNumber(snapshot["Rel Volume"]) ?? relativeVolume(volumes, marketVolume, 20);
  const vwap = rollingVwap(history, 20);
  const supports = supportLevels(lows);
  const currentRatio = parseMetricNumber(snapshot["Current Ratio"]);
  const finvizMetrics = buildFinvizMetrics(snapshot);
  const exchange = finviz.exchange || "Finviz";
  const category = finviz.categories.find((item) => item !== exchange && item !== "USA") || "Equity";
  const quoteType = finviz.categories.some((item) => isFundLike(item)) ? "ETF" : category;
  const fundamentals = {
    currentRatio,
    source: "Finviz snapshot",
    metrics: snapshot
  };
  const finvizEarnings = isFundLike(quoteType)
    ? { label: "N/A", detail: "ETF or fund", source: "Finviz quote page" }
    : finvizEarningsInfo(snapshot, finviz.chart.chartEvents);
  const earningsFallback = isFundLike(quoteType) || finvizEarnings?.next?.date
    ? null
    : await fetchUpcomingEarnings(ticker, quoteType).catch(() => null);
  const earnings = mergeEarningsDateFallback(finvizEarnings, earningsFallback);

  const data = {
    ticker,
    name: finviz.name || ticker,
    index: `${exchange} / ${category}`,
    price,
    currency: "USD",
    dayChange,
    dayChangePercent,
    marketState: finviz.marketState || asOfLabel(marketTime, latest.date),
    asOf: marketTime ? new Date(marketTime * 1000).toISOString() : new Date().toISOString(),
    indicators: {
      rsi,
      macd,
      rvol,
      vwap,
      support: supports,
      ma20,
      ma50,
      ma200
    },
    fundamentals,
    finvizMetrics,
    earnings,
    sparkline: history.slice(-80).map((bar) => ({
      date: bar.date,
      close: round(bar.close, 4)
    })),
    finviz: {
      snapshot,
      categories: finviz.categories,
      chart: {
        dataId: finviz.chart.dataId || null,
        lastDate: latest.date,
        lastTime: marketTime || null,
        updateOhlcVersion: finviz.chart.updateOhlcVersion || null
      },
      events: finviz.chart.chartEvents || [],
      patterns: finviz.chart.patterns || []
    },
    source: "Finviz quote page"
  };

  cache.set(ticker, { timestamp: Date.now(), data });
  return data;
}

async function fetchFinvizQuote(ticker) {
  const url = `${FINVIZ_BASE_URL}/quote.ashx?t=${encodeURIComponent(ticker)}&p=d`;
  const html = await fetchText(url, {
    "accept": "text/html,application/xhtml+xml",
    "user-agent": FINVIZ_USER_AGENT
  });
  const chart = parseFinvizChartData(html);

  return {
    url,
    name: parseFinvizName(html, ticker),
    categories: parseFinvizCategories(html),
    exchange: parseFinvizExchange(html),
    marketState: parseFinvizMarketState(html),
    snapshot: parseFinvizSnapshot(html),
    chart,
    history: finvizHistory(chart)
  };
}

function parseFinvizSnapshot(html) {
  const metrics = {};
  const rows = html.matchAll(/<tr class="table-dark-row">([\s\S]*?)<\/tr>/g);

  for (const row of rows) {
    const label = row[1].match(/<div class="snapshot-td-label">([\s\S]*?)<\/div>/)?.[1];
    const content = row[1].match(/<div class="snapshot-td-content">([\s\S]*?)<\/div>/)?.[1];
    if (label && content) {
      metrics[htmlText(label)] = htmlText(content);
    }
  }

  return metrics;
}

function buildFinvizMetrics(snapshot) {
  const salesQuarter = snapshotMetric(snapshot, ["Sales Q/Q"], parseMetricPercent);
  const salesFiveYear = snapshotMetric(snapshot, ["Sales past 5Y"], parseMetricPercent);
  const epsNextYear = snapshotMetric(snapshot, ["EPS next Y"], parseMetricPercent);
  const epsNextFiveYear = snapshotMetric(snapshot, ["EPS next 5Y"], parseMetricPercent);
  const epsQuarter = snapshotMetric(snapshot, ["EPS Q/Q"], parseMetricPercent);
  const epsThisYear = snapshotMetric(snapshot, ["EPS this Y"], parseMetricPercent);
  const operatingMargin = snapshotMetric(snapshot, ["Oper. Margin"], parseMetricPercent);
  const grossMargin = snapshotMetric(snapshot, ["Gross Margin"], parseMetricPercent);
  const roic = snapshotMetric(snapshot, ["ROIC", "ROI"], parseMetricPercent);
  const debtEquity = snapshotMetric(snapshot, ["Debt/Eq"], parseMetricNumber);
  const longTermDebtEquity = snapshotMetric(snapshot, ["LT Debt/Eq"], parseMetricNumber);

  return {
    peg: snapshotMetric(snapshot, ["PEG"], parseMetricNumber, { label: "PEG", kind: "low" }),
    forwardPe: snapshotMetric(snapshot, ["Forward P/E"], parseMetricNumber, { label: "Forward PE", kind: "valuation" }),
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

function snapshotMetric(snapshot, keys, parser, overrides = {}) {
  for (const key of keys) {
    const raw = snapshot[key];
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

function cleanMetricDisplay(value) {
  const text = String(value || "").trim();
  return text && text !== "-" ? text : null;
}

function parseFinvizChartData(html) {
  const json = extractJsonObjectAfter(html, "var data = ");
  if (!json) {
    throw new Error("Finviz chart data was not found for this ticker.");
  }
  return JSON.parse(json);
}

function finvizHistory(chart) {
  const dates = Array.isArray(chart.date) ? chart.date : [];
  const opens = Array.isArray(chart.open) ? chart.open : [];
  const highs = Array.isArray(chart.high) ? chart.high : [];
  const lows = Array.isArray(chart.low) ? chart.low : [];
  const closes = Array.isArray(chart.close) ? chart.close : [];
  const volumes = Array.isArray(chart.volume) ? chart.volume : [];

  return dates
    .map((timestamp, index) => ({
      date: new Date(timestamp * 1000).toISOString().slice(0, 10),
      open: numberOrNull(opens[index]),
      high: numberOrNull(highs[index]),
      low: numberOrNull(lows[index]),
      close: numberOrNull(closes[index]),
      volume: numberOrNull(volumes[index]) ?? 0
    }))
    .filter((bar) =>
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.close)
    );
}

function parseFinvizName(html, ticker) {
  const headerName = html.match(/<h2 class="quote-header_ticker-wrapper_company[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/)?.[1];
  if (headerName) return htmlText(headerName);

  const title = htmlText(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "");
  return title
    .replace(new RegExp(`^${escapeRegExp(ticker)}\\s+-\\s+`, "i"), "")
    .replace(/\s+(Stock|ETF|Fund)?\s*Price and Quote.*$/i, "")
    .trim() || ticker;
}

function parseFinvizCategories(html) {
  const block = html.match(/<div class="quote-header_categories">([\s\S]*?)<\/div>\s*<div class="js-quote-actions-static/)?.[1] || "";
  return [...block.matchAll(/<a[^>]*class="quote-header_category"[^>]*>([\s\S]*?)<\/a>/g)]
    .map((match) => htmlText(match[1]))
    .filter(Boolean);
}

function parseFinvizExchange(html) {
  const categories = parseFinvizCategories(html);
  const exchange = categories.find((item) => ["NASD", "NYSE", "AMEX", "ARCA", "BATS"].includes(item.toUpperCase()));
  return exchange || null;
}

function parseFinvizMarketState(html) {
  const date = htmlText(html.match(/<span class="quote-price_date">([\s\S]*?ET)<\/span>/)?.[1] || "");
  return date || null;
}

function finvizEarningsInfo(snapshot, events = []) {
  const text = snapshot.Earnings && snapshot.Earnings !== "-" ? snapshot.Earnings : "";
  const nextQuarterEps = snapshot["EPS next Q"] && snapshot["EPS next Q"] !== "-" ? snapshot["EPS next Q"] : "";
  const nextYearGrowth = snapshot["EPS next Y"] && snapshot["EPS next Y"] !== "-" ? snapshot["EPS next Y"] : "";
  const earningsEvents = events
    .filter((event) => event?.eventType === "chartEvent/earnings" && Number.isFinite(event.dateTimestamp))
    .sort((a, b) => a.dateTimestamp - b.dateTimestamp);
  const nowSeconds = Date.now() / 1000;
  const next = earningsEvents.find((event) => event.dateTimestamp >= nowSeconds);
  const last = earningsEvents.filter((event) => event.dateTimestamp < nowSeconds).at(-1);
  const nextEstimate = !next && (nextQuarterEps || nextYearGrowth)
    ? {
        label: "Next est.",
        detail: [
          nextQuarterEps ? `EPS next Q ${nextQuarterEps}` : "",
          nextYearGrowth ? `EPS next Y ${nextYearGrowth}` : ""
        ].filter(Boolean).join(" | ")
      }
    : null;

  if (last || next || nextEstimate || text) {
    const lastInfo = last ? finvizEarningsEventInfo("Last", last, text) : null;
    const nextInfo = next ? finvizEarningsEventInfo("Next", next, text) : nextEstimate;
    return {
      label: next ? "Next" : last ? "Last" : "Finviz",
      date: nextInfo?.date || lastInfo?.date || null,
      detail: nextInfo?.detail || lastInfo?.detail || text || "",
      last: lastInfo,
      next: nextInfo,
      source: next || last ? "Finviz quote page" : "Finviz snapshot"
    };
  }

  return { label: "Unavailable", detail: "No Finviz earnings data", source: "Finviz quote page" };
}

function finvizEarningsEventInfo(label, event, snapshotText) {
  const parts = [];
  if (Number.isFinite(event.epsReportedActual)) parts.push(`EPS ${event.epsReportedActual}`);
  if (Number.isFinite(event.epsReportedEstimate)) parts.push(`Est ${event.epsReportedEstimate}`);
  if (event.fiscalPeriod) parts.push(event.fiscalPeriod);
  if (snapshotText) parts.push(snapshotText);

  return {
    label,
    date: new Date(event.dateTimestamp * 1000).toISOString(),
    detail: parts.join(" | ") || "Finviz earnings event"
  };
}

function mergeEarningsDateFallback(earnings, fallback) {
  if (!fallback?.date || earnings?.next?.date) return earnings;

  const nextDetail = [
    earnings?.next?.detail,
    fallback.detail
  ].filter(Boolean).join(" | ");

  const next = {
    label: fallback.label || "Next",
    date: fallback.date,
    detail: nextDetail || fallback.detail || "Calendar date"
  };

  return {
    ...(earnings || {}),
    label: "Next",
    date: next.date,
    detail: next.detail,
    last: earnings?.last || null,
    next,
    source: earnings?.source && !earnings.source.includes(fallback.source)
      ? `${earnings.source} + ${fallback.source || "calendar"}`
      : earnings?.source || fallback.source || "calendar"
  };
}

async function fetchQuote(ticker) {
  const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(ticker)}`;
  const json = await fetchJson(url);
  const quote = json?.quoteResponse?.result?.[0];
  if (!quote) {
    throw new Error("Quote was not found.");
  }
  return quote;
}

async function fetchChart(ticker) {
  const query = new URLSearchParams({
    range: "1y",
    interval: "1d",
    includePrePost: "false",
    events: "div,splits,earn"
  });
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${query}`;
  const json = await fetchJson(url);
  const result = json?.chart?.result?.[0];
  const error = json?.chart?.error;
  if (error) {
    throw new Error(error.description || "Chart data is unavailable.");
  }
  if (!result?.timestamp?.length) {
    throw new Error("Chart data is unavailable for this ticker.");
  }

  const quote = result.indicators?.quote?.[0] || {};
  const history = result.timestamp
    .map((timestamp, index) => ({
      date: new Date(timestamp * 1000).toISOString().slice(0, 10),
      open: numberOrNull(quote.open?.[index]),
      high: numberOrNull(quote.high?.[index]),
      low: numberOrNull(quote.low?.[index]),
      close: numberOrNull(quote.close?.[index]),
      volume: numberOrNull(quote.volume?.[index]) ?? 0
    }))
    .filter((bar) =>
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.close)
    );

  return {
    meta: result.meta || {},
    events: result.events || {},
    history
  };
}

async function suggestTickers(query) {
  const normalizedQuery = normalizeTicker(query);
  if (normalizedQuery.length < 1) return [];

  const cacheKey = normalizedQuery;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < SEARCH_CACHE_TTL_MS) {
    return cached.data;
  }

  const localResults = localTickerMatches(query);
  const compactQuery = compactSymbol(query);
  const exactLocal = localResults.some((item) => compactSymbol(item.symbol) === compactQuery);
  const strongLocalMatch = exactLocal || (localResults[0]?.confidence || 0) >= 90;
  const remoteTimeoutMs = exactLocal ? 0 : strongLocalMatch ? SUGGEST_FAST_REMOTE_TIMEOUT_MS : SUGGEST_REMOTE_TIMEOUT_MS;
  const externalResults = remoteTimeoutMs
    ? await fetchRemoteTickerSuggestions(query, remoteTimeoutMs)
    : [];

  const merged = new Map();
  [...externalResults, ...localResults].forEach((item) => {
    const symbol = normalizeTicker(item.symbol);
    if (!symbol) return;
    const existing = merged.get(symbol);
    const candidate = {
      symbol,
      name: cleanSecurityName(item.name || item.shortname || item.longname || symbol),
      asset: item.asset || item.quoteType || item.typeDisp || "STOCKS",
      exchange: exchangeLabel(item.exchange || item.exchDisp || item.mrktCategory || ""),
      nasdaq100: item.nasdaq100 === "Y",
      popularity: item.popularity || numberOrNull(item.score) || 0
    };
    if (!existing || suggestionScore(candidate, query) > suggestionScore(existing, query)) {
      merged.set(symbol, candidate);
    }
  });

  const suggestions = [...merged.values()]
    .map((item) => ({
      ...item,
      confidence: Math.max(0, Math.min(100, Math.round(suggestionScore(item, query))))
    }))
    .filter((item) => item.confidence >= 30)
    .sort((a, b) => b.confidence - a.confidence || b.popularity - a.popularity || a.symbol.localeCompare(b.symbol))
    .slice(0, 8)
    .map(({ popularity, nasdaq100, ...item }) => item);

  searchCache.set(cacheKey, { timestamp: Date.now(), data: suggestions });
  return suggestions;
}

async function fetchRemoteTickerSuggestions(query, timeoutMs) {
  const [nasdaq, yahoo] = await Promise.allSettled([
    fetchNasdaqAutocomplete(query, timeoutMs),
    fetchYahooSearch(query, timeoutMs)
  ]);

  return [
    ...(nasdaq.status === "fulfilled" ? nasdaq.value : []),
    ...(yahoo.status === "fulfilled" ? yahoo.value : [])
  ];
}

async function fetchNasdaqAutocomplete(query, timeoutMs = SUGGEST_REMOTE_TIMEOUT_MS) {
  const search = encodeURIComponent(String(query || "").trim());
  if (!search) return [];
  const url = `https://api.nasdaq.com/api/autocomplete/slookup/25?search=${search}`;
  const json = await fetchJson(url, {}, { timeoutMs });
  return Array.isArray(json?.data) ? json.data : [];
}

async function fetchYahooSearch(query, timeoutMs = SUGGEST_REMOTE_TIMEOUT_MS) {
  const search = encodeURIComponent(String(query || "").trim());
  if (!search) return [];
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${search}&quotesCount=12&newsCount=0&listsCount=0`;
  const json = await fetchJson(url, {}, { timeoutMs });
  const quotes = Array.isArray(json?.quotes) ? json.quotes : [];
  return quotes
    .filter((quote) => quote?.symbol)
    .map((quote) => ({
      symbol: quote.symbol,
      name: quote.shortname || quote.longname || quote.name || quote.symbol,
      asset: yahooQuoteType(quote.quoteType || quote.typeDisp),
      exchange: quote.exchDisp || quote.exchange || "",
      popularity: numberOrNull(quote.score) || 0
    }));
}

function yahooQuoteType(value) {
  const normalized = String(value || "").toUpperCase();
  if (normalized.includes("ETF")) return "ETF";
  if (normalized.includes("MUTUAL")) return "MUTUALFUND";
  if (normalized.includes("INDEX")) return "INDEX";
  if (normalized.includes("EQUITY")) return "STOCKS";
  return normalized || "STOCKS";
}

function localTickerMatches(query) {
  return COMMON_TICKERS
    .map((item) => ({ ...item, confidence: suggestionScore(item, query) }))
    .filter((item) => item.confidence >= 45 && isCredibleLocalMatch(item, query))
    .sort((a, b) => b.confidence - a.confidence || b.popularity - a.popularity)
    .slice(0, 8);
}

function isCredibleLocalMatch(item, query) {
  const compactQuery = compactSymbol(query);
  const symbol = compactSymbol(item.symbol);
  const name = compactSymbol(item.name || "");
  return symbol === compactQuery ||
    symbol.startsWith(compactQuery) ||
    compactQuery.startsWith(symbol) ||
    name.startsWith(compactQuery) ||
    name.includes(compactQuery);
}

function suggestionScore(item, query) {
  const rawQuery = String(query || "").trim().toUpperCase();
  const compactQuery = compactSymbol(rawQuery);
  const symbol = normalizeTicker(item.symbol);
  const compactSymbolValue = compactSymbol(symbol);
  const compactName = compactSymbol(item.name || "");
  const isFund = /MUTUAL|FUND|NOTE|WARRANT|RIGHT|UNIT/.test(`${item.asset || ""} ${item.name || ""}`.toUpperCase());

  if (!compactQuery) return 0;

  let score = 0;
  if (compactSymbolValue === compactQuery) score += 100;
  if (compactSymbolValue.startsWith(compactQuery)) score += 76 - Math.max(0, compactSymbolValue.length - compactQuery.length) * 3;
  if (compactQuery.startsWith(compactSymbolValue) && compactSymbolValue.length >= 2) score += 50;
  if (compactSymbolValue.includes(compactQuery)) score += 36;
  if (compactName.startsWith(compactQuery)) score += 32;
  if (compactName.includes(compactQuery)) score += 18;

  const distance = levenshtein(compactQuery, compactSymbolValue);
  const maxLength = Math.max(compactQuery.length, compactSymbolValue.length, 1);
  const similarity = 1 - distance / maxLength;
  score += Math.max(0, similarity * 52);

  if (item.nasdaq100) score += 10;
  if (item.popularity) score += Math.min(12, item.popularity / 4);
  if (/ETF/.test(String(item.asset).toUpperCase())) score += 4;
  if (/STOCK/.test(String(item.asset).toUpperCase())) score += 8;
  if (isFund && !/ETF/.test(String(item.asset).toUpperCase())) score -= 34;
  if (symbol.length > 5 && compactQuery.length <= 5) score -= 18;

  return score;
}

async function fetchUpcomingEarnings(ticker, quoteType) {
  if (isFundLike(quoteType)) return null;

  const cacheKey = normalizeTicker(ticker);
  const cached = earningsCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < EARNINGS_CACHE_TTL_MS) {
    return cached.data;
  }

  const confirmed = await findNasdaqCalendarEarnings(ticker).catch(() => null);
  const estimated = confirmed || await estimateEarningsFromHistory(ticker).catch(() => null);
  earningsCache.set(cacheKey, { timestamp: Date.now(), data: estimated });
  return estimated;
}

async function findNasdaqCalendarEarnings(ticker) {
  const target = compactSymbol(ticker);
  const start = startOfTodayUtc();
  const dateKeys = [];

  for (let offset = 0; offset <= CALENDAR_SCAN_DAYS; offset += 1) {
    const date = addDays(start, offset);
    const day = date.getUTCDay();
    if (day !== 0 && day !== 6) {
      dateKeys.push(date.toISOString().slice(0, 10));
    }
  }

  for (let index = 0; index < dateKeys.length; index += CALENDAR_CHUNK_SIZE) {
    const chunk = dateKeys.slice(index, index + CALENDAR_CHUNK_SIZE);
    const days = await Promise.all(chunk.map((dateKey) => fetchNasdaqCalendarDate(dateKey).catch(() => null)));

    for (const day of days) {
      const match = day?.rows?.find((row) => compactSymbol(row.symbol) === target);
      if (match) {
        return {
          label: "Next",
          date: day.date.toISOString(),
          detail: earningsDetail(match, "Nasdaq calendar"),
          fiscalQuarterEnding: match.fiscalQuarterEnding || null,
          source: "Nasdaq Earnings Calendar"
        };
      }
    }
  }

  return null;
}

async function fetchNasdaqCalendarDate(dateKey) {
  const cached = calendarDateCache.get(dateKey);
  if (cached && Date.now() - cached.timestamp < EARNINGS_CACHE_TTL_MS) {
    return cached.data;
  }

  const url = `https://api.nasdaq.com/api/calendar/earnings?date=${encodeURIComponent(dateKey)}`;
  const json = await fetchJson(url);
  const rows = Array.isArray(json?.data?.rows) ? json.data.rows : [];
  const data = {
    date: new Date(`${dateKey}T12:00:00.000Z`),
    rows
  };

  calendarDateCache.set(dateKey, { timestamp: Date.now(), data });
  return data;
}

async function estimateEarningsFromHistory(ticker) {
  const url = `https://api.nasdaq.com/api/company/${encodeURIComponent(ticker)}/earnings-surprise`;
  const json = await fetchJson(url);
  const rows = json?.data?.earningsSurpriseTable?.rows;
  if (!Array.isArray(rows) || !rows.length) return null;

  const today = startOfTodayUtc();
  const dates = rows
    .map((row) => parseNasdaqShortDate(row.dateReported))
    .filter(Boolean)
    .sort((a, b) => b - a);

  if (!dates.length) return null;
  let next = dates[0];
  while (next <= today) {
    next = addDays(next, 91);
  }

  return {
    label: "Est.",
    date: next.toISOString(),
    detail: "Estimated from reporting cadence",
    source: "Nasdaq historical reports"
  };
}

async function fetchFundamentals(ticker, quoteType) {
  if (isFundLike(quoteType)) return null;

  const normalized = normalizeTicker(ticker);
  const cached = fundamentalsCache.get(normalized);
  if (cached && Date.now() - cached.timestamp < FUNDAMENTALS_CACHE_TTL_MS) {
    return cached.data;
  }

  const cik = await secCikForTicker(normalized);
  const data = cik ? currentRatioFromCompanyFacts(await fetchSecCompanyFacts(cik)) : null;
  fundamentalsCache.set(normalized, { timestamp: Date.now(), data });
  return data;
}

async function secCikForTicker(ticker) {
  const rows = await fetchSecCompanyTickers();
  const normalized = normalizeTicker(ticker);
  const compact = compactSymbol(normalized);
  const match = rows.find((row) =>
    normalizeTicker(row.ticker) === normalized ||
    compactSymbol(row.ticker) === compact
  );
  return match ? String(match.cik_str).padStart(10, "0") : null;
}

async function fetchSecCompanyTickers() {
  if (secTickerCache.data && Date.now() - secTickerCache.timestamp < FUNDAMENTALS_CACHE_TTL_MS) {
    return secTickerCache.data;
  }

  const json = await fetchJson(SEC_TICKERS_URL, { "user-agent": SEC_USER_AGENT });
  const data = Object.values(json || {}).filter((row) => row?.ticker && row?.cik_str);
  secTickerCache.timestamp = Date.now();
  secTickerCache.data = data;
  return data;
}

async function fetchSecCompanyFacts(cik) {
  const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
  return fetchJson(url, { "user-agent": SEC_USER_AGENT });
}

function currentRatioFromCompanyFacts(companyFacts) {
  const gaap = companyFacts?.facts?.["us-gaap"] || {};
  const assets = instantFactRows(gaap.AssetsCurrent?.units?.USD);
  const liabilities = instantFactRows(gaap.LiabilitiesCurrent?.units?.USD);
  const match = latestMatchedFacts(assets, liabilities);

  if (!match || match.liabilities.val === 0) return null;

  return {
    currentRatio: round(match.assets.val / match.liabilities.val, 4),
    currentAssets: match.assets.val,
    currentLiabilities: match.liabilities.val,
    asOf: match.end,
    filed: latestDate(match.assets.filed, match.liabilities.filed),
    form: match.assets.form || match.liabilities.form || null,
    source: "SEC XBRL companyfacts"
  };
}

function instantFactRows(rows = []) {
  return rows
    .filter((row) =>
      Number.isFinite(numberOrNull(row?.val)) &&
      numberOrNull(row.val) > 0 &&
      row.end &&
      !row.start &&
      ["10-K", "10-Q", "10-K/A", "10-Q/A"].includes(row.form)
    )
    .map((row) => ({
      ...row,
      val: numberOrNull(row.val)
    }));
}

function latestMatchedFacts(assets, liabilities) {
  const assetsByEnd = latestFactByEnd(assets);
  const liabilitiesByEnd = latestFactByEnd(liabilities);
  const commonDates = [...assetsByEnd.keys()]
    .filter((end) => liabilitiesByEnd.has(end))
    .sort((a, b) => new Date(b) - new Date(a));

  for (const end of commonDates) {
    const asset = assetsByEnd.get(end);
    const liability = liabilitiesByEnd.get(end);
    if (Number.isFinite(asset?.val) && Number.isFinite(liability?.val) && liability.val > 0) {
      return { end, assets: asset, liabilities: liability };
    }
  }

  return null;
}

function latestFactByEnd(rows) {
  const byEnd = new Map();
  rows.forEach((row) => {
    const existing = byEnd.get(row.end);
    if (!existing || new Date(row.filed || 0) > new Date(existing.filed || 0)) {
      byEnd.set(row.end, row);
    }
  });
  return byEnd;
}

async function fetchJson(url, headers = {}, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 10_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "accept": "application/json,text/plain,*/*",
        "user-agent": "Mozilla/5.0 FinanceComparison/1.0",
        ...headers
      }
    });
    if (!response.ok) {
      throw new Error(`Market data request failed with HTTP ${response.status}.`);
    }
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchText(url, headers = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "accept": "text/plain,*/*",
        "user-agent": "Mozilla/5.0 FinanceComparison/1.0",
        ...headers
      }
    });
    if (!response.ok) {
      throw new Error(`Market data request failed with HTTP ${response.status}.`);
    }
    return response.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function serveStatic(pathname, res) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    return sendText(res, "Not found", 404);
  }

  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "content-type": MIME_TYPES[ext] || "application/octet-stream",
      "cache-control": "no-store"
    });
    res.end(data);
  } catch {
    sendText(res, "Not found", 404);
  }
}

function sendJson(res, payload, status = 200, cacheControl = "no-store") {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": cacheControl
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, text, status = 200) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

function simpleMovingAverage(values, period) {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return round(slice.reduce((sum, value) => sum + value, 0) / period, 4);
}

function relativeStrengthIndex(values, period = 14) {
  if (values.length <= period) return null;
  let gains = 0;
  let losses = 0;

  for (let index = 1; index <= period; index += 1) {
    const delta = values[index] - values[index - 1];
    gains += Math.max(delta, 0);
    losses += Math.max(-delta, 0);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let index = period + 1; index < values.length; index += 1) {
    const delta = values[index] - values[index - 1];
    avgGain = (avgGain * (period - 1) + Math.max(delta, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-delta, 0)) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return round(100 - 100 / (1 + rs), 2);
}

function macdValues(values) {
  if (values.length < 35) return { line: null, signal: null, histogram: null };
  const ema12 = exponentialMovingAverage(values, 12);
  const ema26 = exponentialMovingAverage(values, 26);
  const macdLine = values.map((_, index) => {
    const fast = ema12[index];
    const slow = ema26[index];
    return Number.isFinite(fast) && Number.isFinite(slow) ? fast - slow : null;
  });
  const validMacd = macdLine.filter(Number.isFinite);
  const signalSeries = exponentialMovingAverage(validMacd, 9);
  const line = validMacd.at(-1);
  const signal = signalSeries.at(-1);
  return {
    line: round(line, 4),
    signal: round(signal, 4),
    histogram: Number.isFinite(line) && Number.isFinite(signal) ? round(line - signal, 4) : null
  };
}

function exponentialMovingAverage(values, period) {
  const multiplier = 2 / (period + 1);
  let previous = null;
  return values.map((value, index) => {
    if (!Number.isFinite(value)) return null;
    if (index < period - 1) return null;
    if (index === period - 1) {
      const seed = values.slice(0, period).reduce((sum, item) => sum + item, 0) / period;
      previous = seed;
      return seed;
    }
    previous = (value - previous) * multiplier + previous;
    return previous;
  });
}

function relativeVolume(volumes, currentVolume, period = 20) {
  const previousVolumes = volumes.slice(-(period + 1), -1).filter((value) => value > 0);
  if (!previousVolumes.length || !Number.isFinite(currentVolume)) return null;
  const average = previousVolumes.reduce((sum, value) => sum + value, 0) / previousVolumes.length;
  return round(currentVolume / average, 2);
}

function rollingVwap(history, period = 20) {
  const slice = history.slice(-period).filter((bar) => bar.volume > 0);
  if (!slice.length) return null;
  const totals = slice.reduce(
    (acc, bar) => {
      const typicalPrice = (bar.high + bar.low + bar.close) / 3;
      acc.priceVolume += typicalPrice * bar.volume;
      acc.volume += bar.volume;
      return acc;
    },
    { priceVolume: 0, volume: 0 }
  );
  return totals.volume ? round(totals.priceVolume / totals.volume, 4) : null;
}

function supportLevels(lows) {
  const levels = [
    minRecent(lows, 20),
    minRecent(lows, 50),
    minRecent(lows, 120)
  ].filter(Number.isFinite);
  return levels
    .filter((value, index) => levels.findIndex((candidate) => Math.abs(candidate - value) / value < 0.01) === index)
    .map((value) => round(value, 4));
}

function minRecent(values, period) {
  if (!values.length) return null;
  return Math.min(...values.slice(-Math.min(period, values.length)));
}

function earningsInfo(quote, events, quoteType, upcomingEarnings) {
  const type = quote.quoteType || quoteType || "";
  if (isFundLike(type)) {
    return { label: "N/A", detail: "ETF or fund" };
  }

  if (upcomingEarnings?.date) {
    return upcomingEarnings;
  }

  const nextTs = quote.earningsTimestamp || quote.earningsTimestampStart;
  const endTs = quote.earningsTimestampEnd;
  if (Number.isFinite(nextTs) && nextTs * 1000 >= Date.now() - 24 * 60 * 60 * 1000) {
    return {
      label: "Next",
      date: new Date(nextTs * 1000).toISOString(),
      endDate: Number.isFinite(endTs) ? new Date(endTs * 1000).toISOString() : null,
      detail: quote.epsForward ? `Fwd EPS ${quote.epsForward}` : "Scheduled"
    };
  }

  const historical = Object.values(events?.earnings || {})
    .map((event) => ({
      date: Number.isFinite(event.date) ? new Date(event.date * 1000).toISOString() : null,
      epsActual: numberOrNull(event.epsactual),
      epsEstimate: numberOrNull(event.epsestimate)
    }))
    .filter((event) => event.date)
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  if (historical.length) {
    const latest = historical[0];
    return {
      label: "Recent",
      date: latest.date,
      detail: latest.epsActual ? `EPS ${latest.epsActual}` : "Reported"
    };
  }

  return { label: "Unavailable", detail: "No earnings data" };
}

function earningsDetail(row, sourceLabel) {
  const parts = [];
  const time = String(row.time || "").toLowerCase();
  if (time.includes("pre")) parts.push("Pre-market");
  else if (time.includes("after")) parts.push("After hours");
  else parts.push("Time TBA");

  if (row.epsForecast) parts.push(`EPS ${row.epsForecast}`);
  if (row.fiscalQuarterEnding) parts.push(row.fiscalQuarterEnding);
  if (sourceLabel) parts.push(sourceLabel);
  return parts.join(" | ");
}

function parseNasdaqShortDate(value) {
  const match = String(value || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const [, month, day, year] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
}

function startOfTodayUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
}

function addDays(date, days) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function latestDate(...values) {
  const dates = values
    .filter(Boolean)
    .map((value) => new Date(value))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => b - a);
  return dates[0]?.toISOString().slice(0, 10) || null;
}

function isFundLike(quoteType) {
  const normalized = String(quoteType || "").toUpperCase();
  return normalized === "ETF" ||
    normalized === "MUTUALFUND" ||
    normalized === "MUTUAL FUND" ||
    normalized === "INDEX" ||
    normalized.includes("EXCHANGE TRADED") ||
    normalized.includes(" ETF") ||
    normalized.includes("FUND");
}

function cleanSecurityName(value) {
  return String(value || "")
    .replace(/\s+(Common Stock|Class [A-Z] Common Stock|Ordinary Shares|American Depositary Shares).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function compactSymbol(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function extractJsonObjectAfter(text, marker) {
  const markerIndex = text.indexOf(marker);
  if (markerIndex === -1) return null;

  const start = text.indexOf("{", markerIndex);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let quote = "";
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) inString = false;
      continue;
    }

    if (char === "\"" || char === "'") {
      inString = true;
      quote = char;
      continue;
    }
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }

  return null;
}

function htmlText(value) {
  return decodeHtmlEntities(
    String(value || "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(value) {
  return String(value || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&rarr;/g, "->")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = Array.from({ length: b.length + 1 }, () => 0);

  for (let row = 1; row <= a.length; row += 1) {
    current[0] = row;
    for (let column = 1; column <= b.length; column += 1) {
      const cost = a[row - 1] === b[column - 1] ? 0 : 1;
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + cost
      );
    }
    previous.splice(0, previous.length, ...current);
  }

  return previous[b.length];
}

function numberOrNull(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function parseMetricNumber(value) {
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

function parseMetricPercent(value) {
  const match = String(value || "").replace(/,/g, "").match(/([-+]?\d*\.?\d+)\s*%/);
  return match ? numberOrNull(match[1]) : null;
}

function round(value, decimals = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function titleCase(value) {
  const normalized = String(value || "").replace(/_/g, " ").toUpperCase();
  if (["ETF", "EQUITY", "INDEX", "MUTUALFUND", "CURRENCY", "CRYPTOCURRENCY"].includes(normalized)) {
    return {
      ETF: "ETF",
      EQUITY: "Equity",
      INDEX: "Index",
      MUTUALFUND: "Mutual Fund",
      CURRENCY: "Currency",
      CRYPTOCURRENCY: "Crypto"
    }[normalized];
  }
  return normalized
    .toLowerCase()
    .replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());
}

function exchangeLabel(value) {
  return EXCHANGE_LABELS[value] || value;
}

function asOfLabel(timestamp, latestDate) {
  if (Number.isFinite(timestamp)) {
    return `As of ${new Date(timestamp * 1000).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    })}`;
  }
  return latestDate ? `Through ${latestDate}` : "Latest data";
}
