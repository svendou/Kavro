cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.6.0"
  sha256 arm:   "d6b159ad99c9aca6d0635809d57a163a117e7173c45e1d6b163780198582aa8f",
         intel: "bdf2f820bc6976a03d05793e96bdeb3a3045f160b0366dc85e32ae39124ffeb7"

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
