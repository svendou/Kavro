cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.1.17"
  sha256 arm:   "4f8ce0fb281eb77890499032e3595572d9766f34fae9767a1748115e80f92183",
         intel: "ae3da9ad69303b55790fff97e5a23c99f1e9afb31829d6091dbf8688db0d808b"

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
