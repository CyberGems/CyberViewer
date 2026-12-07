# Privacy — CyberViewer

CyberViewer runs on your PC and keeps your data on your PC. It has no account, no analytics SDK and no ads. It makes only the connections listed below, and it never sends your session data, images or settings to its author.

Installed builds keep data in `%APPDATA%\CyberViewer\` (settings, session images, backups, thumbnail cache and logs). Portable builds keep settings, session images, backups, the thumbnail cache and logs in a `data` folder beside the executable. The installer cleans file associations but does not remove app data.

## When CyberViewer goes online

These are the connections CyberViewer can make. The update check starts on its own; the star action and YouTube playback start only when you use them. None of them sends your session data, images or settings. Like any request on the internet, the server sees your IP address.

| When | Where | What for | How to turn it off |
|---|---|---|---|
| 8 seconds after launch, only in packaged builds and only with Update notifications on | GitHub Releases; release notes may be fetched from `api.github.com` when an update is available | Check for a newer version | Update notifications in Settings > System |
| Only when you choose Star on GitHub in About, Help or the tray Help flyout | GitHub API through the locally installed `gh` CLI, then github.com if the CLI cannot star | Add a star, or open the repository so you can finish the action | Do not use the star action |
| Only when you open a YouTube link or paste a link with no image | `www.youtube.com`, `www.youtube-nocookie.com`, `s.ytimg.com`, `i.ytimg.com` and Google video hosts during playback | Play the official embedded player | Do not open YouTube links |

## What CyberViewer reads on your PC

CyberViewer reads only the files you open and the local session data. That information stays on your screen. Anything that changes the system asks for confirmation first and, where possible, is backed up so it can be undone.

## Questions

Open an issue: https://github.com/CyberGems/CyberViewer/issues

For a privacy-specific question, use the [contact page](https://cybergems.org/contact). The suite-wide statement is at [cybergems.org/privacy](https://cybergems.org/privacy).
