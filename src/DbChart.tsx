import { useMemo, useState } from "react";
import { SelectField } from "./ui";

const PALETTE = ["#2dd4bf", "#38bdf8", "#a78bfa", "#f472b6", "#fbbf24", "#34d399", "#fb7185", "#60a5fa"];

export function DbChart({ columns, rows }: { columns: string[]; rows: (string | null)[][] }) {
  const numericCols = useMemo(
    () =>
      columns.filter((_, idx) =>
        rows.slice(0, 50).some((r) => r[idx] != null && r[idx] !== "" && Number.isFinite(Number(r[idx]))),
      ),
    [columns, rows],
  );
  const [chartType, setChartType] = useState<"bar" | "line" | "pie">("bar");
  const [labelCol, setLabelCol] = useState(() => columns[0] ?? "");
  const [valueCol, setValueCol] = useState(() => numericCols[0] ?? columns[1] ?? columns[0] ?? "");

  const data = useMemo(() => {
    const li = columns.indexOf(labelCol);
    const vi = columns.indexOf(valueCol);
    if (vi < 0) return [];
    return rows
      .slice(0, 40)
      .map((r, idx) => ({
        label: li >= 0 ? String(r[li] ?? `#${idx + 1}`) : `#${idx + 1}`,
        value: Number(r[vi] ?? 0),
      }))
      .filter((d) => Number.isFinite(d.value));
  }, [columns, rows, labelCol, valueCol]);

  const maxVal = Math.max(...data.map((d) => Math.abs(d.value)), 1);
  const totalPos = data.reduce((s, d) => s + Math.max(0, d.value), 0) || 1;

  return (
    <div className="db-chart-wrap">
      <div className="db-chart-toolbar">
        <SelectField
          label="图表类型"
          value={chartType}
          change={(v) => setChartType(v as "bar" | "line" | "pie")}
          options={[
            { value: "bar", label: "柱状图" },
            { value: "line", label: "折线图" },
            { value: "pie", label: "饼图" },
          ]}
        />
        <SelectField
          label="维度列"
          value={labelCol}
          change={setLabelCol}
          options={columns.map((c) => ({ value: c, label: c }))}
        />
        <SelectField
          label="数值列"
          value={valueCol}
          change={setValueCol}
          options={(numericCols.length ? numericCols : columns).map((c) => ({ value: c, label: c }))}
        />
        <span className="muted">展示前 {data.length} 条记录</span>
      </div>
      {!data.length ? (
        <p className="db-inspector-empty">当前数值列无有效数字可绘制</p>
      ) : chartType === "pie" ? (
        <div className="db-chart-pie">
          <svg viewBox="-120 -120 240 240" width="240" height="240">
            {(() => {
              let angle = -Math.PI / 2;
              return data.slice(0, 12).map((d, idx) => {
                const v = Math.max(0, d.value);
                const slice = (v / totalPos) * Math.PI * 2;
                const x1 = Math.cos(angle) * 100;
                const y1 = Math.sin(angle) * 100;
                angle += slice;
                const x2 = Math.cos(angle) * 100;
                const y2 = Math.sin(angle) * 100;
                const large = slice > Math.PI ? 1 : 0;
                const path = `M 0 0 L ${x1} ${y1} A 100 100 0 ${large} 1 ${x2} ${y2} Z`;
                return (
                  <path key={idx} d={path} fill={PALETTE[idx % PALETTE.length]}>
                    <title>{`${d.label}: ${d.value}`}</title>
                  </path>
                );
              });
            })()}
          </svg>
          <div className="db-chart-legend">
            {data.slice(0, 12).map((d, idx) => (
              <div key={idx} className="db-chart-legend-item">
                <span style={{ background: PALETTE[idx % PALETTE.length] }} />
                <span>{d.label}</span>
                <strong>{d.value}</strong>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <svg className="db-chart-svg" viewBox="0 0 720 280" preserveAspectRatio="xMidYMid meet">
          <line x1="48" y1="230" x2="700" y2="230" stroke="var(--edge)" />
          <line x1="48" y1="20" x2="48" y2="230" stroke="var(--edge)" />
          {chartType === "bar" &&
            data.map((d, idx) => {
              const step = 640 / Math.max(data.length, 1);
              const bw = Math.max(6, Math.min(36, step * 0.68));
              const h = (Math.max(0, d.value) / maxVal) * 195;
              const x = 56 + idx * step + (step - bw) / 2;
              const y = 230 - h;
              return (
                <g key={idx}>
                  <rect x={x} y={y} width={bw} height={h} rx="3" fill={PALETTE[idx % PALETTE.length]}>
                    <title>{`${d.label}: ${d.value}`}</title>
                  </rect>
                  {data.length <= 16 && (
                    <text x={x + bw / 2} y="248" textAnchor="middle" fill="var(--muted)" fontSize="10">
                      {d.label.slice(0, 8)}
                    </text>
                  )}
                </g>
              );
            })}
          {chartType === "line" && (
            <>
              <polyline
                fill="none"
                stroke="#2dd4bf"
                strokeWidth="2.2"
                points={data
                  .map((d, idx) => {
                    const step = 640 / Math.max(data.length - 1, 1);
                    const x = 56 + idx * step;
                    const y = 230 - (Math.max(0, d.value) / maxVal) * 195;
                    return `${x},${y}`;
                  })
                  .join(" ")}
              />
              {data.map((d, idx) => {
                const step = 640 / Math.max(data.length - 1, 1);
                const x = 56 + idx * step;
                const y = 230 - (Math.max(0, d.value) / maxVal) * 195;
                return (
                  <circle key={idx} cx={x} cy={y} r="3.5" fill="#2dd4bf">
                    <title>{`${d.label}: ${d.value}`}</title>
                  </circle>
                );
              })}
            </>
          )}
        </svg>
      )}
    </div>
  );
}
