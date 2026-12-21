FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

# Install locked production dependencies in a separate cacheable layer.
RUN chown node:node /app
COPY --chown=node:node package.json package-lock.json ./
USER node
RUN npm ci --omit=dev --no-audit --no-fund --cache /tmp/npm-cache \
    && rm -rf /tmp/npm-cache

# Copy runtime files only; images are stored in Cloudinary.
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public

ENV PORT=5000
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/status').then(async r=>{const b=await r.json();process.exit(r.ok&&b.services?.mongodb?.connected?0:1)}).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
