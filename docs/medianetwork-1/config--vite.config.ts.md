# vite.config.ts

Сборка интерфейса (Vite + React + Tailwind).

Полный текст файла `vite.config.ts` из репозитория `kayratakhmedov/AlwaysSunnyCOPILOT`, ветка `feature/wavespeed-provider`, коммит `baf896e`, 2026-12-04. 13 строк. Обзор студии — в `sonnet-studio-overview.md`.

```typescript
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
  },
});
```
