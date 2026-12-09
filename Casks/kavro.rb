cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.36"
  sha256 arm:   "88826e71566b383049013147cfc591d170c5de7e2866311299f1838a58e3b8d3",
         intel: "44056a6be01edd0db82b26dc218dcdd2b67088369a7302a7515915b367a717c8"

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
