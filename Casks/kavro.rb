cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.11"
  sha256 arm:   "c850e5e263e36c7340d93c15a82609de69ca39d3a7d07fcd3fc12cecdcb7470b",
         intel: "c850e5e263e36c7340d93c15a82609de69ca39d3a7d07fcd3fc12cecdcb7470b"

  # The published 0.1.11 release uses a universal DMG.
  asset_arch = version.to_s == "0.1.11" ? "Apple-Silicon_and_Intel" : arch
  url "https://github.com/svendou/Kavro/releases/download/v#{version}/Kavro_#{version}_macOS_#{asset_arch}.dmg"
  name "Kavro"
  desc "SSH, SFTP and Docker workspace"
  homepage "https://github.com/svendou/Kavro"

  depends_on macos: ">= :ventura"

  app "Kavro.app"
end
