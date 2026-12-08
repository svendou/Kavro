cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.22"
  sha256 arm:   "3eaaf06709901703198ee96045bbf199a1167c215dfc8c7255a5c56229e20091",
         intel: "5fd5d9f963173ed14842c3110551dbef5cd6ce6529a63d84267213808c2460a6"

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
