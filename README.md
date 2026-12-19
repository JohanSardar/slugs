# Rinkie

Rinkie is a personal assistant you run yourself. You talk with a Rink in chat. It can search, use apps you connect, work on its own computer, remember you, and keep going in the background while you keep talking.

![Rinkie chat with Atlas](docs/rinkie.webp)

## Run it on a Mac

You need Node 24.12 or newer.

```sh
git clone https://github.com/JohanSardar/slugs rinkie && cd rinkie
npm ci
npm start
```

Open <http://127.0.0.1:7465> and paste the pairing code from `~/.rinkie/pairing.txt`. Then add a model in Settings → Models and create your first Rink.

The desktop window is `npm run desktop`.

## Run it on a VPS

Follow the [self-host guide](docs/self-host.md). The short path is `docker compose up -d --build`, then pair with the code the container prints.

## Read next

- [What Rinkie does](docs/plan.md)
- [Words Rinkie uses](GLOSSARY.md)
- [Frontend guide](docs/frontend.md)
- [Self-host guide](docs/self-host.md)
