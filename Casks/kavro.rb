cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.15"
  sha256 arm:   "67f48763a431a18c949c606a0db88e9bbb769fa3dc6914f4c5fd0ba434b1c259",
         intel: "43796dd27191040370fb67910ed4d163bf5ad45c921b8f7d8f43c11418ae952f"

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
