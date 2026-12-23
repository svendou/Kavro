// Run from repository root after npm run build. Browser dependencies are separate from the application.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";
const folder = ".artifacts/database-ui";
mkdirSync(folder, { recursive: true });
const deps = createRequire(resolve(process.env.KAVRO_BROWSER_DEPS || folder, "package.json"));
const { chromium } = deps("playwright-core");
const binary = deps("@sparticuz/chromium");
import { preview } from "vite";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 14889, strictPort: true } });
const browser = await chromium.launch({
  args: binary.args,
  executablePath: await binary.executablePath(),
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1160, height: 740 } });
page.setDefaultTimeout(4500);
page.on("pageerror", (e) => console.error(e.message));
await page.addInitScript(() => {
  let n = 0;
  window.calls = [];
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "test" }, currentWebview: { label: "test" } },
    transformCallback: () => ++n,
    unregisterCallback: () => {},
    invoke: async (cmd, args) => {
      if (cmd === "load_config") return {};
      if (cmd === "save_db_credential") {
        window.fixture = args.secret;
        return;
      }
      if (cmd === "read_db_credential") return window.fixture;
      if (cmd === "forget_db_credential" && window.broken) throw Error("locked");
      if (cmd === "remote_read") {
        if (window.stall)
          await new Promise((resolve) => {
            window.resume = resolve;
          });
        window.calls.push(args);
        const sql = args.sql.toLowerCase();
        return {
          columns: ["id", "name"],
          rows: sql.includes("schemata")
            ? [["app"], ["test"]]
            : sql.includes("information_schema.tables")
              ? [["users", "BASE TABLE"]]
              : sql.includes("full columns")
                ? [["id", "int", null, "NO", "PRI"]]
                : [["1", "example"]],
          elapsedMs: 2,
          pageSize: 100,
          hasMore: false,
        };
      }
      if (cmd === "remote_execute") {
        window.ddl = args.sql;
        return { affected: 1, columns: [], rows: [], elapsedMs: 1 };
      }
      if (cmd === "database_changes") {
        window.changes = args;
        return ["UPDATE users SET name=? WHERE id=?"];
      }
      if (cmd === "plugin:window|scale_factor") return 1;
      if (cmd === "plugin:event|listen") return ++n;
      return null;
    },
  };
});
const btn = (name) => page.getByRole("button", { name, exact: true }).first();
const txt = (name) => page.getByText(name, { exact: true }).first();
try {
  await page.goto("http://127.0.0.1:14889");
  await txt("数据库").click();
  await btn("新建连接").click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: ".artifacts/database-ui/picker.png" });
  assert.ok(
    await page
      .locator(".db-picker-grid")
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length >= 4),
  );
  await btn("列表").click();
  await btn("宫格").click();
  await page.getByLabel("搜索数据库类型").fill("tidb");
  await page.locator(".db-engine-card").first().click();
  assert.equal(await page.getByLabel("端口", { exact: true }).inputValue(), "4000");
  await btn("返回重选类型").click();
  await page.locator(".db-engine-card").first().click();
  await page.getByLabel("用户名", { exact: true }).fill("tester");
  await btn("网络与高级").click();
  const ssl = page.getByLabel("使用 SSL");
  assert.equal(await ssl.isChecked(), false);
  await ssl.check();
  await btn("连接").click();
  await page.getByLabel("主机", { exact: true }).fill("db.example.org");
  await btn("网络与高级").click();
  assert.equal(await ssl.isChecked(), true);
  await btn("连接").click();
  await page.waitForTimeout(280);
  await page.screenshot({ path: ".artifacts/database-ui/form.png" });
  assert.equal(await page.getByLabel("保存密码").isChecked(), true);
  await page.getByLabel("密码", { exact: true }).fill("fixture");
  await btn("确定").click();
  await page.waitForFunction(()=>window.fixture==="fixture");
  const first = page.locator(".db-tree summary").first();
  await first.click({button:"right"});
  await txt("编辑连接").click();
  const password=page.getByLabel("密码",{exact:true});
  await page.waitForFunction(()=>document.querySelector(".db-connect input[type=password]")?.value==="fixture");
  await page.getByLabel("端口",{exact:true}).fill("4001");
  await btn("网络与高级").click();
  await ssl.uncheck();
  await btn("连接").click();
  assert.equal(await password.inputValue(),"fixture");
  await btn("确定").click();
  await first.click();
  assert.equal(await page.evaluate(() => window.calls.length), 0);
  await first.dblclick();
  await txt("app").waitFor();
  await btn("折叠连接").click();
  assert.equal(await txt("app").isVisible(), false);
  await btn("展开连接").click();
  await page.getByLabel("筛选对象").fill("unmatched-000");
  await page.waitForTimeout(600);
  assert.equal(await page.locator(".db-hits").count(),0);
  await page.getByLabel("筛选对象").fill("users");
  await page.locator(".db-hits button").nth(1).waitFor();
  assert.equal(await page.locator(".db-hits button").count(), 2);
  await page.getByLabel("筛选对象").fill("");
  await txt("app").click();
  await txt("表 (1)").click();
  await txt("users").dblclick();
  await btn("筛选").click();
  await btn("手写 WHERE").click();
  await page.getByLabel("服务端 WHERE").fill("id = 1");
  await page.getByLabel("服务端 WHERE").press("Enter");
  await page.waitForFunction(() => window.calls.at(-1)?.sql.includes("WHERE id = 1"));
  await page.locator(".db-filter-toggle").click();
  assert.equal(await page.getByLabel("当前页码").inputValue(), "1");
  await btn("值查看器").click();
  await page.locator(".db-value-inspector").waitFor();
  await btn("关闭值查看器").click();
  const header = page.locator(".db-width button").last();
  for (const state of ["ascending", "descending", "none"]) {
    await header.click();
    await page.waitForTimeout(100);
    assert.equal(await header.locator("xpath=../..").getAttribute("aria-sort"), state);
  }
  const grip = await page.locator(".db-col-grip").first().boundingBox();
  await page.mouse.move(grip.x + 2, grip.y + 8);
  await page.mouse.down();
  const columns = page.locator(".db-grid tr th");
  const col = columns.nth(1);
  const initialWidth = (await col.boundingBox()).width;
  const neighbor = (await columns.nth(2).boundingBox()).width;
  assert.equal((await columns.first().boundingBox()).width, 48);
  for (const delta of [1, -20]) {
    const expected = Math.max(80, initialWidth + delta);
    await page.mouse.move(grip.x + 2 + delta, grip.y + 8);
    await page.waitForFunction(
      (target) => Math.abs(document.querySelector(".db-grid th:nth-child(2)").getBoundingClientRect().width - target) < 1,
      expected,
    );
    assert.ok(Math.abs((await col.boundingBox()).width - expected) < 1);
    assert.ok(Math.abs((await columns.nth(2).boundingBox()).width - neighbor) < 1);
  }
  await page.mouse.move(grip.x + 365, grip.y + 8);
  await page.mouse.up();
  await page.waitForTimeout(180);
  const width = await page.locator(".db-grid tr th").nth(1).boundingBox();
  assert.ok(width.width > initialWidth + 300);
  assert.equal(width.width, (await page.locator(".db-grid tr td").nth(1).boundingBox()).width);
  await page.locator(".db-grid td").nth(1).dblclick();
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(".db-grid input").getAttribute("aria-label"), "name");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(()=>document.activeElement.tagName),"TD");
  await page.keyboard.press("F2");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.locator(".db-grid input").getAttribute("aria-label"), "id");
  await page.keyboard.press("Escape");
  await page.locator(".db-grid td").last().dblclick();
  await page.locator(".db-grid input").fill("updated");
  await page.locator(".db-grid input").fill("example");
  assert.equal(await btn("保存变更").isDisabled(), true);
  await page.locator(".db-grid input").fill("updated");
  await btn("保存变更").click();
  await page.waitForTimeout(180);
  assert.equal(await page.evaluate(() => window.changes.preview), false);
  const cell = page.locator(".db-grid td").last();
  await cell.click({ button: "right" });
  await txt("设为 NULL").click();
  await btn("预览 SQL").click();
  assert.equal(await page.evaluate(() => window.changes.changes[0].values.name), null);
  await btn("取消").click();
  await btn("放弃变更").click();
  await cell.click({ button: "right" });
  await txt("编辑单元格").click();
  await page.getByLabel("单元格值").fill("a\nb");
  await btn("应用").click();
  await btn("放弃变更").click();
  await cell.click();
  await btn("删除行").click();
  await btn("保存变更").click();
  await btn("提交").waitFor();
  await btn("取消").click();
  await btn("放弃变更").click();
  await txt("test").click();
  await txt("test").locator("..").getByText("表 (1)", { exact: true }).click();
  await txt("test").locator("..").getByText("users", { exact: true }).dblclick();
  await page.setViewportSize({ width: 900, height: 620 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: ".artifacts/database-ui/tree.png" });
  assert.equal(await page.locator(".db-tab").count(), 2);
  await page.locator(".db-sheet:not([hidden])").getByRole("button", { name: "设计表", exact: true }).click();
  await btn("变更结构").click();
  await page.getByLabel("字段名", { exact: true }).fill("extra");
  await btn("预览 SQL").click();
  await page.locator(".db-ddl-preview").waitFor();
  await btn("直接执行").click();
  await page.waitForFunction(() => window.ddl?.includes("ADD COLUMN"));
  assert.equal(await page.locator(".db-tab").count(), 3);
  const root = page.locator(".db-tree > details > summary");
  assert.equal(await root.count(), 1);
  await btn("新建查询").click();
  const cm = page.locator(".db-sheet:not([hidden]) .cm-content");
  assert.equal(await page.evaluate(() => localStorage.getItem("kavro-db-session-tabs-v1")), null);
  await cm.fill("select * from users; select 2;");
  await btn("运行").click();
  const strip = page.locator(".db-result-tabs");
  await btn("关闭结果 2").waitFor();
  await strip.evaluate((el) => { el.style.width = "260px"; });
  await btn("向右滚动结果标签").waitFor();
  await strip.evaluate((el) => { el.style.width = ""; });
  await btn("向右滚动结果标签").waitFor({ state: "hidden" });
  const diff = strip.getByRole("tab", { name: /对比/ });
  const grid = page.locator(".db-sheet:not([hidden]) .db-grid");
  await grid.locator("td").last().dblclick();
  await grid.locator("input").fill("pending");
  assert.ok(await btn("关闭结果 1").isDisabled());
  assert.ok(await btn("关闭结果面板").isDisabled());
  assert.ok(await diff.isDisabled());
  assert.ok(await strip.getByRole("tab", { name: /结果 2/ }).isDisabled());
  await btn("放弃变更").click();
  await diff.click();
  await btn("关闭结果 1").click();
  await grid.waitFor();
  assert.equal(await diff.count(), 0);
  await btn("关闭结果面板").click();
  await page.evaluate(() => { window.stall = true; });
  await cm.fill("select 101; select 102");
  await btn("运行").click();
  await page.waitForFunction(() => typeof window.resume === "function");
  await btn("停止").click();
  await page.evaluate(() => { window.stall = false; });
  await cm.fill("select 103");
  await btn("运行").click();
  await grid.waitFor();
  await page.evaluate(() => {
    window.resume();
    delete window.resume;
  });
  await page.waitForFunction(() => window.calls.some((call) => call.sql.includes("101")));
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => window.calls.some((call) => call.sql.includes("102"))), false);
  assert.equal(await strip.locator(".db-result-tab-wrap").count(), 1);
  await btn("关闭结果面板").click();
  await cm.fill("BEGIN");
  await btn("运行").click();
  await page.getByText(/不支持跨语句切换会话/).first().waitFor();
  await cm.fill("UPDATE users SET name='value'");
  await btn("运行").click();
  await btn("确认执行").waitFor();
  await btn("取消").click();
  await cm.fill("select 42");
  await btn("保存").click();
  await page.locator("dialog[open]").getByRole("button", { name: "保存", exact: true }).click();
  await btn("更多 SQL 工具").click();
  await txt("已保存查询列表…").click();
  await btn("重命名查询").click();
  await page.getByLabel("查询名称").fill("Demo");
  await btn("保存名称").click();
  await page.locator("dialog[open]").getByText("Demo", { exact: true }).waitFor();
  await btn("删除记录").click();
  await txt("暂无记录").waitFor();
  await page.keyboard.press("Escape");
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await page.waitForTimeout(180);
  assert.match(await cm.innerText(), /select 42/);
  assert.equal(
    await page.locator(".db-sheet:not([hidden]) .cm-scroller").evaluate((e) => getComputedStyle(e).display),
    "flex",
  );
  await root.first().click({ button: "right" });
  await txt("断开连接").click();
  await page.evaluate(() => {
    window.broken = true;
    window.stall = true;
  });
  await root.first().dblclick();
  await page.waitForFunction(() => typeof window.resume === "function");
  await root.first().click({ button: "right" });
  await txt("编辑连接").click();
  assert.equal(await page.getByLabel("主机", { exact: true }).isEnabled(), true);
  await btn("取消").click();
  await root.first().dblclick();
  await page.waitForTimeout(200);
  await root.first().click({ button: "right" });
  await txt("删除连接").click();
  await btn("确定").click();
  await page.evaluate(() => window.resume());
  await page.waitForTimeout(240);
  assert.equal(await root.count(), 0);
  assert.equal(await page.locator(".db-tab").count(), 0);
  console.log("workspace fixture passed");
} catch (e) {
  const message = String(e.stack || e).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  console.error("::error title=Database UI regression::" + message.slice(0, 2500));
  console.log((await page.locator("body").innerText()).slice(-550));
  throw e;
} finally {
  await browser.close();
  server.httpServer.close();
}
