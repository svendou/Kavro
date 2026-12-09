cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.35"
  sha256 arm:   "fd08692bccc539d6c39a1d7567b7dae096adcc2be32e4c73b81958de9a53c6f5",
         intel: "cd6ba0a9fb32f855838c0002bd9a816b9b0bdd57f1d9a3118b32a72bdf6a71d1"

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
