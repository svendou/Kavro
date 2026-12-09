cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.38"
  sha256 arm:   "1b62c2537659b69888e43618c6b954d758249faa12d117c745ecbf339fffe111",
         intel: "b7650b31cd0162995cb8e9fa266b437c7920defc14d90f61436d138f2e577302"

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
