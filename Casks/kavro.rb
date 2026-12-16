cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.4.0"
  sha256 arm:   "29fe6f774451401b991d231155406e913a1c40a3aa79853ee1b9ddb2137dffcd",
         intel: "276114a9ccf7d351513fb98cb415fad947aadfa3cca5c41f70d7ee31270055a2"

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
