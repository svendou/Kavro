cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.45"
  sha256 arm:   "f0ece62a7a767179e354f57d2b41d3cae5247772d799b23e0a208c27ee893d02",
         intel: "5f3bfa9e0c572fb41300358ce13d6fdcc66bb74885682265ed07e803d1a99b94"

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
