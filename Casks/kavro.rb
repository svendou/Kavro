cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.17"
  sha256 arm:   "458203c3c7a94502694aac736b9855009d11dc9faa1f5c5a6121e55ff6cdb150",
         intel: "4d3f128372882678ae3adf3e370643019b6b6892eaf714ecd212e2b78fc948a7"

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
