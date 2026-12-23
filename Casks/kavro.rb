cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.77"
  sha256 arm:   "0d042891806ac487aa03b9cc0da6b58c7e954b5a0aa5f28e708c046a55c51db5",
         intel: "73afcbbaba075d79cb1aef30576519d18f003087e8377270822322506ce6184f"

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
