cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.0"
  sha256 arm:   "f1b9dd650e51099cbf5e1f22132cfd790fa9134c77344a75e8d547cfbd29007c",
         intel: "8767c6f2b80a4aed8707e3f41c7c5214c6b1b6f10466ea42e377d5f2c1695c53"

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
