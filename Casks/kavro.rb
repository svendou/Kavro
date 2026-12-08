cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.28"
  sha256 arm:   "3e215bb3f2cfdd5a002b65d009d00a59f4300dc533d06cd4a65499a9ef944c23",
         intel: "d92f7a2fb32d218277fdba08f7462136ab0671684646a92682d6446e3e1765d4"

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
