import hashlib
import os
from pathlib import Path

version = os.environ["GITHUB_REF_NAME"].removeprefix("v")


def digest(arch):
    path = Path(f"Kavro_{version}_macOS_{arch}.dmg")
    sha256 = hashlib.sha256()
    with path.open("rb") as image:
        for chunk in iter(lambda: image.read(1024 * 1024), b""):
            sha256.update(chunk)
    return sha256.hexdigest()


cask = f'''cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "{version}"
  sha256 arm:   "{digest("Apple-Silicon")}",
         intel: "{digest("Intel")}"

  url "https://github.com/svendou/Kavro/releases/download/v#{{version}}/Kavro_#{{version}}_macOS_#{{arch}}.dmg"
  name "Kavro"
  desc "SSH, SFTP and Docker workspace"
  homepage "https://github.com/svendou/Kavro"

  depends_on macos: ">= :ventura"

  app "Kavro.app"

  zap trash: [
    "~/Library/Application Support/com.svendou.kavro",
    "~/Library/Logs/com.svendou.kavro",
    "~/Library/WebKit/com.svendou.kavro",
  ]
end
'''
Path("kavro.rb").write_text(cask)
