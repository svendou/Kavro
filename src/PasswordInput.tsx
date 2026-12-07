import { useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { message, request } from "./data";
import type { Host } from "./data";

export function PasswordInput({ label, host, required, autoFocus }: {
  label: string; host?: Host | null; required?: boolean; autoFocus?: boolean;
}) {
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState<string>();
  const [visible, setVisible] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const revision = useRef(0);
  async function toggle() {
    if (visible) {
      setSaved(undefined);
      setVisible(false);
      return;
    }
    if (value || !host?.fingerprint) {
      setVisible(true);
      return;
    }
    const started = revision.current;
    setReading(true);
    setError("");
    try {
      const result = await request<string | null>("read_ssh_credential", { profile: host.id, identity: host });
      if (revision.current !== started) return;
      if (result === null) setError("此连接没有已保存的凭据");
      else setSaved(result);
      setVisible(true);
    } catch (err) {
      if (revision.current === started) setError(message(err));
    } finally {
      setReading(false);
    }
  }
  return <div className="form-wide password-field">
    <label>{label}<span className="password-control">
      <input type={visible ? "text" : "password"} value={saved ?? value} autoFocus={autoFocus} required={required}
        autoComplete="off" spellCheck={false} onChange={(event) => {
          revision.current += 1;
          setSaved(undefined);
          setError("");
          setValue(event.target.value);
        }} />
      <button className="icon" type="button" disabled={reading} onClick={() => void toggle()}
        title={visible ? "隐藏密码" : "查看密码"} aria-label={visible ? "隐藏密码" : "查看密码"}>{visible ? <EyeOff size={15} /> : <Eye size={15} />}</button>
    </span></label>
    <input type="hidden" name="secret" value={value} />
    {error && <span className="inline-error" role="status">{error}</span>}
  </div>;
}
