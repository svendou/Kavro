cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.11"
  sha256 arm:   "b7f1f5c04fab7c65a712b88c85c55904896f399b5bc6248c02c5279112718940",
         intel: "e3a3e6f6f64873aba1e63f9404d21396ab7e43dad4731dc3458be8c40d62c0e6"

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
