import { formatFullShanghaiTime } from "./formatters";

const escapeExcelHtml = (value: string | number) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const sanitizeFileNamePart = (value: string) =>
  value
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "周期收益";

type ExcelColumn = {
  key: string;
  label: string;
  format?: "text" | "integer" | "money" | "decimal";
  align?: "left" | "center" | "right";
  width?: number;
  nowrap?: boolean;
};

type ExcelCell = string | number;

const getExcelFormatStyle = (column: ExcelColumn) => {
  switch (column.format) {
    case "integer":
      return "mso-number-format:'#,##0';";
    case "money":
      return "mso-number-format:'¥#,##0.00';";
    case "decimal":
      return "mso-number-format:'#,##0.00';";
    case "text":
    default:
      return "mso-number-format:'\\@';";
  }
};

const getExcelCellClass = (column: ExcelColumn) => {
  const classes = [];
  if (column.nowrap) classes.push("cell-nowrap");
  if (column.align) classes.push(`cell-${column.align}`);
  else if (column.format === "integer" || column.format === "money" || column.format === "decimal") classes.push("cell-right");
  else classes.push("cell-left");
  return classes.join(" ");
};

const chunkExcelSummaryRows = (rows: Array<[string, ExcelCell]>, size: number) => {
  const chunks: Array<Array<[string, ExcelCell]>> = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
};

function downloadExcelTable({
  fileName,
  title,
  summaryRows,
  columns,
  rows,
  footerRow,
}: {
  fileName: string;
  title: string;
  summaryRows: Array<[string, ExcelCell]>;
  columns: ExcelColumn[];
  rows: Record<string, ExcelCell>[];
  footerRow?: Record<string, ExcelCell>;
}) {
  const reportTime = formatFullShanghaiTime(new Date());
  const totalTableWidth = columns.reduce((sum, column) => sum + (column.width ?? 110), 0);
  const summaryHtml = chunkExcelSummaryRows(summaryRows, 3)
    .map((chunk) => {
      const cells = chunk
        .map(
          ([label, value]) =>
            `<th colspan="2">${escapeExcelHtml(label)}</th><td colspan="4">${escapeExcelHtml(value)}</td>`,
        )
        .join("");
      const filler = chunk.length < 3 ? `<td colspan="${(3 - chunk.length) * 6}"></td>` : "";
      return `<tr>${cells}${filler}</tr>`;
    })
    .join("");
  const colGroupHtml = columns
    .map((column) => {
      const width = column.width ?? 110;
      return `<col width="${width}" style="width:${width}px;mso-width-source:userset" />`;
    })
    .join("");
  const headerHtml = columns.map((column) => `<th class="${getExcelCellClass(column)}">${escapeExcelHtml(column.label)}</th>`).join("");
  const bodyHtml = rows
    .map((row) => {
      const rowSource = String(row.source ?? "");
      const rowClass = rowSource.includes("联大") ? "row-lobby" : "row-resource";
      const cells = columns
        .map((column) => {
          const rawValue = row[column.key] ?? "";
          const style = getExcelFormatStyle(column);
          return `<td class="${getExcelCellClass(column)}" style="${style}">${escapeExcelHtml(rawValue)}</td>`;
        })
        .join("");
      return `<tr class="${rowClass}">${cells}</tr>`;
    })
    .join("");
  const footerHtml = footerRow
    ? `<tfoot><tr>${columns
        .map((column, index) => {
          const rawValue = index === 0 ? "合计" : footerRow[column.key] ?? "";
          return `<td class="${index === 0 ? "cell-center total-label" : getExcelCellClass(column)}" style="${getExcelFormatStyle(
            column,
          )}">${escapeExcelHtml(rawValue)}</td>`;
        })
        .join("")}</tr></tfoot>`
    : "";

  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; background-color: #ffffff !important; font-family: "Microsoft YaHei", "PingFang SC", Arial, sans-serif; color: #142118; }
      table.report { border-collapse: collapse; width: ${totalTableWidth}px; table-layout: fixed; background-color: #ffffff !important; }
      col, tr, td, th { background-color: #ffffff; }
      td, th { border: 1px solid #dfe8dd; padding: 9px 10px; vertical-align: middle; font-size: 11pt; line-height: 1.35; }
      .brand td { background-color: #0d2819; color: #ffffff; border-color: #0d2819; padding: 18px 20px; }
      .brand-title { font-size: 22pt; font-weight: 800; letter-spacing: 0; }
      .brand-subtitle { color: #cfe6d0; font-size: 10pt; }
      .summary th { background-color: #f1f7ef; color: #167326; font-weight: 700; }
      .summary td { background-color: #ffffff; font-weight: 700; }
      .section td { background-color: #ffffff; color: #167326; font-weight: 800; border-top: 2px solid #bfd8bc; }
      thead th { background-color: #173421; color: #ffffff; font-weight: 800; border-color: #173421; }
      tbody tr.row-resource td { background-color: #ffffff; }
      tbody tr.row-lobby td { background-color: #fff8e8; }
      tfoot td { background-color: #ffffff !important; color: #102318; font-weight: 800; border-top: 2px solid #94c48b; }
      .cell-left { text-align: left; }
      .cell-center { text-align: center; }
      .cell-right { text-align: right; }
      .cell-nowrap { white-space: nowrap; }
      .total-label { color: #167326; }
      .gap td { border: none; height: 10px; background-color: #ffffff; }
    </style>
  </head>
  <body bgcolor="#ffffff" style="background-color:#ffffff;">
    <table class="report">
      <colgroup>${colGroupHtml}</colgroup>
      <tbody class="brand">
        <tr>
          <td colspan="${columns.length}">
            <span class="brand-title">${escapeExcelHtml(title)}</span><br />
            <span class="brand-subtitle">Luoyue MCDevManager · 导出时间 ${escapeExcelHtml(reportTime)} · 部分数据经由加工，请以具体结算为主</span>
          </td>
        </tr>
      </tbody>
      <tbody class="summary">${summaryHtml}</tbody>
      <tbody class="gap"><tr><td colspan="${columns.length}"></td></tr></tbody>
      <tbody class="section"><tr><td colspan="${columns.length}">资源收益明细</td></tr></tbody>
      <thead><tr>${headerHtml}</tr></thead>
      <tbody>${bodyHtml}</tbody>
      ${footerHtml}
    </table>
  </body>
</html>`;

  const blob = new Blob(["\ufeff", html], {
    type: "application/vnd.ms-excel;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${sanitizeFileNamePart(fileName)}.xls`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// end-original-excel-export
export { downloadExcelTable, escapeExcelHtml, sanitizeFileNamePart, type ExcelCell, type ExcelColumn };
