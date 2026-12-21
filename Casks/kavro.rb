cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.21"
  sha256 arm:   "4277b181c70f0b46d45a54246ccd6be90096598c06586e78486ddcccfd0d0cb4",
         intel: "d4d14d300e81bd3e78ade20b1caac90f6d8f28b2a399559b8f46a69df0e54990"

  url "https://github.com/svendou/Kavro/releases/download/v#{version}/Kavro_#{version}_macOS_#{arch}.dmg"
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
