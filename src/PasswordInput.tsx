import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { message, request } from "./data";
import type { Host } from "./data";

export function PasswordVisibility({ label, visible, toggle, disabled }: {
  label: string; visible: boolean; toggle: () => void; disabled?: boolean;
}) {
  const action = (visible ? "隐藏" : "查看") + label;
  return <button className="icon" type="button" disabled={disabled} onClick={toggle} title={action} aria-label={action}>
    {visible ? <EyeOff size={15} /> : <Eye size={15} />}
  </button>;
}

export function PasswordInput({ label, host, required, autoFocus }: {
  label: string; host?: Host | null; required?: boolean; autoFocus?: boolean;
}) {
  const [value, setValue] = useState("");
  const [hasSaved, setHasSaved] = useState(false);
  const [edited, setEdited] = useState(false);
  const [visible, setVisible] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const revision = useRef(0);

  useEffect(() => {
    if (!host) return;
    let mounted = true;
    void request<boolean>("has_ssh_credential", { profile: host.id, identity: host, background: true }).then((saved) => {
      if (mounted) setHasSaved(saved);
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, [host]);

  async function toggle() {
    if (visible) { setVisible(false); return; }
    if (value || edited || !host) { setVisible(true); return; }
    const started = revision.current;
    setReading(true);
    setError("");
    try {
      const result = await request<string | null>("read_ssh_credential", { profile: host.id, identity: host });
      if (revision.current !== started) return;
      if (result !== null) setValue(result);
      else setError("此主机没有已保存的凭据");
      setVisible(true);
    } catch (err) {
      if (revision.current === started) setError(message(err));
    } finally {
      setReading(false);
    }
  }

  return <div className="form-wide password-field">
    <label>{label}<span className="password-control">
      <input name="secret" type={visible ? "text" : "password"} value={value} data-modal-focus={autoFocus || undefined}
        required={required} placeholder={hasSaved && !edited ? "凭据已保存" : undefined}
        autoComplete="off" spellCheck={false} onChange={(event) => {
          revision.current += 1;
          setEdited(true);
          setError("");
          setValue(event.target.value);
        }} />
      <PasswordVisibility label="密码" visible={visible} disabled={reading} toggle={() => void toggle()} />
    </span></label>
    {error && <span className="inline-error" role="status">{error}</span>}
  </div>;
}
