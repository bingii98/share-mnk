# Share MnK

Share mouse and keyboard between **macOS** and **Windows 11** over a LAN.

## Features

- KVM edge switching — move the mouse across a screen edge to switch to the other machine
- Automatic LAN discovery (mDNS)
- Secure pairing (6-digit code + TLS)
- Text clipboard sync
- Emergency shortcut: `Ctrl+Alt+Shift+R` (Mac: `⌘+Alt+Shift+R`)

## Requirements

- Node.js 20+
- macOS: grant **Accessibility** and **Input Monitoring** permissions
- Windows 11: no special permissions required

## Install & run

```bash
npm install
npm start
```

## Build

```bash
npm run dist:mac   # macOS .dmg
npm run dist:win   # Windows x64 installer (.exe)
```

**Windows:** Use the **x64** installer (`Share MnK Setup 1.0.0 x64.exe`). Before installing or updating:

1. Close Share MnK (check Task Manager for `ShareMnK.exe` or `Share MnK.exe`)
2. Or run `scripts/kill-before-install.bat` as a workaround
3. If upgrade still fails, uninstall the old version from Windows Settings, then install again

The app executable is **`ShareMnK.exe`** (no space) in newer builds — easier for the installer to stop it.

## Usage

1. Run Share MnK on both machines (same LAN)
2. **Connect** tab → select a discovered machine or enter an IP
3. Enter the 6-digit pairing code when prompted
4. **Screen layout** tab → drag local and remote screens into position
5. Move the mouse across touching edges to control the other machine

## Architecture

- **Electron** — UI (React)
- **utilityProcess** — input capture (`uiohook-napi`) and inject (`@nut-tree-fork/nut-js`)
- **TCP/TLS + MessagePack** — event sync
- **bonjour-service** — mDNS discovery

## Limitations

`uiohook-napi` is listen-only — it does not fully block input on the server machine while in remote mode.
