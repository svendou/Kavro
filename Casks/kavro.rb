cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.43"
  sha256 arm:   "2343e1e91c0f96a2ecc25ef7bf9b464801ec31e0d76451c1db451ecc5943b272",
         intel: "9b4965b73491feaa8f2062bf80dc1be2c6e7ad29759ec81c9c038f3c00714cf0"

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
