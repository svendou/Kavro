cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.40"
  sha256 arm:   "8c949fc4bf25aad6b56d6c734d679c58d07393ebab9bcd32c1df9122c51c1a04",
         intel: "745842a506030704c1ba8e551b4ff80e1f1e27e5d1c5e9daa84bdd799c5d652d"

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
