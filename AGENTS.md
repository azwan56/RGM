# RGM-CN Frontend UI & Motion Rules

## Registered shadcn Registries & MCP
- `frontend/components.json` has three free registries configured:
  - `@magicui`: `https://magicui.design/r/{name}.json`
  - `@cult-ui`: `https://www.cult-ui.com/r/{name}.json`
  - `@aceternity`: `https://ui.aceternity.com/registry/{name}.json`
- The `shadcn` MCP server is configured globally (`npx -y shadcn@latest mcp`).

## Component Sourcing & Licensing
- When adding UI effects or components, prefer searching and installing **free** components via the `shadcn` MCP server first (falling back to `npx shadcn@latest add` only if MCP is unavailable).
- **NEVER** install any Pro/paid components, paid blocks, or components with unclear/unverified licenses.

## Visual, Motion & Compatibility Standards
- Keep motion restrained, purposeful, and professional — avoid flashy/noisy visual clutter.
- Every animation or motion effect **must** respect `prefers-reduced-motion` (e.g., `motion-reduce:` utilities or `@media (prefers-reduced-motion: reduce)`).
- Ensure zero horizontal overflow (`overflow-x`) on mobile viewports.
- `frontend/` uses **Tailwind CSS v3.4.17** with dual themes (`#0b0b0e` dark default / `html.theme-light` light via `--rgm-*` CSS variables in `src/app/globals.css`). Whenever an installed registry component uses Tailwind v4-only utilities (e.g., `border-(length:...)`, `bg-linear-to-l`, `mask-[...]`, `var(--color-background)`), adapt them to Tailwind v3 + `--rgm-*` tokens so existing dark/light styles remain intact.

## Verification & Reporting
- After every UI change in `frontend/`:
  1. Run `npm run build` inside `frontend/` and verify it succeeds.
  2. Start the preview server (`npm run dev`) and verify in the browser.
  3. Explicitly report which components were installed and which files were modified.
