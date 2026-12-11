<p align="center">
  <img src="https://raw.githubusercontent.com/Wispworks-AI/.github/main/assets/banner.png" alt="Wispworks: your own brand of magic" width="100%" />
</p>

# Wispworks AI Brain

This is the engine behind the **Wispworks AI Brain**: a private memory for your business that your own AI
can read and write. Tell Claude or Gemini something once, and every future chat knows it. It lives
entirely in your own accounts, and your notes never come to us.

**Want one?** Get yours, with guided setup, at **[wispworks.ai](https://wispworks.ai)**.

The code is public so you can read every line of what runs in your account and see for yourself that
your data stays yours. Using it requires a Wispworks purchase. See [LICENSE](LICENSE).

---

## Already Have an AI Brain?

### Your AI Brain's Pages

Replace `<key>` with your AI Brain key:

- `/app/<key>` to see everything your AI Brain knows
- `/export/<key>` to download every note as plain files
- `/health/<key>` to check that it is working (handy for support; it shows counts, never content)

### What Your AI Can Do With It

| Tool | What It Does |
|---|---|
| `get_profile` | Loads your business basics at the start of a chat |
| `search_notes` | Finds anything you have saved |
| `read_note` | Reads one note and what it connects to |
| `write_note` | Saves or updates a note (the old version is kept) |
| `delete_note` | Removes a note (its last version is kept) |
| `note_history` | Shows earlier versions, so any change can be undone |
| `list_tags` | Keeps labels consistent |
| `backup_brain` | Say "back up my AI Brain" for a one-click copy of every note (your AI Brain reminds you monthly) |
| `start_setup` | Runs the setup interview |

### Updates

In GitHub, open your AI Brain repository, go to **Actions**, choose **Update My AI Brain**, and press
**Run workflow**. It pulls the latest code into your repository and Cloudflare redeploys your AI Brain.
Your notes are not touched.

### Keep These Out of Your AI Brain

Sensitive details: card or bank numbers, Social Security numbers, passwords, and keys. Your AI Brain
will refuse notes that look like they contain them unless you confirm. Notes about your clients are
welcome.

### Need Help?

Reply to your Wispworks welcome email. We can't see inside your AI Brain (that's the point), so a
screenshot of your `/health/<key>` page helps.
