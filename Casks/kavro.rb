cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.56"
  sha256 arm:   "2a75962407cef38484ec141cede61d9d6d7e36127301e0c64b7b675ff02e1ec1",
         intel: "9aff8e428d95684f844f5af522d1459a901c8b18b1bae62c82165663cb0c673f"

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
