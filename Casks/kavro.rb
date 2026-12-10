cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.1"
  sha256 arm:   "fd8e6b76b86c4f110ac77fc4aac619e67d35c4f9dd72f1a2b1803ddbca94e2c9",
         intel: "4bc49a40bc37e80aded734f1bb089fc53ac29eee4674e1ba6c1af2e32da34e35"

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
