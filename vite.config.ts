import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { pluggyBancos } from "./server/pluggy/plugin";

export default defineConfig(({ mode }) => {
  // Lê TODAS as variáveis do .env só aqui, no Node. Apenas as com prefixo VITE_
  // vão para o navegador; PLUGGY_CLIENT_ID/SECRET ficam no servidor local.
  const env = loadEnv(mode, process.cwd(), "");

  return {
    server: {
      host: "::",
      port: 8080,
      hmr: {
        overlay: false,
      },
      proxy: {
        "/api/yahoo": {
          target: "https://query1.finance.yahoo.com",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/yahoo/, ""),
        },
      },
    },
    preview: {
      port: 8080,
    },
    plugins: [
      react(),
      pluggyBancos({
        clientId: env.PLUGGY_CLIENT_ID,
        clientSecret: env.PLUGGY_CLIENT_SECRET,
        pastaDados: path.resolve(__dirname, ".dados-bancos"),
      }),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
