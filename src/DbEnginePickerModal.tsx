import { Grid2x2, List, Search } from "lucide-react";
import { Modal } from "./ui";
import { DbIcon } from "./DbIcons";
import { ports } from "./dbProfiles";
import { databaseCategories } from "./dbWorkspaceCatalog";

export function DbEnginePickerModal({
  listMode,
  setListMode,
  search,
  setSearch,
  databaseCategory,
  setDatabaseCategory,
  onPick,
  onClose,
}: {
  listMode: boolean;
  setListMode: (v: boolean) => void;
  search: string;
  setSearch: (v: string) => void;
  databaseCategory: string;
  setDatabaseCategory: (c: string) => void;
  onPick: (engine: string, port: number) => void;
  onClose: () => void;
}) {
  const engines = (
    search.trim() || databaseCategory === "全部"
      ? Object.values(databaseCategories).flat()
      : databaseCategories[databaseCategory]
  ).filter((engine) => engine.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <Modal title="新建连接" dismiss={onClose}>
      <div className="db-picker">
        <div className="db-picker-toolbar">
          <button aria-label="宫格" title="宫格" aria-pressed={!listMode} onClick={() => setListMode(false)}>
            <Grid2x2 size={15} />
          </button>
          <button aria-label="列表" title="列表" aria-pressed={listMode} onClick={() => setListMode(true)}>
            <List size={15} />
          </button>
          <Search size={15} />
          <input
            type="search"
            autoFocus
            aria-label="搜索数据库类型"
            placeholder="搜索数据库类型"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="db-picker-body">
          <nav className="db-picker-categories" aria-label="数据库分类">
            {["全部", ...Object.keys(databaseCategories)].map((category) => (
              <button
                type="button"
                key={category}
                aria-pressed={databaseCategory === category}
                onClick={() => {
                  setSearch("");
                  setDatabaseCategory(category);
                }}
              >
                {category}
              </button>
            ))}
          </nav>
          <section className="db-picker-content">
            <div className="db-picker-grid" data-list={listMode}>
              {engines.map((engine) => {
                const port = ports[engine];
                return (
                  <button
                    type="button"
                    className="db-engine-card"
                    title={port ? "默认端口 " + port : "本地文件"}
                    key={engine}
                    onClick={() => onPick(engine, port)}
                  >
                    <DbIcon engine={engine} size={listMode ? 22 : 34} />
                    <strong>{engine}</strong>
                  </button>
                );
              })}
              {!engines.length && <p className="db-picker-empty">没有匹配的数据库类型</p>}
            </div>
          </section>
        </div>
      </div>
    </Modal>
  );
}
