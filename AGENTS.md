# Studio Créatif

App bureau locale (Tauri + React) pour génération et édition d’images open source, sans cloud. Autres ateliers (vecteur, vidéo, 3D, animation) en roadmap.

## Stack

- UI : Tauri 2, React 19, TypeScript, Vite, Zustand
- Moteur : FastAPI + Pillow (`backend/`), port `8787`
- Optionnel : ComfyUI Desktop (API `:8188`) via `STUDIO_ENGINE=auto` — profil dans `comfy/`
- Optionnel : Diffusers + PyTorch CUDA via `STUDIO_DIFFUSERS_MODEL`

## Commands

- Engine : `npm run engine`
- UI web : `npm run dev` (http://localhost:1420)
- App bureau : `npm run tauri dev` (avec engine déjà lancé)
- Build UI : `npm run build`
- Profil Comfy : `npm run comfy:check` / `npm run comfy:apply`

## Structure

- `src/` — interface éditeur (ateliers, canvas, panneaux)
- `backend/app/` — API locale génération / courbes / projets / handoffs
- `backend/workflows/` — graphes API Comfy (Flux3, Qwen, Ideogram)
- `comfy/` — profil Desktop (pack modèles, local only, VRAM 16 Go)
- `src-tauri/` — coquille Windows
- `PRODUCT.md` / `DESIGN.md` — vérité produit et design (Impeccable)
- `ROADMAP.md` — phases suivantes

## Conventions

- UI en français, boutons labelés, mode Operate
- Projets sauvés dans `Documents/StudioCreatif/projects`
- Pas d’appel cloud pour créer

## Decisions

- 2026-03-09 — Nom **Studio Créatif**, dossier `Projects/studio-creatif`
- 2026-03-09 — Image d’abord ; moteur procédural local tant que PyTorch CUDA n’est pas installé
- 2026-03-09 — Premium = fonctions avancées locales, pas de monétisation
- 2026-12-09 — Comfy = moteur invisible ; profil Studio (`comfy/studio-pack.json`), pas de nœuds cloud obligatoires

## Do not

- Ne pas ajouter de SaaS / clés API cloud obligatoires
- Ne pas promettre Premiere / Blender / Illustrator complets dans une release
- Ne pas committer `backend/.venv`, modèles lourds, ni `.env`
