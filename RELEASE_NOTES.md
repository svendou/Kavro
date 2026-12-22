# Kavro v0.7.44

- **核心模块全面瘦身与职责分离**：
  - `FileDock.tsx`（1534 → 853 行，-44%）：拆出 `FileBrowser.tsx` 与 `fileDockUtils.ts`（含 3 项单测）。
  - `main.tsx`（1825 → 1491 行，-18%）：拆出 `AppShellComponents.tsx`（`HostDialog`、`Assets`、`CredentialPrompt`、`BroadcastDialog`）。
  - `DatabaseWorkspace.tsx`（1988 → 1706 行）：拆出 `DbWorkspaceInlineModals.tsx`（顺带修复 `renameTable` 成功后漏调 `clearProfileCaches`）与 `DbEnginePickerModal.tsx`。
  - `DbGrid.tsx`（1560 → 1406 行）：拆出 `DbGridFormView.tsx` 与 `DbGridBatchBar.tsx`。
  - `DbDocument.tsx`（1523 → 1289 行）：拆出 `DbWriteConfirmModal.tsx`、`DbFilterPanel.tsx`、`dbFilterUtils.ts` 与 `dbExplainUtils.ts`（含单测）。
  - `TerminalPane.tsx`（1241 → 1209 行）：拆出 `terminalPaneHelpers.ts`。
- **单元测试扩充至 63 项全绿**：新增路径分段、筛选条件 SQL 构建、EXPLAIN 风险分析等纯函数测试。
