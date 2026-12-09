# Design system — Studio Créatif

<!-- impeccable:design-schema 1 -->

## World

Darkroom / lab photo : charbon chaud, papier de tirage, ambre signal. Mode Operate — l’outil disparaît dans la tâche.

## Color

Strategy: Restrained.

| Token | Value | Role |
|---|---|---|
| `--bg-app` | `#101218` | Fond application |
| `--bg-panel` | `#181b24` | Barres / panneaux |
| `--bg-panel-2` | `#1f2430` | Panneau secondaire |
| `--bg-canvas` | `#0b0c10` | Zone canevas |
| `--paper` | `#e7e1d4` | Surface “papier” / preview claire |
| `--ink` | `#f2eee6` | Texte principal |
| `--ink-muted` | `#9aa1b2` | Texte secondaire |
| `--line` | `#2c3342` | Séparateurs |
| `--accent` | `#e2a336` | Action primaire |
| `--accent-ink` | `#1a1204` | Texte sur accent |
| `--danger` | `#d4564e` | Erreur / destructif |
| `--ok` | `#5faf7a` | Succès / prêt |

## Typography

Family: `Public Sans` (UI) + `IBM Plex Mono` (métadonnées techniques — tailles, seeds).
Scale: 12 / 13 / 14 / 16 / 20 / 28. Ratio ~1.15. Pas de display serif.

## Layout

- Top bar projet + atelier
- Rail outils gauche (gros boutons labelés)
- Canevas centre
- Panneau droit : génération / calques / réglages / export
- Status bar bas (GPU, moteur, sélection)

## Components

Boutons rectangulaires (radius 6), primaire ambre plein, secondaire contour. Inputs sombres. Pas de pills full-rounded. Pas de glow néon.

## Motion

150–220 ms, feedback d’état uniquement (hover, panel open, generation pulse).
