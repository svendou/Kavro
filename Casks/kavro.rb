cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.48"
  sha256 arm:   "5af3fefa6c609978c23f6e5cc453d572dc8eeb06caa1eed315422c30f47a231e",
         intel: "caafd5b3d704c0a590778742f5f6749c2c19ad27f7c2858365f9ffc988653022"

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
