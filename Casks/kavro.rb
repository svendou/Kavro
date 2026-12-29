cask "kavro" do
  version "0.7.83"
  sha256 "a69b0d40e27ca5f4a5e851462d8418cdd30f9bd97ab084df2ab86b1aa2b60470"

  url "https://github.com/svendou/Kavro/releases/download/v#{version}/Kavro_#{version}_macOS_Apple-Silicon.dmg"
  name "Kavro"
  desc "SSH, SFTP and Docker workspace"
  homepage "https://github.com/svendou/Kavro"

  depends_on macos: ">= :ventura"
  depends_on arch: :arm64

  app "Kavro.app"

  zap trash: [
    "~/Library/Application Support/com.svendou.kavro",
    "~/Library/Logs/com.svendou.kavro",
    "~/Library/WebKit/com.svendou.kavro",
  ]
end
