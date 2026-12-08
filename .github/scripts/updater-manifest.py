import json
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

tag = os.environ["GITHUB_REF_NAME"]
repository = os.environ["GITHUB_REPOSITORY"]
root = f"https://github.com/{repository}/releases/download/{tag}"
patterns = {
    "windows-x86_64": "*_x64-setup.exe",
    "windows-aarch64": "*_arm64-setup.exe",
    "darwin-x86_64": "Kavro_x86_64.app.tar.gz",
    "darwin-aarch64": "Kavro_arm64.app.tar.gz",
    "linux-x86_64": "*_amd64.AppImage",
    "linux-aarch64": "*_aarch64.AppImage",
}
platforms = {}
for platform, pattern in patterns.items():
    matches = list(Path.cwd().glob(pattern))
    if len(matches) != 1:
        raise SystemExit(f"Expected one update bundle for {platform}, got {matches}")
    bundle = matches[0]
    signature = bundle.with_name(bundle.name + ".sig").read_text().strip()
    if not signature:
        raise SystemExit(f"Empty signature for {bundle}")
    platforms[platform] = {
        "signature": signature,
        "url": f"{root}/{quote(bundle.name)}",
    }
linux_installers = {}
for kind, archives in {
    "deb-x86_64": "*_amd64.deb",
    "deb-aarch64": "*_arm64.deb",
    "rpm-x86_64": "*.x86_64.rpm",
    "rpm-aarch64": "*.aarch64.rpm",
}.items():
    matches = list(Path.cwd().glob(archives))
    if len(matches) == 1:
        linux_installers[kind] = f"{root}/{quote(matches[0].name)}"

notes = Path("../RELEASE_NOTES.md").read_text()
manifest = {
    "version": tag,
    "notes": notes.split("\n\n", 1)[-1].strip(),
    "pub_date": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "platforms": platforms,
    "linux_installers": linux_installers,
}
Path("latest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
