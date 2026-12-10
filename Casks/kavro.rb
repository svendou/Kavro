cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.2"
  sha256 arm:   "71b419528157cbd9bb32b72c03cb45b8e4c7d566e24e252b08f3336373017894",
         intel: "5c095a41a74cb4e5eea68886fe8b322f4ee7bdf8aca8f52abf5386f7885d7413"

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
