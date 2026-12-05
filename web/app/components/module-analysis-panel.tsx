"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  Check,
  Clock3,
  Coins,
  Download,
  FileSpreadsheet,
  FileText,
  PackageCheck,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { applyAnalysisLobbyRatio } from "../../lib/income-display";
import {
  analysisMetricOptions,
  type AnalysisMetric,
  type ModuleAnalysisPayload,
} from "../mcdev/types";
import {
  enumerateDateRange,
  formatAnalysisMetricPlainValue,
  formatAnalysisMetricValue,
  formatExportMoney,
  formatFullShanghaiTime,
  formatMoney,
  formatNumber,
  getAnalysisItemKey,
  getAnalysisMetricOption,
  getAnalysisMetricTotal,
  getAnalysisPassText,
  getDateFromYmd,
  getShanghaiDateOffset,
  getShanghaiToday,
  isMetricAllowedForItem,
} from "../mcdev/formatters";
import { downloadExcelTable, type ExcelCell, type ExcelColumn } from "../mcdev/excel-export";
import { buildModuleAnalysisReportHtml } from "../mcdev/html-reports";
import { AnalysisLineChart, Panel, StageCard } from "./dashboard-widgets";

export function ModuleAnalysisPanel({
  active,
  displayName,
  displayRatio,
  includeLobby = true,
}: {
  active: boolean;
  displayName: string;
  displayRatio: number;
  includeLobby?: boolean;
}) {
  const [moduleAnalysisData, setModuleAnalysisData] = useState<ModuleAnalysisPayload | null>(null);
  const [moduleAnalysisStartDate, setModuleAnalysisStartDate] = useState(getShanghaiDateOffset(-13));
  const [moduleAnalysisEndDate, setModuleAnalysisEndDate] = useState(getShanghaiToday);
  const [selectedAnalysisKeys, setSelectedAnalysisKeys] = useState<string[]>([]);
  const [analysisSearch, setAnalysisSearch] = useState("");
  const [analysisSourceFilter, setAnalysisSourceFilter] = useState<"all" | "resource" | "lobby">("all");
  const [analysisMetric, setAnalysisMetric] = useState<AnalysisMetric>("diamonds");
  const [isModuleAnalysisSyncing, setIsModuleAnalysisSyncing] = useState(false);
  const [moduleAnalysisNotice, setModuleAnalysisNotice] = useState("");

  const moduleAnalysisDays =
    moduleAnalysisData?.days?.length
      ? moduleAnalysisData.days
      : enumerateDateRange(moduleAnalysisStartDate, moduleAnalysisEndDate);
  const moduleAnalysisItems = (moduleAnalysisData?.series ?? [])
    .filter((item) => includeLobby || item.source !== "lobby")
    .map((item) => applyAnalysisLobbyRatio(item, displayRatio));
  const selectableAnalysisItems = moduleAnalysisItems.filter((item) => item.ok);
  const analysisSearchQuery = analysisSearch.trim().toLocaleLowerCase("zh-CN");
  const filteredSelectableAnalysisItems = [...selectableAnalysisItems]
    .filter((item) => {
      if (analysisSourceFilter !== "all" && item.source !== analysisSourceFilter) return false;
      if (!analysisSearchQuery) return true;
      return (
        item.itemName.toLocaleLowerCase("zh-CN").includes(analysisSearchQuery) ||
        item.itemId.toLocaleLowerCase("zh-CN").includes(analysisSearchQuery)
      );
    })
    .sort((a, b) => {
      const selectedDifference =
        Number(selectedAnalysisKeys.includes(getAnalysisItemKey(b))) -
        Number(selectedAnalysisKeys.includes(getAnalysisItemKey(a)));
      if (selectedDifference) return selectedDifference;
      return b.totalDiamonds - a.totalDiamonds || a.itemName.localeCompare(b.itemName, "zh-CN");
    });
  const analysisOfficialCount = selectableAnalysisItems.filter((item) => item.source === "resource").length;
  const analysisLobbyCount = selectableAnalysisItems.filter((item) => item.source === "lobby").length;
  const selectedAnalysisItems = selectableAnalysisItems.filter((item) =>
    selectedAnalysisKeys.includes(getAnalysisItemKey(item)),
  );
  const activeAnalysisMetric = selectedAnalysisItems.some((item) => isMetricAllowedForItem(item, analysisMetric))
    ? analysisMetric
    : "diamonds";
  const selectedAnalysisOfficialItems = selectedAnalysisItems.filter((item) => item.source === "resource");
  const selectedAnalysisDiamonds = selectedAnalysisItems.reduce((sum, item) => sum + item.totalDiamonds, 0);
  const selectedAnalysisIncome = selectedAnalysisItems.reduce((sum, item) => sum + item.totalIncome, 0);
  const selectedAnalysisDownloads = selectedAnalysisItems.reduce((sum, item) => sum + (item.totalDownloads ?? 0), 0);
  const selectedAnalysisOrders = selectedAnalysisItems.reduce((sum, item) => sum + item.totalOrders, 0);
  const selectedAnalysisPurchases = selectedAnalysisItems.reduce((sum, item) => sum + (item.totalPurchases ?? 0), 0);
  const selectedAnalysisActiveUsers = selectedAnalysisOfficialItems.length
    ? selectedAnalysisOfficialItems.reduce((sum, item) => sum + (item.averageActiveUsers ?? 0), 0) /
      selectedAnalysisOfficialItems.length
    : null;
  const selectedAnalysisFans = selectedAnalysisOfficialItems.reduce((sum, item) => sum + (item.totalFans ?? 0), 0);
  const selectedAnalysisPlayTime = selectedAnalysisOfficialItems.length
    ? selectedAnalysisOfficialItems.reduce((sum, item) => sum + (item.averagePlayTimeMinutes ?? 0), 0) /
      selectedAnalysisOfficialItems.length
    : null;
  const selectedAnalysisMetricTotal = selectedAnalysisItems.reduce(
    (sum, item) => sum + (getAnalysisMetricTotal(item, activeAnalysisMetric) ?? 0),
    0,
  );
  const moduleAnalysisKeys = selectableAnalysisItems.map(getAnalysisItemKey).join("|");

  useEffect(() => {
    if (!includeLobby && analysisSourceFilter === "lobby") {
      setAnalysisSourceFilter("all");
    }
  }, [includeLobby, analysisSourceFilter]);

  useEffect(() => {
    if (!active) return;
    if (moduleAnalysisData || isModuleAnalysisSyncing) return;
    void syncModuleAnalysis();
  }, [active]);

  useEffect(() => {
    if (!moduleAnalysisData) return;
    if (active) {
      void syncModuleAnalysis();
    } else {
      setModuleAnalysisData(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includeLobby]);

  useEffect(() => {
    if (!selectableAnalysisItems.length) {
      if (selectedAnalysisKeys.length) setSelectedAnalysisKeys([]);
      return;
    }

    const validKeys = new Set(selectableAnalysisItems.map(getAnalysisItemKey));
    const keptKeys = selectedAnalysisKeys.filter((key) => validKeys.has(key));
    if (keptKeys.length !== selectedAnalysisKeys.length) {
      setSelectedAnalysisKeys(keptKeys.length ? keptKeys : selectableAnalysisItems.slice(0, 3).map(getAnalysisItemKey));
      return;
    }
    if (!selectedAnalysisKeys.length) {
      setSelectedAnalysisKeys(selectableAnalysisItems.slice(0, 3).map(getAnalysisItemKey));
    }
  }, [moduleAnalysisKeys]);

  async function syncModuleAnalysis() {
    if (!moduleAnalysisStartDate || !moduleAnalysisEndDate) {
      setModuleAnalysisNotice("请选择分析日期范围。");
      return;
    }
    if (getDateFromYmd(moduleAnalysisEndDate) < getDateFromYmd(moduleAnalysisStartDate)) {
      setModuleAnalysisNotice("结束日期不能早于开始日期。");
      return;
    }

    setIsModuleAnalysisSyncing(true);
    setModuleAnalysisNotice("");
    try {
      const query = new URLSearchParams({
        startDate: moduleAnalysisStartDate,
        endDate: moduleAnalysisEndDate,
      });
      if (!includeLobby) query.set("includeLobby", "0");
      const response = await fetch(`/api/mcdev/module-analysis?${query.toString()}`);
      const payload = (await response.json()) as ModuleAnalysisPayload & { error?: string };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error ?? "模组分析同步失败");
      }

      const selectableItems = payload.series.filter((item) => item.ok);
      setModuleAnalysisData(payload);
      setSelectedAnalysisKeys((current) => {
        const validKeys = new Set(selectableItems.map(getAnalysisItemKey));
        const keptKeys = current.filter((key) => validKeys.has(key));
        return keptKeys.length ? keptKeys : selectableItems.slice(0, 3).map(getAnalysisItemKey);
      });
      setModuleAnalysisNotice(
        payload.partial
          ? `已同步 ${formatNumber(selectableItems.length)} 个模组/商品，部分接口返回异常。`
          : `已同步 ${formatNumber(selectableItems.length)} 个模组/商品。`,
      );
    } catch (analysisError) {
      setModuleAnalysisNotice(analysisError instanceof Error ? analysisError.message : "模组分析同步失败");
    } finally {
      setIsModuleAnalysisSyncing(false);
    }
  }

  function resetModuleAnalysisRange() {
    setModuleAnalysisStartDate(getShanghaiDateOffset(-13));
    setModuleAnalysisEndDate(getShanghaiToday);
    setModuleAnalysisData(null);
    setSelectedAnalysisKeys([]);
    setModuleAnalysisNotice("已切回近 14 天，点击同步分析刷新。");
  }

  function toggleAnalysisItem(key: string) {
    setSelectedAnalysisKeys((keys) =>
      keys.includes(key) ? keys.filter((itemKey) => itemKey !== key) : [...keys, key],
    );
  }

  function selectFilteredAnalysisItems() {
    setSelectedAnalysisKeys((keys) =>
      Array.from(new Set([...keys, ...filteredSelectableAnalysisItems.map(getAnalysisItemKey)])),
    );
  }

  function clearAnalysisItems() {
    setSelectedAnalysisKeys([]);
  }

  function exportModuleAnalysisExcel() {
    if (!selectedAnalysisItems.length) {
      setModuleAnalysisNotice("请先选择需要导出的模组。");
      return;
    }

    const sortedItems = [...selectedAnalysisItems].sort(
      (a, b) => (getAnalysisMetricTotal(b, activeAnalysisMetric) ?? 0) - (getAnalysisMetricTotal(a, activeAnalysisMetric) ?? 0),
    );
    const columns: ExcelColumn[] = [
      { key: "index", label: "序号", format: "integer", align: "center", width: 64, nowrap: true },
      { key: "period", label: "日期范围", width: 250 },
      { key: "source", label: "类型", width: 150, nowrap: true },
      { key: "platform", label: "平台", align: "center", width: 72, nowrap: true },
      { key: "name", label: "模组/商品名称", width: 360 },
      { key: "itemId", label: "资源ID", width: 220, nowrap: true },
      { key: "diamonds", label: "钻石收益", format: "integer", width: 120, nowrap: true },
      { key: "income", label: "预计金额", format: "money", width: 120, nowrap: true },
      { key: "orders", label: "订单数", format: "integer", width: 100, nowrap: true },
      { key: "downloads", label: "新增下载", format: "integer", width: 110, nowrap: true },
      { key: "purchases", label: "新增购买", format: "integer", width: 110, nowrap: true },
      { key: "activeUsers", label: "日活均值", format: "decimal", width: 110, nowrap: true },
      { key: "fans", label: "新增粉丝", format: "integer", width: 110, nowrap: true },
      { key: "playTime", label: "人均时间(min)", format: "decimal", width: 130, nowrap: true },
      { key: "peer", label: "同类对比", width: 230 },
      { key: "status", label: "状态", align: "center", width: 90, nowrap: true },
    ];
    const rows = sortedItems.map((item, index) => ({
      index: index + 1,
      period: `${moduleAnalysisStartDate} 至 ${moduleAnalysisEndDate}`,
      source: item.sourceLabel,
      platform: item.platform.toUpperCase(),
      name: item.itemName,
      itemId: item.itemId,
      diamonds: Math.round(item.totalDiamonds),
      income: formatExportMoney(item.totalIncome),
      orders: Math.round(item.totalOrders),
      downloads: item.source === "lobby" ? "--" : formatAnalysisMetricPlainValue("downloads", item.totalDownloads),
      purchases: item.source === "lobby" ? "--" : formatAnalysisMetricPlainValue("purchases", item.totalPurchases),
      activeUsers: item.source === "lobby" ? "--" : formatAnalysisMetricPlainValue("activeUsers", item.averageActiveUsers),
      fans: item.source === "lobby" ? "--" : formatAnalysisMetricPlainValue("fans", item.totalFans),
      playTime: item.source === "lobby" ? "--" : formatAnalysisMetricPlainValue("playTimeMinutes", item.averagePlayTimeMinutes),
      peer: getAnalysisPassText(item, activeAnalysisMetric),
      status: item.ok ? "OK" : item.error ?? "接口失败",
    }));
    const footerRow: Record<string, ExcelCell> = {
      diamonds: Math.round(selectedAnalysisDiamonds),
      income: formatExportMoney(selectedAnalysisIncome),
      orders: Math.round(selectedAnalysisOrders),
      downloads: Math.round(selectedAnalysisDownloads),
      purchases: Math.round(selectedAnalysisPurchases),
      activeUsers: selectedAnalysisActiveUsers === null ? "--" : Number(selectedAnalysisActiveUsers.toFixed(2)),
      fans: Math.round(selectedAnalysisFans),
      playTime: selectedAnalysisPlayTime === null ? "--" : Number(selectedAnalysisPlayTime.toFixed(2)),
    };

    downloadExcelTable({
      fileName: `Luoyue-模组分析-${moduleAnalysisStartDate}-${moduleAnalysisEndDate}`,
      title: "Luoyue MCDevManager 模组分析明细",
      summaryRows: [
        ["日期范围", `${moduleAnalysisStartDate} 至 ${moduleAnalysisEndDate}`],
        ["分析对象", `${formatNumber(sortedItems.length)} 个`],
        ["当前指标", getAnalysisMetricOption(activeAnalysisMetric).label],
        ["钻石收益", formatNumber(selectedAnalysisDiamonds)],
        ["预计金额", formatMoney(selectedAnalysisIncome)],
        ["订单数", formatNumber(selectedAnalysisOrders)],
        ["新增下载", formatNumber(selectedAnalysisDownloads)],
        ["新增购买", formatNumber(selectedAnalysisPurchases)],
        ["导出时间", formatFullShanghaiTime(new Date())],
      ],
      columns,
      rows,
      footerRow,
    });
  }

  function exportModuleAnalysisPdf() {
    if (!selectedAnalysisItems.length) {
      setModuleAnalysisNotice("请先选择需要生成报告的模组。");
      return;
    }
    const reportWindow = window.open("", "_blank");
    if (!reportWindow) {
      setModuleAnalysisNotice("浏览器拦截了报告窗口，请允许弹窗后重试。");
      return;
    }
    reportWindow.document.open();
    reportWindow.document.write(
      buildModuleAnalysisReportHtml({
        userName: displayName,
        items: selectedAnalysisItems,
        days: moduleAnalysisDays,
        metric: activeAnalysisMetric,
        startDate: moduleAnalysisStartDate,
        endDate: moduleAnalysisEndDate,
      }),
    );
    reportWindow.document.close();
  }

  return (
    <Panel
      className="module-analysis-panel"
      hidden={!active}
      id="module-analysis"
      eyebrow="Module Analysis"
      title="模组分析"
      action={
        <div className="panel-action-group">
          <button className="panel-tool" type="button" onClick={resetModuleAnalysisRange}>
            <Clock3 size={15} aria-hidden="true" />
            近14天
          </button>
          <button
            className="panel-tool"
            type="button"
            disabled={!selectedAnalysisItems.length}
            onClick={exportModuleAnalysisExcel}
          >
            <FileSpreadsheet size={15} aria-hidden="true" />
            导出Excel
          </button>
          <button
            className="panel-tool"
            type="button"
            disabled={!selectedAnalysisItems.length}
            onClick={exportModuleAnalysisPdf}
          >
            <FileText size={15} aria-hidden="true" />
            生成报告
          </button>
          <button className="panel-tool primary-tool" type="button" disabled={isModuleAnalysisSyncing} onClick={syncModuleAnalysis}>
            <RefreshCw size={15} className={isModuleAnalysisSyncing ? "is-spinning" : ""} aria-hidden="true" />
            {isModuleAnalysisSyncing ? "同步中" : "同步分析"}
          </button>
        </div>
      }
    >
      <div className="analysis-control-bar">
        <label>
          <span>开始日期</span>
          <input
            className="date-input"
            type="date"
            value={moduleAnalysisStartDate}
            onChange={(event) => {
              setModuleAnalysisStartDate(event.target.value);
              setModuleAnalysisData(null);
            }}
          />
        </label>
        <label>
          <span>结束日期</span>
          <input
            className="date-input"
            type="date"
            value={moduleAnalysisEndDate}
            onChange={(event) => {
              setModuleAnalysisEndDate(event.target.value);
              setModuleAnalysisData(null);
            }}
          />
        </label>
        <small>
          {includeLobby
            ? "默认近 14 天；常规模组可看下载、购买、日活、粉丝、时长，联大商品只看钻石和预计金额。"
            : "默认近 14 天；支持查看下载、购买、钻石、日活、粉丝与游玩时长趋势。"}
        </small>
      </div>

      {moduleAnalysisNotice ? <p className="community-notice">{moduleAnalysisNotice}</p> : null}

      <div className="analysis-kpi-grid">
        <StageCard
          icon={PackageCheck}
          title="选择对象"
          value={`${formatNumber(selectedAnalysisItems.length)} / ${formatNumber(selectableAnalysisItems.length)}`}
          note={
            includeLobby
              ? `常规 ${formatNumber(moduleAnalysisData?.resourceCount ?? 0)} · 联大 ${formatNumber(moduleAnalysisData?.lobbyCount ?? 0)}`
              : `共 ${formatNumber(moduleAnalysisData?.resourceCount ?? 0)} 个模组`
          }
        />
        <StageCard
          icon={Coins}
          title="钻石收益"
          value={selectedAnalysisItems.length ? formatNumber(selectedAnalysisDiamonds) : "--"}
          note={selectedAnalysisItems.length ? formatMoney(selectedAnalysisIncome) : "选择模组后汇总"}
        />
        <StageCard
          icon={Download}
          title="新增下载"
          value={selectedAnalysisOfficialItems.length ? formatNumber(selectedAnalysisDownloads) : "--"}
          note={`新增购买 ${selectedAnalysisOfficialItems.length ? formatNumber(selectedAnalysisPurchases) : "--"}`}
        />
        <StageCard
          icon={Activity}
          title="日活 / 人均时长"
          value={selectedAnalysisActiveUsers === null ? "--" : formatNumber(Math.round(selectedAnalysisActiveUsers))}
          note={
            selectedAnalysisPlayTime === null
              ? "联大商品不统计"
              : `${selectedAnalysisPlayTime.toFixed(1)} min · 粉丝 ${formatNumber(selectedAnalysisFans)}`
          }
        />
      </div>

      <div className="module-analysis-layout">
        <aside className="analysis-selector-card">
          <div className="analysis-section-heading">
            <div>
              <span>COMPARE SET</span>
              <strong>选择对比模组</strong>
            </div>
            <span className="analysis-selected-pill">
              已选 {formatNumber(selectedAnalysisItems.length)} / {formatNumber(selectableAnalysisItems.length)}
            </span>
          </div>

          <div className="analysis-selector-toolbar">
            <label className="analysis-search-box">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                value={analysisSearch}
                placeholder="搜索模组名称或资源 ID"
                onChange={(event) => setAnalysisSearch(event.target.value)}
              />
              {analysisSearch ? (
                <button
                  aria-label="清除搜索"
                  className="analysis-search-clear"
                  type="button"
                  onClick={() => setAnalysisSearch("")}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              ) : (
                <span aria-hidden="true" />
              )}
            </label>

            {includeLobby ? (
              <div className="analysis-source-tabs" aria-label="按来源筛选">
                <button
                  className={analysisSourceFilter === "all" ? "is-active" : ""}
                  type="button"
                  onClick={() => setAnalysisSourceFilter("all")}
                >
                  全部 <span>{formatNumber(selectableAnalysisItems.length)}</span>
                </button>
                <button
                  className={analysisSourceFilter === "resource" ? "is-active" : ""}
                  type="button"
                  onClick={() => setAnalysisSourceFilter("resource")}
                >
                  常规模组 <span>{formatNumber(analysisOfficialCount)}</span>
                </button>
                <button
                  className={analysisSourceFilter === "lobby" ? "is-active" : ""}
                  type="button"
                  onClick={() => setAnalysisSourceFilter("lobby")}
                >
                  联大商品 <span>{formatNumber(analysisLobbyCount)}</span>
                </button>
              </div>
            ) : null}
          </div>

          <div className="analysis-selection-actions">
            <span>
              当前显示 <strong>{formatNumber(filteredSelectableAnalysisItems.length)}</strong> 项
            </span>
            <div>
              <button
                disabled={!filteredSelectableAnalysisItems.length}
                type="button"
                onClick={selectFilteredAnalysisItems}
              >
                <Check size={14} aria-hidden="true" />
                选择当前结果
              </button>
              <button disabled={!selectedAnalysisKeys.length} type="button" onClick={clearAnalysisItems}>
                清空
              </button>
            </div>
          </div>

          {filteredSelectableAnalysisItems.length ? (
            <div className="analysis-resource-list">
              {filteredSelectableAnalysisItems.map((item) => {
                const key = getAnalysisItemKey(item);
                const isSelected = selectedAnalysisKeys.includes(key);
                return (
                  <button
                    aria-pressed={isSelected}
                    className={`analysis-resource-button ${isSelected ? "is-selected" : ""} ${
                      item.source === "lobby" ? "is-lobby" : ""
                    }`}
                    key={key}
                    type="button"
                    onClick={() => toggleAnalysisItem(key)}
                  >
                    <span className="analysis-resource-check">
                      {isSelected ? <Check size={15} aria-hidden="true" /> : null}
                    </span>
                    <span className="analysis-resource-copy">
                      <span className="analysis-resource-title-row">
                        <strong>{item.itemName}</strong>
                        {includeLobby ? (
                          <em className={`analysis-source-chip ${item.source === "lobby" ? "is-lobby" : ""}`}>
                            {item.source === "lobby" ? "联大" : "常规"}
                          </em>
                        ) : null}
                      </span>
                      <small>
                        {item.platform.toUpperCase()} <i /> ID {item.itemId}
                      </small>
                    </span>
                    <span className="analysis-resource-score">
                      <small>钻石</small>
                      <strong>{formatNumber(item.totalDiamonds)}</strong>
                      <em>{formatMoney(item.totalIncome)}</em>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="empty-state compact-empty">
              <Search size={22} aria-hidden="true" />
              <strong>{selectableAnalysisItems.length ? "没有匹配的模组" : "等待同步分析"}</strong>
              <span>
                {selectableAnalysisItems.length
                  ? "调整搜索词或来源筛选后重试。"
                  : "点击“同步分析”读取可分析模组。"}
              </span>
            </div>
          )}
        </aside>

        <section className="analysis-chart-card">
          <div className="analysis-section-heading">
            <div>
              <span>{getAnalysisMetricOption(activeAnalysisMetric).label}</span>
              <strong>趋势与同类对比</strong>
            </div>
            <div className="analysis-total-pill">
              合计 {formatAnalysisMetricValue(activeAnalysisMetric, selectedAnalysisMetricTotal)}
            </div>
          </div>

          <div className="analysis-metric-tabs" aria-label="分析指标">
            {analysisMetricOptions.map((option) => {
              const Icon = option.icon;
              const isDisabled = !selectedAnalysisItems.some((item) => isMetricAllowedForItem(item, option.key));
              return (
                <button
                  className={activeAnalysisMetric === option.key ? "is-active" : ""}
                  disabled={isDisabled}
                  key={option.key}
                  type="button"
                  onClick={() => setAnalysisMetric(option.key)}
                >
                  <Icon size={15} aria-hidden="true" />
                  {option.shortLabel}
                </button>
              );
            })}
          </div>

          <AnalysisLineChart items={selectedAnalysisItems} days={moduleAnalysisDays} metric={activeAnalysisMetric} />
        </section>
      </div>

      {selectedAnalysisItems.length ? (
        <div className="analysis-module-cards">
          {[...selectedAnalysisItems]
            .sort(
              (a, b) =>
                (getAnalysisMetricTotal(b, activeAnalysisMetric) ?? 0) -
                (getAnalysisMetricTotal(a, activeAnalysisMetric) ?? 0),
            )
            .map((item, index) => {
              const isLobby = item.source === "lobby";
              return (
                <article className={`analysis-module-card ${isLobby ? "is-lobby" : ""}`} key={getAnalysisItemKey(item)}>
                  <div className="analysis-module-topline">
                    <span className="analysis-resource-index">{String(index + 1).padStart(2, "0")}</span>
                    <div>
                      <div className="analysis-module-name-row">
                        <strong>{item.itemName}</strong>
                        {includeLobby ? (
                          <span className={`source-pill ${isLobby ? "is-lobby" : "is-official"}`}>
                            {isLobby ? "联大" : "常规"}
                          </span>
                        ) : null}
                      </div>
                      <small>
                        {includeLobby
                          ? `${item.platform.toUpperCase()} · ${item.sourceLabel} · ID ${item.itemId}`
                          : `${item.platform.toUpperCase()} · ID ${item.itemId}`}
                      </small>
                    </div>
                    <div className="analysis-module-main-value">
                      <span>{getAnalysisMetricOption(activeAnalysisMetric).label}</span>
                      <strong>{formatAnalysisMetricValue(activeAnalysisMetric, getAnalysisMetricTotal(item, activeAnalysisMetric))}</strong>
                      <em>{getAnalysisPassText(item, activeAnalysisMetric)}</em>
                    </div>
                  </div>
                  <div className="analysis-card-metrics">
                    <div>
                      <span>钻石收益</span>
                      <strong>{formatNumber(item.totalDiamonds)}</strong>
                    </div>
                    <div>
                      <span>预计金额</span>
                      <strong>{formatMoney(item.totalIncome)}</strong>
                    </div>
                    <div>
                      <span>订单数</span>
                      <strong>{formatNumber(item.totalOrders)}</strong>
                    </div>
                    <div>
                      <span>有收益天数</span>
                      <strong>{formatNumber(item.daysWithIncome)}</strong>
                    </div>
                    {isLobby ? (
                      <div className="analysis-wide-note">
                        联大商品不统计新增下载、日活、粉丝和人均游玩时间，只参与钻石收益与预计金额对比。
                      </div>
                    ) : (
                      <>
                        <div>
                          <span>新增下载</span>
                          <strong>{formatAnalysisMetricValue("downloads", item.totalDownloads)}</strong>
                        </div>
                        <div>
                          <span>新增购买</span>
                          <strong>{formatAnalysisMetricValue("purchases", item.totalPurchases)}</strong>
                        </div>
                        <div>
                          <span>日活均值</span>
                          <strong>{formatAnalysisMetricValue("activeUsers", item.averageActiveUsers)}</strong>
                        </div>
                        <div>
                          <span>新增粉丝</span>
                          <strong>{formatAnalysisMetricValue("fans", item.totalFans)}</strong>
                        </div>
                        <div>
                          <span>人均时长</span>
                          <strong>{formatAnalysisMetricValue("playTimeMinutes", item.averagePlayTimeMinutes)}</strong>
                        </div>
                        <div>
                          <span>评分</span>
                          <strong>{item.averageRating === null ? "--" : item.averageRating.toFixed(1)}</strong>
                        </div>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
        </div>
      ) : null}
    </Panel>
  );
}
