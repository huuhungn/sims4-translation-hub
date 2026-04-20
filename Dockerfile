FROM node:20-alpine AS base
WORKDIR /app

# Install dependencies using legacy-peer-deps (for LangChain/Zod compatibility)
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps

# Copy application source
COPY . .

# Build Next.js
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
ENV SKIP_ENV_VALIDATION=1
RUN npm run build

# Expose Next.js port
EXPOSE 3000

# Default command starts the web server. 
# The worker container will override this via docker-compose.
CMD ["npm", "start"]
