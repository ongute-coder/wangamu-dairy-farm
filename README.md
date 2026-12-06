# Wangamu Dairy Farm

Farm records for phone and laptop. **It works with no internet.** Everything is saved on the device, and when a device is online it shares records with your other devices.

- Record milk (per cow, morning/midday/evening), cows (age, breed, calves, service, medicine) and costs
- Income, expenses and estimated profit for today, 7 days or 30 days
- **Send a report:** email it, share a spreadsheet (CSV) file, or copy it into WhatsApp
- **Sync between devices** with no accounts. Records carry no names, phone numbers or device details, so an entry can never be traced to a phone
- **Backup file** for moving records between devices with no internet at all
- Install on Android as an **APK**, or on a laptop/phone from a web address

## What is in this folder

| Folder / file | What it is |
| --- | --- |
| `www/` | The app itself (this is what gets hosted and what goes inside the APK) |
| `worker/worker.js` | Free cloud sync service (Cloudflare). Paste-in, no coding |
| `server.js` | Alternative sync service for a laptop/PC or any Node.js host |
| `mobile/` + `.github/workflows/` | Builds the Android APK for free on GitHub |
| `tests/` | Automatic checks (`npm test`) |

---

## Free setup (about 30 minutes, once)

You need two free accounts: **Cloudflare** (hosting + sync) and **GitHub** (builds the APK).

### Step 1. Create the sync service (Cloudflare, free)

This is what lets the phones and the laptop share records.

1. Sign in at dash.cloudflare.com, then open **Storage & Databases > KV** and press **Create** a namespace. Name it `wangamu-farm`.
2. Open **Compute (Workers) > Create > Start with Hello World**. Name it `wangamu-farm-sync`, press **Deploy**, then **Edit code**.
3. Delete everything in the editor, paste the whole content of `worker/worker.js`, and press **Deploy**.
4. In the Worker, open **Settings > Bindings > Add > KV namespace**. Variable name: `FARM_KV`. Choose `wangamu-farm`. Save.
5. Open **Settings > Variables and Secrets > Add**. Type **Secret**, name `FARM_SYNC_TOKEN`, value: a private code of your own, at least 8 characters (for example three random words and a number). **Deploy**.
6. Copy the Worker address (looks like `https://wangamu-farm-sync.yourname.workers.dev`). Opening it should say "sync service is running".

Your **sync address** is that web address and your **sync code** is the secret from step 5. Keep the code private: anyone who has both can read the farm records.

### Step 2. Put the web app online (laptop and phone browser)

1. In Cloudflare open **Workers & Pages > Create > Pages > Upload assets** (direct upload).
2. Name it `wangamu-dairy`, drag in the **`www`** folder from this project, and press **Deploy**.
3. You get an address like `https://wangamu-dairy.pages.dev`. Open it on the laptop in Chrome or Edge and press the **Install** icon in the address bar. On Android Chrome use the menu > **Install app**. On iPhone use Safari > Share > **Add to Home Screen**.

After the first visit the app opens without internet.

*Alternative:* GitHub Pages does the same (the `pages.yml` workflow is included) but needs a public repository on the free plan. Only app code is public, never farm data.

### Step 3. Get the Android APK (GitHub, free)

1. Create a free account at github.com and a **new repository** (any name, for example `wangamu-dairy`).
2. Upload this whole project into it (**Add file > Upload files**, drag everything including the hidden `.github` folder; or ask Claude to help push it).
3. Open the repository's **Actions** tab, choose **Build Android APK** on the left, press **Run workflow**.
4. After about 5 to 8 minutes the run turns green. Open it and download **Wangamu-Dairy-APK** at the bottom. Unzip it to get `Wangamu-Dairy-Farm.apk`.
5. Send the APK to each phone (WhatsApp, email, USB). Open it and allow **Install unknown apps** when Android asks.

Later updates: run the workflow again and install the new APK over the old one. Your records stay, because every build uses the same signing key (`mobile/wangamu-debug.keystore.b64`).

### Step 4. Connect the devices

1. On the first device open the app, tap the gear icon, enter the **sync address** and **sync code**, and press **Connect and sync**.
2. Press **Send a setup link to another device** (web) or send the address and code (APK). On other devices open the link, or type the same two values in the gear screen.
3. The dot at the top turns green: **All devices synced**.

Add a cow or milk on any device and it appears on the others within a minute (or immediately when the app is opened).

---

## Everyday use

- **Offline:** record normally. Changes wait on the phone and sync by themselves when internet returns.
- **Mistakes:** tap the **✕** on a milk or expense row to delete it. Delete spreads to every device.
- **Send a report:** tap **Report** (envelope). Choose the period, type the email, then **Email report** (opens your email app), **Send spreadsheet file** (CSV with every line, opens in Excel or Google Sheets), or **Copy text** for WhatsApp.
- **Backup:** gear icon > **Save backup file** and send it to yourself. On another device, **Add records from file** merges it in, and nothing is overwritten.
- **Same cow edited on two devices at once:** the most recent edit is kept.

## About privacy and "tracing" the phone

- No record stores who or what device entered it. The app has no logins and no device ID, and the server code removes anything that is not a farm fact.
- The server code does not log IP addresses. Cloudflare, like any internet host, sees connection details for its own security; the farm owner does not get them through this app.
- The flip side: nobody can be held to account for an entry from the data. If you later want to know which worker entered what, that needs a new "entered by" feature, and the workers should be told.
- The sync code protects the data: treat it like a bank PIN and change it (Cloudflare secret + each device) if a phone is lost. A lost phone also holds a copy of the records, so use a phone screen lock.

## Free limits to know

- Cloudflare free plan: about 1,000 sync saves per day and 100,000 reads per day. This app only saves when something changed, so a farm with several devices stays far inside the limits.
- The app cannot send an email by itself (that would need a paid email service). It opens your email app with the report ready, which works everywhere and costs nothing.
- The APK is for installing directly (sideloading), not for the Play Store.

## Run on a laptop only (no cloud)

Install Node.js 18+. In this folder:

```
set FARM_SYNC_TOKEN=choose-a-private-code     (Windows: PowerShell uses $env:FARM_SYNC_TOKEN='...')
node server.js
```

Open `http://localhost:4173`. Phones on the same Wi-Fi use `http://LAPTOP-IP:4173` as the sync address. Records are kept in `farm-records.json` next to the app, so back that file up. Plain-HTTP addresses work for syncing but a phone only installs the app from `https://` addresses (use the APK instead). Many free Node hosts delete files on restart, so for internet hosting the Cloudflare steps above are the safer free choice.

## For developers

`npm test` runs the sync checks (server and Cloudflare Worker, including merge, delete, privacy and write-limit tests). Rules shared by app and servers live in `www/farm-core.js`; `worker/worker.js` carries a copy because Workers are bundled separately.
