# Nightpost

One place for every mailbox. People connect Gmail, Yahoo, Yandex and their own domain, read and send from all of
them, keep files in their Google storage, and design emails with templates. Administrators run everything from a
panel they can rearrange themselves.

You can change the name, logo, colors and menus in the admin panel under **Customize**. Nothing in the code has to change.

- [Start](#start)
- [Connect mailboxes](#connect-mailboxes)
- [Google: Gmail with one click, Google Drive, sign-in](#google-gmail-with-one-click-google-drive-sign-in)
- [Password resets by email](#password-resets-by-email)
- [The blue tick](#the-blue-tick)
- [What administrators can and cannot see](#what-administrators-can-and-cannot-see)
- [On shared hosting with cPanel](#on-shared-hosting-with-cpanel)
- [Put it on the internet](#put-it-on-the-internet)
- [Back up, update, get back in](#back-up-update-get-back-in)
- [For developers](#for-developers)

## Start

You need [Node.js](https://nodejs.org) 22 or newer, and MySQL 8. MariaDB 10.4 or newer works too, which is what
XAMPP calls MySQL.

Open a terminal in this folder and install the packages:

```bash
npm install
```

Answer a few questions. This checks your MySQL login, creates the database, writes the `.env` file, sets up the
first administrator and builds the app:

```bash
npm run setup
```

Start it:

```bash
npm start
```

Open <http://localhost:3000> and sign in with the address and password you chose. An administrator can use the app
like everyone else, and finds the **Admin panel** in the menu on the left.

**With XAMPP:** start MySQL in its control panel. The user is `root` and the password is empty. XAMPP accepts only
1 MB at once, which is too little for templates with pictures: press *Config*, open `my.ini`, set
`max_allowed_packet=64M` below `[mysqld]`, and restart MySQL.

**On Ubuntu or Debian,** the MySQL user `root` has no password. Make a user for the app first, and give its name and
password to the setup:

```bash
sudo mysql -e "CREATE USER 'nightpost'@'localhost' IDENTIFIED BY 'choose-a-password'; GRANT ALL PRIVILEGES ON nightpost.* TO 'nightpost'@'localhost'"
```

### Or with Docker

This starts the app together with a MySQL server of its own. Copy the example settings:

```bash
cp .env.example .env
```

Open `.env` in an editor and fill in `DB_PASSWORD`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Then:

```bash
docker compose up -d
```

## Connect mailboxes

Everyone adds their own mailboxes under **Settings, Mailboxes**, as many as the administrator allows (20 at first).
Administrators can also add one for somebody else. The app shows these steps too.

| Service | What it needs |
| --- | --- |
| Gmail | Turn on [2-Step Verification](https://myaccount.google.com/signinoptions/twosv), then make an [app password](https://myaccount.google.com/apppasswords). It has 16 letters. Or connect with one click, once [Google is set up](#google-gmail-with-one-click-google-drive-sign-in). |
| Yahoo | Make an app password under [Account security](https://login.yahoo.com/account/security). |
| Yandex | In Yandex Mail, open Settings, *Email clients*, and allow access by IMAP with app passwords. Then make an [app password](https://id.yandex.com/security/app-passwords) for Mail. |
| Your own domain | The address and its normal password. The servers are found by themselves in most cases; otherwise your mail host can tell you the IMAP and SMTP server. |

The normal password of a Gmail, Yahoo or Yandex account never works in other apps. That is a rule of these services.
Outlook.com, Hotmail and Microsoft 365 cannot be connected, because Microsoft no longer lets other apps sign in with a password.

## Google: Gmail with one click, Google Drive, sign-in

The app works without this. Gmail then uses app passwords, and files are kept inside the mailbox, in a folder called
*File storage*. In a Gmail account that is the same storage space Google Drive uses.

With your own Google client, people can connect Gmail with one click, work with everything in their Google Drive,
open Word and Excel files in Google Docs and Sheets, and sign in with Google. Your site needs an address with
`https`; only `localhost` may do without.

1. Open the [Google Cloud console](https://console.cloud.google.com/), create a project, and switch on the **Gmail API** and the **Google Drive API** in the API library.
2. Open **Google Auth Platform** and fill in *Branding*. Under *Audience*, choose *External* and add everyone who will use it as a test user.
3. Under *Data Access*, add the scopes `https://mail.google.com/` and `https://www.googleapis.com/auth/drive`.
4. Under *Clients*, create a client of the type **Web application**. As redirect address, enter `https://your-address/api/auth/google/callback`. The admin panel shows the exact address under **Settings, Google**.
5. Copy the client ID and the secret into the admin panel. Google shows the secret only once. Changes can take a few minutes, sometimes hours, to work.

Google decides how many people may use your client:

| Status in *Audience* | Who can use it |
| --- | --- |
| Testing | Up to 100 test users you add by hand. Every connection ends after 7 days and has to be made again. |
| In production, not reviewed | Up to 100 people in total. Connections last, but Google shows each of them a warning first. |
| In production, reviewed | Everyone. Reading mail and all of Drive are *restricted* permissions, so Google [reviews the app](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification). That can take several weeks, and an app like this one, with a server, also has to pass a security assessment by an approved company every 12 months. |
| Internal | Everyone in your own Google Workspace organization, without a review. |

## Password resets by email

The app needs a mailbox of its own to send reset links, invitations and notices. Set it in the admin panel under
**Settings, Outgoing mail of this site**, and send yourself a test message there. Until then, administrators can
give someone a new password or a reset link by hand.

2-step verification works with every authenticator app. A password reset never switches it off. If someone has lost
both their phone and their recovery codes, an administrator can turn it off for them.

## The blue tick

People ask for the tick for one of their addresses, with a reason and, if you like, a document. Administrators approve
or decline, or give the tick directly without a request. The tick then appears:

- in the app, next to the sender's name, once it is certain that a message really comes from that address
- on a public page of your site that anyone can open to check the address
- in the signature of outgoing mail, as a small badge that links to that page, if its owner wants it

It does **not** appear in the inbox of Gmail, Yahoo or other apps, because they decide themselves whom they mark.
Gmail, for example, shows its own blue checkmark only for domains with a
[Verified Mark Certificate](https://knowledge.workspace.google.com/admin/security/set-up-bimi), which needs a registered trademark.

Documents are deleted 30 days after your answer.

## What administrators can and cannot see

Administrators can add, change, suspend and delete users, give them new passwords, connect, test and remove their
mailboxes, add, rename and delete stored files, write templates for them, answer their requests, search and delete records, and
export everything as CSV or JSON.

Passwords are different. Login passwords are stored in a form that nobody can turn back. Passwords and access keys of
mailboxes are encrypted, because the app needs them to fetch mail. Administrators can replace them, but nobody can
read them, and no export contains them. The panel shows only that one is saved and since when.

Administrators also cannot open other people's messages or files. They see addresses, names, sizes, numbers and dates.

## On shared hosting with cPanel

There is a package of its own for this, `nightpost-cpanel.zip`. Everything the app needs is inside, so nothing has to be
installed over there, and it is set up in the browser. The hosting plan has to offer **Setup Node.js App** in cPanel,
with Node.js 22 or newer.

The package is not in this repository. Make it on your own computer, and again after every change in the code:

```bash
npm install
```

```bash
npm run cpanel
```

Then follow [INSTALL.txt](hosting/cpanel/INSTALL.txt), which is also in the package.

The files in this folder can't be uploaded as they are: cPanel starts apps in an older way that needs the package.

Outside its own folder the app changes one file, the `.htaccess` of its address. If the rules of another website count
there, it writes `RewriteEngine Off` above the lines of cPanel, because rules such as those of WordPress would catch its
requests ([web-folder.ts](server/hosted/web-folder.ts)).

## Put it on the internet

1. Run `npm run setup` on the server, with the real address (`https://mail.example.com`), and say yes to running behind a web server.
2. Add `HOST=127.0.0.1` to the `.env` file, so that nobody can go around the web server.
3. Keep the app running. On Linux, save this as `/etc/systemd/system/nightpost.service` and correct the folder and the user:

   ```ini
   [Unit]
   Description=Nightpost
   After=network-online.target mysql.service

   [Service]
   WorkingDirectory=/opt/nightpost
   ExecStart=/usr/bin/node dist/server/index.js
   User=nightpost
   Restart=always

   [Install]
   WantedBy=multi-user.target
   ```

   ```bash
   sudo systemctl enable --now nightpost
   ```

4. Put a web server with a certificate in front. With [Caddy](https://caddyserver.com), which gets the certificate itself, this is the whole `Caddyfile`:

   ```
   mail.example.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```

   With Nginx:

   ```nginx
   server {
       listen 443 ssl;
       server_name mail.example.com;
       ssl_certificate     /etc/letsencrypt/live/mail.example.com/fullchain.pem;
       ssl_certificate_key /etc/letsencrypt/live/mail.example.com/privkey.pem;

       # A little more than the largest file allowed in the admin panel, which is 100 MB at first.
       client_max_body_size 110m;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_read_timeout 10m;
       }
   }
   ```

With Docker, set `APP_URL` to the real address and `TRUST_PROXY=1` in `.env`, and change the port line in
`docker-compose.yml` to `'127.0.0.1:${PORT:-3000}:3000'`.

Your server has to be allowed to reach other mail servers on the ports 993, 465 and 587. Some hosting companies block
the last two until you ask. Run one copy of the app per database.

Who may join is up to you: under **Settings, Who can join**, let anyone sign up, approve each person first, or close
the sign-up page so that only administrators create users.

Every setting of the `.env` file is explained in [.env.example](.env.example).

## Back up, update, get back in

**Back up** three things together: the database, the `data` folder, and the `.env` file. The key that protects saved
mailbox passwords is `APP_SECRET` in `.env` or `data/secret.key`. Without it, every mailbox has to be connected again.
Keep the copy somewhere safe, because whoever has all three can read those passwords.

```bash
mysqldump --single-transaction -u nightpost -p nightpost > nightpost.sql
```

**Update:** replace the files, but keep `.env` and `data`. Then run the following and start the app again. It brings
the database up to date by itself.

```bash
npm install
```

```bash
npm run build
```

**Locked out?** These commands work without the admin panel. With Docker, put `docker compose exec app` in front.

```bash
npm run admin -- list
```

```bash
npm run admin -- password you@example.com
```

```bash
npm run admin -- two-factor-off you@example.com
```

```bash
npm run admin -- create new-admin@example.com
```

## For developers

Everything is TypeScript: an Express server, a React interface built with Vite, and the types both share.

```bash
npm run dev
```

This opens the interface on <http://localhost:5173> and restarts the server whenever a file changes.

```bash
npm run typecheck
```

```bash
npm test
```

Some tests need MySQL and are skipped without it. They empty the database they use, so it has its own name:
`nightpost_test`, or whatever `TEST_DB_NAME` says. The user from your `.env` file needs access to it.

| Folder | What is in it |
| --- | --- |
| `server/mail` | IMAP and SMTP: connecting, reading, sending, watching for new mail |
| `server/storage` | Files in Google Drive or inside a mailbox |
| `server/templates` | Ready-made templates and the import of HTML, ZIP files and web pages |
| `server/admin`, `server/auth` | The admin panel's data; sign-in, 2-step verification, resets |
| `server/db/migrations.ts` | All tables. Add a new entry at the end to change them. |
| `server/lib/html*.ts` | Cleans HTML from others, in a separate thread with a time limit |
| `server/hosted.ts`, `server/hosted`, `hosting/cpanel` | What only the cPanel package uses: its start, the setup in the browser, its guide |
| `shared` | Types, settings and the template builder, used by both sides |
| `web/src` | The interface: `pages`, `parts` they share, `ui` building blocks, `styles` |
| `tests` | Run with `npm test` |
