FROM node:24-bookworm-slim
WORKDIR /app
COPY --chmod=644 package.json package-lock.json ./
RUN --mount=type=secret,id=ca,target=/run/secrets/ca.pem if [ -f /run/secrets/ca.pem ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca.pem; fi; npm ci --fetch-retries=1 --omit=dev --ignore-scripts && npm cache clean --force
COPY --chown=node:node start.mjs web.mjs domain.mjs ./
COPY --chown=node:node cloud ./cloud
COPY --chown=node:node public ./public
USER node
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD ["node","-e","fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","start.mjs"]
