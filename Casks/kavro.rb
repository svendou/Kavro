cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.30"
  sha256 arm:   "0b81cfa9a3db02789af316d0bca04576b8a00d70064ac7bb7a5abad7596fc0b3",
         intel: "eb3dc3a17b162853b17787c600233be4956532a5b03c31f718af2c9585b5b75d"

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
