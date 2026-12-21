cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.13"
  sha256 arm:   "773cb827eaa9ff8e54941c41a47d21e124c289681a1b773492915c4453790bf8",
         intel: "96c54a8f1443e8a3c50ac674f06482b1333972f8053d2a7c68d78deec07e1400"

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
