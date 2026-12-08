cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.25"
  sha256 arm:   "2988e435176f8005709aec9160763a1b94d68f3b181c77e5bc896aa2d6e5bce8",
         intel: "a9492c56c1d29d48755ec3e1738321e01329a512f0a6224379164cff44172844"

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
