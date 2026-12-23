cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.69"
  sha256 arm:   "e31345e2a1d84ed4bd938f2316bae61354e95b1bd4b6f62d44c04894307953f5",
         intel: "2af6190a4860f043f08b50cf42fd2628c7f9308faa1b90bfbce5946a11bd0629"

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
