variable "RELEASE_IMAGE" {}
variable "REVISION" {}

group "default" {
  targets = ["systems"]
}

target "systems" {
  matrix = {
    app = ["assets", "mail", "notes", "todos"]
  }
  name = app
  context = "system-apps/${app}"
  platforms = ["linux/amd64", "linux/arm64"]
  tags = ["${RELEASE_IMAGE}-system-${app}"]
  labels = {
    "org.opencontainers.image.revision" = REVISION
  }
  cache-from = ["type=gha,scope=system-${app}"]
  cache-to = ["type=gha,scope=system-${app},mode=max"]
}
