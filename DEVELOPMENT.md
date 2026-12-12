# Development guide

This guide takes you from a brand-new laptop to a change running on the live site. It is written for a student who has taken an intro programming course but may never have used Git, a terminal, Docker or a web framework. If you have, skim the parts you know.

The [README](README.md) explains what the system is and how its parts fit together. This guide is the step-by-step:

**install the tools → get the code → set up VS Code → run the app → make a change → test it → open a pull request → release**

Do the sections in order the first time. After that, [section 5.7](#57-every-day-after-the-first-time) is all you need each day.

- [Words you will see](#words-you-will-see)
- [1. Install the tools](#1-install-the-tools)
- [2. Accounts and keys](#2-accounts-and-keys)
- [3. Get the code](#3-get-the-code)
- [4. Set up VS Code](#4-set-up-vs-code)
- [5. Configure and run the app](#5-configure-and-run-the-app)
- [6. Make a change](#6-make-a-change)
- [7. Test it](#7-test-it)
- [8. Open a pull request and merge](#8-open-a-pull-request-and-merge)
- [9. How a merge is released](#9-how-a-merge-is-released)
- [10. When the OCR model stops working](#10-when-the-ocr-model-stops-working)
- [11. Rules that protect the archive](#11-rules-that-protect-the-archive)
- [12. Troubleshooting](#12-troubleshooting)
- [13. Your first change: a walkthrough](#13-your-first-change-a-walkthrough)
- [14. Where to get help](#14-where-to-get-help)

---

## Words you will see

| Word | What it means here |
|---|---|
| **Terminal** | A window where you type commands instead of clicking. On a Mac it is the *Terminal* app; on Windows, *PowerShell*. VS Code has one built in ([4.3](#43-the-built-in-terminal)). |
| **Repository (repo)** | The project folder plus its full history, kept by Git. Ours lives on GitHub. |
| **Clone** | Download a copy of the repository to your laptop. |
| **Commit** | A saved snapshot of your changes, with a one-line message saying what you did. |
| **Branch** | Your own line of commits, separate from everyone else's, so you can work without breaking `main`. |
| **`main`** | The shared branch. Whatever is on `main` is what runs on the live site. |
| **Push / pull** | Push sends your commits to GitHub; pull brings teammates' commits to your laptop. |
| **Pull request (PR)** | A request on GitHub to merge your branch into `main`. Teammates review it there. |
| **Merge** | Combine a branch's commits into another branch. |
| **CI** | "Continuous integration": GitHub runs all the tests automatically on every pull request. |
| **Backend** | The Python server (FastAPI). It talks to the database and answers requests at `/api/...`. |
| **Frontend** | The website people see (React). It runs in the browser and calls the backend. |
| **Worker** | A separate Python program that reads handwriting from scans (OCR) in the background. |
| **Database** | Where documents, transcripts, OCR jobs and places are stored. We use PostgreSQL; Clerk manages user sign-in. |
| **Docker / container** | Docker runs programs (like our database) in a sealed box called a container, so you don't have to install them yourself. |
| **Virtual environment (venv)** | A private folder of Python packages for one project, so projects don't interfere with each other. |
| **Dependency / package** | Someone else's code our project uses. `pip` installs Python packages; `npm` installs JavaScript packages. |
| **`.env` file** | A file of settings and secret keys for your laptop only. Git never saves it. |
| **Migration** | A small script that changes the database's structure (adds a table or column). We use Alembic for these. |
| **localhost and port** | `localhost` means "this computer". A port is a numbered door: the backend uses 5001, the website 5173, the database 5433. |

---

## 1. Install the tools

Install these once. After each one, open a **new** terminal window and run the "check" command. If it prints a version number, it worked.

**How to open a terminal:** on a Mac, press Cmd+Space, type `Terminal`, press Enter. On Windows, press the Windows key, type `PowerShell`, press Enter. (Once VS Code is set up you can use its built-in terminal instead.)

| Tool | What it's for | Install | Check |
|---|---|---|---|
| **Git** | Tracks changes and talks to GitHub | **Mac:** run `xcode-select --install` in Terminal and accept. **Windows:** download *Git for Windows* from [git-scm.com](https://git-scm.com/downloads) and keep the default options. | `git --version` |
| **Python** 3.11 or newer | Runs the backend and the worker | Download from [python.org](https://www.python.org/downloads/). **Windows:** on the first installer screen, tick **"Add python.exe to PATH"**. | Mac: `python3 --version`<br>Windows: `py --version` |
| **Node.js** (LTS version) | Runs the frontend's tools | Download the **LTS** version from [nodejs.org](https://nodejs.org/). We need 20.19 or newer, or 22.12 or newer; CI uses 22. | `node --version` |
| **Docker Desktop** | Runs the database | Download from [docker.com](https://www.docker.com/products/docker-desktop/). Open it once and wait until it says the engine is running. On Windows, let it set up WSL 2 if it asks. | `docker compose version` |
| **VS Code** | The code editor we recommend | Download from [code.visualstudio.com](https://code.visualstudio.com/). Set it up in [section 4](#4-set-up-vs-code). | |

**Windows note:** throughout this guide, where Mac and Windows commands differ, the Windows one is in a comment after `#`. In particular, write `py` where the guide says `python3`.

### Tell Git who you are

Git stamps your name and email on every commit. Run these once, with your own details (use the email on your GitHub account):

```bash
git config --global user.name "Your Name"
git config --global user.email "you@example.edu"
```

---

## 2. Accounts and keys

| What | Why you need it | How to get it |
|---|---|---|
| A **GitHub account** with access to `AnwarReg/digital-archive-cs440-` | The repository is private, so only invited people can see it | Make an account at [github.com](https://github.com), then ask the repository owner to add you as a collaborator. Accept the invitation email. |
| **Clerk development keys** | Clerk handles sign-in. You need its test keys to sign in on your laptop | Ask a teammate for the team's development `CLERK_ISSUER` and the `pk_test_...` key, or make your own Clerk app ([deployment guide, step 1](deployment/README.md#1-configure-clerk-and-test-locally)) |
| **Your email on the approved list** | Only approved editors can use the editor area | You add it yourself to `backend/.env` in [section 5.1](#51-make-your-env-files) |
| An **OpenRouter key** (optional) | Only needed to run real OCR on your laptop | Ask whoever manages the team's OpenRouter account. **Every OCR run costs real money.** |

---

## 3. Get the code

"Cloning" downloads the repository. The easiest way is from VS Code, because it signs you in to GitHub through your browser:

1. Open VS Code. On the Welcome screen choose **Clone Git Repository**. (If you don't see it: press Cmd+Shift+P on Mac or Ctrl+Shift+P on Windows, type `Git: Clone`, press Enter.)
2. Choose **Clone from GitHub**. Your browser opens and asks you to sign in to GitHub and allow VS Code. Do that.
3. Back in VS Code, type `digital-archive-cs440-` and pick `AnwarReg/digital-archive-cs440-`.
4. Choose where to put it, for example a `Projects` folder in your home folder. **Avoid** OneDrive, iCloud Drive or Dropbox folders: syncing thousands of small files slows everything down and can corrupt Git.
5. When it asks, choose **Open**.

**Or, from a terminal:**

```bash
git clone https://github.com/AnwarReg/digital-archive-cs440-.git digital-archive
cd digital-archive
```

Git will ask you to sign in. On Windows a browser window opens. On a Mac, Git asks for a username and password: the password must be a **personal access token**, not your GitHub password. Make one on GitHub under **Settings → Developer settings → Personal access tokens → Tokens (classic)**, with the `repo` box ticked. Treat it like a password.

### What's inside

```
backend/      the API server (Python, FastAPI)        → http://localhost:5001
frontend/     the website (JavaScript, React + Vite)  → http://localhost:5173
                 the editor area is at /admin/
worker/       the OCR worker (Python): Kraken finds the lines, Gemini reads them
deployment/   files for the live server, and how releases work
docs/         design notes for individual features
.github/      the automatic test (CI) and release workflows
```

There is no `data/` folder yet. If you ever need real archive files on your laptop, create `data/` at the top of the repository and keep them there: Git ignores that folder completely, so they can never reach GitHub ([section 11](#11-rules-that-protect-the-archive)).

---

## 4. Set up VS Code

You can use another editor, but everything in this guide is shown in VS Code.

### 4.1 Open the project

**File → Open Folder…** and choose the repository folder (the one that contains `backend`, `frontend` and `worker`). Open the **whole** folder, not a single file. If VS Code asks "Do you trust the authors of the files in this folder?", choose **Yes, I trust the authors**: otherwise extensions are turned off.

The left edge of the window has a column of icons. The ones you will use:

| Icon | Panel | Mac | Windows |
|---|---|---|---|
| Two pages | **Explorer**: the files and folders | Cmd+Shift+E | Ctrl+Shift+E |
| Magnifying glass | **Search** across every file | Cmd+Shift+F | Ctrl+Shift+F |
| Branching lines | **Source Control**: Git, see [4.5](#45-git-inside-vs-code) | Ctrl+Shift+G | Ctrl+Shift+G |
| Play button with a bug | **Run and Debug**, see [4.7](#47-debugging-the-backend) | Cmd+Shift+D | Ctrl+Shift+D |
| Four squares | **Extensions** | Cmd+Shift+X | Ctrl+Shift+X |
| Flask | **Testing**, see [4.6](#46-running-tests-from-vs-code) (appears after the Python extension is installed) | | |

Two shortcuts worth learning now:

- **Command Palette** (Cmd+Shift+P / Ctrl+Shift+P): type the name of any command. When this guide says "run *Python: Select Interpreter*", this is where you type it.
- **Quick Open** (Cmd+P / Ctrl+P): type part of a file name to open it.

### 4.2 Install the extensions

Open the **Extensions** panel, search for each name below, and press **Install**:

| Extension | Publisher | What it does for this project |
|---|---|---|
| **Python** | Microsoft | Runs and tests Python code. It also installs **Pylance** (error highlighting and "go to definition") and **Python Debugger**. |
| **Oxc** (id `oxc.oxc-vscode`) | oxc | Underlines JavaScript problems as you type, the same ones `npm run lint` reports. |
| **Docker** | Microsoft | Shows whether the database container is running. |
| **GitHub Pull Requests** (optional) | GitHub | Open, review and comment on pull requests without leaving VS Code. |
| **GitLens** (optional) | GitKraken | Shows who last changed each line, and in which commit. |

**Don't turn on "Format on Save"** with a formatter such as Prettier or Black. The project doesn't use one, so it would reformat whole files and bury your real change in hundreds of changed lines.

### 4.3 The built-in terminal

Open it with **Terminal → New Terminal**, or Ctrl+` (the backtick key, left of 1). It opens already inside the project folder.

You will want **two** terminals side by side, one for the backend and one for the frontend: press the split icon (a square with a line) at the top right of the terminal panel. The `+` button opens another one; the trash can closes one.

To stop a program running in a terminal (like the backend server), click in that terminal and press **Ctrl+C** (on Mac too, not Cmd).

### 4.4 Choose the Python interpreter

VS Code has to know which Python to use, so it can find the project's packages. Do this **after** you create the backend's virtual environment in [section 5.3](#53-start-the-backend):

1. Open any Python file, for example `backend/app/main.py`.
2. Run **Python: Select Interpreter** from the Command Palette.
3. Choose the one whose path contains `backend/.venv`. If it isn't listed, choose **Enter interpreter path…** and pick `backend/.venv/bin/python` (Windows: `backend\.venv\Scripts\python.exe`).

The chosen Python shows at the bottom-right of the window. New terminals now activate it for you: the prompt starts with `(.venv)`. When you work on the worker, switch to `worker/.venv` the same way.

**If `from app...` is underlined in red** but the code runs fine, Pylance is looking for `app` in the wrong folder. Create `.vscode/settings.json` (see the next sections; it is personal and Git ignores it) and add `"python.analysis.extraPaths": ["backend"]`. Change it to `"worker"` while you work on the worker.

### 4.5 Git inside VS Code

Everything in this guide's Git commands can also be done by clicking. Use whichever you prefer, but read the commands once so you know what the buttons do.

- **Which branch am I on?** Bottom-left corner of the window. Click it to switch branches or to **Create new branch…**.
- **What did I change?** Open **Source Control**. Each changed file is listed; click one to see the old version on the left and yours on the right. `U` means a new (untracked) file, `M` modified, `D` deleted.
- **Commit:** hover over a file and press **+** to *stage* it (choose it for the next commit). Type a message in the box at the top and press **Commit**. Only staged files are committed. If you stage nothing, VS Code offers to commit *everything*: say no and check the list first, so a `.env` file or a scan never slips in.
- **Undo a change** to a file before committing: hover over it and press the curved arrow (**Discard Changes**). This cannot be undone.
- **Push and pull:** after a commit the button changes to **Publish Branch** (first push of a new branch) or **Sync Changes** (push and pull together).
- **Merge conflicts:** conflicted files appear under **Merge Changes**. Open one: above each conflict are the links **Accept Current Change** (yours), **Accept Incoming Change** (theirs) and **Accept Both Changes**. Pick one, or edit the text by hand, until no `<<<<<<<` markers remain. Then stage the file with **+** and commit. The **Resolve in Merge Editor** button gives a three-panel view if the conflict is large.

### 4.6 Running tests from VS Code

You can always run tests in the terminal ([section 7](#7-test-it)). To get the **Testing** panel's green ticks and red crosses instead, create a file `.vscode/settings.json` at the top of the repository with:

```json
{
  "python.testing.pytestEnabled": true,
  "python.testing.cwd": "${workspaceFolder}/backend",
  "python.testing.pytestArgs": ["tests"]
}
```

`cwd` matters: the backend reads `backend/.env` from the folder it runs in. Open the **Testing** panel and press the play button to run all backend tests, or the play button next to one test to run just that one. The database must be running ([5.2](#52-start-the-database)). For the worker's tests, change `backend` to `worker` and pick the worker's interpreter.

The frontend's tests are plain Node tests: run them with `npm test` in the terminal.

### 4.7 Debugging the backend

A debugger lets you pause the backend on a line and look at every variable. Create `.vscode/launch.json` with:

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Backend (FastAPI)",
      "type": "debugpy",
      "request": "launch",
      "module": "uvicorn",
      "args": ["app.main:app", "--reload", "--port", "5001"],
      "cwd": "${workspaceFolder}/backend",
      "python": "${workspaceFolder}/backend/.venv/bin/python"
    }
  ]
}
```

On Windows change the last path to `${workspaceFolder}/backend/.venv/Scripts/python.exe`.

Then:

1. Stop the backend if it's already running in a terminal (Ctrl+C there), because only one program can use port 5001.
2. Click in the margin left of a line number in, say, a router file. A red dot appears: that's a **breakpoint**.
3. Open **Run and Debug**, choose **Backend (FastAPI)** and press the green play button (or F5).
4. Use the website so it calls that code. VS Code stops on your line and shows the variables on the left.
5. **F10** runs the next line, **F11** steps into a function, **F5** continues, **Shift+F5** stops.

The frontend is easier to debug in the browser: right-click the page → **Inspect** → **Console** for errors, **Network** to see each `/api/...` request and its answer.

### 4.8 Other editors

**PyCharm or WebStorm:** open the repository folder. Set the Python interpreter to `backend/.venv`, and right-click `backend/` → **Mark Directory as → Sources Root** so `from app import ...` works. `.idea/` is git-ignored.

---

## 5. Configure and run the app

The app is four programs. You will usually run three:

| Program | Where it runs | Needed for |
|---|---|---|
| Database (PostgreSQL) | in Docker | everything |
| Backend | terminal 1 | everything |
| Frontend | terminal 2 | anything you look at in the browser |
| OCR worker | in Docker | only OCR work ([5.6](#56-the-ocr-worker-only-for-ocr-work)) |

All commands below start from the **top of the repository** unless they say `cd` somewhere first.

### 5.1 Make your `.env` files

Each part reads its settings from a `.env` file. They hold keys, so Git ignores them, and each person makes their own from the example files:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

(`cp` means copy. It works in PowerShell too.)

Open each new file in VS Code and edit it:

- **`backend/.env`**
  - `CLERK_ISSUER`: the team's Clerk development URL (from [section 2](#2-accounts-and-keys)).
  - `ARCHIVE_ALLOWED_EMAILS`: make sure **the email you will sign in with** is in this comma-separated list.
  - Leave `DATABASE_URL` as it is. On Windows, change `STORAGE_PATH` to a folder on your own drive, such as `C:/digital-archive-media`.
- **`frontend/.env`**
  - `VITE_CLERK_PUBLISHABLE_KEY`: the `pk_test_...` key. This one is public by design. **Never put a secret in any `VITE_` setting**: Vite copies those into the website, where anyone can read them.

### 5.2 Start the database

Make sure Docker Desktop is open and running, then:

```bash
docker compose up -d --wait
```

This downloads PostgreSQL 17 (the first time only) and starts it in the background (`-d`). `--wait` waits until it's ready. It listens on **port 5433**, not the usual 5432, so it can't clash with another Postgres on your laptop. It only ever holds test data you create yourself.

### 5.3 Start the backend

In your first terminal:

```bash
cd backend
python3 -m venv .venv                         # Windows: py -m venv .venv
source .venv/bin/activate                     # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
pip install -r ../worker/requirements-dev.txt
alembic upgrade head
uvicorn app.main:app --reload --port 5001
```

What each line does:

1. `cd backend`: go into the backend folder.
2. `python3 -m venv .venv`: create a virtual environment, a private folder of packages for this project. You do this once.
3. `source .venv/bin/activate`: switch this terminal to that environment. The prompt now starts with `(.venv)`. You do this in every new terminal, unless VS Code does it for you ([4.4](#44-choose-the-python-interpreter)).
4. `pip install -r requirements.txt`: install the backend's packages into the environment.
5. `pip install -r ../worker/requirements-dev.txt`: one backend test runs the worker too, so it needs the worker's packages as well.
6. `alembic upgrade head`: run every migration, which creates the tables in your empty database.
7. `uvicorn ... --reload --port 5001`: start the server. `--reload` restarts it every time you save a Python file. Leave this terminal running.

Check it works: open http://localhost:5001/api/health in your browser (it should say ok), and http://localhost:5001/docs, an interactive page listing every API endpoint. We use port 5001 because macOS uses 5000 for AirPlay.

Now do [4.4](#44-choose-the-python-interpreter) to point VS Code at this environment.

### 5.4 Start the frontend

In your second terminal:

```bash
cd frontend
npm ci
npm run dev
```

`npm ci` installs exactly the package versions listed in `package-lock.json` into `node_modules/`. `npm run dev` starts the website and keeps running.

Open http://localhost:5173 for the public archive and http://localhost:5173/admin/ for the editor area. The website sends every `/api/...` request on to the backend at port 5001, so there is nothing else to connect. Saving a `.jsx` or `.css` file updates the page straight away.

### 5.5 Sign in

Go to http://localhost:5173/admin/ and sign in with the email you put in `ARCHIVE_ALLOWED_EMAILS`. If it says you are not approved, the email is missing from that list or spelled differently: fix `backend/.env`, then restart the backend (Ctrl+C in its terminal, then the `uvicorn` line again).

### 5.6 The OCR worker (only for OCR work)

Without the worker, new uploads stay at OCR "pending". That is fine for almost everything else.

```bash
cp worker/.env.example worker/.env     # then set OPENROUTER_KEY in it; never commit it
docker compose --profile ocr up -d --build --wait
docker compose logs -f worker          # watch it pick up jobs; Ctrl+C stops watching
```

**If you changed `STORAGE_PATH`** in `backend/.env` (for example on Windows), the worker must use the same folder, or it can't find the uploaded pages. Tell Docker which folder before the `up` command: on Mac, put `LOCAL_MEDIA_PATH=/your/folder` in front of it on the same line; in PowerShell, first run `$env:LOCAL_MEDIA_PATH="C:/digital-archive-media"` (your folder) in the same terminal.

The first build takes several minutes, because it installs PyTorch for Kraken. Each OCR run sends page images to OpenRouter and **costs money**, so test with a few invented pages only. [worker/README.md](worker/README.md) explains how the pipeline works and its settings.

### 5.7 Every day after the first time

Get what teammates merged, then start everything:

```bash
git switch main
git pull
docker compose up -d --wait
```

Terminal 1:

```bash
cd backend
source .venv/bin/activate              # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt        # in case a teammate added a package
alembic upgrade head                   # in case a teammate added a migration
uvicorn app.main:app --reload --port 5001
```

Terminal 2:

```bash
cd frontend
npm ci                                 # in case a teammate added a package
npm run dev
```

When you're done: Ctrl+C in both terminals, then `docker compose down` to stop the database. Your data is kept for next time. (`docker compose down -v` would delete it.)

---

## 6. Make a change

### 6.1 Start a branch from the latest `main`

Never commit to `main` directly. Every change goes on its own branch and reaches `main` through a pull request.

```bash
git switch main
git pull
git switch -c feat/short-description
```

`git switch -c` creates the branch and moves you onto it. In VS Code: click the branch name at the bottom-left → **Create new branch…**, after pulling `main`.

Name the branch after the kind of change, using lowercase words and dashes:

| Prefix | For | Example |
|---|---|---|
| `feat/` | a new feature or visible improvement | `feat/viewer-autohide-controls` |
| `fix/` | a bug fix | `fix/restore-edit-archives-layout` |
| `docs/` | documentation only | `docs/development-guide` |

**One branch, one change.** Two unrelated fixes are two branches and two pull requests: each is easier to review, test and, if needed, undo.

### 6.2 Find where the code goes

**Backend.** A request passes through three layers, and each layer has one job ([README: request flow](README.md#request-flow-backend)):

```
app/routers/   HTTP only: read the request, call one service function, return the answer
app/services/  the real logic: rules, database queries, errors such as DocumentNotFound
app/models/    the database tables (SQLAlchemy), no logic
app/schemas/   the shape of the JSON the API accepts and returns (Pydantic)
```

A new endpoint usually means a schema, a service function, a route, and tests. Two rules: services never import FastAPI, and routers never query the database.

**Database changes** need a migration. Follow [README: changing the database schema](README.md#changing-the-database-schema). In short: edit the model, run `alembic revision --autogenerate -m "Add a column for ..."`, **open and read the file it generates** (it can get things wrong), run `alembic upgrade head`, and commit the model and the migration together. Never edit a migration that is already on `main`.

**Frontend.** Everything is in `frontend/src/`: `PublicSite.jsx` and `App.jsx` are the public site, `AdminApp.jsx` the `/admin/` editor area, `components/` the shared pieces. Each component's styles sit next to it in a `.module.css` file. Every call to the backend goes through `src/services/`. See [frontend/README.md](frontend/README.md).

**Worker.** `worker/app/worker.py` picks up OCR jobs from the database; `worker/app/pipeline/` holds the OCR steps. The worker never imports backend code: it has its own database code.

**Not sure where something is?** Use **Search** (Cmd+Shift+F / Ctrl+Shift+F) for a word you can see on the screen, then follow it. In Python, Cmd-click or Ctrl-click a function name (or press F12) to jump to where it's defined.

### 6.3 Commit as you go

Commit each time you reach a small working step. In the terminal:

```bash
git status                       # which files changed
git diff                         # the changes themselves; press q to quit
git add path/to/file another/file
git commit -m "Hide the scan viewer controls while the pointer rests"
```

Or in VS Code's Source Control panel ([4.5](#45-git-inside-vs-code)).

**Commit messages** here are one plain sentence saying what the change does, starting with a verb: "Show archive images as a file list beside the scan", "Fix successive page upload batches". Not "update", "changes" or "fixed stuff". If the reason isn't obvious, add a short paragraph below it.

**Before every commit, look at the list of files.** Never commit any `.env` file, anything in `data/`, scans or database dumps. `.gitignore` blocks the usual ones, but check anyway: a key on GitHub has to be cancelled and replaced.

---

## 7. Test it

Run the same checks GitHub runs on your pull request (CI) **before** you push. Then the pull request is green before anyone looks at it.

| Part you changed | Go to | Run | Needs |
|---|---|---|---|
| Backend | `backend/` | `pytest` | the database running ([5.2](#52-start-the-database)) and `(.venv)` active |
| Frontend | `frontend/` | `npm run lint` | |
| | | `npm test` | |
| | | `npm run build` | the Clerk key in `frontend/.env` |
| Worker | `worker/` | `pytest` | its own venv (below) |

**Backend tests** use a separate database called `archive_test`, and every test is rolled back afterwards, so they never touch your own test data. To run just one file or the tests whose name contains a word: `pytest tests/test_documents.py` or `pytest -k delete`. Or use VS Code's Testing panel ([4.6](#46-running-tests-from-vs-code)).

**Frontend checks:**
- `npm run lint` finds likely bugs and unused code. Fix every error; read the warnings.
- `npm test` runs the frontend's tests.
- `npm run build` builds the real website, the way the release does. Without a Clerk key, the build skips most of the app and still "passes", which proves little. If you don't have a `frontend/.env`, run it as `VITE_CLERK_PUBLISHABLE_KEY=pk_test_placeholder npm run build`.

**Worker tests** use invented pages and a fake OCR engine, so they need no API key and no database. The worker has its own virtual environment:

```bash
cd worker
python3 -m venv .venv                  # Windows: py -m venv .venv
source .venv/bin/activate              # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
pytest
```

**Check it by hand too.** Tests show the logic is right; they don't show the page looks right. Click through what you changed in the browser, including what happens with an error, with nothing to show, and in a narrow window.

**Add a test with your change.** Copy the style of a test file next to it.
- A bug fix gets a test that fails without the fix.
- A new endpoint gets tests for: success, bad input (status 422), something missing (404), and permissions (401 when signed out, 403 when not approved).

---

## 8. Open a pull request and merge

### 8.1 Push and open the pull request

```bash
git push -u origin feat/short-description
```

(In VS Code: **Publish Branch**.) Git prints a link. Open it, or go to the repository on GitHub and press **Compare & pull request**. Check that the base is `main`. In the description, write:

- **What** changed and **why**. If it fixes an issue, write "Closes #66" (with the issue's number) so the issue closes when the PR merges.
- **How you tested it**: the commands you ran and what you clicked through.
- **Screenshots** for anything visible, before and after.
- Anything a reviewer should look at closely, such as a migration or a change to who can do what.

### 8.2 Wait for CI

Every pull request runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml), three jobs at once:

- **backend**: installs everything, checks there is exactly one latest migration, builds an empty database from every migration, then runs `pytest`.
- **frontend**: `npm ci`, `npm run lint`, `npm test`, `npm run build`.
- **worker**: installs its test packages and runs `pytest`.

They appear at the bottom of the pull request page: a yellow dot while running, a green tick or a red cross when done. If one fails, press **Details** to read its log (scroll to the first red line), fix the problem on your branch, commit and push again. CI runs again on every push.

### 8.3 Review

Ask a teammate to review the pull request. As the **author**, answer every comment: change the code, or reply with why not. As the **reviewer**, don't only read the code: get the branch and try it.

```bash
git fetch origin
git switch feat/their-branch
```

### 8.4 Keep your branch up to date

If teammates merged into `main` while your pull request was open, GitHub may say your branch has **conflicts**: you and someone else changed the same lines. Bring `main` into your branch:

```bash
git switch feat/short-description
git fetch origin
git merge origin/main
```

If Git reports conflicts, fix each file (in VS Code, see [4.5](#45-git-inside-vs-code)), then:

```bash
git add path/to/fixed/file
git commit --no-edit
git push
```

**If your branch has a migration**, run `alembic heads` in `backend/` after the merge. If it shows two, a teammate's migration landed first: rebuild yours on top of theirs as the [README explains](README.md#changing-the-database-schema). CI fails until there is only one.

### 8.5 Merge

When CI is green and the reviewer approves, press **Merge pull request** on GitHub (keep the default "Create a merge commit"), then **Delete branch**. Then, on your laptop:

```bash
git switch main
git pull
git branch -d feat/short-description
```

**Merging starts a release.** Merge only what is ready to go live.

---

## 9. How a merge is released

There is no separate deploy step. Every push to `main`, which in practice means every merged pull request, runs [`.github/workflows/release.yml`](.github/workflows/release.yml):

```
merge to main
  → run CI again (the same three jobs)
  → build three Docker images: backend, frontend, worker
  → upload them to GitHub Container Registry (GHCR), labelled with the commit
  → log in to the Reclaim Cloud server over SSH and run deployment/release.sh, which:
       downloads the new images
       starts the database
       runs the migrations (alembic upgrade head)
       starts the new backend, frontend and worker
       records which images are now live
```

1. On GitHub, open the **Actions** tab and choose **Release archive** to watch it. It takes several minutes.
2. When it's green, open the live site and check your change: sign in and try the part you changed. Ask the team or your instructor for the site's address; we don't keep it in the repository.
3. Only one release runs at a time. If you merge while another release is running, yours waits for it.

**If the release fails:** open the failed step and read its log. A failure in the CI part means `main` has a problem that CI on the pull request didn't catch (often two pull requests that each passed alone): fix it in a new pull request. A failure while building or connecting to the server can be retried from **Actions → Release archive → Run workflow**.

**To undo a release**, press **Revert** on the merged pull request on GitHub. That makes a new pull request that undoes it; merge that, and the previous code is released. Careful with migrations: a revert does not undo a migration that already ran, so undoing a database change needs a new migration.

The site is unavailable for a moment while the release swaps the programs over. How the server is set up, where the secrets live and how backups work is in [deployment/README.md](deployment/README.md).

---

## 10. When the OCR model stops working

AI companies retire models, sometimes with little warning: Gemini 2.5 Pro, which this project used first, was switched off on 1 December 2026. When that happens, OCR stops until someone changes the model.

**Signs:** new uploads don't get transcripts. The worker tries each job three times; after that the job is marked failed, and the document's page in the editor area shows the error and a **Retry OCR** button. On your laptop, `docker compose logs worker` shows the same error.

1. **Check whether it's the model or the account.** If the error mentions the key's limit, credits or payment, the OpenRouter account needs money, not a new model: tell whoever manages it.
2. **Pick a replacement** at [openrouter.ai/models](https://openrouter.ai/models). It must accept images (filter by image input). Note its price per million input and output tokens. Copy its id, which looks like `google/gemini-3.8-flash`.
3. **Try it on your laptop.** In `worker/.env`, add `OCR_MODEL=<the new id>`, then start the worker ([5.6](#56-the-ocr-worker-only-for-ocr-work)). Upload two or three invented pages and compare the transcripts with what the old model produced. A model that reads worse costs editors more time than it saves.
4. **Make it the default.** Change the default model in `worker/app/config.py` (the `OCR_MODEL` line) and the comment in `worker/.env.example`. Open a pull request that says why: the old model failed, which model you tested, and its price. Merging it releases the new model to the live site ([section 9](#9-how-a-merge-is-released)). Setting `OCR_MODEL` in the server's `.env` alone does nothing today, because `deployment/compose.yml` doesn't pass it to the worker.
5. **Re-run the failed documents.** Once the release has finished, open each document whose OCR failed and press **Retry OCR**.

---

## 11. Rules that protect the archive

- **Real archive data never goes in the repository**, in tests, or in your local database (SRS DC-2). Keep any real scans or transcripts in `data/` at the top of the repository, which Git ignores completely. Tests use invented images and text.
- **Secrets are never committed**: `.env` files, the OpenRouter key, SSH keys, tokens. If one is committed by mistake, **tell the team straight away** so the key can be cancelled and replaced. Deleting the file in a later commit does not remove it from the history.
- **OCR costs money.** Run the worker on a few invented pages, not whole volumes.
- **Never run `docker compose down -v` on the server.** It deletes the live database. On your laptop it only deletes your test data.
- **Don't edit migrations that are already on `main`.** Write a new one.

---

## 12. Troubleshooting

| Problem | Fix |
|---|---|
| `command not found: python3` or `git` or `node` | The tool isn't installed, or you opened the terminal before installing it. Close the terminal (and VS Code), open a new one, and check again. |
| Windows: `python3` opens the Microsoft Store | Use `py` instead of `python3`. |
| Windows: `Activate.ps1 cannot be loaded because running scripts is disabled` | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once in PowerShell, answer `Y`, then try again. |
| `git clone` or `git push`: "Authentication failed" | Mac: use a personal access token as the password ([section 3](#3-get-the-code)). Check you accepted the collaborator invitation. |
| `docker compose up` fails: "Cannot connect to the Docker daemon" | Open Docker Desktop and wait until it says it is running. |
| "Port 5433 is already in use" | Another copy of the database is running. `docker ps` lists it; stop it, or run `docker compose down` in the other folder. |
| "Address already in use" on 5001 or 5173 | The backend or frontend is already running in another terminal (or the debugger). Stop that one with Ctrl+C. |
| Backend: `connection refused` on 5433 | The database isn't running: `docker compose up -d --wait`. |
| Backend: `relation "..." does not exist` | Run `alembic upgrade head` in `backend/`. |
| `ModuleNotFoundError` when starting the backend | The venv isn't active (no `(.venv)` in the prompt), or packages are missing: activate it and run `pip install -r requirements.txt`. |
| Backend test fails importing `reportlab`, `pypdf` or `pdfplumber` | Run `pip install -r ../worker/requirements-dev.txt` with the backend venv active. |
| `alembic heads` shows two | See [8.4](#84-keep-your-branch-up-to-date). |
| Signed in, but told you are not approved | Add your email to `ARCHIVE_ALLOWED_EMAILS` in `backend/.env`, then restart the backend. |
| Website shows "unavailable" or network errors | The backend isn't running on 5001, or it crashed: look at its terminal. |
| `npm ci` fails after a pull | Delete the `frontend/node_modules` folder and run `npm ci` again. |
| Uploads stay "pending" | The worker isn't running. That's expected unless you started it ([5.6](#56-the-ocr-worker-only-for-ocr-work)). |
| OCR jobs end as "failed" | Read the error on the document's page in the editor area. If it names the model, see [section 10](#10-when-the-ocr-model-stops-working). |
| Worker stops straight away | `worker/.env` has no `OPENROUTER_KEY`. `docker compose logs worker` shows why. |
| VS Code underlines every import in red | Choose the right interpreter ([4.4](#44-choose-the-python-interpreter)). |
| `git commit` opened a strange editor | It's Vim, waiting for a message. Press Esc, type `:wq`, press Enter. Next time use `git commit -m "..."`. |
| `git switch` refuses: "your local changes would be overwritten" | Commit your changes first (or discard them if you don't want them), then switch. |

---

## 13. Your first change: a walkthrough

Practise the whole cycle once on a small, safe change before real work.

1. Get the latest `main` and make a branch:
   ```bash
   git switch main
   git pull
   git switch -c docs/my-first-change
   ```
2. Start the app ([section 5](#5-configure-and-run-the-app)) and open http://localhost:5173 to check it runs.
3. Make a small change: fix a typo you found in a `.md` file, or make a sentence in this guide clearer.
4. Look at your change in **Source Control** (click the file to see the diff).
5. Commit and push:
   ```bash
   git add DEVELOPMENT.md
   git commit -m "Clarify the first-change walkthrough"
   git push -u origin docs/my-first-change
   ```
6. Open the pull request on GitHub, wait for the green ticks, and ask a teammate to review.
7. After it's merged, watch **Actions → Release archive**, then check the live site.

When that works from start to finish, you've done the whole cycle.

---

## 14. Where to get help

- **How the system fits together:** [README.md](README.md).
- **One part in depth:** [frontend/README.md](frontend/README.md), [worker/README.md](worker/README.md), [deployment/README.md](deployment/README.md), and the feature notes in [docs/](docs/).
- **A bug or an idea:** open an issue on GitHub (**Issues → New issue**), saying what you did, what you expected and what happened instead.
- **Stuck on setup:** ask a teammate, and copy the **whole** error message, not a summary of it. Then improve this guide so the next person isn't stuck.
