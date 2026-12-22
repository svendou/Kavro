import { memo } from "react";
import { Minus, Plus } from "lucide-react";
import { IconButton, SelectField } from "./ui";
import { FILTER_OP_OPTIONS, NO_VALUE_OPS, type FilterOp, type FilterRule } from "./dbFilterUtils";

export const DbFilterPanel = memo(function DbFilterPanel({
  filterAdvanced,
  setFilterAdvanced,
  filterRules,
  filterFields,
  whereDraft,
  setWhereDraft,
  where,
  busy,
  changed,
  updateRule,
  removeRule,
  addRule,
  applyFilter,
  clearFilter,
}: {
  filterAdvanced: boolean;
  setFilterAdvanced: (updater: (advanced: boolean) => boolean) => void;
  filterRules: FilterRule[];
  filterFields: string[];
  whereDraft: string;
  setWhereDraft: (v: string) => void;
  where: string;
  busy: boolean;
  changed: boolean;
  updateRule: (id: string, patch: Partial<FilterRule>) => void;
  removeRule: (id: string) => void;
  addRule: () => void;
  applyFilter: () => void;
  clearFilter: () => void;
}) {
  return (
                <div className="db-filter-panel" role="search" aria-label="表格筛选">
                  {!filterAdvanced ? (
                    <div className="db-filter-rows">
                      {filterRules.map((rule, idx) => {
                        const noVal = NO_VALUE_OPS.has(rule.operator);
                        return (
                          <div className="db-filter-row" key={rule.id}>
                            <label className="db-filter-check">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                aria-label={"启用条件 " + (idx + 1)}
                                onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                              />
                            </label>
                            {idx === 0 ? (
                              <span className="db-filter-logic-tag">WHERE</span>
                            ) : (
                              <div className="db-filter-logic">
                                <SelectField
                                  label="逻辑关系"
                                  value={rule.logic}
                                  change={(v) => updateRule(rule.id, { logic: v as "AND" | "OR" })}
                                  options={[
                                    { value: "AND", label: "AND" },
                                    { value: "OR", label: "OR" },
                                  ]}
                                />
                              </div>
                            )}
                            <SelectField
                              label="筛选字段"
                              value={rule.field}
                              change={(v) => updateRule(rule.id, { field: v })}
                              options={[
                                { value: "", label: "选择字段" },
                                ...filterFields.map((field) => ({ value: field, label: field })),
                              ]}
                            />
                            <SelectField
                              label="筛选运算符"
                              value={rule.operator}
                              change={(v) => updateRule(rule.id, { operator: v as FilterOp })}
                              options={FILTER_OP_OPTIONS}
                            />
                            <input
                              type="search"
                              aria-label="筛选值"
                              value={rule.value}
                              disabled={noVal}
                              placeholder={noVal ? "无需输入" : "输入值，回车筛选"}
                              onChange={(e) => updateRule(rule.id, { value: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  applyFilter();
                                }
                              }}
                            />
                            <IconButton
                              label="删除条件"
                              onClick={() => removeRule(rule.id)}
                            >
                              <Minus size={14} />
                            </IconButton>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="db-filter-row">
                      <span className="db-filter-logic-tag">WHERE</span>
                      <input
                        className="db-filter-advanced"
                        type="search"
                        aria-label="服务端 WHERE"
                        value={whereDraft}
                        placeholder="输入 WHERE 条件，例如 id > 10 AND enabled = 1"
                        onChange={(e) => setWhereDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyFilter();
                          }
                        }}
                      />
                    </div>
                  )}
                  <div className="db-filter-actions">
                    {!filterAdvanced && (
                      <button type="button" className="pill" onClick={addRule}>
                        <Plus size={13} /> 添加条件
                      </button>
                    )}
                    <button type="button" className="pill primary" disabled={busy || changed} onClick={applyFilter}>
                      应用
                    </button>
                    <button
                      type="button"
                      className="pill"
                      disabled={busy || changed || !where}
                      onClick={clearFilter}
                    >
                      清除
                    </button>
                    <button
                      type="button"
                      className="pill db-filter-mode"
                      onClick={() => setFilterAdvanced((advanced) => !advanced)}
                    >
                      {filterAdvanced ? "可视化筛选" : "手写 WHERE"}
                    </button>
                  </div>
                </div>
  );
});
