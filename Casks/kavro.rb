cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.41"
  sha256 arm:   "d1ffc2776a295fc79e95e1f27e9a3ebd730acc8d38eb2e11d266ef4fd22ae9e9",
         intel: "9b103e2cba1858d81d6188e87283b7e4f84c04e5c701b8b7f769c0589d85ac4c"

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
