import { ghoulRules } from '@ghoul/checks'
import tseslint from 'typescript-eslint'
import { banNativeFields, fieldSurfaces } from './scripts/fields.ts'
export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**'] },
  ...tseslint.configs.recommended,
  { files: ['apps/web/**/*.{ts,tsx}'], rules: banNativeFields(ghoulRules) },
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
  ...fieldSurfaces,
)
