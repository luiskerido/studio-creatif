# Profil Comfy — Studio Créatif

Comfy Desktop reste le **moteur** ; Studio est la **coquille**. Pas de cloud obligatoire.

## Rôle

| Rôle | Outil |
|------|--------|
| Générer / éditer | Studio Créatif (UI française) |
| Diffuser (Flux3, Qwen, Ideogram…) | Comfy Desktop API `:8188` |
| Fallback | Diffusers CUDA / procédural |

## Pack modèles (16 Go VRAM)

Préférer les poids **`int8_convrot`**. Dossier :

`%LOCALAPPDATA%\Comfy-Desktop\ComfyUI-Shared\models\`

| Moteur Studio | Fichiers clés |
|---------------|---------------|
| Flux3 Klein | `diffusion_models/flux3-image-klein-int8-convrot.safetensors` + `text_encoders/qwen3vl_4b_int8_convrot.safetensors` + `vae/flux2-vae.safetensors` |
| Qwen Image 2.1 | `qwen_image_2.1_int8_convrot` + `qwen3vl_8b` + `qwen_image_2.1_vae` — [HF](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) |
| Ideogram 4.6 | `ideogram_4.6_int8_convrot` + `qwen3vl_8b` + `flux2-vae` — [HF](https://huggingface.co/ideogram-ai/Ideogram-4.6-dev-Comfy) |

Modes Comfy : **txt2img / img2img / inpaint** (Flux3, Qwen, Ideogram).

Upscale : `upscale_models/RealESRGAN_x2plus.pth` → bouton **IA 2×** dans Studio (Lanczos si Comfy fermé).

Détail machine-readable : [`studio-pack.json`](./studio-pack.json).

## Commandes

```bash
npm run comfy:check   # rapport API + fichiers
npm run comfy:apply   # télémétrie off, FR, --reserve-vram 2, sync workflows
```

Après `comfy:apply`, **relancer Comfy Desktop**.

## Workflows API

Studio envoie les graphes de `backend/workflows/`.  
`comfy:apply` les copie aussi dans Comfy → `user/default/workflows/StudioCreatif/`.

## À ne pas faire

- Brancher Ideogram **cloud** (nœuds API) comme défaut Studio
- Imposer une clé SaaS pour créer
- Charger du `bf16` lourd si `int8_convrot` suffit sur 16 Go
