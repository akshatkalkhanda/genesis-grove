The game no longer speaks. Sound effects and ambience stay.

**Changed**
- Spoken feedback is gone, along with its narration switch, voice volume and voice picker. Old voice preferences are ignored.
- The Audio window is now called Sound, with separate volumes for effects and ambience. Sound still starts off on a fresh profile.
- The desktop app now runs on Electron 45. **On a Mac it needs macOS 13 or later;** 0.36.0 is the last version for macOS 12.

**Saved worlds:** save formats are unchanged from 0.36.0, so existing saves open in this version.

**Checks:** Mac and Windows packages passed their platform CI builds, tests and lint. Desktop smoke checks passed on a Mac, except the audio check, which was skipped. Windows gameplay was not manually tested. Packages are unsigned.

SHA256SUMS is attached for download verification.
