variable "REVISION" {}

group "default" {
  targets = ["presets"]
}

target "presets" {
  matrix = {
    preset = ["workspace", "latest", "toolchain"]
  }
  name = preset
  context = "."
  dockerfile = "deploy/sandbox/Dockerfile"
  target = preset == "latest" ? "sandbox" : preset
  platforms = ["linux/amd64", "linux/arm64"]
  tags = ["ghcr.io/wzh-devin/omw-sandbox:${preset}"]
  labels = {
    "org.opencontainers.image.source" = "https://github.com/wzh-devin/oh-my-workbench"
    "org.opencontainers.image.revision" = REVISION
  }
  cache-from = ["type=gha,scope=omw-sandbox-${preset}"]
  cache-to = ["type=gha,mode=max,scope=omw-sandbox-${preset}"]
}
