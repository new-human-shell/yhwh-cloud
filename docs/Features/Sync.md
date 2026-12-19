---
description: "Offline synchronization between the client and SilverBullet Server."
tags: glossary
references:
- client/spaces/sync.ts
- client/service_worker/sync_engine.ts
- plugs/sync/sync.ts
---
SilverBullet is designed as an [[ADR/001 Offline-First PWA|Offline-First]] mindset — that is: your content should be available to you, whether you have an Internet connection or not.

Depending on the edition of SilverBullet that you use, Sync functions slightly differently. When you use the **Server** directly via the browser, your content will be synced to your browser’s local storage (IndexedDB). After an online load and initial sync, cached pages can be read and edited without a connection. Edits reconcile when the Server is reachable again. Documents have separate caching settings below.

[[Features/Desktop]] spaces can _optionally_ be configured with [[Desktop Sync]].

Regardless of the client, sync happens in near-real time when connected. Saves are throttled to about 2 seconds, after which the page is saved and synced immediately.

In the browser, Sync runs in a service worker and therefore only runs when the service worker is active. The service worker is automatically kept active for as long as you have a SilverBullet tab or window open. Some browsers slow web apps down when they are in the background or not in an active tab. This may also affect whether sync happens in the background. Most browsers (including mobile ones), keep service workers running for a little while (perhaps up to a minute), even when e.g. the screen is locked, or another app is activated.

## Status
If sync takes longer than a second, a black circle progress indicator will appear in the [[Top Bar]].

## Conflicts
When multiple clients change the same file around the same time, the server merges them automatically where it safely can. When it can’t (both sides touched the same words), it writes the file with a resolvable in-editor conflict, and you will be notified in the UI when this happens. See [[Collaboration]] for the full picture.

## Configuration
You can tweak what files are synced locally via a few `config.*` configuration options.

> **note** Note
> Sync related configuration **need** to be done in the [[^Library/Config]] page specifically. If they are configured elsewhere they will not be picked up.

YHWH Cloud syncs notes and attachments by default. To fetch attachments on demand, change Settings → Sync or set this in [[^Library/Config]]:

    config.set("sync.documents", false)

In addition, you can fine-tune what files you do _not_ want to sync using [gitignore](https://git-scm.com/docs/gitignore) pattern syntax assigned to the `sync.ignore` option, which accepts either a single string, or a list of strings. The space folder’s actual `.gitignore` file is not read:

    config.set("sync.ignore", {
      -- Don't sync PDFs and MP4 files
      "*.pdf",
      "*.mp4"
    })

After making changes to these options, you need to reload your client and wait for a sync cycle to kick in until they are applied.
