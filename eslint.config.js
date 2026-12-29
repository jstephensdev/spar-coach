import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["dist", "test-results", "private", "mockups"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["src/web/**/*.{ts,tsx}", "tests/unit/web/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: [
      "*.config.{js,ts}",
      "src/{core,server}/**/*.ts",
      "evals/**/*.ts",
      "tests/unit/{core,server,evals}/**/*.ts",
      "tests/e2e/**/*.ts",
      "scripts/**/*.{mjs,ts}",
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["**/*.tsx"],
    extends: [jsxA11y.flatConfigs.recommended, reactHooks.configs.flat.recommended],
  },
  {
    // The core library stands alone (see DESIGN.md).
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react/*", "react-dom", "react-dom/*", "**/server/*", "**/web/*"],
              message: "core/ must not use React, server/ or web/.",
            },
          ],
        },
      ],
    },
  },
  prettier,
);
