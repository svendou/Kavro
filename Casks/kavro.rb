cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.2"
  sha256 arm:   "02b194ecd8705d3500f820272eea3a253c0b17c80af8cbf8964c415dc264cedc",
         intel: "caa1d21f7037ddf383c6e1b795e83aacbca5245ed30e1e8a82c25f2fe286ece1"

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
