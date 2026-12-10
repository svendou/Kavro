cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.49"
  sha256 arm:   "4e84150c39b353d72926069fe2a2d34f4f5f2446a54c72a9adc4e7379a3420df",
         intel: "1fdd71a7ab1eb56216ee7a8caf243ef5319b7bb81dbc984f2fb3fb0467813f79"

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
