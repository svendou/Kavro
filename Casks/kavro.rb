cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.74"
  sha256 arm:   "9206bc59c2d58e549905bf779f1fdd76b77f0592f0be39a74dd8f832e4ec5788",
         intel: "c906ea5b1706134fe2dc14e67db6c14f5c966e2c1215b7a23c608a3f0da77422"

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
