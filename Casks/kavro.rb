cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.12"
  sha256 arm:   "11e64d2fdda6d8ac776ca344a9172c082dc770cdd051a1392961dc0bfdc9a35e",
         intel: "d21aa750cb26d682c8bdd62785b9b04644b39c141fc4764de0684dbe36280b97"

  url "https://github.com/svendou/Kavro/releases/download/v#{version}/Kavro_#{version}_macOS_#{arch}.dmg"
  name "Kavro"
  desc "SSH, SFTP and Docker workspace"
  homepage "https://github.com/svendou/Kavro"

  depends_on macos: ">= :ventura"

  app "Kavro.app"
end
