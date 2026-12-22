cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.43"
  sha256 arm:   "ffa3d25ad85b6152cc06de75dc75a66959d11e4a7e3b0e42dd3ac1c64fc423c4",
         intel: "e1a3cc223e937d508fc1d278bade219bd2c8d1bc21c8868c2f50f8ef8eb97e1b"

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
