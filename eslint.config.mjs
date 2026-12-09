import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The client's current PilotPro app, kept for reference during the port.
    "draft/**",
    // Écrans RH (ex-PilotRH) : JavaScript navigateur repris tel quel, servi
    // statiquement — il garde ses propres conventions.
    "public/rh-app/**",
    "public/rh-pub/**",
    "outils/**",
  ]),
]);

export default eslintConfig;
