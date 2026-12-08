cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.29"
  sha256 arm:   "ca7407d146075bb47e5cdcf3e1b8fc5b353b5673f21fedddea2e852a049d8673",
         intel: "3cd1ae133d022d554aa2f0a99be2708b9bacaa66a46dcbc6c898fd1d1addad7d"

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
