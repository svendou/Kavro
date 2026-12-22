cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.35"
  sha256 arm:   "474b288b63f05ff7e0771c29cb958f7a8067b5fc4d8f37ee42ea3a361c6385e2",
         intel: "449e44d1ee2cbfc31f77da3d73081ddf2ee66f10d6cbe1803ed993adb0f45bec"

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
