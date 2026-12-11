cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.9"
  sha256 arm:   "375a6be00620bf91fb59688823b694076ca1b6f8f16fbdac93c19c34d6dac602",
         intel: "8b68e8d3b9011be79d12dc3483d5b52629c2dce990e18095277dca1cb5664ac2"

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
