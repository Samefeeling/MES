# Deploying the PMD Operator Sheet

## TL;DR — IT is needed ONCE; everyday updates are self-service

The SPFx web part is a thin shell that loads the app's JS/CSS from
`SiteAssets/pmd/` by URL. So:

- **One-time (needs IT):** deploy the `.sppkg` to the App Catalog + approve
  the Graph API permissions (§ B). The shell rarely changes after that.
- **Every release (just you, no IT):** `npm run deploy` — builds and uploads
  the two asset files to SiteAssets via the m365 CLI. No App Catalog, no
  `.sppkg`, no waiting on IT. The web part cache-busts on each page open so
  there's no manual hard-refresh.

```bash
npm i -g @pnp/cli-microsoft365   # once per machine
m365 login                        # once (device code; no app registration)
npm run deploy                    # every release: build + upload to SiteAssets
```

**Which code is live?** With Supervisor mode on, the top bar shows the
build's git commit beside "MES" (e.g. `MES 3a594cf`; a trailing `+` means it
was built with changes not committed); operators do not see it. Hover it for the branch and build time; the same is in
`SiteAssets/pmd/assets/version.json`. Compare it with the latest commit of
the branch you meant to ship. `npm run deploy` prints the branch and commit
it is shipping and **refuses a checkout that is behind its branch on
GitHub** (`git pull` first; `DEPLOY_ALLOW_STALE=1` overrides) — deploying an
old checkout over a newer build silently takes fixes off the iPads.

Only re-deploy the `.sppkg` (back to IT) if you change the **web part shell
itself** — full-screen behaviour, Graph token wiring, the asset folder path.
Normal app iteration (UI, logic, field maps, KPIs) never touches it.

---

You have three deployment paths. Pick based on how much you want to
test before going to production.

| Path | Use it when | Effort | Who can use it |
|---|---|---|---|
| **A. Local dev** | Today — first end-to-end validation against the real lists | 15 min | Just you, in your browser |
| **B. SPFx web part** | Production rollout for operators on the floor | 1-2 h first time | Anyone on the site, including iPads |
| **D. Epicor → CSV → SharePoint** | Keep planning fresh from Epicor REST every 15 min | 30 min | Runs unattended on shop-floor PC |

A and B are about hosting the **app**. D is about keeping planning data
**fresh from Epicor**, server-side, with credentials kept
out of the browser. You want B + D.

---

## A. Local dev test (today, 15 min)

This lets you confirm the field map + writes work against your real
tenant before investing in SPFx packaging.

```cmd
:: 1. Clone + install
git clone https://github.com/Samefeeling/MES.git
cd MES
git checkout claude/rewrite-production-app-e18pD
nvm use 18.20.4
npm install

:: 2. Configure the backend
notepad .env.local
```

Paste into `.env.local`:

```ini
VITE_BACKEND=sharepoint
VITE_SITE_URL=https://reseroglobal.sharepoint.com/sites/ReseroOperationsAU
VITE_PLANNING_PATH=Shared Documents/General/Planning/PMD/PMD Schedule_master_epicor 300424.xlsm
VITE_SUPERVISOR_PASSWORD=<choose-a-strong-site-specific-password>
```

`VITE_SUPERVISOR_PASSWORD` is required. The app intentionally has no default
Supervisor password; if it is omitted or blank, Supervisor sign-in remains
disabled until the app is rebuilt with a value.

Then:

```cmd
:: 3. Get past the CORS wall (dev only)
::    Chrome → install "CORS Unblock" extension, enable for sharepoint.com
::    Edge → same extension works
::    Make sure you're SIGNED INTO the SharePoint site in the same browser

:: 4. Run
npm run dev
```

Open `http://localhost:5173`. Click ⟳ Refresh to pull planning from
the Excel. Run the smoke test from
`docs/LOCAL_DEV_WITH_SHAREPOINT.md` § "Smoke test" to write one of
each list type and read it back.

If everything reads/writes OK, you're cleared to go to Path B.

---

## B. SPFx web part deploy (production, 1-2 h)

This produces a `.sppkg` file you upload to the App Catalog. Once
deployed, operators open the URL from any browser/iPad and it works
with their SharePoint session — no CORS hacks, no extension, real
auth for the Graph token.

### B.1 Prerequisites (one-time per machine)

```cmd
nvm install 18.20.4
nvm use 18.20.4
npm install -g yo @microsoft/generator-sharepoint@1.18 gulp-cli
```

### B.2 Scaffold the wrapper

```cmd
cd ..
mkdir pmd-spfx
cd pmd-spfx
yo @microsoft/sharepoint
```

Answer the prompts:

| Prompt | Answer |
|---|---|
| Solution name | `pmd-operator-sheet` |
| Target SharePoint version | **SharePoint Online only (latest)** |
| Place files in | **Use the current folder** |
| Deploy as tenant-wide | **N** (we'll do site-scoped) |
| Permissions to access web APIs | **N** (we'll add manually) |
| Component to create | **WebPart** |
| Web part name | `PMD Operator Sheet` |
| Description | `Real-time shift production tracking` |
| Framework | **No framework** |

### B.3 Wire the Vite build into the web part

Build the Vite app from the MES repo:

```cmd
cd ..\MES
npm run build
```

Copy `MES/dist/` into the SPFx project:

```cmd
xcopy /E /I dist ..\pmd-spfx\src\webparts\pMDOperatorSheet\assets
```

Edit `pmd-spfx/src/webparts/pmdOperatorSheet/PmdOperatorSheetWebPart.ts`.
The app's JS/CSS are hosted in `SiteAssets/pmd/` (uploaded separately,
step B.3a below) and loaded by URL — NOT bundled through SPFx's webpack
(which chokes on pre-built `.js`/`.css`). In **read mode** the web part
mounts into a fixed full-viewport overlay so the app uses the whole iPad
screen and the SharePoint chrome (suite bar / site header / command bar /
left nav) is hidden behind it; in **edit mode** it renders inline so the
page stays editable.

```ts
import { Version, DisplayMode } from '@microsoft/sp-core-library';
import { BaseClientSideWebPart } from '@microsoft/sp-webpart-base';

export interface IPmdOperatorSheetWebPartProps {}

const ASSET_FOLDER = '/SiteAssets/pmd';

export default class PmdOperatorSheetWebPart
  extends BaseClientSideWebPart<IPmdOperatorSheetWebPartProps> {

  private booted = false;
  private host?: HTMLElement;

  protected async onInit(): Promise<void> {
    const tokenProvider =
      await this.context.aadTokenProviderFactory.getTokenProvider();
    (window as unknown as { __pmdGraphToken: () => Promise<string> })
      .__pmdGraphToken = () => tokenProvider.getToken('https://graph.microsoft.com');
  }

  public render(): void {
    if (this.booted) return;
    this.booted = true;

    if (this.displayMode === DisplayMode.Edit) {
      this.host = this.domElement;
      this.host.innerHTML =
        `<div style="padding:10px;background:#fffbe6;border:1px solid #f0c36d;
          border-radius:6px;font:600 13px/1.4 sans-serif;color:#7a5b00">
          PMD Operator Sheet — shown inline while editing.
          Publish &amp; open the page to see it full-screen.
        </div>`;
      return;
    }

    const host = document.createElement('div');
    host.id = 'pmd-fullscreen-host';
    host.style.cssText =
      'position:fixed;inset:0;z-index:2147483000;background:#f1f5f9;' +
      'overflow:auto;-webkit-overflow-scrolling:touch;';
    document.body.appendChild(host);
    document.body.style.overflow = 'hidden';
    this.host = host;

    const base = this.context.pageContext.web.absoluteUrl + ASSET_FOLDER;
    // top-nav is left empty on purpose — the app fills it (ensureNav() in
    // src/main.ts) so adding a view never needs an .sppkg rebuild.
    host.innerHTML = `
      <div class="top">
        <img class="brand-logo" src="${base}/resero-logo.svg" alt="Resero" />
        <h1 id="pt">PMD Operator Sheet</h1>
        <span class="top-nav"></span>
        <span class="st" id="ss">&#9729; ready</span>
      </div>
      <div class="vw" id="app"></div>
      <div class="mbg" id="modal"><div class="mdl" id="mc"></div></div>
      <div class="toast" id="toast"></div>
    `;

    // Cache-bust so a re-uploaded SiteAssets bundle is picked up without a
    // manual hard-refresh. Filenames are hash-free; ~26 KB gzip re-download
    // per page open is negligible for a once-a-shift iPad.
    const v = `?v=${Date.now()}`;

    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${base}/assets/index.css${v}`;
    document.head.appendChild(css);

    const js = document.createElement('script');
    js.type = 'module';
    js.src = `${base}/assets/index.js${v}`;
    document.body.appendChild(js);
  }

  protected onDispose(): void {
    if (this.host && this.host.id === 'pmd-fullscreen-host') {
      this.host.remove();
      document.body.style.overflow = '';
    }
  }

  protected get dataVersion(): Version { return Version.parse('1.0'); }
}
```

**B.3a — upload the app assets to SiteAssets** (once per app-code change):
build the Vite app (`npm run build` in the MES repo with `.env.local` set,
see § A) then drag `dist/resero-logo.svg`, `dist/assets/index.js`, and
`dist/assets/index.css` into `SiteAssets/pmd/` (keep the `assets/`
subfolder). Hard-refresh (Ctrl+F5) after replacing — filenames are
hash-free so the browser caches them.

**iPad full-screen**: the overlay reclaims the SharePoint chrome. To also
hide the Edge/Safari browser chrome, open the page in **Safari → Share →
Add to Home Screen**, or for a locked-down floor tablet use **iPad
Settings → Accessibility → Guided Access** (triple-click to lock to the
page).

> **Stable filenames**: `vite.config.ts` emits `assets/index.js` and
> `assets/index.css` (no hash) so the SiteAssets URLs stay valid after
> every `npm run build`.

Edit `pmd-spfx/config/package-solution.json` to declare Graph
permissions:

```json
{
  "solution": {
    "...": "...",
    "webApiPermissionRequests": [
      { "resource": "Microsoft Graph", "scope": "Files.Read.All" },
      { "resource": "Microsoft Graph", "scope": "Sites.Read.All" }
    ]
  }
}
```

### B.4 Package + upload

```cmd
cd ..\pmd-spfx
npm install
gulp bundle --ship
gulp package-solution --ship
```

Output: `sharepoint/solution/pmd-operator-sheet.sppkg`.

1. In a browser, open **App Catalog** (`https://reseroglobal.sharepoint.com/sites/AppCatalog` — ask SharePoint admin for the URL if you don't have it).
2. Drag the `.sppkg` into the **Apps for SharePoint** library.
3. Tick **"Make this solution available to all sites"** → **Deploy**.
4. SharePoint admin opens **SharePoint Admin Center → Advanced → API access** → approve the two Graph requests.

### B.5 Add to a site page

1. Go to `https://reseroglobal.sharepoint.com/sites/ReseroOperationsAU`.
2. **Gear → Add an app** → install **PMD Operator Sheet**.
3. **+ New → Page** → blank layout → name it "PMD Operator".
4. Click **+** in the page → search **PMD Operator Sheet** → insert.
5. **Publish**.

The operators open that page URL on any iPad / desktop and it just
works. No CORS extension, no localhost.

---

## D. Epicor → CSV → SharePoint (PowerShell + OneDrive sync)

Planning data flows from Epicor REST into a single CSV file that lives
in a SharePoint document library. The MES app fetches the CSV directly.
No SP write credentials, no Entra app, no list upsert loop.

```
[ Epicor BAQ ]            (Basic auth, password in Credential Manager)
        │ Invoke-RestMethod
        ▼
[ scripts/sync-epicor-to-sp.ps1 ]    runs every 15 min via Task Scheduler
        │ Export-Csv (atomic: .tmp → rename)
        ▼
[ C:\Users\you\…\PMD - Documents\PMD\Planning.csv ]  (OneDrive-synced)
        │ OneDrive client
        ▼
[ SharePoint: /sites/PMD/Shared Documents/PMD/Planning.csv ]
        │ GET …/_api/web/getFileByServerRelativeUrl(...)/$value
        ▼
[ MES app — SharePointDataLayer.listPlanning() ]
```

### D.1 One-time PC setup

```powershell
# CredentialManager is the only module needed now — PnP/Entra are gone.
Install-Module CredentialManager -Scope CurrentUser -Force

# Folder for config + log.
New-Item -ItemType Directory C:\PMDSync -Force | Out-Null
```

### D.2 Store the Epicor credential

```cmd
:: Use cmd.exe (cmdkey expects native quoting). User = Epicor user name,
:: password = whatever Epicor wants in the Basic header.
cmdkey /generic:PMDSync.Epicor /user:<EpicorUser> /pass:<EpicorPassword>
```

Verify:

```cmd
cmdkey /list:PMDSync.Epicor
```

If your Epicor instance requires an X-API-Key header (Kinetic 2021+),
put that header value in `config.json` (it's a non-secret API identifier
that's fine to keep in config).

### D.3 Sync the PMD library to your PC

Open SharePoint → PMD site → the document library where the CSV will
live (e.g. **Documents**). Click **Sync** in the toolbar. OneDrive opens
and registers the library as a folder under `C:\Users\<you>\<Tenant>\`.

After sync completes you'll have a path like:

```
C:\Users\<you>\<Tenant>\PMD - Documents\
```

Create a `PMD\` subfolder inside it — that's where the CSV will land.

### D.4 Drop the script + non-secret config in place

Copy these two files into `C:\PMDSync\`:

- `scripts/sync-epicor-to-sp.ps1` → `C:\PMDSync\sync.ps1`
- `scripts/sync-epicor-to-sp.config.example.json` → `C:\PMDSync\config.json` (rename, drop the `.example`)

Edit `C:\PMDSync\config.json`:

```json
{
  "EpicorUrl":     "https://<epicor-host>/<EnvName>/api/v1/BaqSvc/<BaqId>(<Param>)/",
  "EpicorApiKey":  "",
  "OutputCsvPath": "C:\\Users\\<you>\\<Tenant>\\PMD - Documents\\PMD\\Planning.csv"
}
```

`.gitignore` blocks `scripts/sync-epicor-to-sp.config.json` defensively
in case a copy ever lands inside the repo.

### D.5 Smoke-test

```powershell
powershell.exe -ExecutionPolicy Bypass -File C:\PMDSync\sync.ps1
```

Expected output:

```
[2026-06-02 14:00:01] GET https://...BaqSvc/...
[2026-06-02 14:00:03]   Epicor returned 580 rows
[2026-06-02 14:00:03]   Kept 27 after PMD/Released filter
[2026-06-02 14:00:03] Wrote 27 rows to C:\Users\…\PMD - Documents\PMD\Planning.csv
```

Watch the OneDrive icon in the system tray — within a few seconds it
should report the file as uploaded. Confirm in the browser: PMD site →
Documents → PMD → `Planning.csv`.

### D.6 Point the MES app at the CSV

Add this env var when building the app:

```
VITE_PLANNING_CSV_PATH=/sites/<PMDsite>/Shared Documents/PMD/Planning.csv
```

(`/Shared Documents/` is the SP server-relative form of the "Documents"
library; SP rewrites the display name automatically.)

Rebuild + re-upload `dist/` to SiteAssets. App will now read planning
from the CSV instead of PMD_Planning list. The list can be left empty
or deleted.

### D.7 Schedule it

Task Scheduler → **Create Task**:

- **General**: name `PMD Planning Sync`. "Run only when user is logged on" is fine — OneDrive needs the user logged in to keep syncing anyway.
- **Triggers** → New: daily, repeat every `15 minutes` for `1 day`.
- **Actions** → New:
  - Program: `powershell.exe`
  - Arguments: `-NoProfile -ExecutionPolicy Bypass -File "C:\PMDSync\sync.ps1" *>> "C:\PMDSync\sync.log"`
- **Settings**: "Allow task to be run on demand"; "If the task fails, restart every 5 min, attempt 3 times".

Tail `C:\PMDSync\sync.log` for run history.

### D.8 CSV column contract

The app's CSV parser (`parsePlanningCsv` in `src/dal/sharepoint.ts`)
looks up columns by header name, not position. If you ever change the
columns, both ends have to move together.

| CSV column | App field | Notes |
|---|---|---|
| `JobHead_JobNum` | jobNumber | required, natural key |
| `JobHead_PartNum` | partNumber | |
| `JobHead_PartDescription` | partDescription | |
| `JobHead_ProdQty` | orderQty | total order quantity → **Order Qty** display. Falls back to `Calculated_RemainingQty` if the column is absent. |
| `Calculated_RemainingQty` | jobRequired | remaining qty → **Job Left** countdown |
| `JobHead_StartDate` | plannedStart (date) | ISO 8601 preferred; AU dd/mm/yyyy also accepted |
| `JobHead_StartHour` | plannedStart (time-of-day) | optional; decimal hours, e.g. `18.68` = 18:40:48. Layered onto `JobHead_StartDate`. Blank/missing = keep the date's own time. **The BAQ must include `JobHead.StartHour` in its output fields or this column will be empty.** |
| `JobHead_ReqDueDate` | plannedEnd (fallback if no duration) | same date formats |
| `Calculated_RemaingLaborHrs` | duration (hours) | |
| `JobOper_ProdStandard` | qtyPerHr | |

Filter applied by the PowerShell script before write:
`JobHead_JobReleased = true AND JobHead_PersonID = 'PMD' AND NOT JobHead_JobClosed AND NOT JobHead_JobComplete`.

---


## PMD_Production columns the app writes

The list is read with the field map under `DEFAULT_FIELDS.production` in
`src/dal/sharepoint.ts`. Most columns are required; a few are
fail-soft (the app strips them on the first 400 and the rest of the
row still lands). When adding the SP list on a fresh tenant, mirror
this set:

| SP column | Type | Required? | Purpose |
|---|---|---|---|
| `Title` | Single line | Y | Machine code (e.g. `1300T`) — Title is repurposed |
| `MachineCode` | Single line | Y | The 16-char Machine-Status timeline (e.g. `SSRRRRRRRR······`) — column is repurposed |
| `SlotStart_x003a_` | Date+Time | Y | Anchor date for the shift (noon UTC of the shift's calendar day) |
| `ShiftId` | Single line | Y | `Day` / `Afternoon` / `Night` |
| `JobNumber` | Single line | Y | Job# (e.g. `507071`) |
| `JobHead_PartNum` | Single line | Y | Part # denormalised for KPI swatch + supervisor read |
| `JobHead_PartDescription` | Single line | Y | Part description denormalised. **Read on unlock so the editable view shows the right part even after Epicor drops the order from planning.** |
| `JobRequired` | Number | **N (add when ready)** | Order quantity (total `JobHead_ProdQty`) at sign-off. New 2026-06-16 — denormalised so unlocking an Epicor-aged-out order still shows Order Qty. The app omits the field if the column is missing (fail-soft via `stripRejectedFields`); the only consequence is Order Qty showing `—` on unlocked old orders. |
| `CountStart` / `CountEnd` | Number | Y | Header counts (slot 0) |
| `Reject` | Number | Y | Total reject across the shift; preserved on re-sign-off |
| `Operator` / `Supervisor` | Single line | Y | Names |
| `RunTime` / `Downtime` | Number | Y | Hours per status family |
| `Handover` | Multi-line | Y | 4M JSON `{machine,mold,material,method}` |
| `QualityChecks` | Multi-line | Y | Per-slot QC sign-off JSON `{"<slotIndex>":"<name>"}` |
| `RejectsBySlot` | Multi-line | Y | Per-slot per-code reject JSON; powers per-slot rebuild on unlock when PMD_Rejects events have been wiped |
| `TotalGood` | Number | Y | Convenience column: `CountEnd − CountStart − Reject` |
| `ScheduleAttain` | Number (plain, or shown as a percentage) | **N (add when ready)** | The machine-shift's Last 24h Schedule Adherence %, saved at sign-off. The KPI page adds wider periods up from it. Same value on every order row of the machine-shift. Blank when nothing was planned. |
| `SchedulePlan` | Number | **N (add when ready)** | The pieces that shift's plan asked for (0 = nothing planned). The weight ScheduleAttain needs: a period is Σ(ScheduleAttain × SchedulePlan) ÷ Σ SchedulePlan. Without it the KPI page can only average the shifts. See `docs/kpi-shift-target.md`. |

PMD_LiveStatus mirrors PMD_Production's schema (same field map). The
list re-uses the same DEFAULT_FIELDS section. A row is work not signed off
yet: Sign Off & Save moves it to PMD_Production. One that carries a machine
status is kept 62 days after its shift (then swept by the next read), so the
KPI page can show it as unsigned; one with no status is swept 8 h after.

## PMD_ManualOrders (supervisor's ＋ on the Operator Sheet)

Auto-created on the first add. Title = Job #, PartNumber, PartDescription,
OrderQty, ProdStandard (hours per piece; a list made before it gets the
column on the first order that has a rate — that needs Manage Lists, and
without it the order is added without its rate and the console says so). Two uses, from the ＋ beside the Job# box (supervisor mode):

- **An order planned on another press.** The floor moves a job (550T → 850T)
  before Planning.csv catches up, and each press's Job# list holds only its
  own orders. The dialog lists every Planning.csv order on every press
  (searchable); picking one writes a row naming its job, and that ERP order
  is then selectable on every press for 48 h from the row's Created, with
  Epicor's own part, quantity and rate (`mergeManualOrders`). The plan of
  record is unchanged: the order is still planned on its first press.
- **A PMD order Planning.csv does not carry yet.** The floor runs an order
  ahead of its date (a 24/12 order made on 2/12), before Epicor puts it on a
  press. The dialog also reads Planning1.csv, the Assembly board's export of
  every open order, and lists its PMD rows (Line = PMD or a press) that
  Planning.csv lacks, tagged **Planning1 only**. Picking one writes a row
  with Planning1.csv's job, part, description, ProdQty and rate: an order of
  its own, on every press, for 48 h or until Planning.csv's row takes over.
  Planning1.csv's JobOper_ProdStandard is **hours per piece** (0.01538462 =
  65/h; × RemainingQty = Calculated_RemaingLaborHrs), the app's own unit,
  taken as it stands — unlike Planning.csv's column of the same name, which
  is pieces per hour. Kept on the row as ProdStandard, it gives the order
  its Shift Target, the CycleTime stamped at sign-off and its Efficiency.

Nothing is typed by hand any more: the dialog only offers orders from an
Epicor export, so no sheet names a job Epicor does not have (the free-typed
"Not in Planning.csv" form let "508308" stand beside SFM508308). Planning1.csv
is found by the board's own setting, `VITE_ASSEMBLY_PLANNING_CSV_PATH`, else
`/Shared Documents/Planning1.csv` on the site; it is read when the dialog
opens and kept 5 minutes.

## PMD_ShiftPlan (the plan of record of each press-shift)

Planning.csv is overwritten on every export, and Epicor moves an order under
way to start at the export's "now", so a later file cannot say what a past
shift was asked for. One row per press per shift keeps it: written an hour
before the shift starts (by the first iPad or signed-in supervisor with the
app open) or, failing that, at the shift's first sign-off, with the die
changes given their four hours. While the shift runs, a new export that asks
for something else in what is left of it rewrites the row from that moment
on; what it asked for before stays. Rows of shifts before the 1st of last
month are deleted once a day. One more row, Title `PlanningChecked` with no
MachineCode or ShiftId, notes the export last replanned from. The KPI page's
Schedule Adherence judges every press-shift with a row by it. See
`docs/kpi-shift-target.md`.

The app creates the list on the first keep, if
the account may create lists (Manage Lists). If not, create it by
hand — a generic list with:

| SP column | Type | Purpose |
|---|---|---|
| `Title` | Single line | `MachineCode|ShiftId`, e.g. `320T|2026-10-12-Night` |
| `MachineCode` | Single line | Press, as PMD_Machine names it |
| `ShiftId` | Single line, **indexed** | `YYYY-MM-DD-Day/Afternoon/Night`. Indexed so the KPI page's date filter keeps working past 5,000 rows |
| `SchedulePlan` | Number | Pieces the plan asked for (0 = nothing planned on the press) |
| `PlanJobs` | Multi-line (plain text) | The planned orders as JSON: `[{"jobNumber","partNumber","pieces","hours"}]`, most pieces first; then the shift's plan across the 8 hours for the Live Status Schedule bar, as entries `{"bar":"run"\|"change","jobNumber":"","job","partNumber","fromPart","start","end"}` (ISO times, cut to the shift). The bar entries leave `jobNumber` empty so a reader that takes PlanJobs as orders skips them. Power BI: take only entries with a `jobNumber`. |

Without the list, sign-off works as before and the KPI page falls back to
Planning.csv and the sign-off snapshots. Power BI: a period's Schedule
Adherence is Σ(ScheduleAttain × SchedulePlan) over PMD_Production (one row per
machine-shift; for a kept shift the sign-off saves the kept plan's figure) ÷
[Σ SchedulePlan over PMD_Production (one row per machine-shift) + Σ
SchedulePlan over the PMD_ShiftPlan rows whose machine-shift has no
PMD_Production row].

---

## Die Management work orders — Mango is the system of record

The Trace page's **🛠 Die Management** tab tracks per-die usage (shots /
pieces / rejects, joined to production via `PMD_ProductDieColor.DieNumber`)
and shows each die's maintenance work orders. **Work orders live in
Mango** (management decision, 2026-07): every *Raise Request in Mango*
button deep-links to Mango's form, and the in-app list is a **read-only
mirror** — there is no separate PMD request form.

Statuses flow back from Mango via a CSV report sync (Mango has no API
for the Plant/Equipment module):

1. **`scripts/sync-mango-csv.mjs`** (Playwright, Node) runs on the same
   always-on PC as the Epicor sync, every 15-30 min via Task Scheduler.
   It opens Mango's work-order report page with a saved browser session
   and downloads the CSV into the OneDrive-synced folder — no SharePoint
   credentials in the script, same pattern as `Planning.csv`.
   It drives the PC's own **Microsoft Edge** by default
   (`BrowserChannel: "msedge"` — corporate IT policy commonly blocks
   Playwright's downloaded Chromium, and Edge is already installed and
   whitelisted). One-time setup (in the script's header too):
   `npm i playwright` (no browser download needed for Edge), copy
   `scripts/sync-mango-csv.config.example.json` to
   `C:\PMDSync\mango-sync.config.json`, then `node sync-mango-csv.mjs
   --login` once to sign into Mango by hand (MFA-safe — the session is
   stored and reused). `--probe` screenshots the report page and lists
   its buttons if the export control needs to be named explicitly
   (`ExportSelector`).
2. The app reads that file when **`VITE_MANGO_CSV_PATH`** is set (e.g.
   `/sites/ReseroOperationsAU/Shared Documents/General/Planning/Data/MangoWorkOrders.csv`).
   **Shortcut:** if `VITE_MANGO_CSV_PATH` is left unset, the app auto-derives
   it as `MangoWorkOrders.csv` in the **same folder as the Planning CSV**
   (`VITE_PLANNING_CSV_PATH`'s directory). So dropping the file next to
   `Planning.csv` is enough — no separate env var needed. (Do NOT point
   `VITE_PLANNING_CSV_PATH` itself at `MangoWorkOrders.csv` — that variable
   must stay on the planning file, or planning breaks.)
   The parser is calibrated against the real "AU - Minto Maintenance
   Request" export: it skips the title/ordering lines above the header,
   keeps ONLY rows whose `Plant/Equipment` names a die (the plant-wide
   rest — presses, forklifts — is dropped), and takes the die number
   straight from the site convention `AU - Die 280 …` (matching
   PMD_ProductDieColor.DieNumber). Stages map to open ("Stage 1") /
   in-progress ("Stage 2/3") / done ("Stage 4 Closed"); the closure
   date is recovered from the "Actions taken" log's "to Stage 4 Closed"
   line, else the date of its latest entry ("Fri, 02/10/2026, Chris
   Buckley (Stage 1 …): …" — a date typed inside a note doesn't count),
   since the export has no completion-date column. Columns are
   mapped DIRECTLY to their exact header names (`MANGO_HEADERS` in
   `src/dal/sharepoint.ts`): `Plant/Equipment` → die number,
   `Brief Description` / `Describe the issue` → issue, `Employee` →
   raised-by, `To be completed by` → due date, `Type of Maintenance` →
   type, `Assign to Action` → assignee, `Summary of work completed` +
   `Corrective action taken` + `Preventative action taken` + `Summary`
   → outcome, `Cost (parts, labour)` + `Downtime` + `Labour Hours` →
   cost/effort. The report header is fixed, so if Mango ever renames a
   column update the map there; a console warning names any essential
   column that stops matching and prints the header row.
   **Maint → Machine and Team** read the other rows of the same file —
   every work order whose `Plant/Equipment` is not a die — together with
   **`MachinePM.csv`**, Mango's equipment register with its PM events, in
   the same folder (or `VITE_MACHINE_PM_CSV_PATH`). The two join on the
   equipment's name: MachinePM.csv's first column `Name` is the same string
   as the report's `Plant/Equipment`. MachinePM.csv is read by column name:
   `Name`, `Asset Number`, `Description`, `Department`, `Branch`, `Event
   Type`, `Owner of work`, `Event Frequency`, `Event Frequency Number`,
   `Event Start Date`, `Event Due Date`, `Event Detail`, `Superseded` (TRUE
   rows are old versions and are skipped). Machine shows each equipment's
   next PM (Event Due Date / Event Detail), its open requests and dies, and
   MTBF / MTTR worked out from the report's `2. Breakdown` orders and their
   `Downtime` (calendar time, last 12 months or since the export begins).
   `Downtime` is read as hours. Maint covers Minto only for now: rows
   whose `Branch` is another site (`Resero - Hastings`) are left out of
   Tool, Machine and Team; `Region` is the raiser's and is not used.
   Team charts the `Labour Hours` of the orders closed each day (week,
   month on a long range) stacked by owner, over Last Week (Monday to
   Sunday) or a From–To range, with those orders listed beside the chart.
   The owner is `Assign to Action`; with two or more people in it
   (separated by `,` `;` `/` `&` or "and"), the first who is not the
   coordinator Avila Pushparaj. Each order shows its `Created Date`, the
   day it closed and its cycle time (days between the two); the tile
   gives the median and mean. Many orders close without `Labour Hours`,
   so the hours tile says how many carry them. The list's description
   cell carries `Describe the issue`; hovering it also shows what was done
   (`Summary of work completed`, else `Summary`, else `Corrective action
   taken`), `Preventative action taken` unless it is N/A, and the
   `Comment:` entries of `Actions taken` — only those; its Created /
   Completed / Change Stage lines are workflow noise (the closing "… to
   Stage 4 Closed" line is still what dates the close).
   Below, every open request and live PM with its `Created Date`, how
   long it has been open and whether it is due. Mango leaves `To be
   completed by` empty until the coordinator assesses a request; those
   come last, the longest-open first.
   **`PMD_Machine`** carries each machine's maintenance record: the
   production machines titled by code ("1600T"), the rest of the plant by
   its Mango `Plant/Equipment` name ("AU - Encore Cold Saw"; also found
   without the "AU - ", or by asset number). Only the nine injection
   presses (125T, 150T, 320T, 550T, 850T, 1300T, 1600T, Batt1, Batt2 — also
   written "Batt-1", "850C"…) and the hot-stamp press ("Hstamp", "Hot
   Stamp", "HS") are production machines: the operator sheet, Live Status,
   KPIs and Trace list those and leave every other row (a 3D scanner, "AU -
   …" / "NZ - …" plant) to Maint. Equipment whose name starts with "NZ" is
   left out of Maint altogether, and the Machine page leaves out anything
   named for a die ("Die" or "Dies" as a word — "AU - Die 280", "DIE-3597";
   not "Diesel"): dies are managed on the Tool page. Machine's **Status** column is
   `PMD_Machine.Status`, set by tapping the badge exactly like a die's
   ToolStatus — Problems / To be Serviced / In service / Serviced, written
   as those labels; Serviced also stamps `LastService` = today, and In
   service asks — as for a die — when maintenance will have it back
   (required, today or later, with the Mango-ticket reminder) and writes it
   to `AvailableDate`. The **Available** column reads like the Tool page's:
   Available · the return date (⚠ once passed) · In maint (In service with
   no date) · Unavailable (Problems). A ⚠ beside the Status flags an open
   breakdown in Mango. After each load the page saves
   what it works out for every machine with a row to `LastService` (the later of that
   stamp and Mango's last preventive or calibration order), `Breakdowns`,
   `MTBF` and `MTTR` (hours, 1 dp) and `Available` (availability %,
   98.7; a Number column formatted as a percentage gets 0.987) — only the
   values that changed, and nothing at all when the Mango report wasn't
   read. Columns are matched by display or internal name and any that
   are missing are added on the first save (text Status, date LastService and AvailableDate,
   number for the rest — Manage Lists needed once). A hand-made Choice
   Status column must offer the four labels.
3. Without `VITE_MANGO_CSV_PATH` (or while the file doesn't exist yet)
   the tab falls back to the legacy `PMD_DieMaintenance` list, whose
   schema stays documented below for the sync-less transition period:
   `Title` = DieNumber, `Status`, `MaintType`, `Priority`, `Description`
   (Multi-line), `Contact`, `RequestedBy`, `Machine`, `JobNumber`,
   `MangoTicket`, `ClosedAt` (ISO text) — all free text, normalised on
   read.
- **Preventive-service reminders** use the A/B/C dual-trigger policy
  documented under `PMD_DieMaster` below. The counter resets at the newer
  of `LastServiceDate` and the newest **Done** maintenance request's
  closed date, and goes ⏳ amber at 80% / 🔧 red when either its calendar
  or shot limit is reached. A die never serviced counts from the first
  day available in the independent maintenance ledger (shown as "at
  least"). The Done-request reset reads mirrored Mango orders too (their
  completed date fills `closedAt`).

## PMD_DieChangeLog (die-change condition reports)

Created by hand (2026-07); internal names verified against the list
schema export. The operator sheet pops a **Die Change Log** form the
first time a tuple's timeline gets a **D** (Die Change) or **I**
(Insert Change) status: date / shift / die setter / machine / job /
Die-Out / Die-In are prefilled (setter can correct them), and the
operator rates the 13 die components — Bolts, Cores, EjectorPins,
ElectricalIssues, GasNeedle, GuidePins, HotRunners, MouldingSurfaces,
Nozzle, NozzleTip, OilLeaks, Venting, WaterLeaks — as
*1. Good work order* / *2. Operational but worn* / *3. Damaged or
can't be used* (defaults to 1; a 2 or 3 requires a problem
description). Saving writes **one row per continuous D/I timeline block**,
containing both the Die OUT and Die IN inspections. The block's first slot
is part of `EventKey`, so two separate changes for the same
machine/date/shift/job do not overwrite each other; `EventKey` is indexed
and unique so simultaneous iPad saves converge on one row. **Skip** is
allowed. Writers need Edit permission on the list.

`SignOffStatus` is the whole inspection in one digit — **1**, **2** or **3**
on the same scale as the components, and the **worst** rating anywhere on the
event, OUT side and IN side together. Worst, not average: an inspection exists
to surface the one cracked core among twelve good bolts, and any rule that lets
the twelve outvote the one hides exactly what the form is filled in for. The
setter sees it live above the Save button as they rate — "Signing off as 2.
Operational but worn" — so what is stored is what somebody confirmed, and it is
derived rather than picked, because a 14th control that can disagree with the
26 ratings beside it is a column that can lie about its own row. An empty cell
means nothing was rated, which is not the same as all-good and must not read as
a 1. The column is written as a bare digit, as a **number** or as **text**
depending on how the site made it — the app reads the column's type off the
list and shapes the value to match, so both a Number column and a Choice of
"1" / "2" / "3" work without configuration.

The app provisions these event-model fields on the first save (the first
writer therefore also needs Manage Lists once): `EventKey` (Single line,
indexed, unique), `EventStartSlot` (Number), `EventEndSlot` (Number),
`ComponentsInJson` (Multiple lines, plain text),
`ProblemDescriptionIn` (Multiple lines, plain text), and `SignOffStatus`
(Number). The original 13 Choice columns hold the OUT ratings;
`ComponentsInJson` holds the IN ratings on the same row. If auto-provisioning
is disallowed, add these six columns by hand.

## PMD_DieMaster (die asset register)

Optional list, created by hand (2026-07), that feeds the Die Management
table's **Status** column, preventive-maintenance policy and the "Die
master" block in the die detail popup. One row per physical tool; the
toolroom maintains the asset facts in SharePoint. The app writes Status
and Supervisor maintenance-policy changes.

- Columns: `DieNumber` (may live in `Title` — both are probed),
  `DieDescription`, `Cavities`, `CycleTime`, `DieWeightKG`, `PartWeight`, `LeanReady`
  (Yes/No), `ToolInjectorPlate`, `ChangeOverIn`, `ChangeOverOut`,
  `LifeCycle`, `DateStamp`, `LastServiceDate`, `Available`, `ToolStatus`,
  `MaintenanceLevel` (multi-line text). Internal column names are
  resolved at read time from the list's own field map (display title →
  internal name), so renamed / re-created columns keep working — the
  resolution is logged to the console (`PMD_DieMaster field resolution`).
- `PartWeight` (Number) is the average weight of **one piece** off the die,
  for Yield% on the KPI page. Use one unit for the whole column: grams or
  kilograms is worked out from the column's middle value (above 20 = grams),
  not cell by cell. Blank, zero, or over 30 kg = the piece is estimated from
  the press's tonnage (`src/core/part-weight.ts`).
- `ToolStatus` values (free text, tolerantly parsed): **Serviced**
  (green), **In service** (blue), **To be Serviced** (orange),
  **Problems** (red). Anything else / empty shows as "—". Sorting the
  Status column surfaces Problems first.
- `MaintenanceLevel` holds the die's customised multi-level PM plan, one
  level per line — `L2 | 10,000 shots | task; task; task` (tasks split on
  `;`). Shot-based levels track against the die's shot counter in the
  drilldown's **② Service Plan**; `every die change` levels are
  event-based. An empty cell shows the built-in 3-level template (L1
  in-press wipe-down every die change · L2 general bench service at the
  die's governing dual-trigger shot interval · L3 major teardown at 10×
  L2 — the ToolingDocs-style maintenance-level model). Supervisors edit
  the plan from the drilldown (✎ Edit plan, Supervisor mode ON); the same
  text is editable directly in SharePoint. The app creates the multi-line
  text column on the first save if it is absent (that first Supervisor
  needs Manage Lists once); if auto-provisioning is disallowed, add the
  column by hand.
- The headline service rule is dual-trigger: **3 months OR 15,000 shots**,
  whichever limit is reached first (site baseline). Any component rated
  **2 (worn)** or **3 (damaged)** in the latest `PMD_DieChangeLog`
  inspection escalates the rule to **1 month OR 5,000 shots** until a
  newer all-good inspection clears it.
- The service shot counter reads a separate rolling 400-day production
  header ledger, independent of the Tool page's 7/30/90-day analysis
  filter. A service older than 400 days is already well past the calendar
  trigger, so older shot detail cannot change the action. Production on
  the same calendar date as `LastServiceDate` is included conservatively
  because the source does not store service time-of-day.

The dual-trigger baseline and the per-die PM tiers are evidence-based
rather than a claim that every mould has one universal interval: a 2025
injection-moulding case study recommends unit-specific preventive
intervals based on reliability/availability data
([Muhiu, Wakiru & Muchiri, DOI 10.24867/IJIEM-368](https://ijiemjournal.uns.ac.rs/index.php/ijiem/article/view/1526)),
while Husky's OEM service model uses production/process monitoring and
proactive diagnostics to act before performance loss
([Husky services](https://www.husky.co/en/services/)). PMD operationalises
that approach with usage (shots), elapsed time, and the latest physical
condition inspection — tune each die's PM plan from the drilldown as
local failure and service history accumulates.
- A die missing from this list still shows in the table (usage comes
  from `PMD_ProductDieColor` + production) — only its Status is "—".

---

## Troubleshooting checklist

| Symptom | Likely cause | Fix |
|---|---|---|
| `400 The field 'XYZ' is not recognised` | Field map wrong | Run `window.__pmdDal.diagnoseFields()` in DEV; patch `DEFAULT_FIELDS` in `src/dal/sharepoint.ts` |
| Order Qty shows `—` on an unlocked old order | `JobRequired` column not added to PMD_Production yet | Add the column (Number type), then re-sign-off the order to populate it |
| Sign off fails with `POST 500 Invalid text value. A text field contains invalid data.` and console says `column 'QualityChecks' / 'RejectsBySlot' / 'Handover' … value is N chars` | That column was provisioned as **Single line** text (255-char limit); a full-shift JSON payload overflows | In SharePoint list settings → that column → Change column type to **Multiple lines of text** (plain text, not enhanced). Existing data is preserved. The sign-off retry path keeps the rest of the row writing in the meantime, so only that one column is blank until you change the type and re-sign-off. |
| Sign off fails with `POST 500 Invalid text value` and console flags a value < 255 chars | Operator pasted from Excel/Word and a hidden control char / line separator landed in a handover textarea | `sanitizeBodyStrings` strips most of these before they hit SP. If you still see this, clear and retype the flagged field (the column name and value are in the warning) and sign off again. |
| Refresh button does nothing, console says `graphToken: pass …` | MSAL/SPFx token provider not wired | In SPFx: confirm `onInit()` sets `window.__pmdGraphToken`. In dev: install MSAL per `docs/LOCAL_DEV_WITH_SHAREPOINT.md` |
| `403` from any list GET | Operator doesn't have Edit on that list | SharePoint Site Settings → Permissions → ensure they're in `PMD-Members` (or whatever Edit group you used) |
| Sign off & Save writes nothing | No supervisor selected, or count end < count start | Toast tells you; check console |
| Smoke test fails on `lockShift` 500 | One of the 3 production lists' column missing or required | Check the failed list's settings → which column was required? |
| `sync.log` shows `Missing Credential Manager entry 'PMDSync.Epicor'` | Cred was created under a different Windows user | Re-run `cmdkey` as the user the scheduled task runs as |
| `sync.log` shows 401 from Epicor | Wrong user/password or missing X-API-Key | Check `cmdkey /list:PMDSync.Epicor`; set `EpicorApiKey` in config.json |
| Planning button in app shows "Planning CSV fetch failed (404)" | CSV path env var doesn't match the real SharePoint path | Confirm the file is in the library and `VITE_PLANNING_CSV_PATH` is the server-relative path (starts with `/sites/...`) |
| OneDrive icon says "Sign in to sync" | Sync stalled | Click OneDrive tray icon → sign in. Until then `Planning.csv` won't reach SP, app keeps reading the last-uploaded copy |

---

## Roll-back

Every step is reversible:

- **SPFx**: in App Catalog, delete the `.sppkg` → web part disappears from pages.
- **Epicor sync**: Task Scheduler → disable `PMD Planning Sync`. PMD_Planning will go stale but the app keeps working with the last-synced values.
- **Lists**: data lives on. If you need to start clean: Site Contents → List Settings → Delete this list.


### Assembly styles after a normal refresh

The MES host now appends one fresh revision token to both Assembly asset URLs
when it creates the iframe. This avoids reusing an old fixed-URL CSS response
after a new deployment. Deploy the complete output of npm run build, including
the MES assets and assembly/assets. The host index.js must be updated too; an
old host still requests the unversioned URLs. A page already open keeps its
iframe and pending edits until the page is reloaded.

### Old features after an automatic refresh

The bundle has a fixed URL (`assets/index.js`). A cache between the page and
SharePoint (the browser's memory or disk cache, a service worker, a proxy)
can hand a normal reload an old copy of it. The hourly refresh and the
update-on-deploy reload are both normal reloads, so they could bring back
an old build. Ctrl+F5 skips those caches, which is why it brought the new
features back.

The bundle now checks itself at start-up, before anything is drawn:

1. It reads `assets/version.json` with `cache: 'no-store'` (4 s limit).
2. If the live build differs from the build it carries, it loads the live
   build from `index.js?v=<build>&r=<now>` (and `index.css` the same way)
   and does not start itself.
3. The fresh copy finds itself current and starts.

One attempt per page load: a copy loaded this way always starts. To confirm
on a device, sign in as supervisor and hover the build badge (bottom right).
A `↻` after the build id means the page was given an old cached copy at
start and replaced it. The console also logs
`[pmd] a cache served build … ; the live build is … — loading it`.

**A service worker's copy.** SharePoint registers its own service worker on
the site. A service worker answers normal loads from Cache Storage, survives
a restart, and is skipped by Ctrl+F5, which never updates what it keeps. An
old `index.js` kept there comes back on every normal open, even after
Ctrl+F5 showed the new build, and a copy older than the start-up check cannot
correct itself. So each start (5 s after the page is up), and before each
automatic reload, the bundle deletes its own files (`SiteAssets/pmd/**.js`,
`.css`, `.json`) from every Cache Storage cache of the origin, never
SharePoint's. Each deletion is logged:
`[pmd] removed a stored copy of … from Cache Storage "…"`.

After this deploy, one Ctrl+F5 per device loads a build that removes the old
stored copy. From then on, normal opens get the live build. If no
"removed a stored copy" line ever appears and an old build still comes back,
the old copy is held somewhere else. Collect, on a normal open showing the
old build:

```js
copy(JSON.stringify({ sw: navigator.serviceWorker?.controller?.scriptURL ?? null,
  scripts: [...document.scripts].map(s => s.src).filter(s => /index\.js/.test(s)),
  loads: performance.getEntriesByType('resource').filter(e => /assets\/index\./.test(e.name))
    .map(e => ({ url: e.name, bytes: e.transferSize, viaServiceWorker: e.workerStart > 0 })) }, null, 1))
```
