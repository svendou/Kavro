export type FilterOp =
  | "contains"
  | "not_contains"
  | "equals"
  | "not_equals"
  | "greater"
  | "greater_eq"
  | "less"
  | "less_eq"
  | "starts_with"
  | "ends_with"
  | "empty"
  | "not_empty"
  | "is_null"
  | "not_null";

export type FilterRule = {
  id: string;
  enabled: boolean;
  logic: "AND" | "OR";
  field: string;
  operator: FilterOp;
  value: string;
};

export const NO_VALUE_OPS = new Set<FilterOp>(["empty", "not_empty", "is_null", "not_null"]);

export const FILTER_OP_OPTIONS: { value: FilterOp; label: string }[] = [
  { value: "contains", label: "包含" },
  { value: "not_contains", label: "不包含" },
  { value: "equals", label: "等于" },
  { value: "not_equals", label: "不等于" },
  { value: "greater", label: "大于" },
  { value: "greater_eq", label: "大于等于" },
  { value: "less", label: "小于" },
  { value: "less_eq", label: "小于等于" },
  { value: "starts_with", label: "开头是" },
  { value: "ends_with", label: "结尾是" },
  { value: "empty", label: "为空" },
  { value: "not_empty", label: "非空" },
  { value: "is_null", label: "IS NULL" },
  { value: "not_null", label: "IS NOT NULL" },
];

export function makeRule(field = ""): FilterRule {
  return {
    id: crypto.randomUUID(),
    enabled: true,
    logic: "AND",
    field,
    operator: "contains",
    value: "",
  };
}

export function buildRuleClause(rule: FilterRule, quoteColumn: (col: string) => string): string {
  if (!rule.field) throw Error("请选择筛选字段");
  const field = quoteColumn(rule.field);
  if (rule.operator === "empty") return "(" + field + " IS NULL OR " + field + " = '')";
  if (rule.operator === "not_empty") return "(" + field + " IS NOT NULL AND " + field + " <> '')";
  if (rule.operator === "is_null") return field + " IS NULL";
  if (rule.operator === "not_null") return field + " IS NOT NULL";
  const value = rule.value.replaceAll("'", "''");
  if (!rule.value) throw Error("请输入筛选值");
  if (rule.operator === "contains") return field + " LIKE '%" + value + "%'";
  if (rule.operator === "not_contains") return field + " NOT LIKE '%" + value + "%'";
  if (rule.operator === "starts_with") return field + " LIKE '" + value + "%'";
  if (rule.operator === "ends_with") return field + " LIKE '%" + value + "'";
  if (rule.operator === "equals") return field + " = '" + value + "'";
  if (rule.operator === "not_equals") return field + " <> '" + value + "'";
  if (rule.operator === "greater") return field + " > '" + value + "'";
  if (rule.operator === "greater_eq") return field + " >= '" + value + "'";
  if (rule.operator === "less") return field + " < '" + value + "'";
  return field + " <= '" + value + "'";
}

export function buildWhereFromRules(
  rules: FilterRule[],
  quoteColumn: (col: string) => string,
): { condition: string; count: number } {
  const active = rules.filter((r) => r.enabled);
  if (!active.length) return { condition: "", count: 0 };
  const parts: string[] = [];
  active.forEach((rule, idx) => {
    const clause = buildRuleClause(rule, quoteColumn);
    parts.push(idx === 0 ? clause : rule.logic + " " + clause);
  });
  return { condition: parts.join(" "), count: active.length };
}
