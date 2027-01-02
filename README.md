# 🎬 FILME

**Make realistic CGV Photoplay premium phototickets right in your browser — free, no signup.**

Loved the phototicket you got at the cinema, or want to design your own? Upload a poster and search the movie, or drop in a real ticket screenshot and let OCR fill the movie, theater, and seat details, then export a high-resolution image. No install, no account.

👉 **[Try it live](https://filme-web.vercel.app/)**  ·  🇰🇷 [한국어 README](./README.ko.md)

<!-- TODO: add a main-screen screenshot or demo GIF (docs/screenshot.png) -->

## ✨ Features

- **6 design moods** — `Minimal`, `Criterion`, `35mm`, and `Stub` are portrait; `Editorial` and `35mm Wide` are landscape.
- **Poster upload & manual crop** — drop in any image and crop it to the ticket ratio. You can also start without a poster.
- **Ticket-screenshot OCR** — upload a screenshot of a real phototicket and AI reads the title, date, and seat to auto-fill the form.
- **Movie search (KOBIS)** — look up titles via the Korean Film Council Open API.
- **Bring-your-own logos** — upload your own theater-chain (CGV, etc.) and format (IMAX, 4DX, …) logos. No logos are bundled, to avoid copyright issues.
- **High-resolution download** — export a 2000×3228 (or 3228×2000) JPEG with a white trim margin and light print sharpening.
- **Share link** — issue a link to a ticket page; links expire after a few days.

## 🪄 How it works

1. **Pick a mood** — swipe through the ticket designs on the landing screen; you can switch later in the editor's Design mode.
2. **Start** — attach a ticket screenshot (OCR fills in the details), a poster, or both — or start with an empty ticket and type everything in.
3. **Fill in details** — search the movie title and add the date, screen, seat, and logos. The preview updates live. Up to four seats are kept.
4. **Download** — save the finished ticket as a high-res JPEG.

> 💡 For physical prints, the **CGV Premium** kiosk is recommended — the exported image is tuned for it. Megabox and Lotte Cinema kiosks work too.

## 🛠 Self-hosting

Requires [Bun](https://bun.sh).

```bash
bun install
cp .env.example .env.local   # then fill in the keys below
bun run dev                  # http://localhost:3000
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `KOBIS_API_KEY` | ✅ | Movie search ([get a key here](https://www.kobis.or.kr/kobisopenapi/homepg/main/main.do)) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | ✅ (for OCR) | [Google AI Studio](https://aistudio.google.com/apikey) key (Gemini vision) |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | ⬜ | Rate limiting (recommended in production; skipped locally if unset) |

`bun run build` / `bun run start` for production. `bun run test` runs the unit and interaction tests with the CI timeout.

## 🏗 Tech stack

- **Framework**: Next.js 16 (Pages Router), React 19, TypeScript
- **Styling**: Tailwind CSS v3
- **Ticket rendering**: DOM (JSX/CSS) captured with `html-to-image`; `react-image-crop` for poster cropping
- **OCR / AI**: Gemini 3.5 Flash Lite vision via `ai` SDK v6 + `@ai-sdk/google` (direct Google AI Studio), Zod schemas, Upstash rate limiting
- **Movie data**: KOBIS Open API
- **Package manager**: Bun
- **Testing**: `bun run test` with happy-dom + `@testing-library/react` for interaction tests

## 📄 License

[MIT](./LICENSE)
