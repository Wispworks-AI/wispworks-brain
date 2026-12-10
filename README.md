<p align="center">
  <img src="https://raw.githubusercontent.com/Wispworks-AI/.github/main/assets/banner.png" alt="Wispworks: your own brand of magic" width="100%" />
</p>

# Your Wispworks Brain

A private memory for your business that your own AI can read and write. Tell Claude or Gemini
something once, and every future chat knows it.

**It lives entirely in your own accounts.** This code sits in your GitHub. Your brain runs in your
Cloudflare account, and your notes are stored in your Cloudflare database. Wispworks never sees them.

## Set It Up

The Wispworks setup page walks you through this step by step. In short:

1. Get your brain key from the setup page (it is made in your browser and never sent to us).
2. Press the button below, sign in to GitHub and Cloudflare, and paste your brain key when asked.

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Wispworks-AI/wispworks-brain)

3. Connect your AI using your brain's address:
   `https://<your-brain>.<your-subdomain>.workers.dev/mcp/<your brain key>`
   - **Claude** (paid plan): Settings, Connectors, Add custom connector, paste the address.
   - **Gemini** (paid plan, US): Gemini web app, Settings, Connected Apps, add a custom app, paste the address.
4. In your AI, say **"set up my brain"**. It will interview you and save your first notes.

Keep your brain's address private: anyone with the full address can read and write your brain.

## Your Brain's Pages

Replace `<key>` with your brain key:

- `/app/<key>` to see everything your brain knows
- `/export/<key>` to download every note as plain files
- `/health/<key>` to check that it is working (handy to share with support; it shows counts, never content)

## What Your AI Can Do With It

| Tool | What It Does |
|---|---|
| `get_profile` | Loads your business basics at the start of a chat |
| `search_notes` | Finds anything you have saved |
| `read_note` | Reads one note and what it connects to |
| `write_note` | Saves or updates a note (the old version is kept) |
| `delete_note` | Removes a note (its last version is kept) |
| `note_history` | Shows earlier versions, so any change can be undone |
| `list_tags` | Keeps labels consistent |
| `start_setup` | Runs the setup interview |

## Updates

In GitHub, open your brain repository, go to **Actions**, choose **Update My Brain**, and press
**Run workflow**. It pulls the latest code into your repository and Cloudflare redeploys your brain.
Your notes are not touched.

## Keep These Out of Your Brain

Client personal details, financial account numbers, passwords, and keys. Your brain will refuse
notes that look like they contain them unless you confirm.
