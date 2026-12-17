cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.1"
  sha256 arm:   "36a71dd4068730494517c34b027742f1b0b5ae1887ed00c9f5845ab3a9a8d3c0",
         intel: "c90919a24763173c8f74dce58579ea6b15816553249fe1740697d043f10e28a7"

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
