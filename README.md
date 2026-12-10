# Send - files straight from your browser to theirs

![Screenshot](./screenshots/home.png)

Send files and folders of any size. Peer-to-peer, end-to-end encrypted, nothing stored on a server.

Try it: https://send.amanchand.com.np

## How it works?

Pick your files and Send creates a link with a secret key in it. The key stays after the `#`, so it never reaches the server. Whoever opens the link connects directly to your browser over WebRTC, both sides prove they hold the same key, and the files stream across encrypted with AES-GCM. The server only helps the two browsers find each other and never sees the files.

## Tech Stack

- **Framework**: Astro
- **Hosting**: Cloudflare Workers
- **Signaling**: Durable Objects with WebSockets
- **Connection**: WebRTC with Cloudflare Realtime TURN
- **Encryption**: Web Crypto (AES-GCM, HKDF, HMAC)
- **Tooling**: Bun, TypeScript, Oxlint, Oxfmt
