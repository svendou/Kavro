cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.6"
  sha256 arm:   "eae0ae0d55b7236817777e632d68e9fb31f83c82428a33c232fdc74120bdc392",
         intel: "66029b42e0571aed14469ce3a35f92803abb255eacfb877f8be8a05fcfc9545b"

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
