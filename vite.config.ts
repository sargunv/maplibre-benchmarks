import { defineConfig } from "vite-plus";
export default defineConfig({
  lint: {
    options: { typeAware: true, typeCheck: true },
    rules: { "typescript/no-explicit-any": "error" },
  },
});
