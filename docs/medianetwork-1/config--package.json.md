# package.json

Зависимости и команды (dev, build, lint, test).

Полный текст файла `package.json` из репозитория `kayratakhmedov/AlwaysSunnyCOPILOT`, ветка `feature/wavespeed-provider`, коммит `baf896e`, 2026-12-04. 33 строк. Обзор студии — в `sonnet-studio-overview.md`.

```json
{
  "name": "sunny-studio",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx server.ts",
    "build": "vite build",
    "start": "tsx server.ts",
    "lint": "tsc --noEmit",
    "test": "tsx --test server/*.test.ts"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "^1.15.0",
    "@google/genai": "^3.6.1",
    "@gradio/client": "^2.8.0",
    "@tailwindcss/vite": "^4.3.5",
    "@types/express": "^5.0.6",
    "@types/node": "^26.6.11",
    "@types/react": "^19.3.3",
    "@types/react-dom": "^19.3.0",
    "@vitejs/plugin-react": "^6.3.0",
    "express": "^5.3.0",
    "lucide-react": "^1.84.0",
    "react": "^19.3.1",
    "react-dom": "^19.3.1",
    "tailwindcss": "^4.3.5",
    "tsx": "^4.23.15",
    "typescript": "^7.0.2",
    "vite": "^8.4.0"
  }
}
```
