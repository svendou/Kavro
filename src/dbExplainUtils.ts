export type ExplainRisk = { level: "high" | "warn"; text: string };

export function analyzeExplainRisks(
  sql: string,
  columns: string[],
  rows: (string | null)[][],
): ExplainRisk[] {
  const explainRisks: ExplainRisk[] = [];
  if (!/^\s*EXPLAIN\b/i.test(sql) || !rows.length) return explainRisks;
  const colsLower = columns.map((c) => c.toLowerCase());
  const typeIdx = colsLower.indexOf("type");
  const extraIdx = colsLower.indexOf("extra");
  const rowsIdx = colsLower.indexOf("rows");
  const tblIdx = colsLower.indexOf("table");
  for (const r of rows) {
    const tblName = tblIdx >= 0 && r[tblIdx] ? `表 ${r[tblIdx]}` : "某步骤";
    if (typeIdx >= 0 && r[typeIdx]?.toUpperCase() === "ALL") {
      explainRisks.push({ level: "high", text: `${tblName} 发生全表扫描 (type=ALL)，建议检查 WHERE/JOIN 索引` });
    }
    if (extraIdx >= 0 && r[extraIdx]) {
      if (/using temporary/i.test(r[extraIdx]!)) {
        explainRisks.push({ level: "warn", text: `${tblName} 使用临时表 (Using temporary)` });
      }
      if (/using filesort/i.test(r[extraIdx]!)) {
        explainRisks.push({ level: "warn", text: `${tblName} 触发文件排序 (Using filesort)，可考虑联合索引` });
      }
    }
    const estRows = rowsIdx >= 0 ? Number(r[rowsIdx]) : 0;
    if (Number.isFinite(estRows) && estRows >= 10000) {
      explainRisks.push({ level: "warn", text: `${tblName} 预估扫描 ${estRows.toLocaleString()} 行` });
    }
  }
  return explainRisks;
}
