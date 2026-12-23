cask "kavro" do
  arch arm: "Apple-Silicon", intel: "Intel"

  version "0.7.72"
  sha256 arm:   "f6f4e267f9c07f69162155c9329b7ca760e3a7594dc0f2d0b19f1e775b4cd2e6",
         intel: "8eda6f653c6543749a6da1c8838511f08cddbe4c1d9d15b364c00576511d9d33"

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
