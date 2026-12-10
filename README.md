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

## Lancer (le plus simple)

Dans le dossier du projet :

```bash
npm start
```

Ça démarre le moteur + l’interface et ouvre **http://127.0.0.1:1420**

### À la main (2 terminaux)

```bash
npm run engine
npm run dev
```

Puis ouvre **http://127.0.0.1:1420** (pas seulement `localhost` si ça ne charge pas).

### App bureau (optionnel)

```bash
npm run engine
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

## Moteurs de génération

Ordre en mode `STUDIO_ENGINE=auto` :

1. **ComfyUI** (si Desktop ouvert, API `http://127.0.0.1:8188`) — workflow Flux3 Klein dans `backend/workflows/flux3_klein_txt2img.json`
2. **Diffusers CUDA** — `STUDIO_DIFFUSERS_MODEL` (ex. `stabilityai/sd-turbo`)
3. **Procédural** Pillow — toujours disponible

### ComfyUI (profil Studio)

Comfy Desktop = moteur local ; Studio = interface. Détail : [`comfy/README.md`](comfy/README.md).

1. Lancer **Comfy Desktop** (API `http://127.0.0.1:8188`)
2. Une fois : `npm run comfy:apply` (télémétrie off, FR, `--reserve-vram 2`, sync workflows)
3. Vérifier le pack : `npm run comfy:check`
4. Dans Studio, choisir le modèle (Flux3 / Qwen / Ideogram…) puis **Générer**

Modèles sous `%LOCALAPPDATA%\Comfy-Desktop\ComfyUI-Shared\models\` — préférer `int8_convrot` sur 16 Go.

### Diffusers (fallback)
1. `pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128`
2. `pip install -r backend/requirements-gpu.txt`
3. `.env` → `STUDIO_DIFFUSERS_MODEL=stabilityai/sd-turbo`

## Projets

Sauvegardés dans `Documents/StudioCreatif/projects`.

## Licence

Code du projet : usage personnel local. Les moteurs open source ajoutés plus tard gardent leurs licences respectives.
