import assert from "node:assert/strict";
import test from "node:test";
import {
  buildColumnAlterSql,
  defaultTimestampType,
  sameSchemaEngine,
} from "./dbSchemaDiff.ts";

test("defaultTimestampType returns engine-compatible type", () => {
  assert.equal(defaultTimestampType("PostgreSQL"), "TIMESTAMP");
  assert.equal(defaultTimestampType("SQLite"), "TEXT");
  assert.equal(defaultTimestampType("MySQL"), "DATETIME");
});

test("sameSchemaEngine checks normalized engine family", () => {
  assert.equal(sameSchemaEngine("MySQL", "MariaDB"), true);
  assert.equal(sameSchemaEngine("PostgreSQL", "MySQL"), false);
  assert.equal(sameSchemaEngine("SQLite", "PostgreSQL"), false);
});

test("buildColumnAlterSql generates separate PostgreSQL TYPE and NULL statements", () => {
  assert.deepEqual(
    buildColumnAlterSql("PostgreSQL", '"users"', '"email"', { type: "varchar(128)", nullable: true }, { type: "varchar(128)", nullable: false }),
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
