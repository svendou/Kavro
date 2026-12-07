#!/usr/bin/env bash
set -euo pipefail

test_dir="$(mktemp -d)"
app_pid=
sshd_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; fi
  if [[ -n "$sshd_pid" ]]; then sudo kill "$sshd_pid" 2>/dev/null || true; fi
  rm -r -- "$test_dir"
}
trap cleanup EXIT

password="$(openssl rand -hex 16)"
sudo useradd -m -s /bin/bash kavro-smoke
printf 'kavro-smoke:%s\n' "$password" | sudo chpasswd
ssh-keygen -q -t ed25519 -N '' -f "$test_dir/host-key"
sudo mkdir -p /run/sshd
sudo /usr/sbin/sshd -f /dev/null -h "$test_dir/host-key" -p 25222 \
  -o "PidFile=$test_dir/sshd.pid" -o ListenAddress=127.0.0.1 \
  -o PasswordAuthentication=yes -o AllowUsers=kavro-smoke -o UsePAM=no
sshd_pid="$(sudo cat "$test_dir/sshd.pid")"

installer=(src-tauri/target/x86_64-unknown-linux-gnu/release/bundle/deb/Kavro_*.deb)
dpkg-deb --extract "${installer[0]}" "$test_dir/package"
GDK_BACKEND=x11 XDG_DATA_HOME="$test_dir/data" XDG_CONFIG_HOME="$test_dir/config" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 \
  dbus-run-session -- "$test_dir/package/usr/bin/kavro" > "$test_dir/kavro.log" 2>&1 &
app_pid=$!
window="$(timeout 30 xdotool search --sync --onlyvisible --limit 1 --name '^Kavro$')"
xdotool windowfocus "$window"
sleep 2

type_text() { xdotool type --clearmodifiers --delay 3 "$1"; }
click() { xdotool mousemove --window "$window" "$1" "$2" click 1; }
click 243 70
sleep .5
type_text "Integration"
xdotool key Tab Tab
type_text "127.0.0.1"
xdotool key Tab ctrl+a
type_text "25222"
xdotool key Tab ctrl+a
type_text "kavro-smoke"
xdotool key Tab Tab
type_text "$password"
xdotool key Tab Tab space Tab Tab Tab Return
sleep 2
xdotool key Tab Tab Return
for _ in $(seq 1 8); do
  sleep 1
  click 470 180
  type_text "printf KAVRO-SSH-OK > /home/kavro-smoke/marker"
  xdotool key Return
  if sudo grep -qx KAVRO-SSH-OK /home/kavro-smoke/marker 2>/dev/null; then
    echo 'Packaged application executed a command over SSH.'
    type_text 'pw'
    sleep .3
    xdotool key Tab
    sleep .3
    type_text ' > /home/kavro-smoke/prediction'
    xdotool key Return
    for _ in $(seq 1 10); do
      if sudo grep -qx '/home/kavro-smoke' /home/kavro-smoke/prediction 2>/dev/null; then
        echo 'Tab accepted the full inline suggestion over SSH.'
        exit 0
      fi
      sleep .3
    done
    echo 'Tab did not accept the inline suggestion.' >&2
    exit 1
  fi
done
cat "$test_dir/kavro.log"
echo 'Packaged application did not execute the SSH command.' >&2
exit 1
