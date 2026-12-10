cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.48"
  sha256 arm:   "5f5038dbb37cb878e4dfa57f90618ae39dbfd33580ad38a2d2e4e15f3d7014cd",
         intel: "66083eb9bb3beab16779976afb4d815fdd1cf9891d5d13ad47166e4cc9dd658d"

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
