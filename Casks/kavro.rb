cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.76"
  sha256 arm:   "613c2ccc86dd657546dbb2ccd283f5c06d5bc47a6c8f90d97f8ec8d8bddfe127",
         intel: "58fdd2100dfa73e74e48919e436cf1beac8f8aafc97613785ee93c5fbf2f6617"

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
