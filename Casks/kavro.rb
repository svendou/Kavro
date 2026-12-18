cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.6"
  sha256 arm:   "699a5941899e375ee9e366cef3c2b46721e1c46279da7fa53675a7353c918c4d",
         intel: "53f48e83842db3418804e58ab653b2666db4970aabb41c500a8ca9f5cd3f0625"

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
