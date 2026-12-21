# MazeWeb (online)

MazeWeb is a browser-based maze system for spatial navigation experiments. It is our in-house
web version of the MazeSuite workflow: it opens MazeSuite `.maz` files and writes logs in the
MazeWalker log format, so they open in MazeAnalyzer.

**Live site:** https://YOUR-GITHUB-USERNAME.github.io/mazeweb/

| Page | Link | What it does |
|---|---|---|
| Home | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/ | List of mazes, quick links |
| Walker | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html | Run a participant through a maze (1–20 trials), walking-person view, PDF report |
| Walker 3D | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?display=anaglyph | Same, rendered for red-cyan glasses (red lens on the left eye) |
| Analyzer | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/analyzer.html | Path length, time, maps and PDF reports from log files |
| Maker | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/maker.html | Build and edit mazes, 1,200+ 3D objects with search |

Replace `YOUR-GITHUB-USERNAME` and `mazeweb` in these links if you publish under a different account or
repository name (see "Publish on GitHub Pages" below). This site was built on 2026-12-21 12:36.

## Direct links to each maze

Send a participant straight to a maze with `walker.html?maze=<file>` (add
`&display=anaglyph` for red-cyan 3D):

| Maze file | Link |
|---|---|
| `A MAZing Mallv2.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=A%20MAZing%20Mallv2.maz |
| `depth perception task/Maze_depth.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=depth%20perception%20task/Maze_depth.maz |
| `depth perception task/Maze_depth_OLD.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=depth%20perception%20task/Maze_depth_OLD.maz |
| `LongRoad.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=LongRoad.maz |
| `LongRoad_w_trees.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=LongRoad_w_trees.maz |
| `LongRoads/LongRoad.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=LongRoads/LongRoad.maz |
| `LongRoads/LongRoad_w_trees.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=LongRoads/LongRoad_w_trees.maz |
| `Maze1.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=Maze1.maz |
| `MazeTask/Sample1Simple.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=MazeTask/Sample1Simple.maz |
| `MazeTask/Sample1Simple_1.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=MazeTask/Sample1Simple_1.maz |
| `TMaze_w_trees_goal_left.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=TMaze_w_trees_goal_left.maz |
| `TMaze_w_trees_goal_right.maz` | https://YOUR-GITHUB-USERNAME.github.io/mazeweb/walker.html?maze=TMaze_w_trees_goal_right.maz |

## How the online version differs from the lab version

The lab version runs a small Python server (`serve.py`) that saves logs straight into
`MazeSuite_results`. GitHub Pages can only host files, so online:

* **Everything runs in the participant's browser. Nothing is uploaded or stored on GitHub.**
* Logs (`<ID>_<session>.txt`, one per trial) and the PDF report are **downloaded** to the
  computer running the task, normally its Downloads folder. Allow "multiple downloads" when
  the browser asks, then collect the files and copy them into `MazeSuite_results` on the lab PC.
* Session numbers continue per participant ID in that browser (P01_1, P01_2, ...).
* "Open in Analyzer" after a run works in the same tab. Otherwise open the Analyzer and choose
  or drop the `.txt` log files.
* Mazes saved in the Maker are downloaded as `.maz` files (they also open in the desktop
  MazeWalker / MazeMaker). To add a maze to the site, put it in the lab MazeSuite folder and
  rebuild (below), or copy it into `data/` and add its path to `mazes` in `site.json`.
* Use coded participant IDs (e.g. P01), never names: file names show the ID.

## Publish on GitHub Pages (step by step)

1. Create a repository on https://github.com/new, for example named `mazeweb`.
   It must be **Public** for GitHub Pages on a free account (private repositories need a paid
   plan for Pages).
2. Upload the contents of this folder (not the folder itself), either
   * **Git** (recommended, the site is a few hundred MB):
     ```
     cd <this folder>
     git init
     git add .
     git commit -m "MazeWeb online"
     git branch -M main
     git remote add origin https://github.com/YOUR-GITHUB-USERNAME/mazeweb.git
     git push -u origin main
     ```
   * or **GitHub Desktop**: File > Add local repository > choose this folder > Publish.
     (The web "Upload files" page takes at most 100 files at a time, too few for this site.)
3. On GitHub open the repository > **Settings** > **Pages**. Under "Build and deployment" set
   **Source: Deploy from a branch**, **Branch: main**, folder **/ (root)**, then **Save**.
4. Wait 1–3 minutes. The page shows "Your site is live at
   **https://YOUR-GITHUB-USERNAME.github.io/mazeweb/**". GitHub Pages always uses HTTPS.
5. Open the link, choose a maze in Walker and do a practice run.

Updating: rebuild into the same folder, then `git add . && git commit -m "update" && git push`.
The site refreshes about a minute later (press Ctrl+F5 if the browser shows the old one).

## Using it

* Works in current Chrome, Edge and Firefox on a desktop or laptop (WebGL needed).
* Keyboard: arrow keys / WASD to move and turn. Mouse: hold the left button to walk forward,
  move the mouse to turn. Gamepads also work. Esc ends the trial (experimenter).
* Walker options: number of trials, view (walking person / first-person / top-down), show the
  goal area in green, PDF report, full screen, red-cyan 3D strength.
* The first load of a maze downloads its textures and models; large models can take a while
  on slow connections.

## Rebuilding this folder (lab PC)

This folder is generated from the lab copy (`MazeSuite\MazeWeb`):

```
cd MazeSuite\MazeWeb
python tools\build_site.py --out "<this folder>" --user YOUR-GITHUB-USERNAME --repo mazeweb
```

Options: `--max-mb 45` (skip larger asset files; GitHub refuses files over 100 MB),
`--exclude "<folder name>"` (leave a folder's mazes out). The build copies only `.maz` files and
asset files (images, `.obj`/`.mtl`, sounds), never logs, and `.gitignore` blocks `.txt`, `.pdf`
and `.csv` files as a second safeguard.

## Folder layout

```
index.html walker.html analyzer.html maker.html   the pages
js/ css/ vendor/                                  code (vendor/ = three.js, MIT licence)
thumbs/models/                                    object pictures for the Maker
site.json                                         maze list and asset index (generated)
data/                                             mazes and their textures, models, sounds
data/Library/Objs/Web/                            added 3D objects (Kenney, CC0) with licences
```

## Third-party content and licences

* three.js (`vendor/`): MIT licence.
* `data/Library/Objs/Web/`: 3D models by Kenney (www.kenney.nl), CC0 1.0 public domain;
  licence files are next to the models.
* Other textures and models in `data/` come from the MazeSuite library and the lab's own
  collection. Check that you may redistribute them before making the repository public.
* No licence is set for the MazeWeb code itself; add a `LICENSE` file if you want others
  to reuse it.
