# The hub: Node, its own files and what they import. No shell, no package manager, nothing to build with.

# On the builder's processor, whatever the server's is: all that comes of it is JavaScript, and pi-env for every system.
FROM --platform=$BUILDPLATFORM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /gangway
COPY . .
# Better Auth's optional ones too: left in, React, Vite and Vitest come along, with programs for the builder's processor.
RUN npm ci --ignore-scripts --no-audit --no-fund \
	&& npm run build \
	&& npm prune --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
	&& mkdir /data /run/gangway

# Node 26.15.1 too: its tags don't say, so look when you change it. Its user "nonroot" is 65532, as cloudflared's is.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661
COPY --from=build /gangway /gangway
# A new volume takes its owner from here.
COPY --from=build --chown=nonroot:nonroot --chmod=700 /data /data
COPY --from=build --chown=nonroot:nonroot --chmod=700 /run/gangway /run/gangway
WORKDIR /gangway/packages/hub
ENV PATH=/nodejs/bin NODE_ENV=production DATA_FOLDER=/data
VOLUME /data
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --start-interval=1s CMD ["node", "src/healthy.ts"]
CMD ["src/main.ts"]
