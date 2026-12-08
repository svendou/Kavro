cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.24"
  sha256 arm:   "fd45c66cb998731d02b504aef4b2c8b66afecbe56a19f6e0bf34d7ecb2e711fc",
         intel: "4722a838c912ac3f191e32b21f459c20dfe12233cbb38e1d7e2dde5966d9edf1"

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
