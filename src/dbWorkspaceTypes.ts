import type { Target } from "./dbClient";

export type DbToolModalState =
  | { kind: "createTable"; p: Target }
  | { kind: "runSqlFile"; p: Target }
  | { kind: "importData"; p: Target; table: string }
  | { kind: "findInDb"; p: Target; tables: string[] }
  | { kind: "processlist"; p: Target }
  | { kind: "schemaDiff"; p: Target }
  | { kind: "objectInfo"; p: Target; table?: string }
  | { kind: "copyTable"; p: Target; table: string }
  | { kind: "dataTransfer"; p: Target; table: string }
  | { kind: "createDatabase"; p: Target }
  | { kind: "dataDictionary"; p: Target; tables: string[] }
  | { kind: "tableSpace"; p: Target }
  | { kind: "erDiagram"; p: Target; tables: string[] }
  | { kind: "dataDiff"; p: Target; table: string }
  | { kind: "redisNewKey"; p: Target }
  | { kind: "redisInfo"; p: Target }
  | { kind: "redisBigKeys"; p: Target; keys: string[] }
  | { kind: "mockData"; p: Target; table: string }
  | { kind: "userGrants"; p: Target }
  | { kind: "redisPubSub"; p: Target }
  | { kind: "backupPresets"; p: Target }
  | { kind: "redisScan"; p: Target; pattern: string }
  | { kind: "shortcuts" }
  | { kind: "renameTable"; p: Target; table: string; draft: string };
