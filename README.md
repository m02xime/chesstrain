# Chesstrain — échiquier d'analyse local

Site local pour analyser des parties d'échecs avec Stockfish 19. Il fonctionne sans connexion, sauf pour
l'import de vos parties depuis lichess / chess.com.

## Lancer

Double-cliquer sur `start.bat`, ou :

```
node server.js
```

puis ouvrir http://localhost:8765/ (port modifiable : `set PORT=9000 && node server.js`).

Le petit serveur Node (sans dépendance) envoie les en-têtes COOP/COEP nécessaires aux versions
**multi-thread** de Stockfish.

### Avec IIS (sans Node)

Le fichier `web.config` fourni configure IIS : types MIME (`.wasm`, `.json`, `.pgn`, `.mjs`),
en-têtes COOP / COEP / CORP pour le multi-thread, page par défaut, et dossiers `node_modules` / `tools`
masqués.

1. Gestionnaire IIS → *Sites* → *Ajouter un site Web* (ou clic droit sur un site → *Ajouter une application*).
2. Chemin physique : `C:\Serveur\www\RandD\Chesstrain`.
3. Ouvrir l'adresse du site. Le multi-thread demande un contexte sécurisé : `http://localhost` ou HTTPS.
   Sur une autre adresse en HTTP simple, le site passe tout seul en version 1 thread.

Si le navigateur ne sait pas lancer les threads du moteur, le site bascule automatiquement sur une version plus
légère (complet → lite multi-thread → lite 1 thread) et l'indique une fois par session.

## Fonctions

### Analyse
- **Import PGN** (une ou plusieurs parties, variantes, commentaires, NAG, `[%clk]`) et **FEN** :
  coller, ouvrir un fichier, glisser-déposer un `.pgn` / `.fen`, ou Ctrl+V n'importe où.
- **Import en ligne** : pseudo lichess.org ou chess.com → vos 10 à 100 dernières parties
  (API publiques, sans compte). Le pseudo est retenu comme « mon pseudo » pour les statistiques.
- **Analyse en direct** : barre d'évaluation, 1 à 5 lignes du moteur, flèches bleues, clic sur un coup
  d'une ligne pour le jouer.
- **Menace (T)** : ce que jouerait l'adversaire si c'était encore à lui (coup nul). Flèches rouges et
  résumé en clair : « Menace de mat en 2 », « Menace Fxf7, qui gagnerait une tour »…
- **Démonstration** : « ▶ Démo » sur chaque ligne, « Démontrer la meilleure ligne », « Voir la punition »
  — la ligne se joue toute seule (pause, pas à pas, ajout comme variante).
- **Aperçu au survol** : mini-échiquier sur les coups de la liste, des lignes du moteur, du graphique,
  de la bibliothèque et des statistiques.
- Lecture automatique (Espace), navigation ← → ↑ ↓ / molette, variantes, commentaires, flèches à la main
  (clic droit + glisser).

### Revue de partie
- Chaque coup est classé : Brillant (!!), Très bon (!), Meilleur, Excellent, Bon, Théorique,
  Imprécision (?!), Erreur (?), Manqué, Gaffe (??). Icône sur l'échiquier, case colorée, flèche verte du
  meilleur coup, précision des joueurs, graphique d'évaluation cliquable.
- **Flèche rouge** : la réponse qui punit une imprécision, une erreur ou une gaffe.
- **Explication en clair** : « Perd la dame après Fxf7+ », « Permet le mat en 2 après Dh5 »,
  « Laisse le fou en f5 mal protégé », « Cxe5 gagnait une tour », « Sacrifie la dame pour forcer le mat en 3 »…
- **Revérification des moments critiques** : fautes, coups brillants / très bons et changements brusques
  d'évaluation sont réanalysés 4 demi-coups plus profond (désactivable dans ⚙).
- **Temps de réflexion** par coup (si le PGN contient `[%clk]`), avec total, moyenne et plus longue
  réflexion ; cliquer sur une barre pour aller au coup.
- **Ouvertures** : base lichess (≈ 3 900 ouvertures, code ECO, nom traduit en français, nom anglais en
  info-bulle), reconnaissance par position (transpositions comprises).

### Bibliothèque et statistiques
- **Bibliothèque (B)** : chaque partie importée est enregistrée dans le navigateur (IndexedDB) avec ses
  analyses. Recherche, filtres (analysées, non analysées, mes parties), ouverture, export PGN, suppression.
- **Analyse par lot** : cocher des parties → « Analyser la sélection » (profondeur au choix, interruptible ;
  la progression reste visible dans la barre du haut).
- **Statistiques** : victoires / nulles / défaites, précision moyenne (globale, avec les Blancs, avec les
  Noirs), coups par partie de chaque classe, erreurs par phase (ouverture, milieu, finale), évolution de la
  précision, vos plus grosses fautes (clic = ouvrir la partie à ce coup), tableau des ouvertures.

### Entraînement
- **Exercices tirés de vos erreurs** : chaque erreur, gaffe ou coup manqué d'une partie analysée devient un
  exercice (vos coups seulement si votre pseudo est renseigné). Répétition espacée en boîtes de Leitner :
  10 min, 1 j, 3 j, 7 j, 16 j, 35 j. Un autre coup que celui du moteur est accepté s'il est aussi bon
  (vérification par Stockfish). Indice, solution, démonstration de la suite.
- **Jouer contre Stockfish** depuis la position affichée, de ≈ 600 à pleine puissance (Elo limité
  1400 à 2800), évaluation masquée ou non ; les coups sont ajoutés comme variante.
- **Devine le coup** : rejouer une partie en devinant les coups d'un camp (ou des deux) ; 3 points pour le
  coup de la partie ou mieux, 2 s'il est aussi bon, 1 s'il est jouable. Suite, graphique et moteur masqués.

### Export
- PGN (classification en NAG, évaluations `[%eval]` au choix, `[%clk]` conservés), FEN.
- **Image PNG** de la position (flèches, icône de classification, légende).
- **GIF animé** de la partie jusqu'au coup courant, ou de la démonstration en cours.

## Comment les coups sont classés

Pour chaque position, Stockfish donne les 2 meilleurs coups. L'évaluation est convertie en
probabilité de gain (formule de lichess) et on mesure la perte causée par le coup joué :

| Perte de probabilité | Classe |
| --- | --- |
| coup du moteur | Meilleur |
| < 2 % | Excellent |
| < 5 % | Bon |
| < 10 % | Imprécision |
| < 20 % | Erreur |
| ≥ 20 % | Gaffe |

- **Brillant** : meilleur coup (ou presque) qui sacrifie du matériel (échange statique sur les cases
  attaquées), sans être déjà totalement gagnant autrement (sauf sacrifice menant au mat).
- **Très bon** : le meilleur coup alors que la 2e option était nettement moins bonne (≥ 20 %).
- **Manqué** : l'adversaire venait de faire une faute (ou un mat était disponible) et le coup joué
  ne l'exploite pas, sans pour autant aggraver la position.
- **Théorique** : position présente dans le livre d'ouvertures.
- **Forcé** : seul coup légal.

Précision par coup : `103,17 · e^(−0,0435 · perte%) − 3,17` ; précision de la partie : moyenne
arithmétique et harmonique combinées.

## Raccourcis

← → coup précédent / suivant · ↑ ↓ début / fin · Espace lecture · F retourner · E moteur · T menace ·
I importer · B bibliothèque · Échap quitter la démo / l'exercice.

## Structure

- `index.html`, `css/style.css` — interface
- `js/app.js` — contrôleur (échiquier, navigation, démo, revue, bibliothèque, entraînement, export)
- `js/tree.js` — arbre de variantes, lecture / écriture PGN, FEN
- `js/engine.js` — pilote UCI de Stockfish (Web Worker)
- `js/review.js` — classification, précision, revue, données pour les statistiques
- `js/explain.js` — explications en clair, position « coup nul » pour la menace
- `js/openings.js` + `data/openings.json` — livre d'ouvertures (régénérer avec `node tools/build-openings.mjs <dossier tsv>`)
- `js/library.js` — bibliothèque IndexedDB · `js/online.js` — import lichess / chess.com
- `js/stats.js` — statistiques · `js/training.js` — exercices et répétition espacée
- `js/timeuse.js` — temps par coup · `js/miniboard.js` — aperçus
- `js/exporter.js`, `js/gif.js` — image PNG, encodeur GIF
- `vendor/` — chess.js (BSD-2), chessground (GPL-3), Stockfish.js 19 (GPL-3) ; base d'ouvertures lichess (CC0)
