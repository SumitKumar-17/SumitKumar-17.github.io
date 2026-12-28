---
title: Deploying a Next.js/React/Express App on EC2
date: 2025-10-15
topic: Technology
lead: >-
  Take a Next.js, React or Express app from your laptop to a public HTTPS
  address on an Ubuntu EC2 instance, using Nginx and PM2.
---

Your app runs on your laptop. You want it on the internet, with a real domain
and HTTPS.

This guide does that on an Ubuntu EC2 instance. Two tools do most of the work:

- **PM2** keeps your app running and restarts it if it crashes.
- **Nginx** takes requests on port 80 and passes them to your app.

## 1. Update the server and install Nginx

```sh
sudo apt-get update
sudo apt-get upgrade
sudo apt-get install nginx
```

## 2. Install Node and get your code

Install Node with NVM, then create an SSH key so the server can read your
repository.

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.3/install.sh | bash
source ~/.bashrc
nvm install 20.15.1
nvm use 20.15.1

ssh-keygen -t rsa -b 4096 -C "your_email@example.com" -f ~/.ssh/id_rsa -N ""
eval "$(ssh-agent -s)"
ssh-add ~/.ssh/id_rsa
cat ~/.ssh/id_rsa.pub
```

The last command prints your public key. Add it in your GitHub account settings,
then clone and build.

```sh
git clone <repo-url>
cd <project-folder-name>
npm i
npm run build
```

## 3. Point Nginx at your app

Save this as `/etc/nginx/sites-available/{folder_name}`, replacing
`{folder_name}` with your project's name.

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

Enable the site, check the file for mistakes, and restart Nginx.

```sh
sudo ln -s /etc/nginx/sites-available/{folder_name} /etc/nginx/sites-enabled
sudo nginx -t
sudo service nginx restart
```

## 4. Keep the app running with PM2

```sh
npm i -g pm2
pm2 start npm --name "my-app" -- start
```

## 5. Turn on HTTPS

First point your domain's DNS (in AWS Route 53, for example) at the instance's
public IPv4 address. Certbot needs that to prove you own the domain.

```sh
sudo apt update
sudo apt install certbot python3-certbot-nginx -y
sudo certbot --nginx -d your_domain_name
```

## Start commands for other apps

| Framework         | PM2 command                                           |
| ----------------- | ----------------------------------------------------- |
| Vite project      | `pm2 start npm --name "vite-app" -- run preview`      |
| Next.js server    | `pm2 start npm --name "next-app" -- start`            |
| Create React App  | `pm2 start "serve -s build -l 3000" --name react-app` |
| Express.js server | `pm2 start server.js --name "express-api"`            |

The Create React App command also needs `serve`, which you can install with
`npm i -g serve`.

## Deploying a change

Pull, build, restart. If something looks wrong, read the logs.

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

## A static PHP site

For reference, the Nginx file looks like this instead.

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
