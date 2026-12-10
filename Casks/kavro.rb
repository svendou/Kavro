cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.4"
  sha256 arm:   "9c48a9ec1b759946314ac5fa1328190586784ef1c8e2d7b15261523bde827e7b",
         intel: "5cecc36c55e955211482cb4651145a59746b2d8256cfa6e3c4b2e04f41e3189e"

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
