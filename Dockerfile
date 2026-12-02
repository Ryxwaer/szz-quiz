# SZZ Quiz: n8n with the SZZ workflows, custom nodes and the Claude Code CLI in one image.
# Build: docker build -t szz-quiz .      Run: see README.md
ARG N8N_TAG=stable

# ---- custom nodes (TypeScript → JavaScript)
FROM node:22-alpine AS nodes
WORKDIR /build
COPY n8n-nodes/package.json n8n-nodes/package-lock.json ./
RUN npm ci --ignore-scripts
COPY n8n-nodes/ ./
RUN npm run build && npm prune --omit=dev --ignore-scripts

# ---- Claude Code CLI (native musl binary, same libc as the n8n image)
FROM node:22-alpine AS claude
RUN npm install -g @anthropic-ai/claude-code

# ---- the image
FROM n8nio/n8n:${N8N_TAG}
USER root
COPY --from=mwader/static-ffmpeg:7.1 /ffmpeg /usr/local/bin/ffmpeg
COPY --from=claude /usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe /usr/local/bin/claude
RUN mkdir -p /notes /tmp/szz && chown node:node /notes /tmp/szz
COPY --from=nodes /build/dist /opt/szz/nodes/dist
COPY --from=nodes /build/node_modules /opt/szz/nodes/node_modules
COPY hooks /opt/szz/hooks
COPY catalog /opt/szz/catalog
COPY workflows/*.json /opt/szz/workflows/
COPY docker/credentials.json docker/entrypoint.sh /opt/szz/
USER node

# NODE_PATH lets the custom nodes load n8n-workflow from n8n itself
ENV N8N_CUSTOM_EXTENSIONS=/opt/szz/nodes/dist \
    NODE_PATH=/usr/local/lib/node_modules/n8n/node_modules:/usr/local/lib/node_modules \
    EXTERNAL_HOOK_FILES=/opt/szz/hooks/typing-session.js \
    NODE_FUNCTION_ALLOW_BUILTIN=fs,path \
    N8N_RUNNERS_MODE=internal \
    N8N_SECURE_COOKIE=false \
    N8N_DIAGNOSTICS_ENABLED=false \
    N8N_PERSONALIZATION_ENABLED=false \
    GENERIC_TIMEZONE=Europe/Prague \
    TZ=Europe/Prague \
    CLAUDE_CONFIG_DIR=/home/node/.n8n/claude-config \
    DISABLE_AUTOUPDATER=1

VOLUME ["/home/node/.n8n", "/notes"]
ENTRYPOINT ["tini", "--", "/opt/szz/entrypoint.sh"]
