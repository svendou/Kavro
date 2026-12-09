cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.44"
  sha256 arm:   "ae59158ec9677362734833e9007b0d5f02c7b5d14c25a75e7629552cdf2a9590",
         intel: "59f1203954e29e5e2d93109cd248928593b63dea39bad65aea6771bb254ef755"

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
