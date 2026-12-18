import { useState } from "react";
import { SelectField, Modal } from "./ui";
import { type Structure, type Target, ident } from "./dbClient";
import { driver } from "./dbProfiles";

export function DbDesign({
  schema,
  p,
  name,
  preview,
}: {
  schema: Structure;
  p: Target;
  name: string;
  preview: (sql: string) => void;
}) {
  const [mode, select] = useState("add"),
    [index, setIndex] = useState("0");
  const [visible, show] = useState(false);
  const sqlite = p.engine === "SQLite",
    pg = driver(p.engine) === "PostgreSQL",
    mysql = !sqlite && !pg;
  const q = (s: string) => ident(p, s);
  const table = q(name);
  const fields = schema.fields.rows.map((r) => r[sqlite ? 1 : 0]!);
  const row = schema.fields.rows[+index],
    old = fields[+index];
  const actions = [
    ["add", "新增字段"],
    ["rename", "重命名字段"],
    ["drop", "删除字段"],
    ["index", "新增索引"],
    ["remove", "删除索引"],
  ];
  if (!sqlite) actions.push(["modify", "修改字段"], ["pk", "设置主键"]);
  const [error, fail] = useState("");
  const type = String(row?.[1] ?? "");
  const nullable = pg ? row?.[2] !== "t" : row?.[3] === "YES";
  const literal = (s: string) => "'" + s.replaceAll("'", "''") + "'";
  function submit(data: FormData) {
    const get = (k: string) => String(data.get(k) ?? "").trim();
    const col = get("name"),
      t = get("type"),
      length = get("length"),
      def = get("default"),
      comment = get("comment");
    const base = "ALTER TABLE " + table + " ";
    const columns = data
      .getAll("column")
      .map((c) => q(String(c)))
      .join(", ");
    if ((mode === "pk" || mode === "index") && !columns) return fail("请选择字段");
    if ([col, t, length, def, comment].some((v) => /[;\\\0]/.test(v))) return fail("字段值包含不支持的字符");
    const sqlType = t + (length ? "(" + length + ")" : "");
    const nulls = data.has("nullable") ? " NULL" : " NOT NULL";
    const defaults = def
      ? " DEFAULT " + (/^(NULL|CURRENT_TIMESTAMP|-?\d+(\.\d+)?)$/i.test(def) ? def : literal(def))
      : "";
    const definition =
      sqlType +
      nulls +
      defaults +
      (data.has("primary") ? " PRIMARY KEY" : "") +
      (mysql && comment ? " COMMENT " + literal(comment) : "");
    let sql = "";
    switch (mode) {
      case "index":
        sql =
          "CREATE " +
          (data.has("unique") ? "UNIQUE " : "") +
          "INDEX " +
          q(col) +
          " ON " +
          table +
          " (" +
          columns +
          ")";
        break;
      case "remove":
        sql = "DROP INDEX " + q(col) + (mysql ? " ON " + table : "");
        break;
      case "pk":
        sql = base + "ADD PRIMARY KEY (" + columns + ")";
        break;
      case "drop":
        sql = base + "DROP COLUMN " + q(old);
        break;
      case "rename":
        sql = base + "RENAME COLUMN " + q(old) + " TO " + q(col);
        break;
      case "add":
        sql = base + "ADD COLUMN " + q(col) + " " + definition;
        break;
      case "modify": {
        const alter = "ALTER COLUMN " + q(old) + " ";
        if (mysql) {
          const extra = row[6] ?? "";
          if (/generated always|virtual generated|stored generated|invisible/i.test(extra))
            return fail("此字段使用特殊属性，请通过 DDL 编辑");
          const previous = row[5];
          const preserved =
            previous == null
              ? ""
              : /DEFAULT_GENERATED/i.test(extra)
                ? " DEFAULT " + previous
                : " DEFAULT " + literal(previous);
          const suffix = extra.replace(/DEFAULT_GENERATED/gi, "").trim();
          const collate = row[2] ? " COLLATE " + q(row[2]) : "";
          const originalType =
            type.replace(/\(.+\)/, "") === t && length === (type.match(/\(([^)]+)\)/)?.[1] ?? "");
          sql =
            base +
            "MODIFY COLUMN " +
            q(old) +
            " " +
            (originalType ? type : sqlType) +
            collate +
            nulls +
            (def === (previous ?? "") ? preserved : defaults) +
            (suffix ? " " + suffix : "") +
            (comment ? " COMMENT " + literal(comment) : "");
        } else {
          const changes: string[] = [];
          if (sqlType !== type) changes.push(alter + "TYPE " + sqlType);
          if (data.has("nullable") !== nullable)
            changes.push(alter + (data.has("nullable") ? "DROP" : "SET") + " NOT NULL");
          if (def !== (row[3] ?? "")) changes.push(alter + (defaults ? "SET" + defaults : "DROP DEFAULT"));
          sql = changes.length ? base + changes.join(", ") : "";
        }
        break;
      }
    }
    if (pg && ["add", "modify"].includes(mode) && comment !== (mode === "add" ? "" : (row[4] ?? "")))
      sql +=
        (sql ? ";\n" : "") +
        "COMMENT ON COLUMN " +
        table +
        "." +
        q(mode === "add" ? col : old) +
        " IS " +
        (comment ? literal(comment) : "NULL");
    if (!sql) return fail("没有结构变更");
    show(false);
    preview(sql);
  }
  return (
    <>
      <button className="pill" onClick={() => show(true)}>
        变更结构
      </button>
      {visible && (
        <Modal title={"设计表 · " + name} dismiss={() => show(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit(new FormData(e.currentTarget));
            }}
          >
            <div className="dialog-content">
              <SelectField
                label="操作"
                value={mode}
                options={actions.map(([value, label]) => ({ value, label }))}
                change={(v) => {
                  fail("");
                  select(v);
                }}
              />
              {["modify", "drop", "rename"].includes(mode) && (
                <SelectField
                  label="字段"
                  value={index}
                  options={fields.map((label, i) => ({ label, value: String(i) }))}
                  change={setIndex}
                />
              )}
              <fieldset key={mode + index} className="form-grid">
                {["add", "rename", "index", "remove"].includes(mode) && (
                  <label>
                    {["index", "remove"].includes(mode) ? "索引名" : "字段名"}
                    <input required name="name" />
                  </label>
                )}
                {["add", "modify"].includes(mode) && (
                  <>
                    <label>
                      类型
                      <input
                        required
                        pattern="[a-zA-Z0-9_ ]+"
                        name="type"
                        defaultValue={mode === "add" ? "TEXT" : type.replace(/\(.+\)/, "")}
                      />
                    </label>
                    <label>
                      长度
                      <input
                        name="length"
                        pattern="[0-9]+(,[0-9]+)?"
                        defaultValue={mode === "modify" ? type.match(/\(([^)]+)\)/)?.[1] : ""}
                      />
                    </label>
                    <label>
                      默认值
                      <input
                        name="default"
                        defaultValue={mode === "modify" ? (row?.[pg ? 3 : 5] ?? "") : ""}
                      />
                    </label>
                    {!sqlite && (
                      <label>
                        注释
                        <input
                          name="comment"
                          defaultValue={mode === "modify" ? (row?.[pg ? 4 : 8] ?? "") : ""}
                        />
                      </label>
                    )}
                    <label className="checkbox">
                      <input type="checkbox" name="nullable" defaultChecked={mode === "add" || nullable} />
                      允许 NULL
                    </label>
                    {!sqlite && mode === "add" && (
                      <label className="checkbox">
                        <input type="checkbox" name="primary" />
                        主键
                      </label>
                    )}
                  </>
                )}
                {mode === "index" && (
                  <label className="checkbox">
                    <input type="checkbox" name="unique" />
                    唯一索引
                  </label>
                )}
                {["pk", "index"].includes(mode) &&
                  fields.map((f) => (
                    <label className="checkbox" key={f}>
                      <input type="checkbox" name="column" value={f} />
                      {f}
                    </label>
                  ))}
              </fieldset>
              {error && <span role="alert">{error}</span>}
            </div>
            <footer className="dialog-actions">
              <button className="pill" type="button" onClick={() => show(false)}>
                取消
              </button>
              <button className="pill primary">预览 SQL</button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  );
}
