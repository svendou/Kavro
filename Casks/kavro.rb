cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.8"
  sha256 arm:   "3d21d78a0e02d5c16104d5649dc1c73b9ae9900cf787faaa8db641cc11445940",
         intel: "0e0aaeb8897e4d899cc18b950b7b49d96f0b98d46ddf47a66060d5f44039558f"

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
