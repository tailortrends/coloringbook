import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const compat = new FlatCompat({ baseDirectory: __dirname });

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      "@next/next/no-img-element": "off",
      // next/font/google loader crashes on Vercel Linux build container (Next 15.5.31)
      // with TypeError: Cannot read properties of null (reading '1') on Plus_Jakarta_Sans.
      "@next/next/no-page-custom-font": "off",
    },
  },
];

export default eslintConfig;
