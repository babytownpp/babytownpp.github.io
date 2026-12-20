# Automatic weekly backup to Google Drive

This makes the same file as Home → **Download backup**, every week, and saves it in the
**Backup system** folder of the Google Drive of **babytown.pp@gmail.com**. No computer or phone
needs to be on: Google runs it.

- File name: `backup-baby-town-YYYY-MM-DD.json` (the same as a downloaded backup)
- When: every Sunday around 21:00 (Cambodia time)
- Restore: Settings → Backup → **Restore from backup**, and pick the file from Drive, as today
- After each run the Home page shows the backup as done, so the "last backup was … days ago" box goes away

## Setup (about 5 minutes, once)

Do all of this signed in as **babytown.pp@gmail.com**.

1. **Check access to Firebase.** Open <https://console.firebase.google.com>, project
   **babytown-55b45** → ⚙ Project settings → **Users and permissions**. babytown.pp@gmail.com should
   be listed as **Owner** or **Editor**. (If it is not, see "Another way to sign in" below.)
2. **Make the script.** Open <https://script.google.com> → **New project**. Name it
   `Baby Town backup`.
3. **Paste the code.** Replace everything in `Code.gs` with the content of
   [`Code.gs`](Code.gs) from this folder.
4. **Paste the settings file.** ⚙ Project Settings → tick **Show "appsscript.json" manifest file in
   editor**. Back in the Editor, open `appsscript.json` and replace it with the content of
   [`appsscript.json`](appsscript.json). Click 💾 Save.
5. **Make the first backup.** At the top choose the function **testBackup** → **Run**. Google asks
   for permission: **Review permissions** → choose babytown.pp@gmail.com → **Advanced** →
   **Go to Baby Town backup (unsafe)** → **Allow**. (Google says "unsafe" only because you wrote the
   script yourself and did not send it to Google for review.)
   The log at the bottom shows how many lines, orders and schemes were saved. Open Drive and check
   the new file in **Backup system**.
6. **Turn on the weekly run.** Choose the function **installWeeklyTrigger** → **Run**. Done.

If a weekly run ever fails, Google emails babytown.pp@gmail.com about it.

## Change something later

- **Another day or hour:** change `weekDay` / `hour` at the top of `Code.gs`, then run
  **installWeeklyTrigger** again.
- **Delete old backups automatically:** ⚙ Project Settings → Script properties → add `KEEP_DAYS`
  with for example `365`. Without it, every backup is kept.
- **Another folder:** add the Script property `FOLDER_ID` with the folder id (the last part of the
  folder's Drive link). Without it, the script uses the folder named **Backup system** and makes it
  if it is missing.
- **Stop the automatic backups:** run **removeTriggers**.

## Another way to sign in

If babytown.pp@gmail.com cannot be made Owner or Editor of the Firebase project, the script can read
the data as a user of the apps instead:

1. In the apps, a General Manager makes an active user for the backup and gives it a Firebase
   email and password.
2. In the script: ⚙ Project Settings → Script properties → add `BACKUP_EMAIL` and
   `BACKUP_PASSWORD` with that email and password.
3. Run **testBackup** again.

## Keep the folder private

A backup has all the data of the apps, including the users (PINs are stored scrambled). Do not share
the **Backup system** folder with anyone who should not see everything.
