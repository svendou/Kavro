cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.66"
  sha256 arm:   "e4acf7ea80d14b1ac703114ef8537150f555ee40e691e566649ad9c313584271",
         intel: "fdbde2549e3636ccdb4351cb10176aebfcaa828490155f04403ffc892a48c484"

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
