# syntax=docker/dockerfile:1
# Dipendenze di produzione, installate in uno stadio a parte: npm serve solo qui.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts

FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

# Sicurezza dell'immagine (la scansione Trivy segnalava vulnerabilità HIGH/CRITICAL):
#  - Node 24 (LTS): Node 20 è a fine vita dalla primavera 2026 e non riceve più patch di sicurezza;
#  - apk upgrade: porta i pacchetti di Alpine alle versioni corrette già pubblicate;
#  - niente npm: incorpora librerie (tar, undici, brace-expansion…) con vulnerabilità note, che non si
#    possono correggere dall'esterno (tar 8 non è compatibile con npm 12, che usa ancora tar 7).
#    I comandi di gestione («npm run backup», «npm run diag»…) restano: li esegue docker/npm.
#    Le dipendenze si aggiornano solo ricostruendo l'immagine.
# git: usato per l'aggiornamento in-app (Impostazioni → Aggiorna) quando il repo
# è montato su /repo. Innocuo quando non usato.
RUN apk upgrade --no-cache \
 && apk add --no-cache git \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY docker/npm /usr/local/bin/npm
RUN chmod 755 /usr/local/bin/npm

COPY package.json package-lock.json ./
COPY --from=deps /app/node_modules ./node_modules

COPY src ./src
COPY public ./public
COPY scripts ./scripts

# Versione corrente mostrata in Impostazioni (fallback quando /repo non è montato).
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA

# Backups are written here; the directory is a mount point in compose.
RUN mkdir -p /app/backups && chown -R node:node /app && chmod -R u+rwX,go+rX /app
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
