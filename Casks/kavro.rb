cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.34"
  sha256 arm:   "9d1987cc801cfc3f58990e6354c222589f352954ad3e50ba052e93ea28b38005",
         intel: "0ba6f754fbf1448d95c62c9ed2bbba32b3b75ca560d5b2a2dca020f3bcf467c2"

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
