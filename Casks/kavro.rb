cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.64"
  sha256 arm:   "8ea31cebf185526a45575c59fb5e32eb698dbcb46432b6d2a5cc1d49ef08f2c0",
         intel: "d3a6cefda21fe614effb27b9011f8ead55a79e1efb23839f18ae94619e08aa26"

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
