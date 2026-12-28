---
title: Deploying a Next.js/React/Express App on EC2
date: 2025-10-15
topic: Technology
lead: >-
  A complete guide to putting a Node app on an Ubuntu EC2 instance with Nginx,
  PM2 and HTTPS, including why each step exists and how to check that it worked.
---

Most deployment guides are a list of commands to paste. That works until one of
them fails, and then you are left with a "502 Bad Gateway" page and no idea
which of the last twenty commands caused it. The commands are the easy part of a
deployment. What helps you fix one is knowing which program is supposed to be
listening where, and who hands the request to whom.

So this guide does both. We'll take a Next.js app called `my-app` from a Git
repository to a public HTTPS address on an Ubuntu EC2 instance, and at each step
we'll look at why it exists and how to check it before moving on. React, Vite
and Express apps follow the same path with a different start command, and there
is a table for those near the end. After that come redeploying, the failures you
are most likely to meet, and what this setup doesn't give you.

## How a request reaches your app

On your laptop, `npm start` is enough: the app listens on port 3000 and you open
`http://localhost:3000`. You could do the same on a server and tell people to
visit port 3000, but you would have no HTTPS and an ugly address, and the site
would disappear when you closed your terminal. Each piece we add fixes one of
those problems.

![Request path: the browser looks up the domain in DNS, connects through the security group to Nginx on ports 80 and 443, and Nginx forwards to the app on 127.0.0.1:3000, which PM2 starts and restarts](/assets/images/writing/aws-ec2-request-path.svg)

1. The browser asks **DNS** for the IPv4 address behind your domain.
2. It connects to that address on port 443 (HTTPS) or port 80 (HTTP). The
   **security group**, which is the AWS firewall around the instance, decides
   whether the connection gets in at all.
3. **Nginx** accepts it, handles the encryption, and makes a second, plain HTTP
   request to your app on `127.0.0.1:3000`. A server that stands in front and
   forwards like this is called a **reverse proxy**.
4. Your app answers Nginx, and Nginx answers the browser.

**PM2** is missing from that list because no request passes through it in this
setup. It starts the app, watches the process, and starts it again if it
crashes. When something breaks, that tells you where to look: Nginx's logs are
about connections, and PM2's logs are about your code.

## Before you start: the instance and its firewall

You need a running Ubuntu instance that you can reach over SSH. In its security
group, allow these inbound ports:

| Port | Who can connect      | What it is for                             |
| ---- | -------------------- | ------------------------------------------ |
| 22   | Your own IP, ideally | SSH                                        |
| 80   | Anywhere             | HTTP, and proving you own the domain later |
| 443  | Anywhere             | HTTPS                                      |

Leave port 3000 closed. Nginx reaches the app from inside the machine, so
opening it would only give visitors a way around Nginx and HTTPS.

The public IPv4 address that an instance gets by default changes when you stop
and start it, which would leave your domain pointing at an address you no longer
hold. If you plan to keep the site, attach an **Elastic IP**, which stays the
same until you release it.

## 1. Update the server and install Nginx

A new instance comes from an image that may be months old. `update` refreshes
the list of available packages, and `upgrade` installs the newer versions,
including security fixes. Then we install Nginx.

```sh
sudo apt-get update
sudo apt-get upgrade
sudo apt-get install nginx
```

On Ubuntu, Nginx starts by itself after installation, so there is already
something to check. Do it from both sides:

```sh
systemctl status nginx        # should say "active (running)"
curl -I http://127.0.0.1      # from the server: should answer 200 OK
```

Now open `http://<public-ipv4>` in your browser. You should see the "Welcome to
nginx!" page. If `curl` works on the server but the browser hangs, Nginx is fine
and the security group is blocking port 80. This is the cheapest moment to find
that out, because there is nothing else that could be wrong yet.

## 2. Install Node and get your code

Ubuntu's own Node package is often older than what your framework needs, so we
use NVM, which installs whichever version you ask for in your home directory.
The version below is 20.15.1. Use the one you develop with, or a newer LTS
release, so that the server and your laptop behave the same way.

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.3/install.sh | bash
source ~/.bashrc
nvm install 20.15.1
nvm use 20.15.1
```

The `source` line matters because the installer adds NVM to `~/.bashrc`, which
your current shell read before NVM existed. Check with `node -v`, which should
print `v20.15.1`.

### Give the server access to the repository

If the repository is private, GitHub needs a way to recognise the server. We
create an SSH key pair: the private half stays on the server, and GitHub gets
the public half.

```sh
ssh-keygen -t rsa -b 4096 -C "your_email@example.com" -f ~/.ssh/id_rsa -N ""
eval "$(ssh-agent -s)"
ssh-add ~/.ssh/id_rsa
cat ~/.ssh/id_rsa.pub
```

`-N ""` creates the key without a passphrase, so `git pull` never stops to ask
for one. The last command prints the public key. Add it to your GitHub account
settings under SSH keys, then test it with `ssh -T git@github.com`, which should
greet you by username.

> Note: a key on your account can reach every repository you can. If the server
> needs only one, add the key as a deploy key in that repository's settings
> instead. Then a compromised server exposes a single project.

### Clone and build

Use the SSH form of the URL (`git@github.com:you/my-app.git`). With the
`https://` form, Git ignores the key you just made and asks for credentials.

```sh
git clone <repo-url>
cd <project-folder-name>
npm i
npm run build
```

The build turns your source into the optimised files that production will serve.
Your `.env` file is normally not in Git, so create it on the server _before_
building. Next.js copies `NEXT_PUBLIC_` variables into the browser code at build
time, and adding them later has no effect until you build again.

Before going further, run the app by hand with `npm start`. Then open a second
SSH session and ask for a page:

```sh
curl -i http://127.0.0.1:3000
```

If nothing is listening on the port, the answer looks like this:

```
curl: (7) Failed to connect to 127.0.0.1:3000 after 0 ms: Could not connect to server
```

When the app is up you get a status line and some headers. This is the output
from a tiny Node server standing in for `my-app`:

```
HTTP/1.1 200 OK
Date: Mon, 28 Dec 2026 10:51:44 GMT
Connection: keep-alive
Keep-Alive: timeout=5
Content-Length: 18

hello from my-app
```

Remember this command. It asks the app directly, with Nginx out of the picture,
so it is the quickest way to tell which half of the system is broken. Stop the
app with Ctrl+C once it answers.

## 3. Point Nginx at your app

Right now Nginx answers on port 80 with its welcome page, and your app answers
on port 3000 where nobody outside can reach it. We need to join the two. Create
the file `/etc/nginx/sites-available/{folder_name}` with
`sudo nano /etc/nginx/sites-available/{folder_name}`, replacing `{folder_name}`
with your project's name, and put this in it:

```nginx
server {
    listen 80;
    server_name your_domain_name_or_public_ipv4;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

- `server_name` is how Nginx chooses between sites. One server can host many
  domains on the same port, and Nginx compares this value with the `Host` header
  the browser sends.
- `proxy_pass` is where matching requests go. The port has to be the one your
  app listens on.
- `proxy_http_version` and the `Upgrade` and `Connection` headers let WebSocket
  connections through. A WebSocket starts as an HTTP/1.1 request that asks to be
  upgraded, and Nginx doesn't forward that request unless you tell it to.
- `Host $host` passes on the domain the visitor typed. Without it your app would
  see `127.0.0.1:3000`, which breaks things like redirects and generated links.
- `proxy_cache_bypass` stops upgraded connections from being answered out of a
  cache, if you ever turn one on.

Because Nginx makes its own connection to the app, your code sees every visitor
as coming from `127.0.0.1`. If you need the real address or need to know whether
the visitor used HTTPS, for rate limiting or secure cookies for example, add
these lines next to the other headers:

```nginx
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

Express also needs `app.set("trust proxy", 1)` before it will use them.

### Enable the site

Ubuntu's Nginx only loads what is in `sites-enabled`. Keeping the real file in
`sites-available` and linking to it means you can switch a site off by removing
the link, without losing the configuration.

```sh
sudo ln -s /etc/nginx/sites-available/{folder_name} /etc/nginx/sites-enabled
sudo nginx -t
sudo service nginx restart
```

Never skip `nginx -t`. It checks the configuration without applying it, and if
there is a missing semicolon it names the file and line. If you restart with a
broken file, Nginx stops and doesn't come back, and any other site on that
server goes down with it.

To check this step, open the site in the browser. You should get **502 Bad
Gateway**, and here that is good news. It means Nginx picked your configuration
and tried to reach port 3000, where nothing is running because we stopped the
app. If you still see the welcome page, the request didn't match your
`server_name` and went to the default site.

## 4. Keep the app running with PM2

We could fix that 502 with `npm start`, but the app would be tied to your SSH
session and stop soon after you disconnect. It would also stay down after a
crash. PM2 runs it in the background and restarts it when it exits.

```sh
npm i -g pm2
pm2 start npm --name "my-app" -- start
```

Everything after `--` is passed to `npm`, so this runs `npm start` under the
name `my-app`. Run it from the project folder, since that is where `npm` looks
for `package.json`. Then check it:

```sh
pm2 list                        # status should be "online"
curl -I http://127.0.0.1:3000   # the app, directly
curl -I http://127.0.0.1 -H "Host: your_domain_name"   # through Nginx
```

Look at the restart counter in `pm2 list` as well as the status. An app that
crashes on startup can show as online for a moment each time PM2 revives it, and
a climbing counter gives it away. `pm2 logs my-app` will show the error.

PM2 itself is only a process, so a reboot would take it and your app down. Two
more commands fix that:

```sh
pm2 startup   # prints a sudo command: copy it and run it
pm2 save      # remembers the apps that are running now
```

The first registers PM2 with systemd so it starts at boot, and the second saves
the list of apps it should bring back. Run `pm2 save` again whenever that list
changes. The startup script contains the path to your current Node version, so
if you move to another one with NVM, run `pm2 startup` again.

## 5. Turn on HTTPS

The site now works over plain HTTP, which means anyone on the network path can
read or change the traffic. HTTPS needs a certificate, and a certificate
authority will only give you one if you can prove that you control the domain.

That is why DNS comes first. Before this step, make sure your domain's DNS (in
AWS Route 53, for example) has an A record pointing to the instance's public
IPv4 address, and that it has taken effect:

```sh
dig +short your_domain_name     # should print your instance's IP
```

Then let Certbot do the rest:

```sh
sudo apt update
sudo apt install certbot python3-certbot-nginx -y
sudo certbot --nginx -d your_domain_name
```

Certbot asks Let's Encrypt for a certificate. Let's Encrypt replies with a
challenge, and then visits your domain on port 80 to see whether this server can
answer it. If DNS points elsewhere or port 80 is closed, the visit fails and so
does the command. If it succeeds, the `--nginx` plugin edits the file you wrote
in step 3 to listen on 443 with the new certificate and to redirect HTTP
visitors to HTTPS. Add `-d www.your_domain_name` if you want both names covered,
and list both in `server_name` too.

These certificates are short-lived on purpose, and the package installs a timer
that renews them. Test the renewal now, while you are here to fix it:

```sh
sudo certbot renew --dry-run
curl -I https://your_domain_name
```

At this point the whole path in the diagram is working.

## Start commands for other apps

Nginx only cares that something answers on the port in `proxy_pass`, so for a
different framework you change the PM2 command and leave the rest alone.

| Framework         | PM2 command                                           |
| ----------------- | ----------------------------------------------------- |
| Vite project      | `pm2 start npm --name "vite-app" -- run preview`      |
| Next.js server    | `pm2 start npm --name "next-app" -- start`            |
| Create React App  | `pm2 start "serve -s build -l 3000" --name react-app` |
| Express.js server | `pm2 start server.js --name "express-api"`            |

Three of them need some attention:

- **Vite** previews on port 4173 by default. Either change `proxy_pass` to match
  or set `preview.port` to 3000 in `vite.config`, along with `preview.host` as
  `127.0.0.1`. Recent versions also reject unknown domains until you list yours
  in `preview.allowedHosts`.
- **Create React App** needs the `serve` package, which you install with
  `npm i -g serve`. The `-s` flag sends unknown paths to `index.html`, so that
  refreshing a client-side route doesn't return a 404.
- **Express** listens wherever your code says. Check that the port in
  `app.listen` is the one in `proxy_pass`.

A Vite or Create React App build is a folder of static files, so it doesn't need
a Node process at all. Vite's documentation says `preview` isn't meant to be a
production server. For a real site, you can point Nginx's `root` at the build
folder and use `try_files $uri $uri/ /index.html;` to get the same behaviour as
`-s`, with nothing for PM2 to keep alive.

## Redeploying after a change

Pushing to GitHub changes nothing on the server. You pull the new code, install
any new dependencies, build again and restart:

```bash
cd <project-folder-name>
git pull
npm i
npm run build

pm2 list
pm2 restart <app_name_or_id>
pm2 list
pm2 logs <app_name_or_id>   # if something looks wrong
```

The restart is needed because the running process loaded the old build into
memory. The first `pm2 list` gives you the name or id, and the second confirms
that the app came back and stayed up. If the build fails, stop there and don't
restart until you have fixed it.

This is a simple method with a small gap in it. The build overwrites files that
the running app is still using, and the restart takes a moment, so a visitor at
the wrong time can see an error. For a personal project that is usually fine.
When it isn't, build each release in its own folder and switch over once it is
ready.

## When something breaks

Work along the path from the outside in, and find the first piece that doesn't
answer. The symptom usually tells you where to start.

| What you see                  | Likely cause                                           | What to check                                |
| ----------------------------- | ------------------------------------------------------ | -------------------------------------------- |
| Browser hangs, then times out | Security group is blocking the port, or the IP changed | Inbound rules, `dig +short your_domain_name` |
| Connection refused            | Nginx isn't running                                    | `systemctl status nginx`, `sudo nginx -t`    |
| "Welcome to nginx!"           | `server_name` doesn't match, or the site isn't enabled | `ls -l /etc/nginx/sites-enabled`             |
| 502 Bad Gateway               | App is down or on another port                         | `pm2 list`, `curl -i http://127.0.0.1:3000`  |
| 504 Gateway Timeout           | App accepted the request but took too long             | `pm2 logs`                                   |
| 413 Request Entity Too Large  | Upload is over Nginx's 1MB default                     | Raise `client_max_body_size`                 |
| Build ends with `Killed`      | The instance ran out of memory                         | `free -h`                                    |
| Site is gone after a reboot   | PM2 wasn't set to start at boot                        | `pm2 startup`, `pm2 save`                    |

For anything Nginx reports, the reason is in its error log:

```sh
sudo tail -f /var/log/nginx/error.log
```

A 502 there usually says `connect() failed (111: Connection refused)` followed
by the address Nginx tried. Compare that with what is really listening, using
`sudo ss -ltnp`. If Nginx is trying 3000 and your app is on 4173, you have found
it.

The memory failure is common on the smallest instances, because a production
build can need more RAM than the app does when it runs. You can use a bigger
instance, build somewhere else and copy the result over, or add a swap file so
the system can use disk as slow extra memory:

```sh
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
```

This lasts until the next reboot. To keep it, add `/swapfile none swap sw 0 0`
to `/etc/fstab`.

## A static PHP site

For reference, here is the Nginx file for a PHP site. There is no app listening
on a port this time, so there is no `proxy_pass` to a Node process and no need
for PM2.

```nginx
server {
    listen 80;
    server_name your_domain_name_or_public_ip;

    root /var/www/html;
    index index.php index.html;

    location / {
        try_files $uri $uri/ =404;
    }

    location ~ \.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:/var/run/php/php8.1-fpm.sock;
    }
}
```

Nginx serves ordinary files straight from `root` and returns a 404 if there is
no match. Requests ending in `.php` go to PHP-FPM, a separate service that runs
PHP code, over a Unix socket instead of a port. The socket's name includes the
PHP version, so check yours with `ls /var/run/php/`. A wrong name here gives you
the same 502 as a Node app that isn't running, and for the same reason.

## What this setup does not give you

This is one machine. If it goes down, the site goes down, and PM2 can restart a
crashed process but can't do anything about a lost instance. Security updates,
disk space and backups are your job too, and so is every deploy until you
automate it. Managed platforms charge you to take that work away, and once you
need several servers you will want a load balancer in front of them.

In return you get a server you understand, where every part can be inspected.
The browser finds the machine through DNS, the security group lets it in, Nginx
takes the request and hands it to your app, and PM2 makes sure the app is there
to receive it. When something fails, ask each of them in turn, and the one that
doesn't answer is the one to fix.
