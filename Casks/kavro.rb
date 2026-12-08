cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.15"
  sha256 arm:   "cae80591ae6884c53583e165ff162d32b450853bf225cf731ff09f8b37ce8347",
         intel: "256a1c0902228491e58881ac8fda0d2f4aab161037f5dd7b9ff1b8d586369739"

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
