cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.12"
  sha256 arm:   "b2b09cd5cf995e4a0beb9ad8ee1f83b4d8875ffecc427d1b5dd0f55d56b9c1ae",
         intel: "3da6c305227f06a00895a6cc6415f4215ae1095ed90c86ad7390792c2b20b918"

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
