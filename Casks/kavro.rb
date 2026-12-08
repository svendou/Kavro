cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.32"
  sha256 arm:   "82555cbc8f100e4df76fa118a2b9b4f6988229613c11a8961e082480cfb1cda9",
         intel: "dfbd16e1385968b9d2f4a3148585dc4f0a4381cc0251a173fbb224f3a262ebf9"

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
