import { clearQuickJumpHistory, loadQuickJumpHistory, recordQuickJumpHit, sortQuickJumpItems } from "./dbQuickJumpHistory";
import { createQuickJumpItem, filterQuickJumpIndex } from "./dbQuickJumpIndex";
import { useMemo, type Dispatch, type SetStateAction } from "react";
import { request } from "./data";
import { Modal } from "./ui";
import { DbErrorBanner } from "./DbModalFeedback";
import { caption, previewOnly } from "./DatabaseConnect";
import { ident, query, scope, type Target, wire } from "./dbClient";
import { listSavedQueries } from "./savedQueries";
import { clearProfileCaches } from "./useDbMetadataCache";
import type { DbToolModalState } from "./dbWorkspaceTypes";

export type RedisTtlModalState = {
  p: Target;
  prefix: string;
  keys: string[];
  ttl: string;
  err?: string;
};

type NodeMap = Record<
  string,
  { p: Target; catalog: { objects: { name: string; kind: string }[]; [k: string]: unknown }; [k: string]: unknown }
>;

export function DbWorkspaceInlineModals<N extends NodeMap>({
  toolModal,
  setToolModal,
  quickJumpOpen,
  setQuickJumpOpen,
  quickJumpQuery,
  setQuickJumpQuery,
  quickJumpIdx,
  setQuickJumpIdx,
  queryTick = 0,
  redisTtlModal,
  setRedisTtlModal,
  nodes,
  setNodes,
  open,
  task,
  fetchCatalog,
}: {
  toolModal: DbToolModalState | undefined;
  setToolModal: Dispatch<SetStateAction<DbToolModalState | undefined>>;
  quickJumpOpen: boolean;
  setQuickJumpOpen: (v: boolean) => void;
  quickJumpQuery: string;
  setQuickJumpQuery: (v: string) => void;
  quickJumpIdx: number;
  setQuickJumpIdx: Dispatch<SetStateAction<number>>;
  queryTick?: number;
  redisTtlModal: RedisTtlModalState | undefined;
  setRedisTtlModal: Dispatch<SetStateAction<RedisTtlModalState | undefined>>;
  nodes: N;
  setNodes: Dispatch<SetStateAction<N>>;
  open: (p: Target, kind?: "table" | "view" | "query", name?: string, seed?: string, queryId?: string) => void;
  task: (fn: () => Promise<void>) => Promise<void>;
  fetchCatalog: (p: Target) => Promise<unknown>;
}) {
  const quickJumpIndex = useMemo(() => {
    if (!quickJumpOpen) return [];
    const items = [];
    for (const node of Object.values(nodes)) {
      const nodeSub = [caption(node.p), node.p.database, node.p.schema].filter(Boolean).join(" / ");
      const nodeScope = scope(node.p);
      for (const o of node.catalog.objects) {
        items.push(
          createQuickJumpItem(
            nodeScope + ":" + o.kind + ":" + o.name,
            o.name,
            nodeSub,
            o.kind,
            () => open(node.p, o.kind === "view" ? "view" : "table", o.name),
          ),
        );
      }
      if (!previewOnly(node.p.engine)) {
        const querySub = [caption(node.p), node.p.database].filter(Boolean).join(" / ");
        for (const sq of listSavedQueries(nodeScope)) {
          items.push(
            createQuickJumpItem(
              "q:" + sq.id,
              sq.name,
              querySub,
              "query",
              () => open(node.p, "query", sq.name, sq.sql, sq.id),
            ),
          );
        }
      }
    }
    return items;
  }, [quickJumpOpen, nodes, queryTick]);

  return (
    <>
        {toolModal?.kind === "redisScan" && (
          <Modal title="按通配符 SCAN 扫描 Redis 键" dismiss={() => setToolModal(undefined)}>
            <form
              className="dialog-content"
              onSubmit={(e) => {
                e.preventDefault();
                const pat = toolModal.pattern.trim() || "*";
                const target = toolModal.p;
                setToolModal(undefined);
                void task(async () => {
                  const res = await request<{ rows: (string | null)[][] }>("database_document", {
                    profile: wire(target),
                    object: "",
                    action: "match",
                    value: pat,
                  });
                  const keys = res.rows.map((r) => r[0]).filter((k): k is string => Boolean(k));
                  setNodes((old) => {
                    const existing = old[scope(target)];
                    if (!existing) return old;
                    return {
                      ...old,
                      [scope(target)]: {
                        ...existing,
                        catalog: {
                          ...existing.catalog,
                          objects: keys.map((name) => ({ name, kind: "table" })),
                        },
                      },
                    };
                  });
                });
              }}
            >
              <label className="field">
                <span>匹配模式 (MATCH)</span>
                <input
                  autoFocus
                  value={toolModal.pattern}
                  onChange={(e) =>
                    setToolModal((o) => (o && o.kind === "redisScan" ? { ...o, pattern: e.target.value } : o))
                  }
                  placeholder="例如：spider-swarm:* 或 *session*"
                />
              </label>
              <footer className="dialog-actions">
                <button type="button" className="pill" onClick={() => setToolModal(undefined)}>
                  取消
                </button>
                <button type="submit" className="pill primary">
                  扫描
                </button>
              </footer>
            </form>
          </Modal>
        )}
        {quickJumpOpen && (() => {
          const filtered = filterQuickJumpIndex(quickJumpIndex, quickJumpQuery);
          const jumpHistory = loadQuickJumpHistory(localStorage);
          const visible = sortQuickJumpItems(filtered, jumpHistory).slice(0, 40);
          const activeJumpIdx = visible.length ? Math.min(quickJumpIdx, visible.length - 1) : 0;
          return (
            <Modal title="快速跳转到对象 (Ctrl+P)" dismiss={() => setQuickJumpOpen(false)}>
              <div className="dialog-content">
                <input
                  autoFocus
                  type="search"
                  className="db-history-search"
                  placeholder="输入表名、视图名、库名/表名或已保存查询名…"
                  value={quickJumpQuery}
                  onChange={(e) => {
                    setQuickJumpQuery(e.target.value);
                    setQuickJumpIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown" && visible.length) {
                      e.preventDefault();
                      setQuickJumpIdx((i) => (Math.min(i, visible.length - 1) + 1) % visible.length);
                    } else if (e.key === "ArrowUp" && visible.length) {
                      e.preventDefault();
                      setQuickJumpIdx((i) => (Math.min(i, visible.length - 1) - 1 + visible.length) % visible.length);
                    } else if (e.key === "Enter" && visible[activeJumpIdx]) {
                      e.preventDefault();
                      recordQuickJumpHit(localStorage, visible[activeJumpIdx].key);
                      visible[activeJumpIdx].payload();
                      setQuickJumpOpen(false);
                    }
                  }}
                />
                <div className="db-find-db-results">
                  {visible.map((item, idx) => (
                    <div
                      key={item.key}
                      className="db-saved-row"
                      data-selected={idx === activeJumpIdx || undefined}
                    >
                      <button
                        className="db-saved-item"
                        onClick={() => {
                          recordQuickJumpHit(localStorage, item.key);
                          item.payload();
                          setQuickJumpOpen(false);
                        }}
                      >
                        <strong>{item.kindLabel} · {item.label}</strong>
                        <code>{item.sub}</code>
                      </button>
                    </div>
                  ))}
                  {!visible.length && <p className="muted">没有匹配的已加载对象</p>}
                </div>
                {Object.keys(jumpHistory).length > 0 && (
                  <div className="dialog-actions" style={{ paddingTop: 8 }}>
                    <button
                      type="button"
                      className="pill"
                      onClick={() => {
                        clearQuickJumpHistory(localStorage);
                        setQuickJumpIdx(0);
                        setQuickJumpOpen(false);
                      }}
                    >
                      清空最近记录
                    </button>
                  </div>
                )}
              </div>
            </Modal>
          );
        })()}
        {toolModal?.kind === "renameTable" && (
          <Modal title={`重命名表 · ${toolModal.table}`} dismiss={() => setToolModal(undefined)}>
            <form
              className="dialog-content"
              onSubmit={(e) => {
                e.preventDefault();
                const nextName = toolModal.draft.trim();
                if (!nextName || nextName === toolModal.table) return setToolModal(undefined);
                const { p: target, table: oldName } = toolModal;
                setToolModal(undefined);
                void task(async () => {
                  const sql = `ALTER TABLE ${ident(target, oldName)} RENAME TO ${ident(target, nextName)}`;
                  await query(target, sql, 0, 1, true);
                  clearProfileCaches(target.id);
                  await fetchCatalog(target);
                });
              }}
            >
              <label className="field">
                <span>新表名</span>
                <input
                  autoFocus
                  value={toolModal.draft}
                  onChange={(e) =>
                    setToolModal((old) =>
                      old && old.kind === "renameTable" ? { ...old, draft: e.target.value } : old,
                    )
                  }
                />
              </label>
              <footer className="dialog-actions">
                <button type="button" className="pill" onClick={() => setToolModal(undefined)}>
                  取消
                </button>
                <button type="submit" className="pill primary">
                  重命名
                </button>
              </footer>
            </form>
          </Modal>
        )}
        {redisTtlModal && (
          <Modal
            title={`批量设置 TTL · ${redisTtlModal.prefix}:*`}
            dismiss={() => setRedisTtlModal(undefined)}
          >
            <form
              className="db-alter-dialog"
              onSubmit={(e) => {
                e.preventDefault();
                const rawTtl = redisTtlModal.ttl.trim();
                const ttlVal = Number(rawTtl);
                if (!rawTtl || !Number.isInteger(ttlVal) || ttlVal < -1 || ttlVal === 0) {
                  setRedisTtlModal((old) =>
                    old ? { ...old, err: "TTL 必须是正整数，或 -1（永不过期 PERSIST）" } : old,
                  );
                  return;
                }
                const { p: target, keys } = redisTtlModal;
                setRedisTtlModal(undefined);
                void task(async () => {
                  for (const k of keys) {
                    const q =
                      '"' +
                      k.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\r", "\\r").replaceAll("\n", "\\n") +
                      '"';
                    const cmd = ttlVal === -1 ? `PERSIST ${q}` : `EXPIRE ${q} ${ttlVal}`;
                    await request("database_document", {
                      profile: wire(target),
                      object: k,
                      action: "command",
                      value: cmd,
                    });
                  }
                });
              }}
            >
              <div className="dialog-content">
                <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
                  将对前缀 <code>{redisTtlModal.prefix}:*</code> 下的 <strong>{redisTtlModal.keys.length}</strong> 个键批量设置过期时间（秒），输入 <code>-1</code> 表示移除过期时间（PERSIST）。
                </p>
                <label className="db-alter-field">
                  <span>TTL（秒）</span>
                  <input
                    autoFocus
                    required
                    value={redisTtlModal.ttl}
                    onChange={(e) =>
                      setRedisTtlModal((old) => (old ? { ...old, ttl: e.target.value, err: undefined } : old))
                    }
                    placeholder="例如 3600 或 -1"
                  />
                </label>
                <DbErrorBanner message={redisTtlModal.err} />
              </div>
              <footer className="dialog-actions">
                <button type="button" className="pill" onClick={() => setRedisTtlModal(undefined)}>
                  取消
                </button>
                <button type="submit" className="pill primary">
                  应用到 {redisTtlModal.keys.length} 个键
                </button>
              </footer>
            </form>
          </Modal>
        )}

    </>
  );
}
