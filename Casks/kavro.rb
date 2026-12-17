cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.4"
  sha256 arm:   "b1f887ce3c15338636df4d79143530e842e4aea6e5d76c2280f361aba1866fca",
         intel: "70f83705bcc2cca7b2e8d96581bf4cf239139f777f450bf268cfecac2f5f2e94"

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
