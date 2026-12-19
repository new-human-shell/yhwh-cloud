# Two edits, one note

Your phone and laptop both have Rain. The laptop goes offline. You edit Rain on the phone and sync it. An hour later, you edit the old copy on the laptop.

When the laptop reconnects, it sees that both copies changed. It keeps your laptop edit in a dated conflict copy next to Rain and downloads the server version to Rain. Open both, keep what you want, then remove the extra copy.

If one device deletes a note while another edits it, the edit wins. A confirmed deletion on the server moves an unchanged local file into `.trash`. A large batch of deletions pauses the sync. Check that the correct folder is still mounted before doing anything else.

The server can keep Git history, including earlier versions of attachments. Ask the person running the server whether history and backups are enabled before you rely on recovery.

[[index|Home]] · [[Sync a box]]
