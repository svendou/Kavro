import { useEffect, useState } from "react";
import { message, request } from "./data";
import { Modal } from "./ui";

type PermissionTarget = { id: string | null; directory: string; name: string };
type FileMode = { mode: number; dir: boolean };
const roles = ["用户（所有者）", "组", "其他人"];
const access = ["读", "写", "执行"];

export function FilePermissions({ target, close, saved }: {
  target: PermissionTarget; close: () => void; saved: () => void;
}) {
  const [value, setValue] = useState<FileMode>();
  const [recursive, setRecursive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void request<FileMode>("file_mode", target).then((mode) => {
      if (active) setValue(mode);
    }).catch((failure) => {
      if (active) setError(message(failure));
    });
    return () => { active = false; };
  }, [target]);
  async function save() {
    if (!value || saving) return;
    setSaving(true);
    setError("");
    try {
      await request("change_file_mode", { ...target, mode: value.mode & 0o777, recursive: value.dir && recursive });
      saved();
    } catch (failure) { setError(message(failure)); }
    finally { setSaving(false); }
  }
  const symbolic = value && Array.from({ length: 9 }, (_, index) => value.mode & (1 << (8 - index)) ? "rwx"[index % 3] : "-").join("");
  return <Modal title={"权限 · " + target.name} dismiss={() => { if (!saving) close(); }}>
    <div className="dialog-content permissions-form">
      {value ? <>
        {roles.map((role, row) => <fieldset key={role} disabled={saving}>
          <legend>{role}</legend>
          <div>{access.map((label, column) => {
            const bit = 1 << (8 - row * 3 - column);
            return <label className="checkbox" key={label}>
              <input type="checkbox" checked={Boolean(value.mode & bit)} aria-label={role + " " + label}
                onChange={(event) => setValue({ ...value, mode: event.target.checked ? value.mode | bit : value.mode & ~bit })} />{label}
            </label>;
          })}</div>
        </fieldset>)}
        <p className="mono muted">{(value.mode & 0o777).toString(8).padStart(3, "0")} · {symbolic}</p>
        {value.dir && <label className="checkbox"><input type="checkbox" disabled={saving} checked={recursive}
          onChange={(event) => setRecursive(event.target.checked)} />同时修改子目录和文件</label>}
      </> : !error && <p role="status" className="muted">正在读取权限…</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>
    <footer className="dialog-actions">
      <button type="button" className="pill" disabled={saving} onClick={close}>取消</button>
      <button type="button" className="pill primary" disabled={!value || saving} onClick={() => void save()}>{saving ? "正在保存…" : "保存权限"}</button>
    </footer>
  </Modal>;
}
