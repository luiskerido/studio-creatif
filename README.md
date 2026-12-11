# Studio Créatif

Studio créatif **100 % local** pour Windows : image, vecteur, vidéo courte et 3D léger — sans compte ni cloud.

## Prérequis

- Node.js 20+
- Python 3.12+
- Rust (pour l’app Tauri)
- GPU NVIDIA recommandé (RTX 16 Go cible)
- `ffmpeg` sur le PATH (export vidéo)

## Installation

```bash
npm install
python -m venv backend\.venv
backend\.venv\Scripts\pip install -r backend\requirements.txt
copy .env.example .env
```

## Lancer (le plus simple)

```bash
npm start
```

Ouvre **http://127.0.0.1:1420**

### À la main

```bash
npm run engine
npm run dev
```

### App bureau

```bash
npm run engine
npm run tauri dev
```

## Ateliers

| Atelier | Contenu |
|--------|---------|
| **Image** | txt2img / img2img / inpaint, calques, courbes, upscale, handoffs |
| **Vecteur** | SVG pro, IA → vectorisation locale, export SVG/PDF |
| **Vidéo** | Timeline stills + **Wan2.1** (texte/image → clip), export MP4 ffmpeg |
| **3D** | Image → mesh relief (toujours) / TripoSR (optionnel), orbit, export OBJ |
| **Animation** | Placeholder (roadmap) |

## Moteurs de génération

Ordre en mode `STUDIO_ENGINE=auto` :

1. **ComfyUI** (Desktop, `http://127.0.0.1:8188`) — Flux3, Qwen, Ideogram, Wan…
2. **Diffusers CUDA** — `STUDIO_DIFFUSERS_MODEL` (ex. `stabilityai/sd-turbo`)
3. **Procédural** Pillow — toujours disponible

### ComfyUI (profil Studio)

Détail : [`comfy/README.md`](comfy/README.md).

1. Lancer **Comfy Desktop**
2. `npm run comfy:apply` puis `npm run comfy:check`
3. Dans Studio, choisir le modèle puis **Générer**

Modèles : `%LOCALAPPDATA%\Comfy-Desktop\ComfyUI-Shared\models\`

### Wan2.1 (vidéo IA)

Pack HF : [Comfy-Org/Wan_2.1_ComfyUI_repackaged](https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged)

- T2V : `wan2.1_t2v_1.3B_fp16.safetensors` (~8 Go VRAM)
- I2V : `wan2.1_i2v_480p_14B_*` (fp8 recommandé sur 16 Go)
- Commun : `umt5_xxl_fp8_e4m3fn_scaled`, `wan_2.1_vae`, `clip_vision_h` (I2V)

Atelier **Vidéo** → onglet **Wan AI**.

### Diffusers (fallback)

1. `pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128`
2. `pip install -r backend/requirements-gpu.txt`
3. `.env` → `STUDIO_DIFFUSERS_MODEL=stabilityai/sd-turbo`

## Sécurité locale

- API bind `127.0.0.1` uniquement
- CORS limité à Vite / Tauri (pas `*`)
- Docs OpenAPI off par défaut (`STUDIO_DOCS=1` pour activer)
- Un job lourd à la fois (génération / Wan / mesh / rendu)

## Projets

`Documents/StudioCreatif/projects` (+ `_handoffs/video` et `_handoffs/3d`).

## Licence

Code du projet : usage personnel local. Les moteurs open source gardent leurs licences.
