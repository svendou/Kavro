cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.52"
  sha256 arm:   "7f9958b84864dd874f35fd63bed8f99de8029b9441cc9cbd7d2f6580a7a828f1",
         intel: "593a20663725e771d51af6ef6bbe12bce9b71641249a3e307b0b687385948166"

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
