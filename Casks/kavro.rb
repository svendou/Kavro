cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.14"
  sha256 arm:   "19aebe057b1ab760515d543ccabe0e0b22d52ccccb47f1cfc82e80ae6b045a0b",
         intel: "6185cf027a01cc46c3937bc5bc9f686cb808aac70b04cd638a9ddc075a75cc87"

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
