cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.10"
  sha256 arm:   "c00f505ba8cc18470d6950ee796a98292b311da512e58a856f2f90216ea4c6c6",
         intel: "7ae9074935b3c387e0c6fc70ab815f49d27021de159c932e19fa3ee2099265bd"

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
