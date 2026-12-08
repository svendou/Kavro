cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.26"
  sha256 arm:   "bc6062e44adfadb2a8cc6deb824426c8fb486cdcd7486cba0c996c74512faa89",
         intel: "e200769b756c853eeadc19aa432920f56d8e5a1588bc004a4a1ea981edc815ce"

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
