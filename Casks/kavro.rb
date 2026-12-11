cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.10"
  sha256 arm:   "d4f6407e1af9381297202cf8a5a416db8c07f3fdac70da4b6bde8fe23fdfb951",
         intel: "27334563afb28ceefe58513212a2e6aa4df9cc1f44c2f9920ef9174e6a96d786"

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
