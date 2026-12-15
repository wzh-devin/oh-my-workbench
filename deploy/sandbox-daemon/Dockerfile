# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM golang:1.26.5-alpine AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY apps/sandbox-daemon/go.mod apps/sandbox-daemon/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY apps/sandbox-daemon/ ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/sandbox-daemon .

# Node libraries that document skills import (docx, pptxgenjs), installed with the same Node as the final image.
FROM node:22-bookworm-slim AS js
RUN npm install -g --omit=dev --no-fund --no-audit docx pptxgenjs && npm cache clean --force

FROM debian:bookworm-slim
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=js /usr/local/lib/node_modules /usr/local/lib/node_modules
# Skills run tools by name and import global Node modules, so expose npm/npx and the global module path.
ENV NODE_PATH=/usr/local/lib/node_modules
# Office, PDF and OCR tools used by common skills; the CJK font keeps Chinese text out of tofu in rendered PDFs.
# LibreOffice comes from bookworm-backports: 7.4 in bookworm aborts when running headless Basic macros, which
# spreadsheet skills use to recalculate formulas.
RUN echo "deb http://deb.debian.org/debian bookworm-backports main" > /etc/apt/sources.list.d/backports.list \
    && apt-get update -o Acquire::Retries=5 && apt-get install -y -o Acquire::Retries=5 --no-install-recommends \
      bash ca-certificates curl git ripgrep python3 python3-pip \
      pandoc poppler-utils qpdf tesseract-ocr tesseract-ocr-chi-sim \
      fonts-noto-cjk fonts-dejavu-core \
    && apt-get install -y -o Acquire::Retries=5 --no-install-recommends -t bookworm-backports \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
    && rm -rf /var/lib/apt/lists/* \
    && ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && groupadd -g 1000 sandbox && useradd -m -u 1000 -g 1000 -s /bin/bash sandbox \
    && install -d -o 1000 -g 1000 -m 0750 /workspace /var/lib/omw/jobs
# Python libraries for document skills. The image is single-purpose, so they go into the system site-packages
# instead of a virtualenv; --break-system-packages acknowledges Debian's PEP 668 marker.
RUN pip install --no-cache-dir --break-system-packages \
      lxml defusedxml openpyxl python-docx python-pptx \
      pypdf pdfplumber pdf2image pypdfium2 pytesseract reportlab \
      pillow numpy pandas markitdown

COPY --from=build /out/sandbox-daemon /usr/local/bin/sandbox-daemon

WORKDIR /workspace
USER sandbox
EXPOSE 19090
ENTRYPOINT ["/usr/local/bin/sandbox-daemon"]
