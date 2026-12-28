# syntax=docker/dockerfile:1

# npm is only a build-time source for the standalone, pinned mise binary.
FROM node:22-bookworm-slim AS installer
RUN npm install --prefix /tmp/tools --no-audit --no-fund @jdxcode/mise@2026.12.15 \
    && cp -L /tmp/tools/node_modules/.bin/mise /usr/local/bin/mise && mise --version

FROM debian:bookworm-slim AS base
COPY --from=installer /usr/local/bin/mise /usr/local/bin/mise
# Keep only bootstrap tools and archive formats needed by runtime installers.
RUN apt-get update -o Acquire::Retries=5 \
    && apt-get install -y -o Acquire::Retries=5 --no-install-recommends \
      bash ca-certificates curl xz-utils unzip libatomic1 \
    && sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1000 sandbox && useradd -m -u 1000 -g 1000 -s /bin/bash sandbox \
    && install -d -o 1000 -g 1000 -m 0750 /workspace /opt/omw/shared
WORKDIR /workspace

# Keep the development toolchain independent of the document and OCR packages.
FROM golang:1.26.5-bookworm AS golang
FROM base AS toolchain
COPY --from=golang /usr/local/go /usr/local/go
COPY --from=installer /usr/local/bin/node /usr/local/bin/node
COPY --from=installer /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN apt-get update -o Acquire::Retries=5 \
    && apt-get install -y -o Acquire::Retries=5 --no-install-recommends \
      git openjdk-17-jdk-headless python3 python3-pip python3-venv python-is-python3 \
    && rm -rf /var/lib/apt/lists/* \
    && ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
# Build shells reset PATH on login, so expose Go alongside Node in /usr/local/bin.
RUN ln -s ../go/bin/go /usr/local/bin/go && ln -s ../go/bin/gofmt /usr/local/bin/gofmt
USER sandbox

# Keep document dependencies out of the standalone development image.
FROM installer AS document-packages
RUN npm install -g --omit=dev --no-fund --no-audit docx pptxgenjs && npm cache clean --force

FROM toolchain AS workspace
USER root
COPY --from=document-packages /usr/local/lib/node_modules /usr/local/lib/node_modules
ENV NODE_PATH=/usr/local/lib/node_modules
RUN echo "deb https://deb.debian.org/debian bookworm-backports main" > /etc/apt/sources.list.d/backports.list \
    && apt-get update -o Acquire::Retries=5 \
    && apt-get install -y -o Acquire::Retries=5 --no-install-recommends \
      ripgrep pandoc poppler-utils qpdf tesseract-ocr tesseract-ocr-chi-sim \
      fonts-noto-cjk fonts-dejavu-core \
    && apt-get install -y -o Acquire::Retries=5 --no-install-recommends -t bookworm-backports \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir --break-system-packages \
      lxml defusedxml openpyxl python-docx python-pptx \
      pypdf pdfplumber pdf2image pytesseract reportlab \
      pillow numpy pandas markitdown
USER sandbox

# Only isolated builds add these launchers to PATH. Workspace installs go through approval.
FROM base AS sandbox
COPY --chmod=755 deploy/sandbox/build-node.sh /opt/omw/build-bin/node
RUN ln -s node /opt/omw/build-bin/npm && ln -s node /opt/omw/build-bin/npx
USER sandbox
