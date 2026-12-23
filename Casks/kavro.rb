cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.73"
  sha256 arm:   "f07ec247cfb0fcd933d70d66ef5f271c55869ff5ba3a1d971c6d3d48a84ba4b7",
         intel: "1fdb3385a84361a24a1029cf319277090c9e92481291991eb5a48342a514b731"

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
