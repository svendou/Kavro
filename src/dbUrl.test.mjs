import test from "node:test";
import assert from "node:assert/strict";
import { driver } from "./dbProfiles.ts";
import { buildDatabaseUrl, parseDatabaseUrl } from "./dbUrl.ts";

test("buildDatabaseUrl preserves Redis password when username is empty", () => {
  const base = {
    engine: "Redis",
    host: "127.0.0.1",
    port: 6379,
    database: "0",
    user: "",
    password: "p@ss:word",
    path: "",
    disableTls: true,
  };
  assert.equal(buildDatabaseUrl(base, false, driver), "redis://:***@127.0.0.1:6379/0");
  assert.equal(buildDatabaseUrl(base, true, driver), "redis://:p%40ss%3Aword@127.0.0.1:6379/0");
});

test("buildDatabaseUrl brackets IPv6 hosts and includes MySQL charset", () => {
  const url = buildDatabaseUrl(
    {
      engine: "MySQL",
      host: "::1",
      port: 3306,
      database: "app",
      user: "root",
      password: "secret",
      path: "",
      charset: "utf8mb4",
      disableTls: true,
    },
    false,
  );
  assert.equal(url, "mysql://root:***@[::1]:3306/app?charset=utf8mb4");
});

test("parseDatabaseUrl parses Redis password-only URL and MongoDB SRV", () => {
  const redis = parseDatabaseUrl("redis://:p%40ss@10.0.0.2:6380/2", "Redis");
  assert.equal(redis.detectedEngine, "Redis");
  assert.equal(redis.values.user, undefined);
  assert.equal(redis.values.password, "p@ss");
  assert.equal(redis.values.host, "10.0.0.2");
  assert.equal(redis.values.port, 6380);
  assert.equal(redis.values.database, "2");

  const mongo = parseDatabaseUrl("mongodb+srv://alice:pw@cluster.example.com/main?authSource=admin", "MySQL", driver);
  assert.equal(mongo.detectedEngine, "MongoDB");
  assert.equal(mongo.values.disableTls, false);
  assert.equal(mongo.values.authSource, "admin");
  assert.ok(mongo.warning?.includes("MongoDB"));
});

test("parseDatabaseUrl tolerates unescaped special characters in password", () => {
  const redis = parseDatabaseUrl("redis://:p@ss#1?x@127.0.0.1:6379/3", "Redis", driver);
  assert.equal(redis.values.user, undefined);
  assert.equal(redis.values.password, "p@ss#1?x");
  assert.equal(redis.values.host, "127.0.0.1");
  assert.equal(redis.values.port, 6379);
  assert.equal(redis.values.database, "3");

  const ipv6 = parseDatabaseUrl("mysql://root:a@b@[::1]:3306/app?charset=utf8mb4", "MySQL", driver);
  assert.equal(ipv6.values.user, "root");
  assert.equal(ipv6.values.password, "a@b");
  assert.equal(ipv6.values.host, "::1");
  assert.equal(ipv6.values.charset, "utf8mb4");
});

test("parseDatabaseUrl handles sqlite, rediss, sslmode, and SQLAlchemy driver schemes", () => {
  const sqlite = parseDatabaseUrl("sqlite:///var/data/app.db", "MySQL", driver);
  assert.equal(sqlite.detectedEngine, "SQLite");
  assert.equal(sqlite.values.path, "/var/data/app.db");

  const rediss = parseDatabaseUrl("rediss://:secret@cache.internal/1", "Redis", driver);
  assert.equal(rediss.detectedEngine, "Redis");
  assert.equal(rediss.values.port, 6379);
  assert.equal(rediss.values.disableTls, false);
  assert.equal(rediss.values.database, "1");

  const pgRequire = parseDatabaseUrl("postgresql://u:p@db.internal:5432/app?sslmode=require", "PostgreSQL", driver);
  assert.equal(pgRequire.values.disableTls, false);

  const pgDisable = parseDatabaseUrl("postgresql://u:p@db.internal:5432/app?sslmode=disable", "PostgreSQL", driver);
  assert.equal(pgDisable.values.disableTls, true);

  const saMysql = parseDatabaseUrl("mysql+aiomysql://root:pw@localhost:3306/shop?charset=utf8mb4", "MySQL", driver);
  assert.equal(saMysql.detectedEngine, "MySQL");
  assert.equal(saMysql.values.charset, "utf8mb4");
  assert.equal(saMysql.warning, undefined);
});
