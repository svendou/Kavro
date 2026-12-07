cask "kavro" do
  version "0.1.11"
  sha256 "c850e5e263e36c7340d93c15a82609de69ca39d3a7d07fcd3fc12cecdcb7470b"

  url "https://github.com/svendou/Kavro/releases/download/v#{version}/Kavro_#{version}_macOS_Apple-Silicon_and_Intel.dmg"
  name "Kavro"
  desc "SSH, SFTP and Docker workspace"
  homepage "https://github.com/svendou/Kavro"

  depends_on macos: ">= :ventura"

  app "Kavro.app"
end
