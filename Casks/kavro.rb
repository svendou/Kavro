cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.19"
  sha256 arm:   "8f344b1c4aefce342d3163a346f1bc1693f9a31a3de2339be29ea5ccdc984dea",
         intel: "ff1a54b96be56b41792a5bf0c9143bce61937085033c8dcb3ced5464dc149ff6"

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
