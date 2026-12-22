cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.45"
  sha256 arm:   "d31fb2f9810aafdf3a50ecc794c11489e9238467b69475b1b410967a7c46f090",
         intel: "8af2246091ddbf227bb7f5601cbde57a5faa8197c6dcaa0ab3884012c59e36b3"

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
