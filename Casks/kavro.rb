cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.14"
  sha256 arm:   "2d5e6ea86243c16f5f3a53e834dfaa404bc89c87fdd372f3f9ee4c6d8e7bcee9",
         intel: "c90fee4c55fab11b20501aa644884dbac3995683d483f2e5d9e0b2acf0352e2a"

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
