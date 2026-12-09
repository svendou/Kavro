cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.47"
  sha256 arm:   "a77a8a5368ea3b59d926fba2af1178b9c312101f8b5add2f64a72625de1680ad",
         intel: "db98fd56bad38df61ec1c0cb22699ded818ca4675eed76c5973dae3a7d10344f"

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
