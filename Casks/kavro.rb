cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.49"
  sha256 arm:   "a5dbc03456c9e51b192faaea29c1a715ffce8a4d2f858cd3baa1fd2d2c12d90d",
         intel: "9276e1edbf2bab8b13d01616afe0458ad0ce553a293b8e4d7132390753b31295"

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
