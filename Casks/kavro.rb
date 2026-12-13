cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.14"
  sha256 arm:   "6bd836c9485fd54c275c94a6b13f67b20dd1ec120aceff7e5a47554d93c6a016",
         intel: "7ce091d5c45e8f0acc52f073a914df44f5f19590c0b147a2c253a8aaaf00e7fa"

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
