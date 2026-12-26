#!/bin/sh
# Created by anvex2012
# Il Mac apre i file .command in una finestra nuova del terminale: così l’app avvia «vision» senza chiedere permessi.
VISION_WINDOW=1 exec "$HOME/.vision-ai/runtime/bin/vision" "$@"
