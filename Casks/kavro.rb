cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.15"
  sha256 arm:   "43afc52f2209aa93b53f8c184207a7f0da268030669d8c0c2d873f74c62bc987",
         intel: "4e35ba2a17ea869154a0af700483364fc2b1b3401394059c197217343e3e66b5"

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
