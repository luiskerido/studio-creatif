# Studio Créatif

Studio créatif **100 % local** pour Windows : générer et retoucher des images (texte, image, voix), avec calques, presets métiers et ponts vers de futurs ateliers vidéo / 3D.

## Prérequis

- Node.js 20+
- Python 3.12+
- Rust (pour l’app Tauri)
- GPU NVIDIA recommandé (la carte actuelle peut faire tourner Diffusers plus tard)

## Installation

```bash
npm install
python -m venv backend\.venv
backend\.venv\Scripts\pip install -r backend\requirements.txt
```

## Lancer

**Terminal 1 — moteur local**

```bash
npm run engine
```

**Terminal 2 — interface**

```bash
npm run dev
```

Ouvre http://localhost:1420

**App bureau (optionnel)**

```bash
npm run tauri dev
```

## Utilisation rapide

1. Vérifier la barre d’état : moteur OK
2. Choisir un preset (Réseaux, Produit…)
3. Écrire un prompt ou cliquer **Voix**
4. **Générer** → calque créé
5. Masque + mode « Regénérer zone » pour l’inpainting
6. Courbes / pinceau dans le panneau droit
7. Export PNG/JPG/WebP ou **Prêt vidéo** / **Prêt 3D**

## Diffusion GPU (optionnel)

Le moteur par défaut est **procédural local** (toujours utilisable). Pour Diffusers :

1. Installer PyTorch **CUDA** dans `backend/.venv`
2. `pip install diffusers transformers accelerate`
3. Définir la variable `STUDIO_DIFFUSERS_MODEL`
4. Relancer `npm run engine`

## Projets

Sauvegardés dans `Documents/StudioCreatif/projects`.

## Licence

Code du projet : usage personnel local. Les moteurs open source ajoutés plus tard gardent leurs licences respectives.
