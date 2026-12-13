cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.13"
  sha256 arm:   "d74712f7ee720d9f441146464f67b3fe75c237175dc9cfa6f833c25e004e747f",
         intel: "13b75b48cd4f00cdb9f23ab66d59a38c3b9ee2be254114d4046d99750c87eaa6"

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
