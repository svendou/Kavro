cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.42"
  sha256 arm:   "a1c2c8f02ce936c29910faf869c786c9896dd5d18718b5ccadbb0805ca86865f",
         intel: "6a2cb8cae948548258938cefa2924f78c907533442b2b8baf5e2ae6f73216f96"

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
