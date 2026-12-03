# The container heyyy builds sites in (#75, ADR 0005): the Sandbox runtime plus a pinned Hugo.
# Keep this tag equal to the installed @cloudflare/sandbox version in package.json.
FROM docker.io/cloudflare/sandbox:0.13.0-next.830.1

# Hugo extended, pinned and checked against its published checksum.
# To upgrade: change the version and both checksums from hugo_<version>_checksums.txt.
ARG HUGO_VERSION=0.171.0
ARG HUGO_SHA256_AMD64=1529ee0f88812ade2f8b3dbea82f5947e39af2e95e1d68b2c184deb066180150
ARG HUGO_SHA256_ARM64=73721007354eb6f56ea8945d48b7b9020c29f2a61436d24913dfd93cdd896741
ARG TARGETARCH

RUN set -eux; \
    arch="${TARGETARCH:-amd64}"; \
    case "$arch" in \
      amd64) sha="${HUGO_SHA256_AMD64}" ;; \
      arm64) sha="${HUGO_SHA256_ARM64}" ;; \
      *) echo "Unsupported arch: $arch" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/hugo.tar.gz "https://github.com/gohugoio/hugo/releases/download/v${HUGO_VERSION}/hugo_extended_${HUGO_VERSION}_linux-${arch}.tar.gz"; \
    echo "${sha}  /tmp/hugo.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/hugo.tar.gz -C /usr/local/bin hugo; \
    rm /tmp/hugo.tar.gz; \
    hugo version

# The accessibility checker (#141, ADR 0006): axe-core in headless Chromium, both pinned.
# check.mjs checks every built page against WCAG 2.1 AA; the Worker runs it after Hugo.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/heyyy-check/browsers
COPY check/check.mjs /opt/heyyy-check/check.mjs
RUN set -eux; \
    cd /opt/heyyy-check; \
    npm install --no-save --no-audit --no-fund playwright-core@1.65.2 axe-core@4.14.1; \
    npx playwright-core install --with-deps --only-shell chromium; \
    rm -rf /var/lib/apt/lists/* /root/.npm
