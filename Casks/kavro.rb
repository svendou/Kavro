cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.65"
  sha256 arm:   "db6b93e91b57927e1fcdbb1c5662843df63a91542a1c9cfa4248816d24aa3d8c",
         intel: "8793790e045392947b2d176ca48fe4fd743064e5de2a5ed7587c703abbf71222"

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
