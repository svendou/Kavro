cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.3"
  sha256 arm:   "bc8e9c65de2b27a4dcc251a3b2bc4118945b0cd38042d221aa1f85fef27f6510",
         intel: "d7616ee4ff071eabd7f157837380cf94393d54947633b1e54bfa264143d3546a"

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
