cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.60"
  sha256 arm:   "5157ba5d7be36e69eb5a4c44d3a114298da999a00866250caeec12978d58de09",
         intel: "d96d5b5fd215d0aa038da939b3c4eb0d79f321ef2bf2b10bde0b9bb7a8fd3ed8"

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
