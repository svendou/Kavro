cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.46"
  sha256 arm:   "275a7dc5c1dcccde5d8dcaecf5223616cc141ee54ef6926211e75184657cadc8",
         intel: "f9700f71a15323d96b1515b66a1cc11d2e2b1fddd58d9ddbb1bb46345fe15adb"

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
