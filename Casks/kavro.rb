cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.3.1"
  sha256 arm:   "f347c5bb18d26497aeea75298a9e8f3ea6b49a181a2f42b83486fd187fe53cb4",
         intel: "5ecd7bdbe16b68f18181e6ac898f71eddac18c5d158d8bf97499c9aa83fcaa8a"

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
