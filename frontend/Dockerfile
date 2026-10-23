# Vite embeds only the public Clerk key while building the static frontend.
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_CLERK_PUBLISHABLE_KEY
ARG VITE_LOCAL_AUTH_BYPASS=false
ENV VITE_CLERK_PUBLISHABLE_KEY=$VITE_CLERK_PUBLISHABLE_KEY
ENV VITE_LOCAL_AUTH_BYPASS=$VITE_LOCAL_AUTH_BYPASS
RUN test -n "$VITE_CLERK_PUBLISHABLE_KEY" && npm run build

# Nginx is both the frontend server and the only public container.
FROM nginx:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
