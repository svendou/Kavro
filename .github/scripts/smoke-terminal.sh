#!/usr/bin/env bash
set -euo pipefail

report_wait_failure() {
  local status="$1" stage="$2"
  if [[ "$status" == 124 ]]; then
    printf '::error::Timeout waiting for %s\n' "$stage" >&2
  else
    printf '::error::Failed waiting for %s (exit %s)\n' "$stage" "$status" >&2
  fi
  exit "$status"
}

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
fixture_home=/home/kavro-smoke
printf '%s\n' 'if [[ $- == *i* ]]; then touch "$HOME/.kavro-shell-ready"; fi' | sudo -u kavro-smoke tee -a "$fixture_home/.bashrc" >/dev/null
sudo install -d -o kavro-smoke -g kavro-smoke "$fixture_home/bin" "$fixture_home/work"
sudo -u kavro-smoke tee "$fixture_home/bin/docker" >/dev/null <<'FIXTURE'
#!/bin/sh
[ "$#" -eq 1 ] && [ "$1" = "ps" ] || exit 64
printf 'KAVRO-DOCKER-PS\n'
FIXTURE
sudo chmod 755 "$fixture_home/bin/docker"
printf 'KAVRO-NATIVE-COMPLETION\n' | sudo -u kavro-smoke tee "$fixture_home/work/kavro-native-fixture" >/dev/null
printf 'kavro-smoke:%s\n' "$password" | sudo chpasswd
ssh-keygen -q -t ed25519 -N '' -f "$test_dir/host-key"
sudo mkdir -p /run/sshd
sudo /usr/sbin/sshd -f /dev/null -h "$test_dir/host-key" -p 25222 \
  -o "PidFile=$test_dir/sshd.pid" -o ListenAddress=127.0.0.1 \
  -o PasswordAuthentication=yes -o AllowUsers=kavro-smoke -o UsePAM=no
sshd_pid="$(sudo cat "$test_dir/sshd.pid")"

installer=(src-tauri/target/x86_64-unknown-linux-gnu/release/bundle/deb/Kavro_*.deb)
dpkg-deb --extract "${installer[0]}" "$test_dir/package"
mkdir -p "$test_dir/config/com.svendou.kavro"
printf '%s\n' '{"kavro-preferences":{"terminal":{"logEnabled":true}}}' > "$test_dir/config/com.svendou.kavro/config.json"
GDK_BACKEND=x11 XDG_DATA_HOME="$test_dir/data" XDG_CONFIG_HOME="$test_dir/config" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 \
  dbus-run-session -- "$test_dir/package/usr/bin/kavro" > "$test_dir/kavro.log" 2>&1 &
app_pid=$!
window="$(timeout 45 xdotool search --sync --onlyvisible --limit 1 --name '^Kavro$')" || report_wait_failure "$?" "main window"
xdotool windowfocus "$window"
sleep 2

type_text() { xdotool type --clearmodifiers --delay 12 "$1"; }
click() { xdotool mousemove --window "$window" "$1" "$2" click 1; }
xdotool key ctrl+shift+n
sleep 1
type_text "Integration"
xdotool key Tab Tab
type_text "127.0.0.1"
xdotool key Tab ctrl+a
type_text "25222"
xdotool key Tab ctrl+a
type_text "kavro-smoke"
xdotool key Tab Tab
type_text "$password"
# Save the profile separately, then open it from the asset workbench.
xdotool key Tab Tab space Tab Tab Return
config_file="$test_dir/config/com.svendou.kavro/config.json"
timeout 20 bash -c 'until grep -Fq Integration "$1"; do sleep .1; done' _ "$config_file" || report_wait_failure "$?" "saved Integration profile"
xdotool key ctrl+shift+f
type_text Integration
# Open the unique match without relying on toolbar focus order.
sleep 2
xdotool key Return
wait_for_stage() {
  local stage="$1"
  local title=
  for _ in $(seq 1 150); do
    title="$(xdotool getwindowname "$window")"
    if [[ "$title" == "Integration · $stage"* ]]; then
      xdotool windowfocus "$window"
      printf 'Reached %s\n' "$stage"
      return 0
    fi
    sleep .2
  done
  printf '::error::Timed out waiting for %s (title %s)\n' "$stage" "$title" >&2
  return 1
}
wait_for_stage "SSH 主机确认"
xdotool key --clearmodifiers Tab Return
wait_for_stage "SSH 凭据"
type_text "$password"
xdotool key Return
wait_for_stage "SSH 已连接"
if ! timeout 20 sudo bash -c 'until test -e "$1"; do sleep .2; done' _ "$fixture_home/.kavro-shell-ready"; then
  printf '::error::No interactive shell after authentication\n' >&2
  exit 1
fi
wait_for_output() {
  local expected="$1" file="$2"
  for _ in $(seq 1 35); do
    if sudo grep -Fxq -- "$expected" "$file" 2>/dev/null; then return; fi
    sleep .2
  done
  printf '::error::Expected %s in %s\n' "$expected" "$file" >&2
  sudo cat "$file" 2>/dev/null || true
  cat "$test_dir/kavro.log"
  return 1
}
sleep .5
click 470 180
type_text 'cd "$HOME/work" && export PATH="$HOME/bin:$PATH" && printf "KAVRO-SSH-OK\n" > ssh-marker'
xdotool key Return
wait_for_output KAVRO-SSH-OK "$fixture_home/work/ssh-marker"
echo 'Packaged application executed a command over SSH.'

# Allow the prompt and remote echo to render before testing the inline suggestion.
sleep .5
type_text 'dock'
sleep .5
xdotool key --clearmodifiers Right
sleep .3
type_text ' > docker-marker'
xdotool key Return
wait_for_output KAVRO-DOCKER-PS "$fixture_home/work/docker-marker"
echo 'Right arrow accepted the full docker ps suggestion over SSH.'

sleep .5
type_text 'cat ./kavro-native-'
sleep .5
xdotool key --clearmodifiers Tab
sleep .3
type_text ' > native-marker'
xdotool key Return
wait_for_output KAVRO-NATIVE-COMPLETION "$fixture_home/work/native-marker"
echo 'Tab falls through to native Bash completion without an inline suggestion.'

sleep .5
type_text 'pintf discard'
xdotool key --clearmodifiers ctrl+w ctrl+a ctrl+f
type_text 'r'
xdotool key --clearmodifiers ctrl+e
type_text '"KAVRO-TERMINAL-KEYS\n" > terminal-keys'
xdotool key Return
wait_for_output KAVRO-TERMINAL-KEYS "$fixture_home/work/terminal-keys"
echo 'Ctrl+W and Ctrl+F reached the remote shell.'

sleep .5
type_text "printf 'KAVRO-%s\\n' TERMINAL-LOG-OUTPUT"
xdotool key Return
logs="$test_dir/data/com.svendou.kavro/logs"
timeout 20 bash -c 'until grep -Fq "KAVRO-TERMINAL-LOG-OUTPUT" "$1"/*.log 2>/dev/null; do sleep .2; done' _ "$logs" || report_wait_failure "$?" "terminal log output"
echo 'Packaged application writes terminal output to the default log directory.'
