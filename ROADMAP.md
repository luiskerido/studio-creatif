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
- [x] Éditeur SVG (rectangle, ellipse, ligne, polygone, plume Bézier, texte)
- [x] Sélection : déplacement, redimensionnement, ancres / poignées
- [x] Calques, grille/snap, dupliquer, miroir, arrondi, booléens simples
- [x] Alignement + undo/redo
- [x] Export SVG + PDF vectoriel local
- [x] Vectorisation d’un bitmap (contours locaux)
- [x] Génération IA locale → vectorisation auto
- **Pas** : logo parfait généré d’une phrase au niveau Illustrator

### 5.2 Atelier vidéo courte
- [x] Timeline stills + aperçu lecture (Ken Burns / fondus preview)
- [x] Import handoffs `_handoffs/video` + images + bed audio
- [x] Looks (cinéma, punchy, doux, clean) + titres
- [x] Export MP4 premium local (ffmpeg : zoom/pan, xfade, titre, audio)
- [x] Image / texte → clip IA local **Wan2.2** via Comfy (A14B MoE prioritaire, TI2V 5B en repli)

### 5.3 Atelier 3D
- [x] Image isolée → mesh relief local (toujours dispo) + TripoSR optionnel
- [x] Orbit three.js + export OBJ
- [x] Consomme les handoffs `_handoffs/3d`
- [ ] Bake texture / glTF si TripoSR installé

### 5.4 Atelier animation
- Timeline courte sur calques / motion basique
- Après vecteur ou vidéo selon besoin

## Premium local (même app, plus tard)

- [x] Variantes (N seeds) dans l’atelier image
- [x] Upscale IA 2× (RealESRGAN via Comfy, fallback Lanczos)
- [x] Restauration / denoise local (bouton Nettoyer)
- Raccourcis pro / workspaces

## Branche diffusion GPU

- [x] PyTorch CUDA 12.8 dans `backend/.venv` (RTX 5060 Ti / Blackwell)
- [x] `diffusers` + `transformers` + `accelerate`
- [x] `.env` → `STUDIO_DIFFUSERS_MODEL=stabilityai/sd-turbo`
- [x] Premier téléchargement modèle + smoke génération réelle (`diffusers-cuda`)

Voir `backend/requirements-gpu.txt` et `.env.example`.
