cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.17"
  sha256 arm:   "a8c52b7aaa938a4089a7f95620df8182f648c6c6313f3e2093a9f22e0d498fcd",
         intel: "eb7a93a32d3047a6cee6515ec40955031cd673dc5734aab65842a50452051e9a"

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
