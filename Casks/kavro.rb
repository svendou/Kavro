cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.16"
  sha256 arm:   "f06fbee2e6bdb64f6f962b07d7676f37ac2abea69cb29c59e3b7520b8e53c63d",
         intel: "daf3fd50b94612b87ffbeb0d2ae0e4a5f8f398660c9f49394c5e05f3310a509f"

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
