import assert from "node:assert/strict";
import test from "node:test";
import {
  buildColumnAlterSql,
  defaultTimestampType,
  normalizeSchemaEngine,
  sameSchemaEngine,
} from "./dbSchemaDiff.ts";

test("defaultTimestampType returns engine-compatible type including aliases", () => {
  assert.equal(defaultTimestampType("PostgreSQL"), "TIMESTAMP");
  assert.equal(defaultTimestampType("CockroachDB"), "TIMESTAMP");
  assert.equal(defaultTimestampType("YugabyteDB YSQL"), "TIMESTAMP");
  assert.equal(defaultTimestampType("Aurora PostgreSQL"), "TIMESTAMP");
  assert.equal(defaultTimestampType("SQLite"), "TEXT");
  assert.equal(defaultTimestampType("MySQL"), "DATETIME");
  assert.equal(defaultTimestampType("OceanBase (MySQL)"), "DATETIME");
});

test("sameSchemaEngine normalizes CockroachDB/YugabyteDB/Aurora/OceanBase aliases", () => {
  assert.equal(normalizeSchemaEngine("CockroachDB"), "PostgreSQL");
  assert.equal(normalizeSchemaEngine("YugabyteDB YSQL"), "PostgreSQL");
  assert.equal(sameSchemaEngine("PostgreSQL", "CockroachDB"), true);
  assert.equal(sameSchemaEngine("Aurora PostgreSQL", "YugabyteDB YSQL"), true);
  assert.equal(sameSchemaEngine("MySQL", "OceanBase (MySQL)"), true);
  assert.equal(sameSchemaEngine("PolarDB MySQL", "Aurora MySQL"), true);
  assert.equal(sameSchemaEngine("MySQL", "MariaDB"), true);
  assert.equal(sameSchemaEngine("PostgreSQL", "MySQL"), false);
  assert.equal(sameSchemaEngine("SQLite", "PostgreSQL"), false);
});

test("buildColumnAlterSql generates separate PostgreSQL TYPE and NULL statements", () => {
  assert.deepEqual(
    buildColumnAlterSql("CockroachDB", '"users"', '"email"', { type: "varchar(128)", nullable: true }, { type: "varchar(128)", nullable: false }),
    ['ALTER TABLE "users" ALTER COLUMN "email" SET NOT NULL;'],
  );
  assert.deepEqual(
    buildColumnAlterSql("PostgreSQL", '"users"', '"bio"', { type: "varchar(64)", nullable: false }, { type: "text", nullable: true }),
    [
      'ALTER TABLE "users" ALTER COLUMN "bio" TYPE text;',
      'ALTER TABLE "users" ALTER COLUMN "bio" DROP NOT NULL;',
    ],
  );
});

test("buildColumnAlterSql generates MySQL MODIFY COLUMN statement", () => {
  assert.deepEqual(
    buildColumnAlterSql("MySQL", "`users`", "`email`", { type: "varchar(64)", nullable: true }, { type: "varchar(255)", nullable: false }),
    ["ALTER TABLE `users` MODIFY COLUMN `email` varchar(255) NOT NULL;"],
  );
});

import { rewriteCreateTableSchema } from "./dbSchemaDiff.ts";

test("rewriteCreateTableSchema rewrites PostgreSQL source schema to destination schema", () => {
  const res = rewriteCreateTableSchema(
    'CREATE TABLE "public"."orders" (id bigint PRIMARY KEY);',
    "public",
    "staging",
    "orders",
    "PostgreSQL",
  );
  assert.equal(res.rewritten, true);
  assert.ok(res.sql.includes('CREATE TABLE "staging"."orders"'));
  assert.ok(res.warning?.includes("public"));
});

test("rewriteCreateTableSchema comments out DDL when residual source schema references remain", () => {
  const res = rewriteCreateTableSchema(
    'CREATE TABLE "public"."orders" (id bigint DEFAULT nextval(\'public.orders_id_seq\'));',
    "public",
    "staging",
    "orders",
    "PostgreSQL",
  );
  assert.equal(res.rewritten, false);
  assert.ok(res.sql.startsWith("-- CREATE TABLE"));
  assert.ok(res.warning?.includes("残余源 schema"));
});
