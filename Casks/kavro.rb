cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.33"
  sha256 arm:   "7eadf0b7045f982f4f0f36b6d982f818fc54166ce3ed0754473dc1b038b10808",
         intel: "30386a42419c45f72f3f3d55fcb607df983a803b20d9a93b79beca48fe6ef7b0"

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
