cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.40"
  sha256 arm:   "a78fba82c736734879ad80fb7f46cfeba5660b67917168ce4355ba200abfde6f",
         intel: "b676fa0d1265ad0c6ab5c6b7bb348c2bbffb2eeb67fc0405251678f25f526688"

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
