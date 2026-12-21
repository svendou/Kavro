cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.31"
  sha256 arm:   "7cfc19f10900a02a954c0ae28fca66f2e75782d282c1e2c92353d54e8c610aab",
         intel: "c01f9941a99954c140952c12f2333f6bb861140f0dd05eee8095c7df3573bc96"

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
