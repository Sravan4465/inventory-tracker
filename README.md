# Inventory Tracker - how to run

Tracks purchases, sales, stock and profit per item. See [README_STATS.md](README_STATS.md) for what each number in the dashboard means.

## Step 1: install uv (one time)
uv installs the right Python and the dependencies for you.

**Mac / Linux** (Terminal):

    curl -LsSf https://astral.sh/uv/install.sh | sh
or `brew install uv`.

**Windows** (PowerShell: press the Windows key, type "PowerShell", open it):

    powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
or `winget install astral-sh.uv`.

Then **close and reopen** the terminal, and check it works:

    uv --version

## Step 2: run the app
Unzip the folder, then open a terminal inside it.

- **Mac:** open Terminal, type `cd ` (with a space), drag the folder into the window, press Enter.
- **Windows:** open the unzipped folder in File Explorer, click the address bar, type `powershell`, press Enter.

Then run:

    uv sync
    uv run python app.py

Open **http://localhost:5050** in your browser. Press Ctrl+C in the terminal to stop the app. To start it again later, run only `uv run python app.py` from the same folder.

The first `uv sync` needs internet (it downloads Python 3.11+ if missing, and Flask).

**Windows notes**
- If PowerShell says scripts are disabled when installing uv, the `-ExecutionPolicy ByPass` command above avoids that.
- If `uv` is "not recognized", close and reopen PowerShell. If it still fails, sign out and back in.
- Windows Firewall may ask about Python. You can click Cancel: the app only needs to run on this computer.
- Your data is saved in `inventory.db` in this folder.

## Alternative: double-click (no uv)
Needs Python 3 from python.org (on Windows, tick "Add python.exe to PATH").
**Mac:** double-click `start.command`. **Windows:** double-click `start.bat`.
If it does nothing:
- **Mac:** right-click the file > Open and confirm. Or in Terminal run `chmod +x start.command` then `./start.command`.
- **Windows:** if SmartScreen blocks it, click "More info" > "Run anyway".
- Delete any `.venv` folder that came with the zip, then try again. The uv steps above always work.

## Android phone app
The `mobile/` folder is a separate version that installs on an Android phone and keeps its data **on the phone** (IndexedDB). It works offline and does not sync with the computer version.

**Install (one time).** Android only installs web apps from an `https://` address (or `localhost`).
1. Upload the contents of `mobile/` to any static HTTPS host (for example GitHub Pages or Netlify). Only the app's code is uploaded, never your data.
2. Open that address in Chrome on the phone.
3. Menu (⋮) > **Add to Home screen** > **Install**.

To try it without hosting: run `python3 -m http.server 8000 --bind 127.0.0.1 --directory mobile`, connect the phone by USB with USB debugging on, open `chrome://inspect` on the computer, forward port 8000 to `localhost:8000`, then open `http://localhost:8000` on the phone.

**Using it.** Tap **＋ Add** to record a sale, purchase or new item. Tick one or more items in the Dashboard's item list (or tap an item's card) to see only their combined figures and charts. Choose **Custom range** in the date dropdown to set your own From and To dates. The Dashboard highlights what is running out, and the **Forecast** tab lists every item, most urgent first: days left and run-out date at the average daily sales of the last 30 days, and how many to reorder to cover the next 30.

**Backups.** Nothing is backed up automatically. Use **Settings > Save backup file** often and copy the file off the phone. Uninstalling the app or clearing Chrome's site data erases the data.

**Move data from the computer.** In the computer app choose **Transactions > Download for phone app**, send the file to the phone, then use **Settings > Restore from file**. This replaces what is on the phone.

**After changing app files,** change `VERSION` in `mobile/sw.js`, upload again, then close and reopen the app twice.

## Android APK
The APK is the phone app packaged with Capacitor. Data is stored in SQLite inside the app. After every change a backup is also written to `Documents/InventoryTracker/`, which stays after uninstalling. Needs Android 11 or newer for the backup file.

It is built on GitHub Actions (`.github/workflows/apk.yml`), so nothing needs installing on your computer.

**One time: create the signing key** (uses `openssl`, already on a Mac). Keep the `.p12` file somewhere safe: if you lose it, a new APK cannot be installed over the old one without erasing the app's data.

    openssl req -x509 -newkey rsa:2048 -nodes -days 10000 -subj "/CN=Inventory Tracker" -keyout key.pem -out cert.pem
    openssl pkcs12 -export -name androiddebugkey -inkey key.pem -in cert.pem -passout pass:android -out inventory.p12
    base64 -i inventory.p12 | pbcopy
    rm key.pem cert.pem

In the GitHub repository, open **Settings > Secrets and variables > Actions** and add a secret named `KEYSTORE_BASE64` with the copied text.

**Build:** push the code, then **Actions > Build APK > Run workflow**. Download `inventory-apk`, unzip it, copy `app-debug.apk` to the phone and open it. Allow "install unknown apps" when asked. Install later versions over the old one; do not uninstall first.

**Restore:** in the app choose **Settings > Restore from file** and pick the newest file in `Documents/InventoryTracker`.

This is a debug build, meant for your own phone, not for the Play Store.

**Light or dark:** choose under **Settings > Appearance**. Auto follows the phone.

## Sharing between phones (Google Sheet)
Several people can use one set of data, kept in a Google Sheet in your Drive. It is free with a personal Google account, within Google's [daily limits](https://developers.google.com/apps-script/guides/services/quotas). Viewing works offline (last synced data); adding and deleting need internet.

**Set up once (sheet owner)**
1. Create a new Google Sheet, then **Extensions > Apps Script**.
2. Replace `Code.gs` with the contents of `shared-sheet/Code.gs`.
3. Add a script file (**+ > Script**) named `Core` and paste in the contents of `mobile/core.js`.
4. Save. Pick the function `setup`, press **Run** and allow access. Google warns that the app is unverified because it is your own script: **Advanced > Go to project**.
5. **Deploy > New deployment > Web app**. Execute as **Me**, who has access **Anyone**. Copy the address ending in `/exec`.
6. Your key is in the `users` tab of the sheet.

**Connect a phone:** **Settings > Share with others**, enter the address and the key. If the sheet is empty, you are offered to copy that phone's data into it.

**Roles.** An **admin** (you) sees and does everything. A **seller** sees stock quantities and their own sales, and can add sales and delete their own. Purchases, costs and profit are never sent to a seller's phone. The role is in the `role` column of the `users` tab.

**Add a person:** in the sheet, **Inventory > Add seller** or **Add admin** (reload the sheet if the menu is missing). Send them the APK, the address and their key. Do not give them edit access to the sheet.

**Remove a person:** type `no` in their `active` cell in the `users` tab.

**Keys are passwords.** Anyone with the address and a valid key gets that person's access, so never give your admin key to a seller. Deleted entries are kept in the `deleted` tab.

**After changing the script or `core.js`:** paste the new contents, then **Deploy > Manage deployments > Edit > New version**, which keeps the same address.

## Using it
1. The app starts empty. **Add entry > New item**: create each item (code, name, category).
2. **Add entry > Record a purchase** when stock comes in.
3. **Add entry > Record a sale** when you sell. A sale larger than the stock available on its date is rejected, so enter the purchase first. A purchase whose units are already sold cannot be deleted until those sales are.
4. Open the **Dashboard** to see sales, profit and stock. **Transactions** lists entries, lets you delete mistakes, and has the backup download links.

## Your data and backups
Everything is saved in `inventory.db` next to the app. Nothing is sent anywhere. The app only runs on this computer (localhost) and cannot be opened from other devices.

**Automatic protection**
- **Daily backup:** the first time the app starts or you save anything each day, a copy is saved to the `backups` folder (next to `inventory.db`) as `daily-YYYY-MM-DD.db`. The last 30 are kept.
- **Backup before every delete:** a copy named `before-delete-<date>_<time>.db` is saved just before any entry is deleted, so a mistaken delete can be undone. The last 30 are kept.
- SQLite itself is crash-safe, so a power cut while saving will not corrupt the file.

**Manual downloads** (Transactions tab)
- *Download all data (CSV)*: a zip with `items.csv`, `purchases.csv` and `sales.csv`, which open in Excel.
- *Download database file*: a complete copy of `inventory.db`.
Both go to your browser's Downloads folder.

**Restore from a backup**
1. Stop the app (close the terminal window).
2. Copy the backup file you want from `backups/` over `inventory.db`.
3. Start the app again.

**Limit:** `backups/` is on the same computer as the database. If the disk fails or the laptop is lost, both are lost. Now and then, copy `backups/` or a downloaded export to cloud storage or a USB drive. To change the backup folder, edit `BACKUP_DIR` in `db.py`.
# inventory-tracker
