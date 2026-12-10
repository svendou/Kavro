cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.5"
  sha256 arm:   "50a6620bb6107da916f4e482b819499bfa1f7bf38fd89b5b4ea37ea0c8babc65",
         intel: "097be204ef67a76b78b6a66353bea0de0cf563de26a86b94051c61805616a665"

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
