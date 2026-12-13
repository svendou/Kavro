cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.12"
  sha256 arm:   "38362991ce54e7df16d0e53b3ccfc0a2a0d92a8b5f1d3b17e857276f1981af46",
         intel: "9432f18fc58df5edcde0d74d6548b97e4ef71ef22893febc0cd91f4ccc12a7c5"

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
