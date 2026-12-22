cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.61"
  sha256 arm:   "5d3ef66d9e24f54decb495e2539afcd596d506bc8f73f1437c24ead18ac8b136",
         intel: "fdf73bc08da1c2dd6f2e346c8862398aeca7cd3c137a6545882ee1381235a9fc"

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
