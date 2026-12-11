cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.7"
  sha256 arm:   "e076f55e2c45e4365bb778e1c39fd5a6ad5de987a7c1bc6b5ad45c6b5343352e",
         intel: "d3e6e8339e9885e30e0beb8480204db0dbc35bc2bdc9100350b78341219c1f46"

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
