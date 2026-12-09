cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.39"
  sha256 arm:   "da1b79340536c103b6fed90a4156d1180a69c835864501e68db7d20b5bbff529",
         intel: "7ac1507a4e5acb87e59832ddaf12fa7183f91d3f1d8dc9dbe4fc63d6b6bd51d6"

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
