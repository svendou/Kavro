cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.37"
  sha256 arm:   "ca6f6de6b01eb6ff3838d4169ad3224666fc3af7386d0a3719cbd8494850fbc8",
         intel: "9a1e09ab9b494c7fc7a61ec561fe0a3d716759a6821c027c4efa9eb41e3b1d8e"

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
