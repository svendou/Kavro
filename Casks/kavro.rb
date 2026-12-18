cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.9"
  sha256 arm:   "e0977ce7533360de3d7e4f32907b18a9fc483633477a40d5b6830a2cb0e874a4",
         intel: "b6b34c192805c4c6f885f904f4096c37db0f622c41b60dcd54a9836c3e61c757"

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
