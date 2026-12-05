import {
  analysisLineColors,
  type AnalysisMetric,
  type ModuleAnalysisItem,
  type RealtimeIncomeItem,
  type RealtimePayload,
} from "./types";
import {
  formatAnalysisMetricValue,
  formatFullShanghaiTime,
  formatMoney,
  formatNumber,
  getAnalysisDayValue,
  getAnalysisMetricOption,
  getAnalysisMetricTotal,
  getAnalysisPassText,
  isMetricAllowedForItem,
} from "./formatters";

export const escapeHtml = (value: string | number) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const buildAnalysisChartSvg = ({
  items,
  days,
  metric,
  width = 920,
  height = 300,
}: {
  items: ModuleAnalysisItem[];
  days: string[];
  metric: AnalysisMetric;
  width?: number;
  height?: number;
}) => {
  const allowedItems = items.filter((item) => isMetricAllowedForItem(item, metric));
  const padding = { top: 24, right: 24, bottom: 42, left: 68 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const prepared = allowedItems.map((item) => {
    const byDate = new Map(item.days.map((day) => [day.date, day]));
    return days.map((date) => getAnalysisDayValue(byDate.get(date), metric));
  });
  const peerSource = allowedItems.find(
    (item) => item.source === "resource" && item.days.some((day) => getAnalysisDayValue(day, metric, true) > 0),
  );
  const peerValues = peerSource
    ? days.map((date) => getAnalysisDayValue(new Map(peerSource.days.map((day) => [day.date, day])).get(date), metric, true))
    : [];
  const allValues = [...prepared.flat(), ...peerValues].filter((value) => Number.isFinite(value));
  const maxValue = Math.max(1, ...allValues);
  const yMax = maxValue * 1.14;
  const xFor = (index: number) => padding.left + (days.length <= 1 ? chartWidth / 2 : (chartWidth * index) / (days.length - 1));
  const yFor = (value: number) => padding.top + chartHeight - (Math.max(0, value) / yMax) * chartHeight;
  const gridValues = [0, 0.25, 0.5, 0.75, 1].map((ratio) => yMax * ratio);
  const dayTicks = days.filter((_, index) => index === 0 || index === days.length - 1 || index % Math.max(1, Math.ceil(days.length / 6)) === 0);

  const grid = gridValues
    .map((value, idx) => {
      const y = yFor(value);
      const isBaseline = idx === 0;
      return `<line x1="${padding.left}" y1="${y.toFixed(1)}" x2="${(width - padding.right).toFixed(
        1,
      )}" y2="${y.toFixed(1)}" stroke="${isBaseline ? "#cbd5e1" : "#e2e8f0"}" stroke-width="${isBaseline ? "1.2" : "1"}"${
        isBaseline ? "" : ' stroke-dasharray="4 5"'
      }/><text x="${(padding.left - 10).toFixed(1)}" y="${(y + 4).toFixed(
        1,
      )}" text-anchor="end" fill="#64748b" font-size="11" font-weight="500">${escapeHtml(
        formatAnalysisMetricValue(metric, value),
      )}</text>`;
    })
    .join("");
  const xLabels = dayTicks
    .map((date) => {
      const index = days.indexOf(date);
      const x = xFor(index);
      return `<text x="${x.toFixed(1)}" y="${height - 14}" text-anchor="middle" fill="#64748b" font-size="11" font-weight="500">${escapeHtml(
        date.slice(5).replace("-", "/"),
      )}</text>`;
    })
    .join("");
  const areaFills = prepared
    .slice(0, 1)
    .map((values, index) => {
      if (values.length < 2) return "";
      const color = analysisLineColors[index % analysisLineColors.length];
      const baseLineY = yFor(0).toFixed(1);
      const pathPoints = values.map((value, dayIndex) => `${xFor(dayIndex).toFixed(1)},${yFor(value).toFixed(1)}`).join(" ");
      const polygonPoints = `${xFor(0).toFixed(1)},${baseLineY} ${pathPoints} ${xFor(values.length - 1).toFixed(1)},${baseLineY}`;
      return `<polygon points="${polygonPoints}" fill="${color}" opacity="0.08"/>`;
    })
    .join("");
  const lines = prepared
    .map((values, index) => {
      const points = values.map((value, dayIndex) => `${xFor(dayIndex).toFixed(1)},${yFor(value).toFixed(1)}`).join(" ");
      const color = analysisLineColors[index % analysisLineColors.length];
      const showDots = values.length <= 32;
      const circles = showDots
        ? values
            .map(
              (value, dayIndex) =>
                `<circle cx="${xFor(dayIndex).toFixed(1)}" cy="${yFor(value).toFixed(1)}" r="3.4" fill="${color}" stroke="#ffffff" stroke-width="1.5"/>`,
            )
            .join("")
        : "";
      return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>${circles}`;
    })
    .join("");
  const peerLine = peerValues.length
    ? `<polyline points="${peerValues
        .map((value, index) => `${xFor(index).toFixed(1)},${yFor(value).toFixed(1)}`)
        .join(" ")}" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="6 6"/>`
    : "";

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(
    getAnalysisMetricOption(metric).label,
  )}趋势图" xmlns="http://www.w3.org/2000/svg">${grid}${xLabels}${areaFills}${peerLine}${lines}</svg>`;
};

const SHARED_EDITORIAL_PRINT_CSS = `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    margin: 0;
    background: #f1f5f9;
    color: #0f172a;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
  }
  .page { max-width: 960px; margin: 0 auto; padding: 24px 24px 40px; }
  .print-actions {
    position: sticky;
    top: 12px;
    z-index: 10;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    margin-bottom: 16px;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.92);
    backdrop-filter: blur(12px);
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
  }
  .print-actions span { color: #64748b; font-size: 12px; font-weight: 600; }
  .print-actions button {
    border: 0;
    border-radius: 9px;
    background: #0f172a;
    color: #ffffff;
    font-size: 13px;
    font-weight: 600;
    padding: 8px 16px;
    cursor: pointer;
    transition: background 0.15s ease;
  }
  .print-actions button:hover { background: #047857; }
  .hero {
    position: relative;
    overflow: hidden;
    border-radius: 16px;
    background: linear-gradient(135deg, #0f172a 0%, #16243a 65%, #1e293b 100%);
    color: #ffffff;
    padding: 26px 28px 22px;
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
  }
  .hero::before {
    content: "";
    position: absolute;
    inset: 0 0 auto 0;
    height: 4px;
    background: linear-gradient(90deg, #10b981 0%, #10b981 74%, #f59e0b 74%, #f59e0b 100%);
  }
  .hero-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .hero small {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    color: #94a3b8;
    text-transform: uppercase;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
  }
  .hero small::before {
    content: "";
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: #10b981;
  }
  .hero-badge {
    display: inline-block;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.18);
    border: 1px solid rgba(16, 185, 129, 0.35);
    color: #6ee7b7;
    font-size: 11px;
    font-weight: 600;
  }
  h1 { margin: 12px 0 6px; font-size: 28px; font-weight: 700; line-height: 1.18; letter-spacing: -0.02em; }
  .hero p { margin: 0; color: #cbd5e1; font-size: 13px; line-height: 1.5; }
  .hero-meta {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 18px;
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
    font-size: 12px;
    color: #94a3b8;
  }
  .hero-meta strong { color: #e2e8f0; font-weight: 600; }
  .summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 16px 0; }
  .summary div {
    padding: 14px 16px;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    background: #ffffff;
  }
  .summary div.is-primary {
    border-color: #a7f3d0;
    background: #f0fdf4;
  }
  .summary span, .stats small {
    display: block;
    color: #64748b;
    font-size: 11px;
    font-weight: 600;
  }
  .summary strong {
    display: block;
    margin-top: 6px;
    font-size: 20px;
    font-weight: 700;
    color: #0f172a;
    letter-spacing: -0.01em;
  }
  .summary div.is-primary strong { color: #047857; }
  .section-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin: 20px 0 12px;
  }
  .section-head h2 {
    margin: 0;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 16px;
    font-weight: 700;
    color: #0f172a;
  }
  .section-head h2::before {
    content: "";
    width: 4px;
    height: 15px;
    border-radius: 2px;
    background: #059669;
  }
  .section-head .legend { display: flex; gap: 14px; font-size: 12px; font-weight: 600; }
  .dot-green { color: #047857; }
  .dot-gold { color: #b45309; }
  .chart-card {
    padding: 18px 20px;
    margin-bottom: 16px;
    border: 1px solid #e2e8f0;
    border-radius: 14px;
    background: #ffffff;
  }
  .chart-head { display: flex; justify-content: space-between; gap: 12px; align-items: center; margin-bottom: 10px; }
  .chart-head h2 { margin: 0; font-size: 16px; font-weight: 700; color: #0f172a; }
  .chart-head span {
    padding: 3px 9px;
    border-radius: 999px;
    background: #f1f5f9;
    color: #475569;
    font-size: 11px;
    font-weight: 600;
  }
  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    margin-bottom: 10px;
    font-size: 11.5px;
    color: #334155;
  }
  .chart-legend-item { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
  .chart-legend-swatch { width: 10px; height: 3px; border-radius: 2px; display: inline-block; }
  .chart-card svg { display: block; width: 100%; height: auto; }
  .module-list, .resource-list { display: grid; gap: 12px; }
  .module-card, .resource-card {
    display: grid;
    grid-template-columns: 42px minmax(0, 1fr);
    gap: 14px;
    padding: 16px 18px;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    background: #ffffff;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .module-card.is-lobby, .resource-card.is-lobby {
    background: #fffdf5;
    border-color: #fde68a;
  }
  .rank {
    display: grid;
    width: 34px;
    height: 34px;
    place-items: center;
    border-radius: 9px;
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    color: #047857;
    font-size: 13px;
    font-weight: 700;
  }
  .is-lobby .rank {
    background: #fffbeb;
    border-color: #fde68a;
    color: #b45309;
  }
  .module-main header, .resource-main header {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    align-items: flex-start;
  }
  .tag-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 5px; }
  .pill {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 5px;
    font-size: 10.5px;
    font-weight: 600;
    background: #f1f5f9;
    color: #475569;
  }
  .pill.is-green { background: #ecfdf5; color: #047857; }
  .pill.is-gold { background: #fffbeb; color: #b45309; }
  .module-main h3, .resource-main h3 { margin: 0; font-size: 16px; font-weight: 700; line-height: 1.35; color: #0f172a; }
  .module-main p, .resource-main p { margin: 4px 0 0; color: #64748b; font-size: 11.5px; font-family: ui-monospace, "SF Mono", Menlo, monospace; }
  .module-main header strong, .resource-main header strong {
    white-space: nowrap;
    font-size: 20px;
    font-weight: 700;
    color: #047857;
  }
  .is-lobby .module-main header strong, .is-lobby .resource-main header strong { color: #b45309; }
  .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
  .stats span {
    border-radius: 8px;
    border: 1px solid #e2e8f0;
    background: #f8fafc;
    padding: 8px 10px;
  }
  .stats b { display: block; margin-top: 3px; font-size: 13.5px; font-weight: 700; color: #0f172a; }
  .module-main footer {
    margin-top: 10px;
    padding: 7px 10px;
    border-radius: 7px;
    background: #f8fafc;
    border-left: 3px solid #10b981;
    color: #334155;
    font-size: 11.5px;
    font-weight: 600;
  }
  .is-lobby .module-main footer { border-left-color: #f59e0b; }
  .order-table { width: 100%; margin-top: 12px; border-collapse: collapse; table-layout: fixed; }
  .order-table th, .order-table td {
    border-bottom: 1px solid #e2e8f0;
    padding: 7px 8px;
    text-align: left;
    font-size: 11px;
    vertical-align: top;
    word-break: break-word;
  }
  .order-table th {
    color: #475569;
    font-weight: 600;
    background: #f1f5f9;
  }
  .order-table th:first-child { border-radius: 6px 0 0 6px; }
  .order-table th:last-child { border-radius: 0 6px 6px 0; }
  .order-table tbody tr:nth-child(even) td { background: #f8fafc; }
  .order-table .num { text-align: right; white-space: nowrap; font-weight: 600; }
  .order-table .mono { font-family: ui-monospace, "SF Mono", Menlo, monospace; color: #64748b; }
  .empty-line {
    margin: 12px 0 0;
    padding: 8px 10px;
    border-radius: 7px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    color: #64748b;
    font-size: 11.5px;
  }
  .report-foot {
    margin-top: 22px;
    padding-top: 12px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    justify-content: space-between;
    color: #94a3b8;
    font-size: 11px;
  }
  @media print {
    body { background: #ffffff; }
    .page { max-width: none; padding: 0; }
    .print-actions { display: none; }
    .hero { box-shadow: none; }
  }
`;

export const buildModuleAnalysisReportHtml = ({
  userName,
  items,
  days,
  metric,
  startDate,
  endDate,
}: {
  userName: string;
  items: ModuleAnalysisItem[];
  days: string[];
  metric: AnalysisMetric;
  startDate: string;
  endDate: string;
}) => {
  const metricOption = getAnalysisMetricOption(metric);
  const allowedItems = items.filter((item) => isMetricAllowedForItem(item, metric));
  const officialItems = allowedItems.filter((item) => item.source === "resource");
  const lobbyItems = allowedItems.filter((item) => item.source === "lobby");
  const totals = {
    downloads: allowedItems.reduce((sum, item) => sum + (item.totalDownloads ?? 0), 0),
    diamonds: allowedItems.reduce((sum, item) => sum + item.totalDiamonds, 0),
    income: allowedItems.reduce((sum, item) => sum + item.totalIncome, 0),
    purchases: allowedItems.reduce((sum, item) => sum + (item.totalPurchases ?? 0), 0),
    activeUsers:
      officialItems.length > 0
        ? officialItems.reduce((sum, item) => sum + (item.averageActiveUsers ?? 0), 0) / officialItems.length
        : 0,
    fans: allowedItems.reduce((sum, item) => sum + (item.totalFans ?? 0), 0),
    playTimeMinutes:
      officialItems.length > 0
        ? officialItems.reduce((sum, item) => sum + (item.averagePlayTimeMinutes ?? 0), 0) / officialItems.length
        : 0,
  };
  const sortedItems = [...allowedItems].sort(
    (a, b) => (getAnalysisMetricTotal(b, metric) ?? 0) - (getAnalysisMetricTotal(a, metric) ?? 0),
  );
  const chartItems = sortedItems.slice(0, 6);
  const chartSvg = buildAnalysisChartSvg({ items: chartItems, days, metric, width: 920, height: 290 });
  const chartLegend = chartItems
    .map((item, idx) => {
      const color = analysisLineColors[idx % analysisLineColors.length];
      return `<span class="chart-legend-item"><i class="chart-legend-swatch" style="background:${color}"></i>${escapeHtml(item.itemName)}</span>`;
    })
    .join("");
  const generatedAt = formatFullShanghaiTime(new Date());

  const cards = sortedItems
    .map((item, index) => {
      const isLobby = item.source === "lobby";
      const topMetric = getAnalysisMetricTotal(item, metric);
      const statRows: Array<[string, string]> = [
        ["钻石收益", formatAnalysisMetricValue("diamonds", item.totalDiamonds)],
        ["预计金额", formatAnalysisMetricValue("income", item.totalIncome)],
        ["订单", formatNumber(item.totalOrders)],
      ];
      if (!isLobby) {
        statRows.push(
          ["新增下载", formatAnalysisMetricValue("downloads", item.totalDownloads)],
          ["新增购买", formatAnalysisMetricValue("purchases", item.totalPurchases)],
          ["日活均值", formatAnalysisMetricValue("activeUsers", item.averageActiveUsers)],
          ["新增粉丝", formatAnalysisMetricValue("fans", item.totalFans)],
          ["人均时间", formatAnalysisMetricValue("playTimeMinutes", item.averagePlayTimeMinutes)],
        );
      }
      return `<article class="module-card ${isLobby ? "is-lobby" : ""}">
        <div class="rank">${String(index + 1).padStart(2, "0")}</div>
        <div class="module-main">
          <header>
            <div>
              <div class="tag-row">
                <span class="pill">${escapeHtml(item.platform.toUpperCase())}</span>
                <span class="pill ${isLobby ? "is-gold" : "is-green"}">${escapeHtml(item.sourceLabel)}</span>
              </div>
              <h3>${escapeHtml(item.itemName)}</h3>
              <p>ID ${escapeHtml(item.itemId)}</p>
            </div>
            <strong>${escapeHtml(formatAnalysisMetricValue(metric, topMetric))}</strong>
          </header>
          <div class="stats">${statRows
            .map(([label, value]) => `<span><small>${escapeHtml(label)}</small><b>${escapeHtml(value)}</b></span>`)
            .join("")}</div>
          <footer>${escapeHtml(getAnalysisPassText(item, metric))}</footer>
        </div>
      </article>`;
    })
    .join("");

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>Luoyue 模组分析报告</title>
    <style>${SHARED_EDITORIAL_PRINT_CSS}</style>
  </head>
  <body>
    <main class="page">
      <div class="print-actions">
        <span>A4 排版已优化 · 建议在打印窗口开启“背景图形”以获得最佳效果</span>
        <button onclick="window.print()">保存为 PDF / 打印</button>
      </div>
      <section class="hero">
        <div class="hero-top">
          <small>Luoyue MCDevManager · 数据分析报告</small>
          <span class="hero-badge">${escapeHtml(metricOption.label)}</span>
        </div>
        <h1>模组分析报告</h1>
        <p>统计区间：${escapeHtml(startDate)} 至 ${escapeHtml(endDate)}（共 ${escapeHtml(formatNumber(days.length))} 天）</p>
        <div class="hero-meta">
          <span>开发者：<strong>${escapeHtml(userName)}</strong></span>
          <span>生成时间：${escapeHtml(generatedAt)}</span>
        </div>
      </section>
      <section class="summary">
        <div class="is-primary"><span>${escapeHtml(metricOption.label)}汇总</span><strong>${escapeHtml(
          formatAnalysisMetricValue(metric, totals[metric]),
        )}</strong></div>
        <div><span>分析对象</span><strong>${escapeHtml(formatNumber(allowedItems.length))} 个</strong></div>
        <div><span>常规模组</span><strong>${escapeHtml(formatNumber(officialItems.length))} 个</strong></div>
        <div><span>联大商品</span><strong>${escapeHtml(formatNumber(lobbyItems.length))} 个</strong></div>
      </section>
      <section class="chart-card">
        <div class="chart-head">
          <h2>核心趋势对比（Top ${escapeHtml(formatNumber(chartItems.length))}）</h2>
          <span>虚线为同类均值参考</span>
        </div>
        ${chartLegend ? `<div class="chart-legend">${chartLegend}</div>` : ""}
        ${chartSvg}
      </section>
      <div class="section-head">
        <h2>模组表现明细</h2>
        <div class="legend"><span class="dot-green">● 普通资源</span><span class="dot-gold">● 联大商品</span></div>
      </div>
      <section class="module-list">${cards || '<p class="empty-line">暂无可分析模组。</p>'}</section>
      <div class="report-foot">
        <span>Luoyue MCDevManager · 开发者数据分析报表</span>
        <span>${escapeHtml(startDate)} ~ ${escapeHtml(endDate)}</span>
      </div>
    </main>
  </body>
</html>`;
};

export const buildRealtimeIncomeReportHtml = ({
  userName,
  data,
  items,
}: {
  userName: string;
  data: RealtimePayload;
  items: RealtimeIncomeItem[];
}) => {
  const sortedItems = [...items].sort((a, b) => b.income - a.income || b.diamonds - a.diamonds || b.orders - a.orders);
  const officialItems = sortedItems.filter((item) => item.source !== "lobby");
  const lobbyItems = sortedItems.filter((item) => item.source === "lobby");
  const detailRange = `${data.checkDay} 00:00:00 ~ 23:59:59`;
  const generatedAt = formatFullShanghaiTime(new Date());
  const cards = sortedItems
    .map((item, index) => {
      const isLobby = item.source === "lobby";
      const orderItems = item.orderItems ?? [];
      const orderRows = orderItems
        .map(
          (order) => `<tr>
            <td>${escapeHtml(order.productName || item.itemName)}</td>
            <td class="mono">${escapeHtml(order.playerId || "--")}</td>
            <td class="num">${escapeHtml(formatNumber(order.diamonds))}</td>
            <td class="num">${escapeHtml(formatMoney(order.income))}</td>
            <td class="mono">${escapeHtml(order.time || "--")}</td>
          </tr>`,
        )
        .join("");
      const orderBlock = orderRows
        ? `<table class="order-table">
            <thead><tr><th>商品 / 资源</th><th>玩家 ID</th><th class="num">钻石</th><th class="num">折算金额</th><th>购买时间</th></tr></thead>
            <tbody>${orderRows}</tbody>
          </table>`
        : `<p class="empty-line">该资源仅返回汇总值，暂无逐笔订单明细。</p>`;

      return `<article class="resource-card ${isLobby ? "is-lobby" : ""}">
        <div class="rank">${String(index + 1).padStart(2, "0")}</div>
        <div class="resource-main">
          <header>
            <div>
              <div class="tag-row">
                <span class="pill">${escapeHtml(item.platform.toUpperCase())}</span>
                <span class="pill ${isLobby ? "is-gold" : "is-green"}">${escapeHtml(
                  item.sourceLabel ?? (isLobby ? "联大商品收益" : "常规模组收益"),
                )}</span>
              </div>
              <h3>${escapeHtml(item.itemName)}</h3>
              <p>ID ${escapeHtml(item.itemId)}</p>
            </div>
            <strong>${escapeHtml(item.ok ? formatMoney(item.income) : "接口失败")}</strong>
          </header>
          <div class="stats">
            <span><small>实时钻石</small><b>${escapeHtml(formatNumber(item.diamonds))}</b></span>
            <span><small>订单数</small><b>${escapeHtml(formatNumber(item.orders))}</b></span>
            <span><small>折算金额</small><b>${escapeHtml(formatMoney(item.income))}</b></span>
            <span><small>逐笔订单</small><b>${escapeHtml(formatNumber(orderItems.length))} 条</b></span>
          </div>
          ${item.ok ? orderBlock : `<p class="empty-line">${escapeHtml(item.error ?? "接口失败")}</p>`}
        </div>
      </article>`;
    })
    .join("");

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>Luoyue 实时收益资源明细</title>
    <style>${SHARED_EDITORIAL_PRINT_CSS}</style>
  </head>
  <body>
    <main class="page">
      <div class="print-actions">
        <span>A4 排版已优化 · 建议在打印窗口开启“背景图形”以获得最佳效果</span>
        <button onclick="window.print()">保存为 PDF / 打印</button>
      </div>
      <section class="hero">
        <div class="hero-top">
          <small>Luoyue MCDevManager · 实时收益报表</small>
          <span class="hero-badge">实时快照</span>
        </div>
        <h1>实时收益资源明细</h1>
        <p>统计时段：${escapeHtml(detailRange)}</p>
        <div class="hero-meta">
          <span>开发者：<strong>${escapeHtml(userName)}</strong></span>
          <span>生成时间：${escapeHtml(generatedAt)}</span>
        </div>
      </section>
      <section class="summary">
        <div class="is-primary"><span>当日总收益</span><strong>${escapeHtml(formatMoney(data.totalIncome))}</strong></div>
        <div><span>合计钻石</span><strong>${escapeHtml(formatNumber(data.totalDiamonds))}</strong></div>
        <div><span>订单数</span><strong>${escapeHtml(formatNumber(data.orderCount))} 单</strong></div>
        <div><span>有收益资源</span><strong>${escapeHtml(formatNumber(data.incomeResourceCount))} 个</strong></div>
        <div><span>常规模组收益</span><strong>${escapeHtml(formatMoney(data.resourceTotalIncome ?? 0))}</strong></div>
        <div><span>联大商品收益</span><strong>${escapeHtml(formatMoney(data.lobbyTotalIncome ?? 0))}</strong></div>
        <div><span>常规模组数</span><strong>${escapeHtml(formatNumber(officialItems.length))} 个</strong></div>
        <div><span>联大商品数</span><strong>${escapeHtml(formatNumber(lobbyItems.length))} 个</strong></div>
      </section>
      <div class="section-head">
        <h2>资源收益明细</h2>
        <div class="legend"><span class="dot-green">● 普通资源</span><span class="dot-gold">● 联大商品</span></div>
      </div>
      <section class="resource-list">${cards || '<p class="empty-line">暂无实时收益资源。</p>'}</section>
      <div class="report-foot">
        <span>Luoyue MCDevManager · 实时收益资源明细</span>
        <span>${escapeHtml(data.checkDay)}</span>
      </div>
    </main>
  </body>
</html>`;
};
