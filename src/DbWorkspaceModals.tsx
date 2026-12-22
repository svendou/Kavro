import { lazy, Suspense } from "react";
import { previewOnly } from "./DatabaseConnect";
import type { Target } from "./dbClient";
import type { DbToolModalState } from "./dbWorkspaceTypes";
import { clearProfileCaches } from "./useDbMetadataCache";

const CreateTableModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.CreateTableModal })),
);
const RunSqlFileModal = lazy(() =>
  import("./DbTransferModals").then((m) => ({ default: m.RunSqlFileModal })),
);
const ImportDataModal = lazy(() =>
  import("./DbTransferModals").then((m) => ({ default: m.ImportDataModal })),
);
const FindInDbModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.FindInDbModal })),
);
const ProcesslistModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.ProcesslistModal })),
);
const SchemaDiffModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.SchemaDiffModal })),
);
const ObjectInfoModal = lazy(() =>
  import("./DbMetaModals").then((m) => ({ default: m.ObjectInfoModal })),
);
const CopyTableModal = lazy(() =>
  import("./DbTransferModals").then((m) => ({ default: m.CopyTableModal })),
);
const DataTransferModal = lazy(() =>
  import("./DbTransferModals").then((m) => ({ default: m.DataTransferModal })),
);
const CreateDatabaseModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.CreateDatabaseModal })),
);
const DataDictionaryModal = lazy(() =>
  import("./DbMetaModals").then((m) => ({ default: m.DataDictionaryModal })),
);
const TableSpaceModal = lazy(() =>
  import("./DbMetaModals").then((m) => ({ default: m.TableSpaceModal })),
);
const ShortcutsModal = lazy(() =>
  import("./DbMetaModals").then((m) => ({ default: m.ShortcutsModal })),
);
const ErDiagramModal = lazy(() =>
  import("./DbAnalysisModals").then((m) => ({ default: m.ErDiagramModal })),
);
const DataDiffModal = lazy(() =>
  import("./DbAnalysisModals").then((m) => ({ default: m.DataDiffModal })),
);
const RedisNewKeyModal = lazy(() =>
  import("./DbRedisModals").then((m) => ({ default: m.RedisNewKeyModal })),
);
const RedisInfoModal = lazy(() =>
  import("./DbRedisModals").then((m) => ({ default: m.RedisInfoModal })),
);
const RedisBigKeysModal = lazy(() =>
  import("./DbRedisModals").then((m) => ({ default: m.RedisBigKeysModal })),
);
const MockDataModal = lazy(() =>
  import("./DbAnalysisModals").then((m) => ({ default: m.MockDataModal })),
);
const UserGrantsModal = lazy(() =>
  import("./DbAnalysisModals").then((m) => ({ default: m.UserGrantsModal })),
);
const RedisPubSubModal = lazy(() =>
  import("./DbRedisModals").then((m) => ({ default: m.RedisPubSubModal })),
);
const BackupPresetsModal = lazy(() =>
  import("./DbAnalysisModals").then((m) => ({ default: m.BackupPresetsModal })),
);

export function DbWorkspaceModals({
  toolModal,
  setToolModal,
  targets,
  fetchCatalog,
  open,
  task,
  dump,
  report,
}: {
  toolModal: DbToolModalState | undefined;
  setToolModal: (m: DbToolModalState | undefined) => void;
  targets: Target[];
  fetchCatalog: (p: Target) => Promise<unknown>;
  open: (p: Target, kind?: "table" | "view" | "query", name?: string, seed?: string, queryId?: string) => void;
  task: (fn: () => Promise<void>) => Promise<void>;
  dump: (target: Target, withData: boolean, onProgress: (msg: string) => void) => Promise<void>;
  report: (msg: string) => void;
}) {
  return (
        <Suspense>
          {toolModal?.kind === "createTable" && (
            <CreateTableModal
              p={toolModal.p}
              dismiss={() => setToolModal(undefined)}
              created={async (tableName) => {
                clearProfileCaches(toolModal.p.id);
                await fetchCatalog(toolModal.p);
                open(toolModal.p, "table", tableName);
              }}
            />
          )}
          {toolModal?.kind === "runSqlFile" && (
            <RunSqlFileModal
              p={toolModal.p}
              dismiss={() => setToolModal(undefined)}
              done={async () => {
                clearProfileCaches(toolModal.p.id);
                await fetchCatalog(toolModal.p);
              }}
            />
          )}
          {toolModal?.kind === "importData" && (
            <ImportDataModal
              p={toolModal.p}
              table={toolModal.table}
              dismiss={() => setToolModal(undefined)}
              done={async () => {
                clearProfileCaches(toolModal.p.id);
                await fetchCatalog(toolModal.p);
              }}
            />
          )}
          {toolModal?.kind === "findInDb" && (
            <FindInDbModal
              p={toolModal.p}
              tables={toolModal.tables}
              dismiss={() => setToolModal(undefined)}
              openTable={(tbl, sql) => open(toolModal.p, "query", "查找 · " + tbl, sql)}
            />
          )}
          {toolModal?.kind === "processlist" && (
            <ProcesslistModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "schemaDiff" && (
            <SchemaDiffModal
              source={toolModal.p}
              targets={targets.filter((t) => !previewOnly(t.engine) && (t.database || t.schema || t.engine === "SQLite"))}
              dismiss={() => setToolModal(undefined)}
              openSql={(dst, sql) => open(dst, "query", "结构同步 SQL", sql)}
            />
          )}
          {toolModal?.kind === "objectInfo" && (
            <ObjectInfoModal
              p={toolModal.p}
              table={toolModal.table}
              dismiss={() => setToolModal(undefined)}
            />
          )}
          {toolModal?.kind === "copyTable" && (
            <CopyTableModal
              p={toolModal.p}
              table={toolModal.table}
              dismiss={() => setToolModal(undefined)}
              done={async (newTable) => {
                await fetchCatalog(toolModal.p);
                open(toolModal.p, "table", newTable);
              }}
            />
          )}
          {toolModal?.kind === "dataTransfer" && (
            <DataTransferModal
              source={toolModal.p}
              table={toolModal.table}
              targets={targets.filter((t) => !previewOnly(t.engine) && (t.database || t.schema || t.engine === "SQLite"))}
              dismiss={() => setToolModal(undefined)}
              done={async (dst) => {
                await fetchCatalog(dst);
              }}
            />
          )}
          {toolModal?.kind === "createDatabase" && (
            <CreateDatabaseModal
              p={toolModal.p}
              dismiss={() => setToolModal(undefined)}
              created={async () => {
                await fetchCatalog(toolModal.p);
              }}
            />
          )}
          {toolModal?.kind === "dataDictionary" && (
            <DataDictionaryModal
              p={toolModal.p}
              tables={toolModal.tables}
              dismiss={() => setToolModal(undefined)}
            />
          )}
          {toolModal?.kind === "tableSpace" && (
            <TableSpaceModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "erDiagram" && (
            <ErDiagramModal
              p={toolModal.p}
              tables={toolModal.tables}
              dismiss={() => setToolModal(undefined)}
            />
          )}
          {toolModal?.kind === "dataDiff" && (
            <DataDiffModal
              source={toolModal.p}
              table={toolModal.table}
              targets={targets.filter((t) => !previewOnly(t.engine) && (t.database || t.schema || t.engine === "SQLite"))}
              dismiss={() => setToolModal(undefined)}
              openSql={(dst, sql) => open(dst, "query", "数据同步 SQL", sql)}
            />
          )}
          {toolModal?.kind === "redisNewKey" && (
            <RedisNewKeyModal
              p={toolModal.p}
              dismiss={() => setToolModal(undefined)}
              created={async (keyName) => {
                await fetchCatalog(toolModal.p);
                open(toolModal.p, "table", keyName);
              }}
            />
          )}
          {toolModal?.kind === "redisInfo" && (
            <RedisInfoModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "redisBigKeys" && (
            <RedisBigKeysModal
              p={toolModal.p}
              keys={toolModal.keys}
              dismiss={() => setToolModal(undefined)}
              openKey={(k) => open(toolModal.p, "table", k)}
            />
          )}
          {toolModal?.kind === "mockData" && (
            <MockDataModal
              p={toolModal.p}
              table={toolModal.table}
              dismiss={() => setToolModal(undefined)}
              done={async () => {
                clearProfileCaches(toolModal.p.id);
                await fetchCatalog(toolModal.p);
              }}
            />
          )}
          {toolModal?.kind === "userGrants" && (
            <UserGrantsModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "redisPubSub" && (
            <RedisPubSubModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "backupPresets" && (
            <BackupPresetsModal
              p={toolModal.p}
              runDump={(target, withData) =>
                void task(async () => {
                  try {
                    await dump(target, withData, report);
                  } finally {
                    report("");
                  }
                })
              }
              dismiss={() => setToolModal(undefined)}
            />
          )}
          {toolModal?.kind === "shortcuts" && (
            <ShortcutsModal dismiss={() => setToolModal(undefined)} />
          )}
        </Suspense>
  );
}
