# Studio Créatif

App bureau locale (Tauri + React) pour génération et édition open source, sans cloud.

## Stack

- UI : Tauri 2, React 19, TypeScript, Vite, Zustand, three.js (lazy, atelier 3D)
- Moteur : FastAPI + Pillow (`backend/`), port `8787` (bind 127.0.0.1)
- Optionnel : ComfyUI Desktop (API `:8188`) via `STUDIO_ENGINE=auto` — profil dans `comfy/`
- Optionnel : Diffusers + PyTorch CUDA via `STUDIO_DIFFUSERS_MODEL`
- Vidéo : ffmpeg + Wan2.2 (Comfy — A14B puis TI2V 5B)
- 3D : mesh relief local + TripoSR optionnel

## Commands

- Engine : `npm run engine`
- UI web : `npm run dev` (http://127.0.0.1:1420)
- App bureau : `npm run tauri dev` (avec engine déjà lancé)
- Build UI : `npm run build`
- Profil Comfy : `npm run comfy:check` / `npm run comfy:apply`

## Structure

- `src/` — interface éditeur (ateliers, canvas, panneaux)
- `backend/app/` — API locale (image, vecteur, vidéo, Wan, mesh, projets, handoffs)
- `backend/workflows/` — graphes API Comfy (Flux3, Qwen, Ideogram, Wan, upscale)
- `comfy/` — profil Desktop (pack modèles, local only, VRAM 16 Go)
- `src-tauri/` — coquille Windows
- `PRODUCT.md` / `DESIGN.md` — vérité produit et design (Impeccable)
- `ROADMAP.md` — phases suivantes

## Conventions

- UI en français, boutons labelés, mode Operate
- Projets sauvés dans `Documents/StudioCreatif/projects`
- Pas d’appel cloud pour créer
- CORS allowlist locale ; `STUDIO_DOCS=1` pour /docs

## Decisions

- 2026-03-09 — Nom **Studio Créatif**, dossier `Projects/studio-creatif`
- 2026-03-09 — Image d’abord ; moteur procédural local tant que PyTorch CUDA n’est pas installé
- 2026-03-09 — Premium = fonctions avancées locales, pas de monétisation
- 2026-12-09 — Comfy = moteur invisible ; profil Studio (`comfy/studio-pack.json`), pas de nœuds cloud obligatoires
- 2026-12-11 — Wan2.2 A14B (meilleur) / TI2V 5B pour clips vidéo IA ; atelier 3D relief + TripoSR optionnel
- 2026-12-11 — Durcissement API locale (CORS, paths, limites, un job lourd)

## Do not

- Ne pas ajouter de SaaS / clés API cloud obligatoires
- Ne pas promettre Premiere / Blender / Illustrator complets dans une release
- Ne pas committer `backend/.venv`, modèles lourds, ni `.env`
- Ne pas committer `.gemini/`, seeds Impeccable, ni `allow_origins=["*"]`
