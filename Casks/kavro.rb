cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.20"
  sha256 arm:   "6c8f91aa63d3dc44ef4a60de18bbc9cbebf8dad62ce34f52b2ed8ff4b990faf2",
         intel: "235e00d31595d084403062a06899d53022117b2fb1d008399033dc8b0a43bb09"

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
