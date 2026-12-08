cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.13"
  sha256 arm:   "e30da8acb5edcbcf002461a5fb448103a538cf2f262a8265640ad56a5a6ddfea",
         intel: "c76fde53e37af423a7fe7b21b55575dccbec53320538d91d5c5502463453cd9d"

  url "https://github.com/svendou/Kavro/releases/download/v#{version}/Kavro_#{version}_macOS_#{arch}.dmg"
  name "Kavro"
  desc "SSH, SFTP and Docker workspace"
  homepage "https://github.com/svendou/Kavro"

  depends_on macos: ">= :ventura"

  app "Kavro.app"
end
