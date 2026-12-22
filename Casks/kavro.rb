cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.57"
  sha256 arm:   "ff7be3f8484fe268788b06a01098775ad6435392d6f9c26d1a8aeae4bea1ba52",
         intel: "d340adf0d42dfee4969fbc7a3c37aff2a31430ae1a4155571a2d7e9077c72f30"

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
