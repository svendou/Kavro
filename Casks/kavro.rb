cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.27"
  sha256 arm:   "06b768d36dc333325f7b0e28d1cdc1072267c075280e262f8a01808ded94291b",
         intel: "0d958e7f22c9803b1c24ae0d9c12be97e2e8ab684ab2c8d8aa3fbf1797dadce9"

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
