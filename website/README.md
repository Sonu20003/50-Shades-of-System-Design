# The reader website

An animated, phone-friendly reading app for *50 Shades of System Design*, generated from the book's
Markdown and served on your local network. Nothing leaves your machine: fonts, diagrams and libraries
are all bundled.

## Start it

**Windows:** double-click **`Start Website.bat`** in the book's root folder.

**Any OS:**

```bash
cd website
npm install        # first time only
npm start          # build + serve
```

The terminal prints a QR code and the URLs, for example:

```
This computer   http://localhost:8050
On your Wi-Fi   http://192.168.1.2:8050
```

Scan the QR code with your phone (same Wi-Fi) and read. On the phone, use your browser's
**Add to Home Screen** to get an app icon.

If the phone can't connect, allow **Node.js** through Windows Defender Firewall for **Private**
networks, and make sure your Wi-Fi is set to a private network profile.

### Options

| Command | What it does |
|---------|--------------|
| `node serve.mjs --port 9000` | Use another port (it also auto-increments if 8050 is busy). |
| `npm run dev` | Rebuild and live-reload every open browser whenever a chapter or the site source changes. |
| `node serve.mjs --open` | Also open the site in your default browser. |

## Host it on a real intranet server

`npm run build` writes a plain static site to `website/dist/`. Copy that folder to any web server
(IIS, nginx, Apache, an S3 bucket, GitHub Pages). It uses hash routes (`#/read/...`), so no rewrite
rules are needed. Serve it with gzip or brotli enabled for the best phone load times.

## What's in it

- **Every chapter, case study and appendix** rendered from the Markdown, with working cross-links.
- **59 interactive animations**, one per chapter, case study and appendix, at the top of each page:
  load balancers, Raft elections, consistent-hashing rings, Kafka consumer groups, CAP partitions and more.
  Each has controls, pauses when off-screen, and goes full screen.
- **Home page**: a living network hero, and a scroll-driven *Scale Ladder* story where one architecture
  grows from a single box to global multi-region cells.
- **The Scale Ladder** in every chapter becomes an animated four-rung ladder.
- **Glossary pop-overs**: the first use of each glossary term in a chapter is underlined; tap it for the
  definition and a link to the chapter that covers it.
- **Mermaid diagrams** rendered locally, themed to each part, with a pinch-to-zoom full-screen viewer.
  ASCII diagrams scroll sideways and open in the same viewer.
- **Full-text search** across all 144k words (`Ctrl K` or `/`).
- **Progress tracking**: reading position, completed chapters and ticked learning objectives are saved
  per device, with a "resume" prompt and a little celebration when you finish a chapter.
- **Reading settings**: dark/light/auto theme, text size, sans or serif, and reduced motion.
- **Phone-first layout**: bottom dock, slide-in book menu, bottom-sheet table of contents and settings.
- Keyboard: `[` and `]` for previous/next chapter, `Esc` closes overlays.

## How it's built

```
website/
├── build.mjs        Markdown → dist/ (content fragments, manifest, search index, glossary, icons)
├── serve.mjs        LAN server: compression, ETags, QR code, --watch live reload
└── src/
    ├── index.html   app shell + icon sprite
    ├── css/app.css  the whole visual system (dark + light)
    └── js/
        ├── app.js       router, reader, sidebar, search, settings, viewer
        ├── home.js      home page: hero network, Scale Ladder story, case-study cards
        ├── enhance.js   Mermaid, ladder, quick cards, checklists, copy buttons
        └── viz/         the animation engine + one module per book part
```

The book's Markdown stays the single source of truth. Edit a chapter, rebuild, and the site follows.

### Adding or changing an animation

Animations live in `src/js/viz/pNN.js` (chapters, grouped by part), `cases.js` and `apx.js`, keyed by
the file's slug. Each one is a small object:

```js
'ch08-load-balancing': {
  title: 'Round-robin vs least-connections vs power-of-two-choices',
  aspect: [0.56, 1.22],           // height ÷ width on desktop, on phones
  setup(s) {                      // runs on start and on every restart
    s.seg('algo', [['rr', 'Round robin'], ['p2c', 'Power of 2']], () => s.restart());
    return {
      layout() { /* place things using s.W, s.H, s.u, s.portrait */ },
      update(dt, t) { /* simulate */ },
      draw(ctx, t) { /* s.box, s.cyl, s.line, s.text, s.drawMovers … */ },
    };
  },
},
```

`viz/engine.js` documents the helpers: controls, timers, moving packets, shapes and theme colours.
