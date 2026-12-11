cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.2.11"
  sha256 arm:   "5390b04df1d0027d76653a1e47b5c1d42873c7dce707c7beab39299bedf57431",
         intel: "96f1887cf40b98b594243ae35dc29f9542207834aefcf3afcb900df258fb2516"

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
