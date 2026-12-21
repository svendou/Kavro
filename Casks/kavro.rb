cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.16"
  sha256 arm:   "3a5766049514ffd2a117002abb7bcd3ae8b1af3c9678c63c003b871081627f29",
         intel: "68f3530cf42488b3b4b6a62580bd5819406b835a8c48386feeefc1933445fb39"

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
