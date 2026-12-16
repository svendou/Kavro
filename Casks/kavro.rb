cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.5.2"
  sha256 arm:   "314df0ab8c30308abe15e057b008a5b0d5273f39ac47d474abb94fee2f39b682",
         intel: "daa2488874f5df8a3e0b74afab300d85676ee3d383506e90a9e6d330f8c7a29b"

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
