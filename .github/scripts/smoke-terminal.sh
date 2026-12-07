#!/usr/bin/env bash
set -euo pipefail

test_dir="$(mktemp -d)"
app_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then
    kill "$app_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
  fi
  rm -r -- "$test_dir"
}
trap cleanup EXIT

installer=(src-tauri/target/x86_64-unknown-linux-gnu/release/bundle/deb/Kavro_*.deb)
dpkg-deb --extract "${installer[0]}" "$test_dir/package"
GDK_BACKEND=x11 XDG_DATA_HOME="$test_dir/data" XDG_CONFIG_HOME="$test_dir/config" SHELL=/bin/sh \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 \
  dbus-run-session -- "$test_dir/package/usr/bin/kavro" > "$test_dir/kavro.log" 2>&1 &
app_pid=$!
window=
for _ in $(seq 1 25); do
  window="$(xdotool search --onlyvisible --limit 1 --name '[Kk]avro' || true)"
  [[ -z "$window" ]] || break
  kill -0 "$app_pid" 2>/dev/null || break
  sleep 1
done
if [[ -z "$window" ]]; then
  cat "$test_dir/kavro.log"
  xdotool search --onlyvisible --name '.*' getwindowname %@ || true
  echo 'Packaged application did not open a window.' >&2
  exit 1
fi
for _ in $(seq 1 6); do
  sleep 1
  xdotool windowfocus "$window"
  xdotool mousemove --window "$window" 470 185 click 1
  xdotool type --clearmodifiers "printf KAVRO-PTY-OK > '$test_dir/marker'"
  xdotool key Return
  if grep -qx KAVRO-PTY-OK "$test_dir/marker" 2>/dev/null; then
    echo 'Packaged application executed a command in the local terminal.'
    exit 0
  fi
done
cat "$test_dir/kavro.log"
echo 'Packaged application did not execute the terminal command.' >&2
exit 1
