# Roadmap — Studio Créatif

Ordre imposé par le réalisme machine (RTX 16 Go, local only).

## Fait (cette base)

- [x] Phase 0 — Coquille Tauri/React + PRODUCT/DESIGN + ateliers navigables
- [x] Phase 1 — Atelier image : texte / image / voix → génération, calques, masque, texte, export
- [x] Phase 2 — Presets métiers (réseaux, produit, personnage, logo raster, prêt vidéo/3D)
- [x] Phase 3 — Édition lourde : courbes, luminosité/contraste, pinceau, gomme, sélection, recadrage
- [x] Phase 4 — Ponts export « Prêt vidéo » / « Prêt 3D » (PNG + JSON handoff)
- [x] Phase 5 — Placeholders ateliers + ce document

## Phase 5+ — pièces suivantes (une à la fois)

### 5.1 Atelier vecteur
- Éditeur SVG (formes, crayon, texte)
- Vectorisation d’un bitmap
- Export SVG / PDF
- **Pas** : logo parfait généré d’une phrase au niveau Illustrator

### 5.2 Atelier vidéo courte
- Timeline simple + coupe
- Image → clip quelques secondes (modèle open source local quand VRAM le permet)
- Export via ffmpeg
- Consomme les handoffs `_handoffs/video`

### 5.3 Atelier 3D
- Image isolée → mesh léger (TripoSR / équivalent open source)
- Orbit + export glTF/OBJ
- Consomme les handoffs `_handoffs/3d`

### 5.4 Atelier animation
- Timeline courte sur calques / motion basique
- Après vecteur ou vidéo selon besoin

## Premium local (même app, plus tard)

- File d’attente / batch de variantes
- Upscale / restauration
- Multi-modèles (poids Diffusers via `STUDIO_DIFFUSERS_MODEL`)
- Raccourcis pro / workspaces

## Branche diffusion GPU

PyTorch actuel du système est **CPU-only**. Pour activer Diffusers :

1. Installer PyTorch CUDA dans `backend/.venv`
2. `pip install diffusers transformers accelerate`
3. Définir `STUDIO_DIFFUSERS_MODEL` (ex. un modèle HF local)
4. Relancer `npm run engine`
