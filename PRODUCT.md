# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: Tauri 2 + React + TypeScript (shell bureau Windows) + FastAPI/Pillow local (moteur image). Chosen for Impeccable Operate UI in a native window and local GPU-ready backend without cloud.

## Users

Créateur solo sur un PC Windows avec GPU NVIDIA, qui veut produire et retoucher des images (puis plus tard vecteur, vidéo courte, 3D) sans compte ni cloud.

## Product Purpose

Studio Créatif est une app bureau locale qui regroupe génération et édition image (texte, image, voix en entrée), avec calques et exports propres. Les autres ateliers (vecteur, vidéo, 3D, animation) sont prévus ensuite, pas dans la même livraison.

## Positioning

Une coquille d’éditeur pro qui orchestre des moteurs open source locaux — pas un SaaS, pas une réécriture de Photoshop/Blender.

## Operating Context

Travail sur machine personnelle (RTX 16 Go / 32 Go RAM). Projets stockés sur disque. Pas de connexion requise pour créer.

## Capabilities and Constraints

- Atelier image v1 : txt2img, img2img, inpainting, calques, masque, texte, historique, export PNG/JPG/WebP.
- Voix : dictée locale (Web Speech) vers le prompt / commandes simples.
- Édition lourde : courbes, pinceau, sélections.
- Presets métiers : réseaux, produits, personnages, logos raster.
- Ponts export vers futurs ateliers vidéo / 3D.
- Moteur actuel : pipeline local Pillow (studio engine) ; branche Diffusers/CUDA documentée quand le PyTorch CUDA est installé.
- Hors scope immédiat : SaaS, Premiere/AE/Blender complets, logo vectoriel parfait d’une phrase.

## Brand Commitments

Nom : **Studio Créatif**. Interface en français. Mode Operate : boutons visibles, canevas dominant.

## Evidence on Hand

Aucune asset marque fournie. Démos synthétiques acceptables si marquées comme telles.

## Product Principles

1. Local d’abord — aucun envoi cloud pour créer.
2. Une pièce à la fois — image avant le reste.
3. Éditable — calques, historique, métadonnées de génération.
4. Honnête — ne pas promettre ce que 16 Go ne tiennent pas.
5. UI d’outil — familiarité d’éditeur, pas de landing marketing.

## Accessibility & Inclusion

Cibles cliquables larges, contrastes élevés sur panneaux sombres, labels texte (pas icônes seules) sur les actions primaires.
