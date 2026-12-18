cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.6"
  sha256 arm:   "2ace28ac313a2e08c8a36b2928d58f3124ed4c26b379850f7b0a41b061431135",
         intel: "1a934d9b89b6d9753dde932aee2eed98377195202059e4934749354730181c4d"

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
