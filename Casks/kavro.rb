cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.18"
  sha256 arm:   "0f28556fe151aecc017a89f5f7b589d34a64fc8cf63f2fa268c8dcb75e242fb0",
         intel: "232a3a9329eaf67ef5ab0b1d1a192e75553d5c9455b19acef0e8f582f0d8fd65"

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
